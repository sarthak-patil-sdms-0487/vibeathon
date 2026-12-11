"""Small helpers shared by the API tests. The demo day is 2026-12-11."""
DATE = '2026-12-11'


def guest(**changes):
    return {'name': 'Test Guest', 'phone': '555-0199', 'partySize': 4, 'date': DATE, 'time': '19:00', **changes}


def all_bookings(client, date=DATE):
    return client.get(f'/api/staff/bookings?date={date}').get_json()['bookings']


def booking_by_code(client, code, date=DATE):
    return next(b for b in all_bookings(client, date) if b['code'] == code)


def set_status(client, booking_id, status):
    return client.post(f'/api/staff/bookings/{booking_id}/status', json={'status': status})


def seat(client, clock, code, hhmm):
    clock.set(hhmm)
    res = set_status(client, booking_by_code(client, code)['id'], 'seated')
    assert res.status_code == 200, res.get_json()
    return res.get_json()


def board_at(client, time, date=DATE):
    return client.get(f'/api/staff/board?date={date}&time={time}').get_json()


def table_of(board, label):
    return next(t for t in board['tables'] if t['label'] == label)


def plan(client, time='19:00', party=4, date=DATE):
    res = client.get(f'/api/guest/floorplan?date={date}&time={time}&partySize={party}')
    assert res.status_code == 200, res.get_json()
    return res.get_json()


def table_id(client, label):
    return next(t['id'] for t in client.get('/api/admin/tables').get_json()['tables'] if t['label'] == label)
