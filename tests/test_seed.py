"""Phase 1: database schema and synthetic seed data."""
import sqlite3

import pytest

from backend.db.connection import open_db
from backend.db.seed import SAMPLE_BOOKINGS, TABLES, seed_db
from backend.services.availability import nearest_open_times, pick_table

DATE = '2026-12-11'


def test_open_db_creates_the_restaurant_tables_and_bookings_tables():
    conn = open_db(':memory:')
    names = [r['name'] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")]
    assert names == ['app_settings', 'automation_log', 'bill_items', 'bills', 'bookings', 'menu_items',
                     'restaurant_tables', 'vlm_observations']


def test_seed_loads_14_tables_on_two_floors_with_one_8_seat_and_two_6_seat_tables(db):
    rows = db.execute('SELECT capacity, COUNT(*) AS n FROM restaurant_tables GROUP BY capacity ORDER BY capacity')
    assert [(r['capacity'], r['n']) for r in rows] == [(2, 5), (4, 6), (6, 2), (8, 1)]


def test_seeded_bookings_are_on_the_date_fit_their_table_and_never_double_book(db):
    rows = db.execute('SELECT b.*, t.capacity FROM bookings b JOIN restaurant_tables t ON t.id = b.table_id '
                      'WHERE b.date = ?', (DATE,)).fetchall()
    assert len(rows) == len(SAMPLE_BOOKINGS)
    for b in rows:
        assert b['date'] == DATE
        assert b['party_size'] <= b['capacity'], f"{b['code']} fits its table"
        assert b['end_min'] - b['start_min'] == 90, f"{b['code']} holds 90 minutes"
    active = [b for b in rows if b['status'] in ('booked', 'seated')]
    for a in active:
        for b in active:
            if a['id'] < b['id'] and a['table_id'] == b['table_id']:
                assert a['end_min'] <= b['start_min'] or b['end_min'] <= a['start_min'], f"{a['code']} and {b['code']} overlap"


def test_seeding_again_replaces_the_demo_data_instead_of_duplicating_it(db):
    before = db.execute('SELECT COUNT(*) FROM bookings').fetchone()[0]
    seed_db(db, DATE)
    assert db.execute('SELECT COUNT(*) FROM bookings').fetchone()[0] == before
    assert db.execute('SELECT COUNT(*) FROM bookings WHERE date = ?', (DATE,)).fetchone()[0] == len(SAMPLE_BOOKINGS)
    assert db.execute('SELECT COUNT(*) FROM restaurant_tables').fetchone()[0] == len(TABLES)


def test_the_database_refuses_a_booking_on_a_table_that_does_not_exist(db):
    with pytest.raises(sqlite3.IntegrityError, match='FOREIGN KEY'):
        db.execute(
            "INSERT INTO bookings (code, guest_name, party_size, date, start_min, end_min, table_id, source) "
            "VALUES ('RSV-TEST', 'Test Guest', 2, ?, 1140, 1230, 999, 'online')", (DATE,))


def test_the_database_refuses_an_unknown_booking_status(db):
    with pytest.raises(sqlite3.IntegrityError, match='CHECK'):
        db.execute("UPDATE bookings SET status = 'eaten' WHERE code = 'RSV-DEMO'")


def test_demo_scenario_party_of_6_at_19_gets_the_last_fitting_table_and_the_next_is_refused(db):
    tables = [dict(r) for r in db.execute('SELECT id, label, capacity FROM restaurant_tables')]
    bookings = [dict(r) for r in db.execute(
        'SELECT table_id, start_min, end_min, status FROM bookings WHERE date = ?', (DATE,))]

    first = pick_table(tables, bookings, start_min=1140, party_size=6)
    assert first['label'] == 'T9'
    bookings.append({'table_id': first['id'], 'start_min': 1140, 'end_min': 1230, 'status': 'booked'})

    assert pick_table(tables, bookings, start_min=1140, party_size=6) is None
    assert nearest_open_times(tables, bookings, start_min=1140, party_size=6) == ['17:30', '18:00', '18:30']
