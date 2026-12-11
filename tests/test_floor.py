"""3D floor plan: floors, table layout, picking a table, rescheduling and
table service status (cleaning / out of service). Clock starts 15:00."""
import sqlite3
from concurrent.futures import ThreadPoolExecutor

from helpers import DATE, board_at, booking_by_code, guest, plan, seat, table_id, table_of

from backend.db.connection import open_db
from backend.server import prepare_db

OLD_SCHEMA = """
CREATE TABLE restaurant_tables (id INTEGER PRIMARY KEY, label TEXT NOT NULL UNIQUE,
  capacity INTEGER NOT NULL CHECK (capacity > 0), zone TEXT NOT NULL DEFAULT 'Main');
CREATE TABLE bookings (id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, guest_name TEXT NOT NULL, phone TEXT,
  party_size INTEGER NOT NULL, date TEXT NOT NULL, start_min INTEGER NOT NULL, end_min INTEGER NOT NULL,
  table_id INTEGER NOT NULL REFERENCES restaurant_tables(id), source TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'booked',
  running_late INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')));
INSERT INTO restaurant_tables (id, label, capacity, zone) VALUES (1, 'T1', 2, 'Window'), (10, 'T10', 8, 'Patio');
INSERT INTO bookings (code, guest_name, phone, party_size, date, start_min, end_min, table_id, source)
  VALUES ('RSV-OLD1', 'Old Guest', '555-0111', 2, '2026-12-11', 1140, 1230, 1, 'online');
"""


def make_old_db(path):
    conn = sqlite3.connect(path)
    conn.executescript(OLD_SCHEMA)
    conn.commit()
    conn.close()


# ---------- Layout and upgrade ----------

def test_seed_puts_tables_on_two_floors_with_window_main_balcony_and_lounge_zones(db):
    rows = db.execute('SELECT label, floor, zone, x, z FROM restaurant_tables').fetchall()
    assert {r['floor'] for r in rows} == {0, 1}
    assert {'Window', 'Main', 'Balcony', 'Lounge'} <= {r['zone'] for r in rows}
    spots = [(r['floor'], round(r['x'], 1), round(r['z'], 1)) for r in rows]
    assert len(set(spots)) == len(spots), 'no two tables share a spot'


def test_open_db_upgrades_an_old_database_without_losing_bookings(tmp_path):
    path = str(tmp_path / 'old.db')
    make_old_db(path)
    conn = open_db(path)
    columns = {r['name'] for r in conn.execute('PRAGMA table_info(restaurant_tables)')}
    assert {'floor', 'x', 'z', 'rotation', 'features', 'service_status'} <= columns
    assert {'seated_at', 'done_at', 'notes', 'chosen_table'} <= {r['name'] for r in conn.execute('PRAGMA table_info(bookings)')}
    assert conn.execute("SELECT guest_name FROM bookings WHERE code = 'RSV-OLD1'").fetchone()[0] == 'Old Guest'


def test_first_start_on_an_old_demo_database_adds_the_3d_layout_menu_and_history(tmp_path):
    path = str(tmp_path / 'old.db')
    make_old_db(path)
    conn, _ = prepare_db(path)
    t10 = conn.execute("SELECT floor, zone, x, z FROM restaurant_tables WHERE label = 'T10'").fetchone()
    assert (t10['floor'], t10['zone']) == (1, 'Balcony')
    assert conn.execute("SELECT COUNT(*) FROM restaurant_tables WHERE floor = 1").fetchone()[0] >= 4
    assert conn.execute('SELECT COUNT(*) FROM menu_items').fetchone()[0] > 0
    assert conn.execute("SELECT COUNT(*) FROM bills WHERE status = 'paid'").fetchone()[0] > 0
    assert conn.execute("SELECT COUNT(*) FROM bookings WHERE code = 'RSV-OLD1'").fetchone()[0] == 1


# ---------- Guest 3D floor plan ----------

