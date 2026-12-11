"""AI layer: settings from .env, labelled simulation mode, an OpenAI-compatible
client (tested with a fake transport, so no network), VLM floor analysis,
the manager assistant, business insights and seating recommendations."""
import json

import pytest

from helpers import DATE, booking_by_code, seat, set_status, table_of

from backend.ai.client import AIError
from backend.ai.settings import AISettings, load_ai_settings
from backend.ai.vlm import VLMService
from backend.app import create_app

LIVE_ENV = {
    'VLM_API_KEY': 'sk-test-vlm-secret', 'VLM_MODEL': 'vision-test', 'VLM_BASE_URL': 'https://vlm.example.test/v1',
    'LLM_API_KEY': 'sk-test-llm-secret', 'LLM_MODEL': 'text-test', 'LLM_BASE_URL': 'https://llm.example.test/v1/',
}


class FakeTransport:
    """Stands in for the HTTP call; records requests and replies with `content`."""

    def __init__(self, content=None, error=None):
        self.calls, self.content, self.error = [], content, error

    def __call__(self, url, headers, payload, timeout):
        self.calls.append({'url': url, 'headers': headers, 'payload': payload})
        if self.error:
            raise AIError(self.error)
        content = self.content(payload) if callable(self.content) else self.content
        return {'choices': [{'message': {'content': content}}]}


def live_client(db, clock, transport):
    return create_app(db, now=clock, ai=load_ai_settings(LIVE_ENV), transport=transport).test_client()


# ---------- Settings and status ----------

def test_empty_settings_mean_simulation_mode_for_both_services(client):
    status = client.get('/api/ai/status').get_json()
    assert status['vlm']['mode'] == 'simulation' and status['llm']['mode'] == 'simulation'
    assert status['vlm']['configured'] is False


def test_settings_come_from_the_environment_and_the_key_is_never_shown(db, clock):
    settings = load_ai_settings(LIVE_ENV)
    assert settings.llm.base_url == 'https://llm.example.test/v1', 'trailing slash removed'
    res = live_client(db, clock, FakeTransport('{}')).get('/api/ai/status')
    body = res.get_data(as_text=True)
    assert 'secret' not in body
    status = res.get_json()
    assert (status['vlm']['mode'], status['vlm']['model'], status['vlm']['keySet']) == ('live', 'vision-test', True)
    assert status['llm']['provider'] == 'llm.example.test'


def test_vlm_and_llm_are_configured_independently():
    only_llm = load_ai_settings({k: v for k, v in LIVE_ENV.items() if k.startswith('LLM')})
    assert only_llm.llm.configured and not only_llm.vlm.configured
    assert AISettings().llm.configured is False


# ---------- OpenAI-compatible VLM client ----------

def test_vlm_client_sends_the_image_model_and_key_and_reads_json_back():
    transport = FakeTransport('Here you go:\n```json\n{"tables": [{"label": "T1", "people": 2, "occupied": true, '
                              '"needsCleaning": false, "confidence": 0.91}]}\n```')
    vlm = VLMService(load_ai_settings(LIVE_ENV).vlm, transport=transport)
    observations = vlm.analyze(b'\xff\xd8fake-jpeg', 'image/jpeg', [{'label': 'T1', 'capacity': 2, 'zone': 'Window'}])
    call = transport.calls[0]
    assert call['url'] == 'https://vlm.example.test/v1/chat/completions'
    assert call['headers']['Authorization'] == 'Bearer sk-test-vlm-secret'
    assert call['payload']['model'] == 'vision-test'
    parts = call['payload']['messages'][-1]['content']
    assert any(p.get('type') == 'image_url' and p['image_url']['url'].startswith('data:image/jpeg;base64,') for p in parts)
    assert observations == [{'label': 'T1', 'people': 2, 'occupied': True, 'needsCleaning': False, 'confidence': 0.91}]


