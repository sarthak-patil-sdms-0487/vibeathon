"""Waiting-time prediction, demand forecast, no-show risk and automated
operational alerts. Clock starts at 15:00 on the demo day."""
from helpers import DATE, booking_by_code, seat, set_status


def alerts(client):
    return client.get('/api/admin/alerts').get_json()['alerts']


def kinds(client):
    return {a['kind'] for a in alerts(client)}


def test_walk_in_wait_is_zero_when_a_table_is_free_and_predicted_when_not(client, clock):
    clock.set('19:00')
    two = client.get('/api/guest/wait-time?partySize=2').get_json()
    assert two['waitMinutes'] == 0
    eight = client.get('/api/guest/wait-time?partySize=8').get_json()
    assert (eight['waitMinutes'], eight['readyAt']) == (150, '21:30')
    assert client.get('/api/guest/wait-time?partySize=9').status_code == 400


def test_predictions_forecast_7_days_from_history_and_current_bookings(client):
    p = client.get('/api/admin/predictions').get_json()
    assert len(p['demand']) == 7 and p['demand'][0]['date'] == DATE
    assert p['demand'][0]['bookedCovers'] == 31  # today's booked parties, not the cancelled one
    assert all(d['forecastCovers'] >= d['bookedCovers'] and d['expectedRevenue'] >= 0 for d in p['demand'])
    assert {w['partySize'] for w in p['waitTimes']} >= {2, 4, 6, 8}
    assert p['avgDiningMinutes'] > 30
    risks = {r['code']: r for r in p['noShowRisk']}
    assert 'RSV-DEMO' in risks and risks['RSV-DEMO']['risk'] in ('low', 'medium', 'high')
    assert 'RSV-Z9L6' not in risks, 'cancelled bookings have no no-show risk'


def test_alerts_flag_an_overdue_guest_until_they_say_they_are_running_late(client, clock):
    clock.set('18:20')
    overdue = next(a for a in alerts(client) if a['kind'] == 'overdue')
    assert 'Jordan Ellis' in overdue['message'] and overdue['table'] == 'T1'
    client.post('/api/guest/bookings/RSV-DEMO/late', json={'phone4': '0101'})
    assert 'overdue' not in kinds(client)
    assert 'running_late' in kinds(client)


def test_alerts_flag_an_overstay_that_blocks_the_next_booking(client, clock):
    seat(client, clock, 'RSV-DEMO', '18:00')
    clock.set('20:10')
    overstay = next(a for a in alerts(client) if a['kind'] == 'overstay')
    assert overstay['level'] == 'critical' and 'Grace Kim' in overstay['message']


def test_alerts_flag_tables_to_clean_and_unpaid_bills(client, clock):
    jordan = seat(client, clock, 'RSV-DEMO', '18:00')
    item = client.get('/api/admin/menu').get_json()['items'][0]
    client.post(f"/api/admin/bills/{jordan['id']}/items", json={'menuItemId': item['id'], 'qty': 1})
    clock.set('19:20')
    set_status(client, jordan['id'], 'done')
    client.post('/api/admin/tables/1/service', json={'status': 'cleaning'})
    assert {'cleaning', 'unpaid_bill'} <= kinds(client)


def test_overview_combines_kpis_alerts_and_ai_mode(client, clock):
    clock.set('19:00')
    o = client.get('/api/admin/overview').get_json()
    assert {'tablesFree', 'tablesReserved', 'tablesSeated', 'coversToday', 'revenueToday', 'occupancy'} <= set(o['kpis'])
    assert o['ai']['llm']['mode'] == 'simulation'
    assert isinstance(o['alerts'], list)


def test_booking_list_can_be_filtered_by_status_and_search(client):
    rows = client.get(f'/api/staff/bookings?date={DATE}&status=cancelled').get_json()['bookings']
    assert [r['code'] for r in rows] == ['RSV-Z9L6']
    rows = client.get(f'/api/staff/bookings?date={DATE}&q=fisch').get_json()['bookings']
    assert [r['guestName'] for r in rows] == ['Lena Fischer']
    assert booking_by_code(client, 'RSV-DEMO')['notes'] == ''
