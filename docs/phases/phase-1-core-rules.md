# Phase 1 — Core rules and data

**Time box:** 5–20 min · **Status:** Done (rebuilt in Python)

## Goal
The booking rules work and are proven by tests before any screen uses them.

## Points
- [x] `db/connection.py`: open SQLite (`sqlite3`), foreign keys on, apply `schema.sql`, `transaction()` helper; `:memory:` for tests
- [x] `db/seed.py`: 10 synthetic tables (3×2, 4×4, 2×6, 1×8 seats) and 9 bookings for today (one cancelled); re-running replaces, never duplicates
- [x] `lib/timeutil.py`: `'19:00'` ↔ 1140 minutes, strict HH:MM check, local-date `today_iso`
- [x] `pick_table`: smallest free table that fits; 90-min hold, end-exclusive; only booked/seated block
- [x] `open_times`: 17:00–21:30 every 30 min, only times with a fitting table; can hide past times today
- [x] `nearest_open_times`: 3 closest open times (ties go earlier), shown in time order
- [x] Walk-in rule: same overlap rule from "now", so a walk-in never takes a table reserved within its 90 min
- [x] Tests written first and watched fail, then made to pass (done in Node, then again for the Python port)

## Decisions made in this phase
- Seed data leaves **T9 as the only 6-seat table free at 19:00**, so the "last table" edge case can be shown live in the demo.
- Seeded booking `RSV-DEMO` (phone ending `0101`) is easy to look up during the demo.
- Walk-ins are not limited to the 17:00–21:30 booking slots; they use the same overlap rule at any time.

## Known gap (carried to Phase 2)
A seated party that stays past 90 minutes counts as gone once its hold ends. For "now" checks (walk-ins and the live board), a seated booking should keep blocking its table until marked Done.

## Done when
All rule tests are green.

## Verification result
- Node version: 22 tests failed first, then `npm test` → 32/32 pass.
- Python port: tests written first; the run failed with `No module named 'backend.app'`. After the port: `python -m pytest -q -W error` → **38 passed**, no warnings (same 32 checks; the bad-time test now runs once per bad input).
  - `test_time.py` (9), `test_availability.py` (11), `test_seed.py` (7), `test_smoke.py` (11)
- `python -m backend.db.seed` run twice → "Seeded 10 tables and 9 bookings for 2026-12-11"; the database holds 9 bookings, not 18.
