"""Synthetic demo data: made-up guests and 555-01xx phone numbers (a range
reserved for fiction), a made-up menu and 28 days of made-up history so the
analytics and predictions have something to work with. No real people,
client data or company data.

Run with: python -m backend.db.seed   (replaces existing demo data, dated today)
"""
import random
from datetime import date as date_cls, timedelta

from backend import config
from backend.db.connection import open_db, transaction
from backend.lib.timeutil import to_minutes, today_iso

# Ground floor: window row at the front, main hall, big tables at the back.
# First floor: balcony over the entrance (open air) and a quiet lounge.
TABLES = [
    {'id': 1, 'label': 'T1', 'capacity': 2, 'zone': 'Window', 'floor': 0, 'x': -9.5, 'z': 6.0, 'rotation': 0, 'features': 'window,street view'},
    {'id': 2, 'label': 'T2', 'capacity': 2, 'zone': 'Window', 'floor': 0, 'x': -5.5, 'z': 6.0, 'rotation': 0, 'features': 'window,street view'},
    {'id': 3, 'label': 'T3', 'capacity': 2, 'zone': 'Window', 'floor': 0, 'x': 5.5, 'z': 6.0, 'rotation': 0, 'features': 'window,street view'},
    {'id': 4, 'label': 'T4', 'capacity': 4, 'zone': 'Main', 'floor': 0, 'x': -8.0, 'z': 1.5, 'rotation': 0, 'features': ''},
    {'id': 5, 'label': 'T5', 'capacity': 4, 'zone': 'Main', 'floor': 0, 'x': -3.0, 'z': 1.5, 'rotation': 0, 'features': 'central'},
    {'id': 6, 'label': 'T6', 'capacity': 4, 'zone': 'Main', 'floor': 0, 'x': 3.0, 'z': 1.5, 'rotation': 0, 'features': 'central'},
    {'id': 7, 'label': 'T7', 'capacity': 4, 'zone': 'Main', 'floor': 0, 'x': 8.0, 'z': 1.5, 'rotation': 0, 'features': 'near bar'},
    {'id': 8, 'label': 'T8', 'capacity': 6, 'zone': 'Main', 'floor': 0, 'x': -4.5, 'z': -3.8, 'rotation': 0, 'features': 'group'},
    {'id': 9, 'label': 'T9', 'capacity': 6, 'zone': 'Main', 'floor': 0, 'x': 2.5, 'z': -3.8, 'rotation': 0, 'features': 'group,near bar'},
    {'id': 10, 'label': 'T10', 'capacity': 8, 'zone': 'Balcony', 'floor': 1, 'x': 0.0, 'z': 5.6, 'rotation': 0, 'features': 'outdoor,street view,group'},
    {'id': 11, 'label': 'T11', 'capacity': 2, 'zone': 'Balcony', 'floor': 1, 'x': -8.5, 'z': 5.6, 'rotation': 0, 'features': 'outdoor,street view,romantic'},
    {'id': 12, 'label': 'T12', 'capacity': 4, 'zone': 'Balcony', 'floor': 1, 'x': 7.5, 'z': 5.6, 'rotation': 0, 'features': 'outdoor,street view'},
    {'id': 13, 'label': 'T13', 'capacity': 4, 'zone': 'Lounge', 'floor': 1, 'x': 5.0, 'z': -3.5, 'rotation': 0, 'features': 'quiet,sofa'},
    {'id': 14, 'label': 'T14', 'capacity': 2, 'zone': 'Lounge', 'floor': 1, 'x': -2.5, 'z': -4.5, 'rotation': 0, 'features': 'quiet', 'service_status': 'out_of_service'},
]

