"""Phase 2: the shared API. The guest site and the staff board talk to one
backend. The test clock starts at 15:00 on the seeded day (2026-12-11)."""
import re
from concurrent.futures import ThreadPoolExecutor

import pytest

DATE = '2026-12-11'


def guest(**changes):
    return {'name': 'Test Guest', 'phone': '555-0199', 'partySize': 4, 'date': DATE, 'time': '19:00', **changes}


def table_of(board, label):
    return next(t for t in board['tables'] if t['label'] == label)


def board_at(client, time):
    return client.get(f'/api/staff/board?date={DATE}&time={time}').get_json()


def all_bookings(client):
    return client.get(f'/api/staff/bookings?date={DATE}').get_json()['bookings']


def booking_by_code(client, code):
    return next(b for b in all_bookings(client) if b['code'] == code)


def set_status(client, booking_id, status):
    return client.post(f'/api/staff/bookings/{booking_id}/status', json={'status': status})


def times_for(client, party_size):
    return client.get(f'/api/guest/availability?date={DATE}&partySize={party_size}').get_json()['times']


# ---------- Acceptance checks ----------

def test_check_1_guest_books_online_staff_seats_it_guest_sees_seated_and_done_frees_the_table(client, clock):
    res = client.post('/api/guest/bookings', json=guest())
    assert res.status_code == 201
    booked = res.get_json()
    assert re.fullmatch(r'RSV-[A-Z2-9]{4}', booked['code'])
    assert booked['status'] == 'booked'
    assert 'table' not in booked and 'tableId' not in booked, 'guest is not shown the table'
    code = booked['code']

    # Staff see the same booking, tagged online, on the free 4-seat table.
    row = booking_by_code(client, code)
    assert (row['source'], row['table']) == ('online', 'T7')
    t7 = table_of(board_at(client, '19:00'), 'T7')
    assert t7['state'] == 'reserved'
    assert t7['booking']['guestName'] == 'Test Guest'

    # The guest arrives and is seated; their page shows Seated.
    clock.set('19:00')
    assert set_status(client, row['id'], 'seated').status_code == 200
    assert client.get(f'/api/guest/bookings/{code}?phone4=0199').get_json()['status'] == 'seated'
    assert table_of(board_at(client, '19:00'), 'T7')['state'] == 'seated'

    # They leave; Done frees the table.
    clock.set('20:15')
    assert set_status(client, row['id'], 'done').status_code == 200
    assert client.get(f'/api/guest/bookings/{code}?phone4=0199').get_json()['status'] == 'done'
    assert table_of(board_at(client, '20:15'), 'T7')['state'] == 'free'


def test_check_2_two_guests_race_for_the_last_6_seat_table_one_wins_the_other_gets_nearest_times(app, client):
    def book(name):
        return app.test_client().post('/api/guest/bookings', json=guest(name=name, partySize=6))

    with ThreadPoolExecutor(max_workers=2) as pool:  # both requests at the same time
        a, b = pool.map(book, ['Guest A', 'Guest B'])
    assert sorted([a.status_code, b.status_code]) == [201, 409]
    refused = (a if a.status_code == 409 else b).get_json()
    assert re.search(r'no table for 6 at 19:00', refused['error'], re.I)
    assert refused['alternatives'] == ['17:30', '18:00', '18:30']

    # The staff side follows the same rule: a phone booking for 6 at 19:00 is refused too.
    assert client.post('/api/staff/bookings', json=guest(name='Phone Caller', partySize=6)).status_code == 409
    assert len([b for b in all_bookings(client) if b['table'] == 'T9' and b['status'] == 'booked']) == 1


