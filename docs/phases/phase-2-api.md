# Phase 2 — Shared API

**Time box:** 20–35 min · **Status:** Done

## Goal
One backend (Flask blueprints) that both the guest site and the staff board use.

## Points
- [x] Guest: open times, create booking (returns code), look up by code + last 4 phone digits, cancel
- [x] Staff: board for a date/time, day's bookings, phone booking (optional table choice), walk-in, status change
- [x] Check-and-save in one transaction plus a lock, so two requests at once can't double-book
- [x] A seated party keeps blocking its table until Done, even if it arrived early or stays past 90 min (gap from Phase 1)
- [x] Input checks with clear error messages (date, time, party size, name, phone, status)
- [x] Guest replies never include other guests' names, phone numbers or the table layout
- [x] Server opens the database on start and loads demo data if it is empty, so a fresh clone works with `python -m backend.server`
- [x] API tests for all 3 acceptance checks, written first

## Endpoints
| Side | Method and path | Does |
|------|-----------------|------|
| Guest | `GET /api/guest/availability?date=&partySize=` | Open times only |
| Guest | `POST /api/guest/bookings` | Book: `{name, phone, partySize, date, time}` → `201 {code, status, ...}`; full → `409 {error, alternatives}` |
| Guest | `GET /api/guest/bookings/<code>?phone4=` | Own booking and live status |
| Guest | `POST /api/guest/bookings/<code>/cancel` | Cancel: `{phone4}` (only while booked) |
| Staff | `GET /api/staff/board?date=&time=` | Each table: `free` / `reserved` / `seated`, current booking, next booking |
| Staff | `GET /api/staff/bookings?date=` | All bookings for the day |
| Staff | `POST /api/staff/bookings` | Phone booking, optional `tableId` |
| Staff | `POST /api/staff/walk-ins` | Seat now: `{partySize, name?}` |
| Staff | `POST /api/staff/bookings/<id>/status` | `{status}`: booked → seated / cancelled / no_show; seated → done |

Errors are always JSON: `{"error": "message to show"}` (plus `alternatives` when a time is full).

## Decisions made in this phase
- **Status rules:** booked → seated, cancelled or no-show; seated → done. Done, cancelled and no-show are final. Only today's bookings can be seated, and not onto a table someone is still seated at.
- **Guests book on the 30-minute grid; staff can book any time** (for example 18:15) and may choose the table, if it fits and is free.
- **Walk-ins are seated at the real current time.** For the live demo, the "last table" edge case is shown with a guest or phone booking at 19:00 instead.
- **Booking codes** are `RSV-` plus 4 characters without look-alikes (no 0/O, 1/I).
- **Guest lookup** needs the code plus the last 4 phone digits. A wrong code and a wrong phone give the same "no booking matches" reply, so codes can't be probed.
- **One database connection behind a lock:** simple and safe for one restaurant. A busy multi-site system would need a database server.

## Done when
API tests (`tests/test_api.py`) pass; each endpoint answers correctly on the live server.

## Verification result
- RED: 20 API tests failed (endpoints missing → 404) and `test_server.py` could not import `prepare_db`; the 38 earlier tests still passed.
- GREEN: `python -m pytest -q -W error` → **60 passed**, no warnings.
- Race test (check 2) repeated 25 times → **25/25 passed**.
- Live server on a deleted database: printed "First start: loaded 10 demo tables and 9 bookings", then over HTTP: guest booked 6 @ 19:00 → 201; second guest → 409 with `["17:30", "18:00", "18:30"]`; wrong phone → 404; board showed T9 reserved, then free after the guest cancelled; party of 9 → 400 "Our largest table seats 8…"; walk-in seated → 201, Done → 200.
- Found and fixed: a status change with no status said `Unknown status "None"`; it now says "Status must be one of: seated, done, cancelled, no_show." (test added first).
- Demo data re-seeded afterwards so the demo starts clean.
