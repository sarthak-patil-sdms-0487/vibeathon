"""Booking actions used by the customer site, the host board and the admin
dashboard.

Every change runs under one lock and inside one database transaction, so
two requests at the same moment can never take the same table.
"""
import functools
import re
import secrets
import threading
from datetime import datetime

from backend import config
from backend.db.connection import transaction
from backend.lib import validate as v
from backend.lib.errors import ApiError
from backend.lib.timeutil import to_hhmm, today_iso
from backend.services.availability import (
    BLOCKING_STATUSES, largest_capacity, nearest_open_times, open_times, overlaps, pick_table, slots,
)

CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'  # no 0/O or 1/I to misread
STATUS_LABELS = {'booked': 'Booked', 'seated': 'Seated', 'done': 'Done', 'cancelled': 'Cancelled', 'no_show': 'No-show'}
NEXT_STATUSES = {'booked': ('seated', 'cancelled', 'no_show'), 'seated': ('done',)}
FLOOR_NAMES = {f['level']: f['name'] for f in config.FLOORS}

_SELECT = 'SELECT b.*, t.label AS table_label FROM bookings b JOIN restaurant_tables t ON t.id = b.table_id '


def features_of(table):
    """Stored feature tags plus 'step-free' for ground-floor tables."""
    tags = [f.strip() for f in (table['features'] or '').split(',') if f.strip()]
    if table['floor'] == 0 and 'step-free' not in tags:
        tags.append('step-free')
    return tags


def staff_view(row):
    return {
        'id': row['id'], 'code': row['code'], 'guestName': row['guest_name'], 'phone': row['phone'],
        'partySize': row['party_size'], 'date': row['date'],
        'time': to_hhmm(row['start_min']), 'endTime': to_hhmm(row['end_min']),
        'tableId': row['table_id'], 'table': row['table_label'], 'source': row['source'],
        'status': row['status'], 'statusLabel': STATUS_LABELS[row['status']],
        'runningLate': bool(row['running_late']), 'notes': row['notes'] or '',
        'seatedAt': row['seated_at'], 'doneAt': row['done_at'],
    }


def guest_view(row):
    """What a guest may see: their own booking. The table only if they picked it."""
    view = {
        'code': row['code'], 'guestName': row['guest_name'], 'partySize': row['party_size'],
        'date': row['date'], 'time': to_hhmm(row['start_min']),
        'status': row['status'], 'statusLabel': STATUS_LABELS[row['status']],
        'runningLate': bool(row['running_late']), 'notes': row['notes'] or '',
    }
    if row['chosen_table']:
        view['tableLabel'] = row['table_label']
    return view


def _locked(method):
    @functools.wraps(method)
    def wrapper(self, *args, **kwargs):
        with self.lock:
            return method(self, *args, **kwargs)
    return wrapper


def bookable(tables):
    return [t for t in tables if t['service_status'] != 'out_of_service']


