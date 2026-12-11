"""Opens the SQLite database (Python's built-in sqlite3), applies schema.sql
and upgrades databases made by earlier versions of the app.
Tests pass ':memory:' so every run starts clean."""
import sqlite3
from contextlib import contextmanager
from pathlib import Path

from backend import config

SCHEMA = (Path(__file__).parent / 'schema.sql').read_text()

# Columns added after the first release: (table, column, definition).
ADDED_COLUMNS = [
    ('restaurant_tables', 'floor', 'INTEGER NOT NULL DEFAULT 0'),
    ('restaurant_tables', 'x', 'REAL NOT NULL DEFAULT 0'),
    ('restaurant_tables', 'z', 'REAL NOT NULL DEFAULT 0'),
    ('restaurant_tables', 'rotation', 'REAL NOT NULL DEFAULT 0'),
    ('restaurant_tables', 'features', "TEXT NOT NULL DEFAULT ''"),
    ('restaurant_tables', 'service_status', "TEXT NOT NULL DEFAULT 'available'"),
    ('restaurant_tables', 'observed_people', 'INTEGER'),
    ('restaurant_tables', 'observed_at', 'TEXT'),
    ('bookings', 'chosen_table', 'INTEGER NOT NULL DEFAULT 0'),
    ('bookings', 'notes', "TEXT NOT NULL DEFAULT ''"),
    ('bookings', 'seated_at', 'TEXT'),
    ('bookings', 'done_at', 'TEXT'),
]


def migrate(conn):
    """Add any missing columns to an older database. Safe to run every start."""
    for table, column, definition in ADDED_COLUMNS:
        existing = {r[1] for r in conn.execute(f'PRAGMA table_info({table})')}
        if existing and column not in existing:  # empty: the table is new, schema.sql creates it
            conn.execute(f'ALTER TABLE {table} ADD COLUMN {column} {definition}')


def open_db(db_path=None):
    db_path = db_path or config.DB_PATH
    if db_path != ':memory:':
        Path(db_path).parent.mkdir(parents=True, exist_ok=True)
    # isolation_level=None: we open transactions ourselves with transaction().
    conn = sqlite3.connect(db_path, isolation_level=None, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute('PRAGMA foreign_keys = ON')
    migrate(conn)  # old tables first, so the schema's indexes find their columns
    conn.executescript(SCHEMA)
    return conn


@contextmanager
def transaction(conn):
    """All-or-nothing block: commits on success, rolls back on any error."""
    conn.execute('BEGIN IMMEDIATE')
    try:
        yield conn
    except BaseException:
        conn.execute('ROLLBACK')
        raise
    conn.execute('COMMIT')
