# Phase 3 — Guest site

**Time box:** 35–50 min · **Status:** Done

## Goal
A guest can book a table and manage their booking without calling the restaurant.

## Points
- [x] Search date + party size → open times as buttons (past times today are hidden)
- [x] Details form → confirmation with booking code and a "View my booking" link
- [x] If the time is taken while the guest is typing → clear message + nearest open times as buttons
- [x] Friendly messages when fully booked or the party is too large
- [x] My booking: look up with code + last 4 digits, live status (refreshes every 5 s), cancel with a second click to confirm (no pop-up)
- [x] Works on a phone-sized screen (checked at 375 px)

## Verification result (built-in browser, live server)
- Booked "Riley Chen", 4 guests @ 19:00 → confirmation with code RSV-LV9Z; 17:00 correctly hidden (it was already 17:04).
- My booking: wrong digits → "No booking matches that code and phone number."; lower-case code works.
- Status changed Booked → Seated → Done on its own while staff acted in another tab.
- Mobile width (375 px): steps stack, time buttons wrap, no sideways scrolling.
