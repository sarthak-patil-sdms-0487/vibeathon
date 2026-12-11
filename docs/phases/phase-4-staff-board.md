# Phase 4 — Staff board

**Time box:** 50–62 min · **Status:** Done

## Goal
The host sees every table's state and runs the evening from one screen.

## Points
- [x] Table cards for the chosen date/time: Free / Reserved / Seated (colour + text) with guest, time, source, next booking
- [x] Counts in the legend (Free: n, Reserved: n, Seated: n)
- [x] Day's bookings list with source tag (Online / Phone / Walk-in), phone and code
- [x] Seat / Done on cards; Seat, No-show, Cancel, Done in the list
- [x] Walk-in form (seat now) and phone booking form with optional table choice
- [x] Live mode follows the clock; picking a time freezes the view; "Now" returns to live
- [x] Refresh every 5 s; new bookings highlighted for 20 s on the card and in the list
- [x] Flags: "Running late" (guest told us) and "Overdue" (15 min past start, not seated)

## Bugs found in the browser and fixed
- The 5-second refresh rebuilt every card, so a button could be replaced under the mouse and a click lost. The board now redraws only when the content changed.
- That fix left a clicked button disabled when nothing changed afterwards; buttons are now re-enabled after every action.

## Verification result (built-in browser, live server)
- Guest booking appeared as T7 "Next: 19:00 · Riley Chen (4)" in live view; at 19:00 view: T7 Reserved.
- Seat → T7 Seated + message "Riley Chen (T7): Seated."; Done → T7 Free.
- Phone booking "Morgan Lee" 6 @ 19:00 → "Booked … at T9. Code RSV-DBYL."
- New guest booking (Jamie Ortiz) highlighted on card T9 and in the list within ~6 s.
- Console: no script errors (only the expected 409/400/404 replies from the edge-case tests).