# Evening bookings for the demo day. T9 is deliberately left as the only
# 6-seat table free at 19:00 so the "last table" edge case can be shown live.
SAMPLE_BOOKINGS = [
    {'code': 'RSV-DEMO', 'name': 'Jordan Ellis', 'phone': '555-0101', 'party_size': 2, 'time': '18:00', 'table': 'T1', 'source': 'online'},
    {'code': 'RSV-K7P3', 'name': 'Priya Raman', 'phone': '555-0102', 'party_size': 4, 'time': '18:30', 'table': 'T4', 'source': 'phone'},
    {'code': 'RSV-M4Q8', 'name': 'Sam Okafor', 'phone': '555-0103', 'party_size': 2, 'time': '19:00', 'table': 'T2', 'source': 'online'},
    {'code': 'RSV-W2X9', 'name': 'Lena Fischer', 'phone': '555-0104', 'party_size': 6, 'time': '19:00', 'table': 'T8', 'source': 'online'},
    {'code': 'RSV-H6N5', 'name': 'Marco Silva', 'phone': '555-0105', 'party_size': 4, 'time': '19:00', 'table': 'T5', 'source': 'phone'},
    {'code': 'RSV-B3T7', 'name': 'Hana Sato', 'phone': '555-0106', 'party_size': 3, 'time': '19:30', 'table': 'T6', 'source': 'online'},
    {'code': 'RSV-Z9L6', 'name': 'Ava Murphy', 'phone': '555-0110', 'party_size': 2, 'time': '19:30', 'table': 'T3', 'source': 'online', 'status': 'cancelled'},
    {'code': 'RSV-R8C2', 'name': 'Diego Alvarez', 'phone': '555-0107', 'party_size': 8, 'time': '20:00', 'table': 'T10', 'source': 'phone'},
    {'code': 'RSV-F5V4', 'name': 'Grace Kim', 'phone': '555-0108', 'party_size': 2, 'time': '20:30', 'table': 'T1', 'source': 'online'},
]

MENU = [
    ('Tomato bruschetta', 'Starters', 8.00, 2.40), ('Crispy calamari', 'Starters', 11.00, 3.60),
    ('Burrata salad', 'Starters', 12.00, 4.20), ('Margherita pizza', 'Mains', 15.00, 4.00),
    ('Wild mushroom pasta', 'Mains', 18.00, 5.00), ('Truffle risotto', 'Mains', 21.00, 6.50),
    ('Grilled salmon', 'Mains', 26.00, 9.80), ('Steak frites', 'Mains', 29.00, 11.50),
    ('Tiramisu', 'Desserts', 9.00, 2.50), ('Lemon tart', 'Desserts', 8.00, 2.20),
    ('House red (glass)', 'Drinks', 10.00, 3.00), ('Craft lemonade', 'Drinks', 5.00, 1.00),
    ('Sparkling water', 'Drinks', 4.00, 0.80), ('Espresso', 'Drinks', 3.50, 0.60),
]

FIRST_NAMES = ['Alex', 'Bea', 'Caleb', 'Dana', 'Eli', 'Farah', 'Gus', 'Ines', 'Jules', 'Kai', 'Lior', 'Mina',
               'Noor', 'Omar', 'Pia', 'Quinn', 'Rosa', 'Theo', 'Uma', 'Vik', 'Wren', 'Yara', 'Zane']
LAST_NAMES = ['Abbott', 'Brook', 'Castillo', 'Dunn', 'Ekwueme', 'Ford', 'Grant', 'Hale', 'Ito', 'Jansen',
              'Kowal', 'Lund', 'Moreau', 'Nakamura', 'Ortega', 'Patel', 'Reyes', 'Stone', 'Tran', 'Vale']
CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
HISTORY_DAYS = 28
FUTURE_DAYS = 6


def _busy_chance(day):
    """How likely a table turn is filled: Fri/Sat busiest, Mon-Wed quietest."""
    return {4: 0.78, 5: 0.82, 6: 0.62, 3: 0.55}.get(day.weekday(), 0.45)


def _stamp(day, minutes):
    return f'{day.isoformat()} {minutes // 60:02d}:{minutes % 60:02d}'


