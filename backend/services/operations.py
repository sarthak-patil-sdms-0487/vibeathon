"""Predictions and automated operational alerts, computed from the live
bookings plus 28 days of history. No AI needed; the AI layer builds on these."""
from datetime import date as date_cls, timedelta

from backend import config
from backend.lib import validate as v
from backend.lib.errors import ApiError
from backend.lib.timeutil import to_hhmm, to_minutes
from backend.services.analytics import AnalyticsService
from backend.services.availability import largest_capacity, pick_table, slots
from backend.services.billing import money
from backend.services.bookings import bookable

WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
LEVEL_ORDER = {'critical': 0, 'warning': 1, 'info': 2}


def _minutes(stamp):
    """'YYYY-MM-DD HH:MM' -> (date, minutes)"""
    day, hhmm = stamp.split(' ')
    return day, to_minutes(hhmm)


class OperationsService:
    def __init__(self, bookings, analytics: AnalyticsService):
        self.bk, self.conn, self.lock, self.analytics = bookings, bookings.conn, bookings.lock, analytics

    # ---------- waiting time ----------

    def _wait(self, party_size, tables, bookings, now_min):
        """Minutes until a walk-in of this size can sit for a full visit, or None tonight.
        Tables being cleaned count as ready CLEANING_MINUTES from now."""
        last = max(to_minutes(config.LAST_SEATING), now_min)
        for start in range(now_min, last + 1, 5):
            ready = [t for t in tables if t['service_status'] == 'available'
                     or (t['service_status'] == 'cleaning' and start >= now_min + config.CLEANING_MINUTES)]
            if pick_table(ready, bookings, start_min=start, party_size=party_size):
                return start - now_min
        return None

    def wait_time(self, query):
        party_size = v.parse_party_size(query.get('partySize'))
        with self.lock:
            today, now_min = self.bk.clock()
            _, tables, bookings = self.bk.load_day(today)
            biggest = largest_capacity(bookable(tables))
            if party_size > biggest:
                raise ApiError(400, f'Our largest table seats {biggest}. For bigger groups, please call the restaurant.')
            wait = self._wait(party_size, tables, bookings, now_min)
        return {
            'partySize': party_size, 'waitMinutes': wait, 'readyAt': to_hhmm(now_min + wait) if wait is not None else None,
            'message': ('A table is ready now.' if wait == 0 else f'About {wait} min wait (ready around {to_hhmm(now_min + wait)}).'
                        if wait is not None else 'No table for this party size is expected to free up tonight.'),
        }

    # ---------- predictions ----------

    def _history_stats(self, today):
        start = (date_cls.fromisoformat(today) - timedelta(days=28)).isoformat()
        rows = self.conn.execute(
            "SELECT date, source, status, party_size, start_min, seated_at, done_at FROM bookings "
            "WHERE date >= ? AND date < ?", (start, today)).fetchall()
        covers_by_date, durations, by_source, walk_in_slot = {}, [], {}, {}
        for r in rows:
            if r['status'] == 'done':
                covers_by_date[r['date']] = covers_by_date.get(r['date'], 0) + r['party_size']
                if r['seated_at'] and r['done_at']:
                    durations.append(_minutes(r['done_at'])[1] - _minutes(r['seated_at'])[1])
                if r['source'] == 'walk_in':
                    slot = r['start_min'] - r['start_min'] % config.SLOT_STEP_MINUTES
                    walk_in_slot[slot] = walk_in_slot.get(slot, 0) + r['party_size']
            if r['source'] != 'walk_in' and r['status'] in ('done', 'no_show'):
                s = by_source.setdefault(r['source'], [0, 0])
                s[0] += r['status'] == 'no_show'
                s[1] += 1
        by_weekday = {}
        for day, covers in covers_by_date.items():
            by_weekday.setdefault(date_cls.fromisoformat(day).weekday(), []).append(covers)
        days_seen = max(1, len(covers_by_date))
        return {
            'weekday_avg': {wd: sum(c) / len(c) for wd, c in by_weekday.items()},
            'avg_duration': round(sum(durations) / len(durations)) if durations else config.HOLD_MINUTES,
            'no_show_rate': {src: n / total for src, (n, total) in by_source.items() if total},
            'walk_in_per_slot': {slot: covers / days_seen for slot, covers in walk_in_slot.items()},
        }

    def predictions(self):
        with self.lock:
            today, now_min = self.bk.clock()
            stats = self._history_stats(today)
            spend = self.analytics.financials({'days': 28})['totals']['avgSpendPerCover']
            demand = []
            for i in range(7):
                day = date_cls.fromisoformat(today) + timedelta(days=i)
                booked = self.conn.execute(
                    "SELECT COALESCE(SUM(party_size), 0) FROM bookings WHERE date = ? AND status IN ('booked','seated','done')",
                    (day.isoformat(),)).fetchone()[0]
                usual = stats['weekday_avg'].get(day.weekday(), 0)
                forecast = max(booked, round(usual))
                demand.append({
                    'date': day.isoformat(), 'weekday': WEEKDAYS[day.weekday()], 'bookedCovers': booked,
                    'typicalCovers': round(usual), 'forecastCovers': forecast,
                    'expectedRevenue': money(forecast * spend),
                    'level': 'busy' if usual and forecast >= usual * 1.1 else 'quiet' if usual and forecast < usual * 0.7 else 'normal',
                })
            _, tables, bookings = self.bk.load_day(today)
            rows = self.conn.execute(
                "SELECT b.*, t.label AS table_label FROM bookings b JOIN restaurant_tables t ON t.id = b.table_id "
                "WHERE b.date = ? ORDER BY b.start_min", (today,)).fetchall()
            tonight = []
            for slot in slots():
                booked = sum(r['party_size'] for r in rows if r['status'] in ('booked', 'seated', 'done')
                             and slot <= r['start_min'] < slot + config.SLOT_STEP_MINUTES)
                walk_ins = stats['walk_in_per_slot'].get(slot, 0)
                tonight.append({'time': to_hhmm(slot), 'bookedCovers': booked, 'expectedCovers': round(booked + walk_ins)})
            sizes = sorted({t['capacity'] for t in bookable(tables)} | {1, 2})
            waits = []
            for size in range(1, largest_capacity(bookable(tables)) + 1):
                if size in sizes or size % 2 == 0:
                    wait = self._wait(size, tables, bookings, now_min)
                    waits.append({'partySize': size, 'waitMinutes': wait,
                                  'readyAt': to_hhmm(now_min + wait) if wait is not None else None})
            risks = [self._no_show_risk(r, stats, now_min) for r in rows if r['status'] == 'booked']
        return {'date': today, 'avgDiningMinutes': stats['avg_duration'], 'avgSpendPerCover': spend,
                'currency': config.CURRENCY, 'demand': demand, 'tonight': tonight, 'waitTimes': waits,
                'noShowRisk': sorted(risks, key=lambda r: -r['probability'])}

    @staticmethod
    def _no_show_risk(row, stats, now_min):
        base = stats['no_show_rate'].get(row['source'], 0.06)
        p, reasons = base, [f"{row['source'].title()} bookings no-show {base:.0%} of the time"]
        if row['party_size'] >= 6:
            p *= 1.3
            reasons.append('Large party')
        if row['chosen_table']:
            p *= 0.8
            reasons.append('Picked their own table')
        if row['running_late']:
            p *= 0.3
            reasons.append('Told us they are running late')
        elif now_min >= row['start_min'] + config.LATE_GRACE_MINUTES:
            p = max(p, 0.5)
            reasons.append(f"{now_min - row['start_min']} min past booking time")
        p = min(p, 0.95)
        return {'bookingId': row['id'], 'code': row['code'], 'guestName': row['guest_name'], 'time': to_hhmm(row['start_min']),
                'table': row['table_label'], 'partySize': row['party_size'], 'probability': round(p, 3),
                'risk': 'low' if p < 0.08 else 'medium' if p < 0.15 else 'high', 'reasons': reasons}

    # ---------- alerts ----------

    def _latest_scan(self, today, now_min):
        row = self.conn.execute('SELECT scan_id, created_at FROM vlm_observations ORDER BY id DESC LIMIT 1').fetchone()
        if not row:
            return []
        day, minute = _minutes(row['created_at'])
        if day != today or now_min - minute > 15:
            return []
        return self.conn.execute('SELECT o.*, t.label FROM vlm_observations o JOIN restaurant_tables t ON t.id = o.table_id '
                                 'WHERE o.scan_id = ?', (row['scan_id'],)).fetchall()

    def alerts(self):
        with self.lock:
            today, now_min = self.bk.clock()
            rows, tables, bookings = self.bk.load_day(today)
            found = []

            def add(kind, level, title, message, table=None, booking_id=None):
                found.append({'id': f'{kind}:{table or ""}:{booking_id or ""}', 'kind': kind, 'level': level,
                              'title': title, 'message': message, 'table': table, 'bookingId': booking_id})

            for r in rows:
                name, label, start = r['guest_name'], r['table_label'], r['start_min']
                if r['status'] == 'booked':
                    if r['running_late'] and start - 30 <= now_min < r['end_min']:
                        add('running_late', 'info', 'Guest running late',
                            f'{name} ({r["party_size"]}) told us they are running late for {to_hhmm(start)} at {label}. Table held.',
                            label, r['id'])
                    elif start + config.LATE_GRACE_MINUTES <= now_min < r['end_min']:
                        add('overdue', 'warning', 'Guest overdue',
                            f'{name} ({r["party_size"]}) is {now_min - start} min late for {to_hhmm(start)} at {label}. '
                            'Call them or mark a no-show.', label, r['id'])
                    if r['party_size'] >= 6 and 0 <= start - now_min <= 30:
                        add('large_party', 'info', 'Large party arriving soon',
                            f'{name}, party of {r["party_size"]}, arrives at {to_hhmm(start)} ({label}). Set the table now.',
                            label, r['id'])
                elif r['status'] == 'seated' and now_min >= r['end_min']:
                    nxt = next((n for n in rows if n['table_id'] == r['table_id'] and n['status'] == 'booked'
                                and n['start_min'] >= r['start_min'] and n['start_min'] - now_min <= 30), None)
                    if nxt:
                        add('overstay', 'critical', 'Overstay blocks the next booking',
                            f'{label}: {name} has stayed past {to_hhmm(r["end_min"])}; {nxt["guest_name"]} '
                            f'({nxt["party_size"]}) is due at {to_hhmm(nxt["start_min"])}. Move them or prepare another table.',
                            label, r['id'])
                    else:
                        add('long_stay', 'info', 'Long stay',
                            f'{label}: {name} is past their {config.HOLD_MINUTES} minutes. No one is waiting for the table.',
                            label, r['id'])
                elif r['status'] == 'done':
                    bill = self.conn.execute(
                        "SELECT bl.status, COALESCE(SUM(i.qty * i.unit_price), 0) AS subtotal FROM bills bl "
                        "LEFT JOIN bill_items i ON i.bill_id = bl.id WHERE bl.booking_id = ? GROUP BY bl.id",
                        (r['id'],)).fetchone()
                    if bill and bill['status'] == 'open' and bill['subtotal'] > 0:
                        total = bill['subtotal'] * (1 + config.TAX_RATE)
                        add('unpaid_bill', 'warning', 'Bill still open',
                            f'{label}: {name} has left but the bill of {config.CURRENCY}{total:.2f} is not marked paid.',
                            label, r['id'])
            for t in tables:
                if t['service_status'] == 'cleaning':
                    add('cleaning', 'warning', 'Table needs cleaning',
                        f"{t['label']} ({t['zone']}) needs cleaning before the next guests.", t['label'])
                elif t['service_status'] == 'out_of_service':
                    add('out_of_service', 'info', 'Table out of service',
                        f"{t['label']} ({t['zone']}) is out of service and hidden from bookings.", t['label'])
            seated = {b['table_id']: b for b in bookings if b['status'] == 'seated'}
            for o in self._latest_scan(today, now_min):
                if o['occupied'] and o['table_id'] not in seated:
                    add('camera_mismatch', 'warning', 'Camera sees guests at a free table',
                        f"Camera sees {o['people']} people at {o['label']}, but nobody is seated there. Seat the walk-in "
                        'or check the booking.', o['label'])
                elif not o['occupied'] and o['table_id'] in seated:
                    add('camera_mismatch', 'warning', 'Seated table looks empty',
                        f"{o['label']} looks empty on camera, but a party is seated there. Mark them Done?", o['label'])
            usable = bookable(tables)
            upcoming = [m for m in slots() if m >= now_min][:1]
            if upcoming and usable:
                slot = upcoming[0]
                taken = sum(1 for t in usable if not pick_table([t], bookings, start_min=slot, party_size=1))
                if taken / len(usable) >= 0.85:
                    add('busy', 'info', 'Almost full',
                        f'{taken} of {len(usable)} tables are taken at {to_hhmm(slot)}. Offer walk-ins a wait time.')
        return {'time': to_hhmm(now_min), 'alerts': sorted(found, key=lambda a: LEVEL_ORDER[a['level']])}

    # ---------- overview ----------

    def overview(self, ai_status):
        with self.lock:
            today, now_min = self.bk.clock()
            board = self.bk.board({})
            states = [t['state'] for t in board['tables'] if t['service'] != 'out_of_service']
            rows = self.conn.execute("SELECT * FROM bookings WHERE date = ?", (today,)).fetchall()
            revenue = self.conn.execute(
                "SELECT COALESCE(SUM(i.qty * i.unit_price), 0) FROM bills bl JOIN bookings b ON b.id = bl.booking_id "
                "JOIN bill_items i ON i.bill_id = bl.id WHERE bl.status = 'paid' AND b.date = ?", (today,)).fetchone()[0]
            open_bills = self.conn.execute(
                "SELECT COALESCE(SUM(i.qty * i.unit_price), 0) FROM bills bl JOIN bookings b ON b.id = bl.booking_id "
                "JOIN bill_items i ON i.bill_id = bl.id WHERE bl.status = 'open' AND b.date = ?", (today,)).fetchone()[0]
            upcoming = self.conn.execute(
                "SELECT b.*, t.label AS table_label FROM bookings b JOIN restaurant_tables t ON t.id = b.table_id "
                "WHERE b.date = ? AND b.status = 'booked' AND b.end_min > ? ORDER BY b.start_min LIMIT 6",
                (today, now_min)).fetchall()
            alerts = self.alerts()['alerts']
        usable = len(states) or 1
        kpis = {
            'tablesFree': states.count('free'), 'tablesReserved': states.count('reserved'),
            'tablesSeated': states.count('seated'),
            'tablesCleaning': sum(t['service'] == 'cleaning' for t in board['tables']),
            'tablesOutOfService': sum(t['service'] == 'out_of_service' for t in board['tables']),
            'occupancy': round(states.count('seated') / usable, 3),
            'coversToday': sum(r['party_size'] for r in rows if r['status'] in ('booked', 'seated', 'done')),
            'guestsSeatedNow': sum(r['party_size'] for r in rows if r['status'] == 'seated'),
            'bookingsToday': sum(r['status'] != 'cancelled' for r in rows),
            'noShowsToday': sum(r['status'] == 'no_show' for r in rows),
            'revenueToday': money(revenue), 'openBillsToday': money(open_bills * (1 + config.TAX_RATE)),
        }
        return {
            'date': today, 'time': to_hhmm(now_min), 'restaurant': config.RESTAURANT_NAME, 'currency': config.CURRENCY,
            'kpis': kpis, 'alerts': alerts[:8], 'alertCount': len(alerts), 'ai': ai_status,
            'alertLevels': {level: sum(a['level'] == level for a in alerts) for level in ('critical', 'warning', 'info')},
            'upcoming': [{'id': r['id'], 'time': to_hhmm(r['start_min']), 'guestName': r['guest_name'],
                          'partySize': r['party_size'], 'table': r['table_label'], 'runningLate': bool(r['running_late'])}
                         for r in upcoming],
        }
