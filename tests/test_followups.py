"""Issues found while building the admin dashboard."""
from tests.helpers import DATE, board_at, guest, plan, seat, table_id, table_of


def test_party_seated_early_blocks_its_table_from_now(client, clock):
    t3 = table_id(client, 'T3')
    res = client.post('/api/guest/bookings', json=guest(name='Early Bird', partySize=2, time='20:00', tableId=t3))
    assert res.status_code == 201, res.get_json()
    seat(client, clock, res.get_json()['code'], '17:44')

    assert table_of(board_at(client, '17:50'), 'T3')['state'] == 'seated'
    t3_at_six = next(t for t in plan(client, '18:00', party=2)['tables'] if t['label'] == 'T3')
    assert t3_at_six['status'] == 'occupied'
    clash = client.post('/api/guest/bookings', json=guest(name='Late Comer', partySize=2, time='18:00', tableId=t3))
    assert clash.status_code == 409


def test_automation_log_limit_is_forgiving_and_capped(client):
    assert client.get('/api/admin/automation/log?limit=abc').status_code == 200
    for _ in range(3):
        client.post('/api/admin/vlm/simulate', json={})
    assert len(client.get('/api/admin/automation/log?limit=1').get_json()['events']) == 1
    assert client.get('/api/admin/automation/log?limit=-5').status_code == 200


def test_overview_counts_alerts_by_level(client, clock):
    clock.set('19:30')
    data = client.get('/api/admin/overview').get_json()
    levels = data['alertLevels']
    assert set(levels) == {'critical', 'warning', 'info'}
    assert sum(levels.values()) == data['alertCount']


def test_billing_reports_amount_collected_with_tax(client, clock):
    data = client.get('/api/admin/billing/tables').get_json()
    assert 'collectedToday' in data and data['collectedToday'] >= data['paidToday']
    assert DATE == data['date']
