"""Shared test fixtures: a fresh in-memory database with the demo data,
and a clock the test controls (starts at 15:00 on the demo day)."""
from datetime import datetime

import pytest

from backend.ai.settings import AISettings
from backend.app import create_app
from backend.db.connection import open_db
from backend.db.seed import seed_db

DEMO_DATE = '2026-12-11'


def at(hhmm):
    """A time on the demo day, e.g. at('19:00')."""
    hour, minute = map(int, hhmm.split(':'))
    return datetime(2026, 12, 11, hour, minute)


class Clock:
    def __init__(self):
        self.now = at('15:00')

    def set(self, hhmm):
        self.now = at(hhmm)

    def __call__(self):
        return self.now


_template = None


@pytest.fixture
def db():
    """A copy of the seeded demo database (seeded once, copied per test)."""
    global _template
    if _template is None:
        _template = open_db(':memory:')
        seed_db(_template, DEMO_DATE)
    conn = open_db(':memory:')
    _template.backup(conn)
    yield conn
    conn.close()


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def app(db, clock):
    # Explicit empty AI settings: tests never call a real provider, whatever .env holds.
    return create_app(db, now=clock, ai=AISettings())


@pytest.fixture
def client(app):
    return app.test_client()