def _history(rng, today, table_rows, menu_rows, codes):
    """Past seatings with bills, plus a few future bookings. Never overlaps on a table."""
    bookings, bills = [], []
    first, last = to_minutes(config.FIRST_SEATING), to_minutes(config.LAST_SEATING)
    days = [today - timedelta(days=d) for d in range(HISTORY_DAYS, 0, -1)]
    days += [today + timedelta(days=d) for d in range(1, FUTURE_DAYS + 1)]
    for day in days:
        future = day > today
        for t in table_rows:
            if future and t['service_status'] == 'out_of_service':
                continue
            start = first + rng.choice((0, 30, 60))
            while start <= last:
                chance = _busy_chance(day) * (0.35 if future else 1)
                if rng.random() < chance:
                    low = max(1, t['capacity'] - 2) if t['capacity'] > 2 else 1
                    party = rng.randint(low, t['capacity'])
                    if future:
                        status = 'booked'
                    else:
                        roll = rng.random()
                        status = 'no_show' if roll < 0.06 else 'cancelled' if roll < 0.14 else 'done'
                    source = rng.choices(('online', 'phone', 'walk_in'), (55, 30, 15))[0]
                    if future and source == 'walk_in':
                        source = 'online'
                    code = None
                    while not code or code in codes:
                        code = 'RSV-' + ''.join(rng.choice(CODE_CHARS) for _ in range(4))
                    codes.add(code)
                    seated = done = None
                    if status == 'done':
                        seated_min = start + rng.randint(-5, 10)
                        seated, done = _stamp(day, seated_min), _stamp(day, seated_min + rng.randint(65, 105))
                    bookings.append((code, f'{rng.choice(FIRST_NAMES)} {rng.choice(LAST_NAMES)}',
                                     f'555-01{rng.randint(10, 99)}', party, day.isoformat(), start,
                                     start + config.HOLD_MINUTES, t['id'], source, status, seated, done))
                    if status == 'done':
                        bills.append((code, done, _order(rng, party, menu_rows)))
                    start += config.HOLD_MINUTES + rng.choice((0, 0, 30))
                else:
                    start += config.SLOT_STEP_MINUTES * rng.choice((1, 2))
    return bookings, bills


def _order(rng, party, menu_rows):
    by_cat = {}
    for m in menu_rows:
        by_cat.setdefault(m['category'], []).append(m)
    lines = {}
    for _ in range(party):
        picks = [rng.choice(by_cat['Mains'])]
        if rng.random() < 0.6:
            picks.append(rng.choice(by_cat['Starters']))
        if rng.random() < 0.4:
            picks.append(rng.choice(by_cat['Desserts']))
        picks += [rng.choice(by_cat['Drinks']) for _ in range(rng.randint(1, 2))]
        for m in picks:
            lines[m['id']] = lines.get(m['id'], 0) + 1
    by_id = {m['id']: m for m in menu_rows}
    return [(by_id[i], qty) for i, qty in lines.items()]


def _insert_tables(conn, tables):
    conn.executemany(
        'INSERT INTO restaurant_tables (id, label, capacity, zone, floor, x, z, rotation, features, service_status) '
        'VALUES (:id, :label, :capacity, :zone, :floor, :x, :z, :rotation, :features, :service_status)',
        [{'service_status': 'available', **t} for t in tables])


def _insert_menu(conn):
    conn.executemany('INSERT INTO menu_items (name, category, price, cost) VALUES (?, ?, ?, ?)', MENU)