# ---------- VLM floor analysis (simulation) ----------

def test_simulated_camera_scan_counts_guests_and_flags_a_table_to_clean(client, clock):
    seat(client, clock, 'RSV-DEMO', '18:00')                 # Jordan, 2 guests, T1
    priya = seat(client, clock, 'RSV-K7P3', '18:30')         # Priya, 4 guests, T4
    clock.set('19:20')
    set_status(client, priya['id'], 'done')
    clock.set('19:25')
    scan = client.post('/api/admin/vlm/simulate', json={}).get_json()
    assert scan['mode'] == 'simulation' and 'simulation' in scan['note'].lower()
    by_label = {o['label']: o for o in scan['observations']}
    assert (by_label['T1']['people'], by_label['T1']['occupied']) == (2, True)
    assert by_label['T4']['needsCleaning'] is True
    assert scan['summary']['people'] == 2
    assert any(a['label'] == 'T4' and a['change'] == 'cleaning' for a in scan['applied'])
    board = client.get(f'/api/staff/board?date={DATE}&time=19:25').get_json()
    assert table_of(board, 'T4')['service'] == 'cleaning', 'the floor plan was updated automatically'

    clock.set('19:45')
    later = client.post('/api/admin/vlm/simulate', json={}).get_json()
    assert any(a['label'] == 'T4' and a['change'] == 'available' for a in later['applied'])
    log = client.get('/api/admin/automation/log').get_json()['events']
    assert any('T4' in e['message'] for e in log)


def test_uploading_a_photo_without_vlm_credentials_runs_a_labelled_simulation(client):
    res = client.post('/api/admin/vlm/analyze', data={'image': (__import__('io').BytesIO(b'\xff\xd8jpeg'), 'floor.jpg')},
                      content_type='multipart/form-data')
    assert res.status_code == 200
    assert res.get_json()['mode'] == 'simulation'
    assert 'not configured' in res.get_json()['note']


def test_auto_apply_can_be_switched_off(client, clock):
    client.post('/api/admin/automation/settings', json={'autoApplyVlm': False})
    priya = seat(client, clock, 'RSV-K7P3', '18:30')
    clock.set('19:20')
    set_status(client, priya['id'], 'done')
    scan = client.post('/api/admin/vlm/simulate', json={}).get_json()
    assert scan['applied'] == []
    assert client.get('/api/admin/automation/settings').get_json()['autoApplyVlm'] is False


# ---------- VLM floor analysis (live, fake provider) ----------

def test_live_vlm_result_updates_the_floor_and_flags_a_mismatch(db, clock):
    reply = json.dumps({'tables': [{'label': 'T5', 'people': 0, 'occupied': False, 'needsCleaning': True, 'confidence': 0.8},
                                   {'label': 'T6', 'people': 3, 'occupied': True, 'needsCleaning': False, 'confidence': 0.9}]})
    client = live_client(db, clock, FakeTransport(reply))
    clock.set('18:00')
    scan = client.post('/api/admin/vlm/analyze', json={'image': 'data:image/png;base64,iVBORw0KGgo='}).get_json()
    assert (scan['mode'], scan['model']) == ('live', 'vision-test')
    assert any(a['label'] == 'T5' and a['change'] == 'cleaning' for a in scan['applied'])
    assert scan['summary']['mismatches'] == 1, 'camera sees people at T6 but nobody is seated there'
    assert any(a['kind'] == 'camera_mismatch' for a in client.get('/api/admin/alerts').get_json()['alerts'])


def test_a_failing_vlm_provider_falls_back_to_simulation_without_breaking(db, clock):
    client = live_client(db, clock, FakeTransport(error='HTTP 401 from provider'))
    res = client.post('/api/admin/vlm/analyze', json={'image': 'data:image/png;base64,iVBORw0KGgo='})
    assert res.status_code == 200
    assert res.get_json()['mode'] == 'simulation-fallback'
    assert '401' in res.get_json()['note']