class BookingService:
    def __init__(self, conn, now=None):
        self.conn = conn
        self.now = now or datetime.now
        self.lock = threading.RLock()

    # ---------- helpers (also used by the other services) ----------

    def clock(self):
        """(today 'YYYY-MM-DD', minutes after midnight now)"""
        current = self.now()
        return today_iso(current), current.hour * 60 + current.minute

    _clock = clock

    def stamp(self):
        return self.now().strftime('%Y-%m-%d %H:%M')

    def tables(self):
        return [dict(r) for r in self.conn.execute(
            'SELECT id, label, capacity, zone, floor, x, z, rotation, features, service_status, observed_people, observed_at '
            'FROM restaurant_tables ORDER BY id')]

    def _row(self, booking_id):
        return self.conn.execute(_SELECT + 'WHERE b.id = ?', (booking_id,)).fetchone()

    def _day_rows(self, date):
        return self.conn.execute(_SELECT + 'WHERE b.date = ? ORDER BY b.start_min, t.id', (date,)).fetchall()

    def load_day(self, date):
        """Rows, all tables and rule-ready bookings for one day.

        A party seated today occupies its table *now*, even if it arrived early
        or stays past its 90 minutes, until staff mark it Done."""
        today, now_min = self.clock()
        rows = self._day_rows(date)
        bookings = []
        for r in rows:
            seated_now = r['status'] == 'seated' and r['date'] == today
            bookings.append({
                'id': r['id'], 'table_id': r['table_id'], 'status': r['status'], 'party_size': r['party_size'],
                'start_min': min(r['start_min'], now_min) if seated_now else r['start_min'],
                'end_min': max(r['end_min'], now_min + 1) if seated_now else r['end_min'],
            })
        return rows, self.tables(), bookings

    _load_day = load_day

    def _bookable_date(self, date):
        if date < self.clock()[0]:
            raise ApiError(400, 'That date has already passed.')
        return date

    def earliest(self, date):
        """Earliest start allowed: now for today, any time on later days."""
        today, now_min = self.clock()
        return now_min if date == today else 0

    _earliest = earliest

    @staticmethod
    def _check_party_fits(tables, party_size):
        biggest = largest_capacity(bookable(tables))
        if party_size > biggest:
            raise ApiError(400, f'Our largest table seats {biggest}. For bigger groups, please call the restaurant.')

    def _new_code(self):
        while True:
            code = 'RSV-' + ''.join(secrets.choice(CODE_CHARS) for _ in range(4))
            if not self.conn.execute('SELECT 1 FROM bookings WHERE code = ?', (code,)).fetchone():
                return code

    def _insert(self, *, name, phone, party_size, date, start_min, table_id, source, status='booked',
                chosen=False, notes=''):
        seated_at = self.stamp() if status == 'seated' else None
        cur = self.conn.execute(
            'INSERT INTO bookings (code, guest_name, phone, party_size, date, start_min, end_min, table_id, source, status, '
            'chosen_table, notes, seated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            (self._new_code(), name, phone, party_size, date, start_min, start_min + config.HOLD_MINUTES,
             table_id, source, status, int(chosen), notes, seated_at))
        return self._row(cur.lastrowid)

    def _choose_table(self, tables, bookings, *, date, start_min, party_size, choice=None, prefer_id=None,
                      guest=False):
        """The table to use, or an ApiError that explains why not.
        choice: a table the guest/staff picked. prefer_id: keep this table if it still works."""
        time = to_hhmm(start_min)
        usable = bookable(tables)
        self._check_party_fits(tables, party_size)
        if choice not in (None, ''):
            table = next((t for t in tables if str(t['id']) == str(choice)), None)
            if not table:
                raise ApiError(400, 'That table does not exist.')
            if table['service_status'] == 'out_of_service':
                raise ApiError(409, f"{table['label']} is not available for booking right now.")
            if table['capacity'] < party_size:
                raise ApiError(409, f"{table['label']} seats only {table['capacity']}.")
            if guest and table['capacity'] > party_size + config.GUEST_MAX_EXTRA_SEATS:
                raise ApiError(409, f"{table['label']} seats {table['capacity']}; it is kept for bigger groups.")
            if not pick_table([table], bookings, start_min=start_min, party_size=party_size):
                raise ApiError(409, f"{table['label']} is taken at {time}.",
                               alternatives=nearest_open_times([table], bookings, start_min=start_min,
                                                               party_size=party_size, earliest_min=self.earliest(date)))
            return table
        if prefer_id:
            preferred = next((t for t in usable if t['id'] == prefer_id), None)
            if preferred and pick_table([preferred], bookings, start_min=start_min, party_size=party_size):
                return preferred
        table = pick_table(usable, bookings, start_min=start_min, party_size=party_size)
        if not table:
            raise ApiError(409, f'Sorry, there is no table for {party_size} at {time}.',
                           alternatives=nearest_open_times(usable, bookings, start_min=start_min,
                                                           party_size=party_size, earliest_min=self.earliest(date)))
        return table

    def _when(self, body, *, slots_only, defaults=None):
        defaults = defaults or {}
        party_size = v.parse_party_size(body.get('partySize', defaults.get('partySize')))
        date = self._bookable_date(v.parse_date(body.get('date', defaults.get('date'))))
        start_min = v.parse_time(body.get('time', defaults.get('time')))
        if slots_only and start_min not in slots():
            raise ApiError(400, 'Please pick one of the listed times.')
        if start_min < self.earliest(date):
            raise ApiError(400, 'That time has already passed.')
        return party_size, date, start_min

    def _book(self, body, *, source, slots_only, guest=False):
        """Check and save a booking in one transaction. Guests and staff may pick the table."""
        name = v.parse_name(body.get('name'))
        phone = v.parse_phone(body.get('phone'))
        notes = v.parse_notes(body.get('notes'))
        party_size, date, start_min = self._when(body, slots_only=slots_only)
        choice = body.get('tableId')
        with transaction(self.conn):
            _, tables, bookings = self.load_day(date)
            table = self._choose_table(tables, bookings, date=date, start_min=start_min, party_size=party_size,
                                       choice=choice, guest=guest)
            return self._insert(name=name, phone=phone, party_size=party_size, date=date, start_min=start_min,
                                table_id=table['id'], source=source, chosen=choice not in (None, ''), notes=notes)

    def _move(self, row, body, *, slots_only, guest):
        """Reschedule or edit an upcoming booking. Its own slot does not block it."""
        if row['status'] != 'booked':
            raise ApiError(409, f"This booking is {STATUS_LABELS[row['status']].lower()}, so it can't be changed.")
        current = {'partySize': row['party_size'], 'date': row['date'], 'time': to_hhmm(row['start_min'])}
        party_size, date, start_min = self._when(body, slots_only=slots_only, defaults=current)
        name = v.parse_name(body['name']) if 'name' in body else row['guest_name']
        phone = v.parse_phone(body['phone']) if 'phone' in body else row['phone']
        notes = v.parse_notes(body['notes']) if 'notes' in body else row['notes']
        choice = body.get('tableId')
        with transaction(self.conn):
            _, tables, bookings = self.load_day(date)
            bookings = [b for b in bookings if b['id'] != row['id']]
            table = self._choose_table(tables, bookings, date=date, start_min=start_min, party_size=party_size,
                                       choice=choice, prefer_id=row['table_id'] if row['chosen_table'] else None,
                                       guest=guest)
            chosen = 1 if choice not in (None, '') else row['chosen_table'] if table['id'] == row['table_id'] else 0
            self.conn.execute(
                'UPDATE bookings SET date = ?, start_min = ?, end_min = ?, party_size = ?, table_id = ?, running_late = 0, '
                'chosen_table = ?, guest_name = ?, phone = ?, notes = ? WHERE id = ?',
                (date, start_min, start_min + config.HOLD_MINUTES, party_size, table['id'], chosen, name, phone, notes,
                 row['id']))
        return self._row(row['id'])

    def _guest_row(self, code, phone4):
        digits = v.parse_phone4(phone4)
        row = self.conn.execute(_SELECT + 'WHERE b.code = ?', (v.parse_code(code),)).fetchone()
        if not row or re.sub(r'\D', '', row['phone'] or '')[-4:] != digits:
            raise ApiError(404, 'No booking matches that code and phone number.')
        return row

    def table_status(self, table, bookings, *, start_min, party_size, guest=True):
        """Customer-facing status of one table for a 90-minute visit from start_min:
        available / reserved / occupied / unavailable, with a short reason."""
        if table['service_status'] == 'out_of_service':
            return 'unavailable', 'Temporarily out of service'
        end_min = start_min + config.HOLD_MINUTES
        clashes = sorted((b for b in bookings if b['table_id'] == table['id'] and b['status'] in BLOCKING_STATUSES
                          and overlaps(start_min, end_min, b['start_min'], b['end_min'])), key=lambda b: b['start_min'])
        if any(b['status'] == 'seated' for b in clashes):
            return 'occupied', 'Guests are seated here now'
        if clashes:
            return 'reserved', f"Reserved {to_hhmm(clashes[0]['start_min'])}–{to_hhmm(clashes[0]['end_min'])}"
        if table['capacity'] < party_size:
            return 'unavailable', f"Seats {table['capacity']}, too small for {party_size}"
        if guest and table['capacity'] > party_size + config.GUEST_MAX_EXTRA_SEATS:
            return 'unavailable', f"Seats {table['capacity']}, kept for bigger groups"
        return 'available', f"Free for your {config.HOLD_MINUTES} minutes"

    # ---------- guest actions ----------

    @_locked
    def availability(self, query):
        date = self._bookable_date(v.parse_date(query.get('date')))
        party_size = v.parse_party_size(query.get('partySize'))
        _, tables, bookings = self.load_day(date)
        self._check_party_fits(tables, party_size)
        times = open_times(bookable(tables), bookings, party_size=party_size, earliest_min=self.earliest(date))
        return {'date': date, 'partySize': party_size, 'times': times}

    def _default_slot(self, date):
        future = [m for m in slots() if m >= self.earliest(date)]
        return future[0] if future else slots()[-1]

    @_locked
    def floorplan(self, query):
        """Every table with its 3D position and status for the guest's time and party."""
        today, now_min = self.clock()
        date = self._bookable_date(v.parse_date(query.get('date') or today))
        party_size = v.parse_party_size(query.get('partySize') or 2)
        start_min = v.parse_time(query['time']) if query.get('time') else self._default_slot(date)
        _, tables, bookings = self.load_day(date)
        earliest = self.earliest(date)
        result = []
        for t in tables:
            status, reason = self.table_status(t, bookings, start_min=start_min, party_size=party_size)
            fits = (t['service_status'] != 'out_of_service'
                    and party_size <= t['capacity'] <= party_size + config.GUEST_MAX_EXTRA_SEATS)
            result.append({
                'id': t['id'], 'label': t['label'], 'capacity': t['capacity'], 'zone': t['zone'],
                'floor': t['floor'], 'floorName': FLOOR_NAMES.get(t['floor'], f"Floor {t['floor']}"),
                'x': t['x'], 'z': t['z'], 'rotation': t['rotation'], 'features': features_of(t),
                'status': status, 'reason': reason,
                'cleaning': t['service_status'] == 'cleaning' and date == today,
                'openTimes': open_times([t], bookings, party_size=party_size, earliest_min=earliest) if fits else [],
            })
        return {
            'restaurant': config.RESTAURANT_NAME, 'date': date, 'time': to_hhmm(start_min), 'partySize': party_size,
            'holdMinutes': config.HOLD_MINUTES, 'floors': config.FLOORS, 'tables': result,
            'slots': [to_hhmm(m) for m in slots() if m >= earliest],
        }

    @_locked
    def create_guest_booking(self, body):
        return guest_view(self._book(body, source='online', slots_only=True, guest=True))

    @_locked
    def find_for_guest(self, code, phone4):
        return guest_view(self._guest_row(code, phone4))

    @_locked
    def cancel_for_guest(self, code, phone4):
        row = self._guest_row(code, phone4)
        if row['status'] != 'booked':
            raise ApiError(409, f"This booking is {STATUS_LABELS[row['status']].lower()}, so it can't be cancelled online.")
        with transaction(self.conn):
            self.conn.execute("UPDATE bookings SET status = 'cancelled' WHERE id = ?", (row['id'],))
        return guest_view(self._row(row['id']))

    @_locked
    def reschedule_for_guest(self, code, body):
        row = self._guest_row(code, body.get('phone4'))
        return guest_view(self._move(row, body, slots_only=True, guest=True))

    @_locked
    def mark_running_late(self, code, phone4):
        """Guest tells the restaurant they are late, so staff hold the table."""
        row = self._guest_row(code, phone4)
        if row['status'] != 'booked':
            raise ApiError(409, f"This booking is {STATUS_LABELS[row['status']].lower()}, so there is no table to hold.")
        if row['date'] != self.clock()[0]:
            raise ApiError(409, "You can tell us you're running late on the day of your booking.")
        with transaction(self.conn):
            self.conn.execute('UPDATE bookings SET running_late = 1 WHERE id = ?', (row['id'],))
        return guest_view(self._row(row['id']))

    # ---------- staff actions ----------

    @_locked
    def board(self, query):
        today, now_min = self.clock()
        date = v.parse_date(query.get('date')) if query.get('date') else today
        at_min = v.parse_time(query.get('time')) if query.get('time') else now_min
        rows, tables, bookings = self.load_day(date)
        row_by_id = {r['id']: r for r in rows}
        result = []
        for t in tables:
            mine = [b for b in bookings if b['table_id'] == t['id'] and b['status'] in BLOCKING_STATUSES]
            covering = [b for b in mine if b['start_min'] <= at_min < b['end_min']]
            current = next((b for b in covering if b['status'] == 'seated'), covering[0] if covering else None)
            upcoming = min((b for b in mine if b['status'] == 'booked' and b['start_min'] > at_min),
                           key=lambda b: b['start_min'], default=None)
            nxt = row_by_id[upcoming['id']] if upcoming else None
            result.append({
                'id': t['id'], 'label': t['label'], 'capacity': t['capacity'], 'zone': t['zone'],
                'floor': t['floor'], 'service': t['service_status'],
                'state': 'free' if not current else ('seated' if current['status'] == 'seated' else 'reserved'),
                'booking': staff_view(row_by_id[current['id']]) if current else None,
                'next': {'time': to_hhmm(nxt['start_min']), 'guestName': nxt['guest_name'],
                         'partySize': nxt['party_size']} if nxt else None,
            })
        return {'date': date, 'time': to_hhmm(at_min), 'tables': result}

    @_locked
    def list_bookings(self, query):
        date = v.parse_date(query.get('date')) if query.get('date') else self.clock()[0]
        rows = [staff_view(r) for r in self._day_rows(date)]
        status = (query.get('status') or '').strip()
        if status:
            rows = [r for r in rows if r['status'] == status]
        search = (query.get('q') or '').strip().lower()
        if search:
            rows = [r for r in rows if search in r['guestName'].lower() or search in r['code'].lower()
                    or search in (r['phone'] or '') or search == r['table'].lower()]
        return {'date': date, 'bookings': rows}

    @_locked
    def create_phone_booking(self, body):
        return staff_view(self._book(body, source='phone', slots_only=False))

    @_locked
    def update_booking(self, booking_id, body):
        row = self._row(booking_id)
        if not row:
            raise ApiError(404, 'Booking not found.')
        return staff_view(self._move(row, body, slots_only=False, guest=False))

    @_locked
    def seat_walk_in(self, body):
        party_size = v.parse_party_size(body.get('partySize'))
        name = v.parse_name(body.get('name'), required=False) or 'Walk-in'
        today, now_min = self.clock()
        with transaction(self.conn):
            _, tables, bookings = self.load_day(today)
            self._check_party_fits(tables, party_size)
            ready = [t for t in tables if t['service_status'] == 'available']  # not while being cleaned
            table = pick_table(ready, bookings, start_min=now_min, party_size=party_size)
            if not table:
                raise ApiError(409, f'No free table for {party_size} right now.',
                               alternatives=nearest_open_times(bookable(tables), bookings, start_min=now_min,
                                                               party_size=party_size, earliest_min=now_min))
            row = self._insert(name=name, phone=None, party_size=party_size, date=today, start_min=now_min,
                               table_id=table['id'], source='walk_in', status='seated')
        return staff_view(row)

    @_locked
    def set_status(self, booking_id, status):
        if status not in STATUS_LABELS:
            raise ApiError(400, 'Status must be one of: seated, done, cancelled, no_show.')
        with transaction(self.conn):
            row = self._row(booking_id)
            if not row:
                raise ApiError(404, 'Booking not found.')
            if status not in NEXT_STATUSES.get(row['status'], ()):
                raise ApiError(409, f"A {STATUS_LABELS[row['status']].lower()} booking can't be changed to "
                                    f"{STATUS_LABELS[status].lower()}.")
            if status == 'seated':
                today, _ = self.clock()
                if row['date'] != today:
                    raise ApiError(409, "Only today's bookings can be seated.")
                occupant = self.conn.execute(
                    "SELECT guest_name FROM bookings WHERE table_id = ? AND date = ? AND status = 'seated' AND id != ?",
                    (row['table_id'], today, row['id'])).fetchone()
                if occupant:
                    raise ApiError(409, f"{row['table_label']} is still occupied by {occupant['guest_name']}. "
                                        'Mark them Done first.')
            stamp_column = {'seated': 'seated_at', 'done': 'done_at'}.get(status)
            if stamp_column:
                self.conn.execute(f'UPDATE bookings SET status = ?, {stamp_column} = ? WHERE id = ?',
                                  (status, self.stamp(), row['id']))
            else:
                self.conn.execute('UPDATE bookings SET status = ? WHERE id = ?', (status, row['id']))
        return staff_view(self._row(booking_id))