def _insert_history(conn, today_text, seed=42):
    today = date_cls.fromisoformat(today_text)
    rng = random.Random(seed)
    tables = [dict(r) for r in conn.execute('SELECT id, capacity, service_status FROM restaurant_tables ORDER BY id')]
    menu = [dict(r) for r in conn.execute('SELECT id, name, category, price, cost FROM menu_items ORDER BY id')]
    codes = {r[0] for r in conn.execute('SELECT code FROM bookings')}
    bookings, bills = _history(rng, today, tables, menu, codes)
    conn.executemany(
        'INSERT INTO bookings (code, guest_name, phone, party_size, date, start_min, end_min, table_id, source, status, '
        'seated_at, done_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', bookings)
    booking_id = {r['code']: r['id'] for r in conn.execute('SELECT id, code FROM bookings')}
    for code, done_at, lines in bills:
        bill_id = conn.execute("INSERT INTO bills (booking_id, status, opened_at, paid_at, method) VALUES (?, 'paid', ?, ?, ?)",
                               (booking_id[code], done_at, done_at, rng.choice(('card', 'card', 'card', 'cash', 'upi')))).lastrowid
        conn.executemany('INSERT INTO bill_items (bill_id, menu_item_id, name, qty, unit_price, unit_cost) VALUES (?, ?, ?, ?, ?, ?)',
                         [(bill_id, m['id'], m['name'], qty, m['price'], m['cost']) for m, qty in lines])
    return len(bookings)


def _insert_samples(conn, date):
    table_id = {t['label']: t['id'] for t in TABLES}
    for b in SAMPLE_BOOKINGS:
        start = to_minutes(b['time'])
        conn.execute(
            'INSERT INTO bookings (code, guest_name, phone, party_size, date, start_min, end_min, table_id, source, status) '
            'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            (b['code'], b['name'], b['phone'], b['party_size'], date, start, start + config.HOLD_MINUTES,
             table_id[b['table']], b['source'], b.get('status', 'booked')))


def seed_db(conn, date=None):
    """Replaces all demo data: tables, menu, today's bookings (dated `date`),
    28 days of history and a few future bookings."""
    date = date or today_iso()
    with transaction(conn):
        for table in ('bill_items', 'bills', 'vlm_observations', 'automation_log', 'app_settings',
                      'bookings', 'menu_items', 'restaurant_tables'):
            conn.execute(f'DELETE FROM {table}')
        _insert_tables(conn, TABLES)
        _insert_menu(conn)
        _insert_samples(conn, date)
        history = _insert_history(conn, date)
    return {'date': date, 'tables': len(TABLES), 'bookings': len(SAMPLE_BOOKINGS), 'history': history}


def upgrade_demo_data(conn, date=None):
    """For a database made by an earlier version: place known tables on the 3D
    plan, add the new tables, the menu and the history. Keeps all bookings.
    Returns True if anything changed."""
    date = date or today_iso()
    changed = False
    with transaction(conn):
        existing = {r['label']: dict(r) for r in conn.execute('SELECT * FROM restaurant_tables')}
        unplaced = all(t['x'] == 0 and t['z'] == 0 for t in existing.values())
        if unplaced:
            for t in TABLES:
                if t['label'] in existing:
                    conn.execute('UPDATE restaurant_tables SET zone = ?, floor = ?, x = ?, z = ?, rotation = ?, features = ? '
                                 'WHERE label = ?', (t['zone'], t['floor'], t['x'], t['z'], t['rotation'], t['features'], t['label']))
            free_ids = {r[0] for r in conn.execute('SELECT id FROM restaurant_tables')}
            missing = [{**t, 'id': None if t['id'] in free_ids else t['id']} for t in TABLES if t['label'] not in existing]
            _insert_tables(conn, missing)
            changed = True
        if conn.execute('SELECT COUNT(*) FROM menu_items').fetchone()[0] == 0:
            _insert_menu(conn)
            changed = True
        if conn.execute('SELECT COUNT(*) FROM bills').fetchone()[0] == 0:
            _insert_history(conn, date)
            changed = True
    return changed


if __name__ == '__main__':
    result = seed_db(open_db())
    print(f"Seeded {result['tables']} tables, {result['bookings']} bookings for {result['date']} "
          f"and {result['history']} past/future bookings into {config.DB_PATH}")