def test_check_3_guest_cancels_with_code_and_phone_the_table_frees_and_the_time_reopens(client):
    code = client.post('/api/guest/bookings', json=guest(partySize=6)).get_json()['code']
    assert '19:00' not in times_for(client, 6), '19:00 is full for 6 after the booking'

    # Wrong phone digits can neither see nor cancel it.
    assert client.get(f'/api/guest/bookings/{code}?phone4=9999').status_code == 404
    assert client.post(f'/api/guest/bookings/{code}/cancel', json={'phone4': '9999'}).status_code == 404

    res = client.post(f'/api/guest/bookings/{code}/cancel', json={'phone4': '0199'})
    assert res.status_code == 200
    assert res.get_json()['status'] == 'cancelled'
    assert table_of(board_at(client, '19:00'), 'T9')['state'] == 'free'
    assert '19:00' in times_for(client, 6), '19:00 is open again'


# ---------- Guest side ----------

def test_guest_availability_lists_open_times_only_never_names_or_tables(client):
    res = client.get(f'/api/guest/availability?date={DATE}&partySize=6')
    assert res.status_code == 200
    body = res.get_json()
    assert sorted(body) == ['date', 'partySize', 'times']
    assert '19:00' in body['times']
    text = res.get_data(as_text=True)
    for leak in ('Lena', 'Fischer', 'T9', 'tableId'):
        assert leak not in text


def test_guest_availability_hides_times_that_have_passed_today(client, clock):
    clock.set('20:10')
    assert times_for(client, 2) == ['20:30', '21:00', '21:30']


def test_guest_availability_refuses_a_party_bigger_than_the_largest_table_clearly(client):
    res = client.get(f'/api/guest/availability?date={DATE}&partySize=9')
    assert res.status_code == 400
    assert 'largest table seats 8' in res.get_json()['error']


@pytest.mark.parametrize('date, message', [('2026-13-40', 'not a real date'), ('2026-12-10', 'passed'), ('tomorrow', 'YYYY-MM-DD')])
def test_guest_availability_refuses_bad_and_past_dates(client, date, message):
    res = client.get(f'/api/guest/availability?date={date}&partySize=2')
    assert res.status_code == 400
    assert message in res.get_json()['error']


@pytest.mark.parametrize('change, message', [
    ({'name': '   '}, 'name'),
    ({'phone': '12'}, 'phone'),
    ({'time': '19:15'}, 'listed times'),
    ({'partySize': 0}, 'guests'),
])
def test_guest_booking_checks_the_input(client, change, message):
    res = client.post('/api/guest/bookings', json=guest(**change))
    assert res.status_code == 400
    assert message in res.get_json()['error'].lower()


def test_guest_lookup_ignores_code_case_and_a_seated_booking_cannot_be_cancelled_online(client, clock):
    res = client.get('/api/guest/bookings/rsv-demo?phone4=0101')
    assert res.status_code == 200
    found = res.get_json()
    assert found['guestName'] == 'Jordan Ellis'
    assert 'phone' not in found and 'table' not in found

    clock.set('18:00')
    set_status(client, booking_by_code(client, 'RSV-DEMO')['id'], 'seated')
    assert client.post('/api/guest/bookings/RSV-DEMO/cancel', json={'phone4': '0101'}).status_code == 409


# ---------- Staff side ----------

def test_staff_board_shows_each_table_as_free_reserved_or_seated_at_the_chosen_time(client):
    board = board_at(client, '19:00')
    assert len(board['tables']) == 14
    assert table_of(board, 'T8')['state'] == 'reserved'
    assert table_of(board, 'T8')['booking']['guestName'] == 'Lena Fischer'
    assert table_of(board, 'T9')['state'] == 'free'
    assert table_of(board, 'T3')['state'] == 'free', 'a cancelled booking frees its table'
    assert table_of(board, 'T10')['state'] == 'free'
    assert table_of(board, 'T10')['next'] == {'time': '20:00', 'guestName': 'Diego Alvarez', 'partySize': 8}


def test_walk_in_is_seated_now_on_the_smallest_table_not_reserved_during_its_90_minutes(client, clock):
    clock.set('18:00')
    res = client.post('/api/staff/walk-ins', json={'partySize': 2})
    assert res.status_code == 201
    walk_in = res.get_json()
    # T1 is booked at 18:00 and T2 at 19:00 (inside the hold); T3's booking was cancelled.
    assert (walk_in['table'], walk_in['status'], walk_in['source']) == ('T3', 'seated', 'walk_in')
    assert table_of(board_at(client, '18:00'), 'T3')['state'] == 'seated'


