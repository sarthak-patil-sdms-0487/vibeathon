"""Phase 1: table-picking rules (acceptance check 2 and the walk-in rule)."""
from backend.lib.timeutil import to_minutes
from backend.services.availability import largest_capacity, nearest_open_times, open_times, pick_table

# Same layout as the seeded restaurant: three 2-seat, four 4-seat, two 6-seat, one 8-seat.
TABLES = [
    {'id': i, 'label': f'T{i}', 'capacity': cap}
    for i, cap in enumerate([2, 2, 2, 4, 4, 4, 4, 6, 6, 8], start=1)
]
HOURS = {'first_seating': '17:00', 'last_seating': '21:30', 'slot_step_minutes': 30, 'hold_minutes': 90}


def booking(table_id, time, status='booked'):
    """A booking on a table starting at HH:MM, held for 90 minutes."""
    start = to_minutes(time)
    return {'table_id': table_id, 'start_min': start, 'end_min': start + 90, 'status': status}


def pick(bookings, time, party_size):
    """Label of the table picked for the party, or None."""
    table = pick_table(TABLES, bookings, start_min=to_minutes(time), party_size=party_size, hold_minutes=90)
    return table['label'] if table else None


def test_picks_the_smallest_table_that_fits_the_party():
    assert pick([], '19:00', 1) == 'T1'
    assert pick([], '19:00', 3) == 'T4'
    assert pick([], '19:00', 4) == 'T4'
    assert pick([], '19:00', 5) == 'T8'
    assert pick([], '19:00', 8) == 'T10'


def test_an_overlapping_booking_blocks_its_table():
    assert pick([booking(4, '19:00')], '19:30', 4) == 'T5'


def test_back_to_back_booking_is_allowed_once_the_90_minute_hold_ends():
    all_four_seaters = [booking(i, '19:00') for i in (4, 5, 6, 7)]
    assert pick(all_four_seaters, '20:30', 4) == 'T4'
    assert pick(all_four_seaters, '20:15', 4) == 'T8', 'still overlapping at 20:15, so next size up'


def test_the_second_party_for_the_last_fitting_table_is_refused():
    # Only T8, T9, T10 seat 6. Two are taken; a guest books the last one online.
    bookings = [booking(8, '19:00'), booking(9, '19:00')]
    assert pick(bookings, '19:00', 6) == 'T10'
    bookings.append(booking(10, '19:00'))
    # A walk-in of 6 at 18:45 would run into that booking, so there is no table.
    assert pick(bookings, '18:45', 6) is None


def test_a_party_bigger_than_the_largest_table_is_refused():
    assert largest_capacity(TABLES) == 8
    assert pick([], '19:00', 9) is None


def test_cancelled_done_and_no_show_bookings_do_not_block_a_table_but_seated_does():
    def table_one_is(status):
        return [booking(1, '19:00', status), booking(2, '19:00'), booking(3, '19:00')]

    for status in ('cancelled', 'done', 'no_show'):
        assert pick(table_one_is(status), '19:00', 2) == 'T1', status
    assert pick(table_one_is('seated'), '19:00', 2) == 'T4'


def test_a_walk_in_is_not_seated_on_a_table_reserved_within_its_90_minute_hold():
    bookings = [booking(1, '19:00')]
    # An 18:00 walk-in would stay until 19:30 and clash with the 19:00 booking.
    assert pick(bookings, '18:00', 2) == 'T2'
    # A 17:30 walk-in leaves at 19:00 exactly, so T1 is fine.
    assert pick(bookings, '17:30', 2) == 'T1'


def test_open_times_skip_slots_where_no_table_fits():
    bookings = [booking(10, '19:00')]  # the only 8-seat table
    assert open_times(TABLES, bookings, party_size=8, **HOURS) == ['17:00', '17:30', '20:30', '21:00', '21:30']


def test_open_times_can_start_later_so_today_never_offers_past_times():
    assert open_times(TABLES, [], party_size=2, earliest_min=to_minutes('20:10'), **HOURS) == ['20:30', '21:00', '21:30']


def test_no_open_times_for_a_party_bigger_than_any_table():
    assert open_times(TABLES, [], party_size=9, **HOURS) == []


def test_the_3_nearest_open_times_are_offered_in_time_order_when_a_time_is_full():
    bookings = [booking(10, '19:00')]
    assert nearest_open_times(TABLES, bookings, party_size=8, start_min=to_minutes('19:00'), **HOURS) == [
        '17:00', '17:30', '20:30',
    ]
