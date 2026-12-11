"""Entry point. Run with: python -m backend.server

On the very first start the database is empty, so the demo data is loaded
automatically. Later starts keep whatever is in the database.
"""
from backend import config
from backend.app import create_app
from backend.db.connection import open_db
from backend.ai.settings import load_ai_settings
from backend.db.seed import seed_db, upgrade_demo_data


def prepare_db(db_path=None):
    """Open the database; load demo data only if it has no tables yet.
    A database from an earlier version gets the 3D layout, menu and history added.
    Returns (connection, seed result or None)."""
    conn = open_db(db_path)
    if conn.execute('SELECT COUNT(*) FROM restaurant_tables').fetchone()[0] == 0:
        return conn, seed_db(conn)
    upgrade_demo_data(conn)
    return conn, None


def main():
    conn, seeded = prepare_db()
    if seeded:
        print(f"First start: loaded {seeded['tables']} demo tables and {seeded['bookings']} bookings for {seeded['date']}")
    ai = load_ai_settings()
    app = create_app(conn, ai=ai)
    print(f'{config.RESTAURANT_NAME} is running')
    print(f'  Customer site:    http://localhost:{config.PORT}/')
    print(f'  3D walkthrough:   http://localhost:{config.PORT}/explore.html')
    print(f'  Admin dashboard:  http://localhost:{config.PORT}/admin/')
    print(f'  Host board:       http://localhost:{config.PORT}/staff/')
    for name, provider in (('VLM', ai.vlm), ('LLM', ai.llm)):
        print(f"  {name}: {'live (' + provider.model + ')' if provider.configured else 'simulation mode (not configured in .env)'}")
    app.run(host='127.0.0.1', port=config.PORT, threaded=True)


if __name__ == '__main__':
    main()