def test_walk_in_is_refused_with_next_open_times_when_no_table_fits(client, clock):
    clock.set('19:00')
    res = client.post('/api/staff/walk-ins', json={'partySize': 8})
    assert res.status_code == 409
    assert 'no free table for 8' in res.get_json()['error'].lower()
    assert res.get_json()['alternatives'] == ['21:30']


def test_a_seated_party_that_overstays_keeps_its_table_until_marked_done(client, clock):
    jordan = booking_by_code(client, 'RSV-DEMO')  # T1, 18:00-19:30
    grace = booking_by_code(client, 'RSV-F5V4')   # T1, 20:30
    clock.set('18:00')
    set_status(client, jordan['id'], 'seated')

    clock.set('20:30')  # an hour past their 90 minutes, still at the table
    assert table_of(board_at(client, '20:30'), 'T1')['state'] == 'seated'
    res = set_status(client, grace['id'], 'seated')
    assert res.status_code == 409
    assert 'T1 is still occupied by Jordan Ellis' in res.get_json()['error']


def test_status_changes_follow_the_booking_lifecycle(client):
    booking_id = booking_by_code(client, 'RSV-M4Q8')['id']
    assert set_status(client, booking_id, 'done').status_code == 409, 'booked cannot jump to done'
    assert set_status(client, booking_id, 'eaten').status_code == 400, 'unknown status'
    assert set_status(client, booking_id, 'no_show').status_code == 200
    assert set_status(client, booking_id, 'seated').status_code == 409, 'no-show is final'
    assert set_status(client, 9999, 'seated').status_code == 404


def test_a_missing_status_gets_a_clear_message(client):
    res = client.post('/api/staff/bookings/1/status', json={})
    assert res.status_code == 400
    assert res.get_json()['error'] == 'Status must be one of: seated, done, cancelled, no_show.'


def test_staff_phone_booking_may_choose_a_table_but_only_one_that_fits_and_is_free(client):
    ok = client.post('/api/staff/bookings', json=guest(partySize=2, time='17:00', tableId=9))
    assert ok.status_code == 201
    assert (ok.get_json()['table'], ok.get_json()['source']) == ('T9', 'phone')

    too_small = client.post('/api/staff/bookings', json=guest(partySize=6, time='17:00', tableId=1))
    assert too_small.status_code == 409
    assert 'T1 seats only 2' in too_small.get_json()['error']

    taken = client.post('/api/staff/bookings', json=guest(partySize=6, time='19:00', tableId=8))
    assert taken.status_code == 409
    assert 'T8 is taken' in taken.get_json()['error']


# ---------- Phase 6: running late ----------

def test_guest_can_say_they_are_running_late_and_staff_see_it(client):
    res = client.post('/api/guest/bookings/RSV-DEMO/late', json={'phone4': '0101'})
    assert res.status_code == 200
    assert res.get_json()['runningLate'] is True
    assert booking_by_code(client, 'RSV-DEMO')['runningLate'] is True
    assert table_of(board_at(client, '18:00'), 'T1')['booking']['runningLate'] is True


def test_running_late_needs_the_right_phone_and_a_booked_booking_on_its_day(client, clock):
    assert client.post('/api/guest/bookings/RSV-DEMO/late', json={'phone4': '9999'}).status_code == 404

    tomorrow = client.post('/api/guest/bookings', json=guest(date='2026-12-12')).get_json()['code']
    res = client.post(f'/api/guest/bookings/{tomorrow}/late', json={'phone4': '0199'})
    assert res.status_code == 409
    assert 'day of your booking' in res.get_json()['error']

    clock.set('18:00')
    set_status(client, booking_by_code(client, 'RSV-DEMO')['id'], 'seated')
    assert client.post('/api/guest/bookings/RSV-DEMO/late', json={'phone4': '0101'}).status_code == 409
