"""Phase 2: a fresh clone works with just `python -m backend.server`."""
from backend.server import prepare_db


def test_first_start_loads_demo_data_and_later_starts_keep_existing_data(tmp_path):
    path = str(tmp_path / 'restaurant.db')
    conn, seeded = prepare_db(path)
    assert seeded['bookings'] == 9
    total = conn.execute('SELECT COUNT(*) FROM bookings').fetchone()[0]
    conn.execute("UPDATE bookings SET status = 'cancelled'")
    conn.close()

    conn, seeded = prepare_db(path)
    assert seeded is None, 'existing data is not overwritten'
    assert conn.execute("SELECT COUNT(*) FROM bookings WHERE status = 'cancelled'").fetchone()[0] == total
    conn.close()
