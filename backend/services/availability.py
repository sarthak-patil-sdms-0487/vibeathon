"""Table-picking rules shared by the guest and staff flows.

Pure functions with no database access, so tests can check them directly.

    tables:   [{'id', 'label', 'capacity'}]
    bookings: [{'table_id', 'start_min', 'end_min', 'status'}]   (one day only)

Rules:
  - A booking holds its table for HOLD_MINUTES (90). Times are end-exclusive:
    19:00-20:30 and 20:30-22:00 on one table do not clash.
  - Pick the smallest free table that fits the party. Never combine tables.
  - Only 'booked' and 'seated' bookings block a table.
  - A walk-in uses the same rule from "now", so it is never seated on a
    table that is reserved during its 90-minute hold.
"""
from backend import config
from backend.lib.timeutil import to_hhmm, to_minutes

BLOCKING_STATUSES = frozenset({'booked', 'seated'})


def overlaps(a_start, a_end, b_start, b_end):
    return a_start < b_end and b_start < a_end


def _is_table_free(table_id, bookings, start_min, end_min):
    return not any(
        b['table_id'] == table_id
        and b['status'] in BLOCKING_STATUSES
        and overlaps(start_min, end_min, b['start_min'], b['end_min'])
        for b in bookings
    )


def pick_table(tables, bookings, *, start_min, party_size, hold_minutes=config.HOLD_MINUTES):
    """Smallest free table that seats the party from start_min, or None."""
    end_min = start_min + hold_minutes
    fitting = [
        t for t in tables
        if t['capacity'] >= party_size and _is_table_free(t['id'], bookings, start_min, end_min)
    ]
    return min(fitting, key=lambda t: (t['capacity'], t['id']), default=None)


def largest_capacity(tables):
    return max((t['capacity'] for t in tables), default=0)


def slots(*, first_seating=config.FIRST_SEATING, last_seating=config.LAST_SEATING,
          slot_step_minutes=config.SLOT_STEP_MINUTES):
    """Every bookable slot of the day, as minutes."""
    return list(range(to_minutes(first_seating), to_minutes(last_seating) + 1, slot_step_minutes))


def open_times(tables, bookings, *, party_size, earliest_min=0, hold_minutes=config.HOLD_MINUTES, **hours):
    """Bookable times ('HH:MM') with a table for the party. earliest_min hides
    times that have already passed today."""
    return [
        to_hhmm(m) for m in slots(**hours)
        if m >= earliest_min
        and pick_table(tables, bookings, start_min=m, party_size=party_size, hold_minutes=hold_minutes)
    ]


def nearest_open_times(tables, bookings, *, start_min, limit=3, **options):
    """The `limit` open times closest to the requested one (ties go to the
    earlier time), returned in time order."""
    times = [to_minutes(t) for t in open_times(tables, bookings, **options)]
    nearest = sorted(times, key=lambda m: (abs(m - start_min), m))[:limit]
    return [to_hhmm(m) for m in sorted(nearest)]
