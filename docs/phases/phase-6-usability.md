# Phase 6 — Usability extra: running late

**Time box:** 70–75 min · **Status:** Done

## Goal
Fewer wrongly released tables and fewer surprise no-shows.

## Points
- [x] API: `POST /api/guest/bookings/<code>/late` with `{phone4}`; only for a booked (not seated/cancelled) booking, only on its day (tests first)
- [x] Guest: "Running 15 min late" button on My booking; shows "We're holding your table"
- [x] Staff: "Running late" badge on the card and in the list; otherwise an "Overdue" badge 15 min after start

## Verification result
- Tests: 2 new API tests failed first (404), then passed; suite 62 passed.
- Browser: RSV-DEMO (phone 0101) → button → "Thanks for letting us know. We're holding your table."; staff row showed "Booked Running late" within 5 s.