def test_floorplan_shows_floors_and_colours_each_table_for_the_chosen_time_and_party(client):
    p = plan(client, '19:00', 4)
    assert [f['name'] for f in p['floors']] == ['Ground floor', 'First floor']
    assert table_of(p, 'T7')['status'] == 'available'
    assert table_of(p, 'T5')['status'] == 'reserved'      # Marco Silva, 19:00
    assert table_of(p, 'T2')['status'] == 'reserved'      # Sam Okafor, 19:00
    assert table_of(p, 'T3')['status'] == 'unavailable'   # seats 2, party of 4
    assert table_of(p, 'T14')['status'] == 'unavailable'  # out of service
    assert table_of(p, 'T10')['status'] == 'reserved'     # Diego Alvarez at 20:00 overlaps the 90 minutes
    assert table_of(plan(client, '17:00', 2), 'T10')['status'] == 'unavailable', '8 seats are kept for bigger groups'
    t7 = table_of(p, 'T7')
    assert {'x', 'z', 'floor', 'capacity', 'zone', 'features', 'reason', 'openTimes'} <= set(t7)
    assert '19:00' in t7['openTimes']
    assert 'step-free' in t7['features']


def test_floorplan_shows_a_seated_table_as_occupied(client, clock):
    seat(client, clock, 'RSV-DEMO', '18:00')
    assert table_of(plan(client, '18:00', 2), 'T1')['status'] == 'occupied'


def test_floorplan_never_shows_other_guests_names_or_phones(client):
    text = client.get(f'/api/guest/floorplan?date={DATE}&time=19:00&partySize=6').get_data(as_text=True)
    for leak in ('Lena', 'Fischer', '555-', 'RSV-'):
        assert leak not in text


def test_guest_can_reserve_the_table_they_picked_in_3d_and_staff_see_it(client):
    res = client.post('/api/guest/bookings', json=guest(tableId=13))
    assert res.status_code == 201
    assert res.get_json()['tableLabel'] == 'T13', 'the guest chose it, so they may see it'
    row = booking_by_code(client, res.get_json()['code'])
    assert (row['table'], row['source']) == ('T13', 'online')
    assert table_of(plan(client, '19:00', 4), 'T13')['status'] == 'reserved'
    assert table_of(board_at(client, '19:00'), 'T13')['state'] == 'reserved'


def test_a_picked_table_that_is_taken_too_small_too_big_or_out_of_service_is_refused(client):
    taken = client.post('/api/guest/bookings', json=guest(tableId=5))
    assert taken.status_code == 409 and 'T5 is taken at 19:00' in taken.get_json()['error']
    assert taken.get_json()['alternatives'], 'other times for that table are offered'
    assert 'seats only 2' in client.post('/api/guest/bookings', json=guest(tableId=1)).get_json()['error']
    assert client.post('/api/guest/bookings', json=guest(partySize=2, tableId=10)).status_code == 409
    oos = client.post('/api/guest/bookings', json=guest(partySize=2, tableId=14))
    assert oos.status_code == 409 and 'not available' in oos.get_json()['error']


def test_two_guests_picking_the_same_table_at_the_same_time_cannot_both_get_it(app):
    def book(name):
        return app.test_client().post('/api/guest/bookings', json=guest(name=name, tableId=13))

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(book, ['Guest A', 'Guest B']))
    assert sorted(r.status_code for r in results) == [201, 409]


# ---------- Rescheduling ----------

def test_guest_can_reschedule_and_the_old_slot_frees(client):
    res = client.post('/api/guest/bookings/RSV-W2X9/reschedule',
                      json={'phone4': '0104', 'date': DATE, 'time': '20:30'})
    assert res.status_code == 200, res.get_json()
    assert (res.get_json()['time'], res.get_json()['status']) == ('20:30', 'booked')
    assert booking_by_code(client, 'RSV-W2X9')['time'] == '20:30'
    assert table_of(board_at(client, '19:00'), 'T8')['state'] == 'free'


def test_reschedule_is_refused_when_nothing_fits_and_the_booking_stays_as_it_was(client):
    assert client.post('/api/guest/bookings', json=guest(partySize=6)).status_code == 201  # takes T9 at 19:00
    res = client.post('/api/guest/bookings/RSV-K7P3/reschedule',
                      json={'phone4': '0102', 'date': DATE, 'time': '19:00', 'partySize': 6})
    assert res.status_code == 409
    assert res.get_json()['alternatives']
    priya = booking_by_code(client, 'RSV-K7P3')
    assert (priya['time'], priya['partySize'], priya['table']) == ('18:30', 4, 'T4')