# ---------- LLM: assistant, insights, seating ----------

@pytest.mark.parametrize('question, expected', [
    ('How many tables are free right now?', 'free'),
    ('What was our revenue this week?', '$'),
    ('Who is late?', 'Jordan Ellis'),
    ('How long is the wait for 4 people?', 'min'),
    ('How busy will we be tomorrow?', 'covers'),
])
def test_assistant_answers_from_live_data_in_simulation(client, clock, question, expected):
    clock.set('18:20')
    res = client.post('/api/admin/ai/assistant', json={'message': question})
    assert res.status_code == 200
    assert res.get_json()['mode'] == 'simulation'
    assert expected in res.get_json()['reply']


def test_assistant_uses_the_llm_with_live_restaurant_context_when_configured(db, clock):
    transport = FakeTransport('Two tables are free on the balcony.')
    client = live_client(db, clock, transport)
    res = client.post('/api/admin/ai/assistant', json={'message': 'Where can I seat 2?',
                                                       'history': [{'role': 'user', 'content': 'hi'},
                                                                   {'role': 'assistant', 'content': 'hello'}]})
    assert res.get_json() == {'mode': 'live', 'model': 'text-test', 'reply': 'Two tables are free on the balcony.'}
    payload = transport.calls[0]['payload']
    assert payload['model'] == 'text-test'
    assert payload['messages'][0]['role'] == 'system' and 'Bistro' in payload['messages'][0]['content'] and 'Demo' not in payload['messages'][0]['content']
    assert payload['messages'][-1] == {'role': 'user', 'content': 'Where can I seat 2?'}


def test_assistant_needs_a_message(client):
    assert client.post('/api/admin/ai/assistant', json={'message': '  '}).status_code == 400


def test_business_insights_work_in_simulation_and_from_the_llm(client, db, clock):
    sim = client.post('/api/admin/ai/insights').get_json()
    assert sim['mode'] == 'simulation' and len(sim['insights']) >= 3
    assert all(i['title'] and i['detail'] for i in sim['insights'])

    reply = json.dumps({'insights': [{'title': 'Push the balcony', 'detail': 'Highest margin.', 'impact': 'high'}]})
    live = live_client(db, clock, FakeTransport(reply)).post('/api/admin/ai/insights').get_json()
    assert live['mode'] == 'live' and live['insights'][0]['title'] == 'Push the balcony'


def test_seating_recommendations_rank_free_tables_by_fit_and_preference(client):
    def recs(pref):
        res = client.get(f'/api/guest/recommendations?date={DATE}&time=19:00&partySize=2&preference={pref}')
        assert res.status_code == 200
        return res.get_json()

    outdoor = recs('outdoor')
    assert outdoor['mode'] == 'simulation'
    assert outdoor['recommendations'][0]['label'] == 'T11'
    assert all(r['reasons'] for r in outdoor['recommendations'])
    assert recs('window')['recommendations'][0]['label'] == 'T3'
    taken = {'T1', 'T2'}  # booked around 19:00
    assert not taken & {r['label'] for r in recs('any')['recommendations']}


def test_seating_recommendations_follow_the_llm_order_but_only_for_free_tables(db, clock):
    reply = json.dumps({'ranking': [{'label': 'T2', 'reason': 'taken, must be ignored'},
                                    {'label': 'T13', 'reason': 'Quiet sofa corner for a calm dinner.'}]})
    client = live_client(db, clock, FakeTransport(reply))
    res = client.get(f'/api/guest/recommendations?date={DATE}&time=19:00&partySize=2&preference=quiet').get_json()
    assert res['mode'] == 'live'
    assert res['recommendations'][0]['label'] == 'T13'
    assert res['recommendations'][0]['reasons'][0] == 'Quiet sofa corner for a calm dinner.'
    assert 'T2' not in {r['label'] for r in res['recommendations']}