def test_reschedule_needs_the_right_phone_and_an_upcoming_booking(client):
    body = {'phone4': '9999', 'date': DATE, 'time': '20:00'}
    assert client.post('/api/guest/bookings/RSV-W2X9/reschedule', json=body).status_code == 404
    cancelled = client.post('/api/guest/bookings/RSV-Z9L6/reschedule', json={**body, 'phone4': '0110'})
    assert cancelled.status_code == 409


def test_staff_can_edit_a_bookings_time_party_and_table(client):
    priya = booking_by_code(client, 'RSV-K7P3')
    res = client.post(f"/api/admin/bookings/{priya['id']}", json={'time': '17:15', 'partySize': 3, 'tableId': 13})
    assert res.status_code == 200, res.get_json()
    assert (res.get_json()['time'], res.get_json()['partySize'], res.get_json()['table']) == ('17:15', 3, 'T13')


# ---------- Table service status ----------

def test_out_of_service_table_is_skipped_until_it_is_back_in_service(client):
    assert client.post('/api/admin/tables/7/service', json={'status': 'out_of_service'}).status_code == 200
    code = client.post('/api/guest/bookings', json=guest()).get_json()['code']
    assert booking_by_code(client, code)['table'] == 'T12', 'T7 is skipped; the next 4-seat table is used'
    assert table_of(plan(client, '19:00', 4), 'T7')['status'] == 'unavailable'

    assert client.post('/api/admin/tables/7/service', json={'status': 'available'}).status_code == 200
    assert table_of(plan(client, '19:00', 4), 'T7')['status'] == 'available'


def test_walk_ins_skip_a_table_that_is_being_cleaned(client, clock):
    clock.set('18:00')
    client.post('/api/admin/tables/3/service', json={'status': 'cleaning'})
    walk_in = client.post('/api/staff/walk-ins', json={'partySize': 2}).get_json()
    assert walk_in['table'] == 'T11', 'T3 is being cleaned, so the balcony 2-seat table is used'


def test_staff_board_reports_each_tables_service_status(client):
    board = board_at(client, '19:00')
    assert table_of(board, 'T14')['service'] == 'out_of_service'
    assert table_of(board, 'T7')['service'] == 'available'
    assert table_of(board, 'T7')['floor'] == 0


def test_service_status_must_be_a_known_value(client):
    assert client.post('/api/admin/tables/7/service', json={'status': 'broken'}).status_code == 400


# ---------- Floor management ----------

def test_admin_can_add_and_edit_a_table_and_it_appears_in_the_3d_plan(client):
    res = client.post('/api/admin/tables', json={'label': 'T15', 'capacity': 2, 'floor': 1, 'zone': 'Balcony',
                                                 'x': -4.5, 'z': 6.4, 'features': 'outdoor, street view'})
    assert res.status_code == 201, res.get_json()
    new_id = res.get_json()['id']
    res = client.post(f'/api/admin/tables/{new_id}', json={'capacity': 4, 'x': -4.0})
    assert res.status_code == 200
    t15 = table_of(plan(client, '19:00', 4), 'T15')
    assert (t15['capacity'], t15['x'], t15['floor'], t15['status']) == (4, -4.0, 1, 'available')
    assert 'outdoor' in t15['features']


def test_table_changes_are_checked(client):
    assert client.post('/api/admin/tables', json={'label': 'T1', 'capacity': 2}).status_code == 409
    assert client.post('/api/admin/tables', json={'label': 'T20', 'capacity': 0}).status_code == 400
    assert client.post('/api/admin/tables', json={'label': 'T20', 'capacity': 2, 'floor': 7}).status_code == 400
    shrink = client.post(f"/api/admin/tables/{table_id(client, 'T10')}", json={'capacity': 4})
    assert shrink.status_code == 409, 'an upcoming party of 8 is booked there'
