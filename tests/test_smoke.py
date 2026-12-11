"""Phase 0 smoke test: the app serves both sides of the system."""
import pytest


def test_api_health_check_answers(client):
    res = client.get('/api/health')
    assert res.status_code == 200
    assert res.get_json() == {'ok': True}


def test_unknown_api_path_returns_json_404(client):
    res = client.get('/api/nope')
    assert res.status_code == 404
    assert res.get_json() == {'error': 'Not found'}


@pytest.mark.parametrize('path, marker', [
    ('/', 'Book a table'),
    ('/booking.html', 'My booking'),
    ('/staff/', 'Seating board'),
    ('/shared/styles.css', ':root'),
    ('/shared/api.js', 'export async function api'),
    ('/guest.js', 'Guest booking flow'),
    ('/staff/staff.js', 'Staff seating board'),
])
def test_serves_page(client, path, marker):
    with client.get(path) as res:  # close the served file
        assert res.status_code == 200
        assert marker in res.get_data(as_text=True)


def test_staff_without_trailing_slash_redirects_to_the_board(client):
    res = client.get('/staff')
    assert res.status_code in (301, 308)
    assert res.headers['Location'].endswith('/staff/')


def test_javascript_is_served_as_javascript_so_browser_modules_load(client):
    with client.get('/shared/api.js') as res:
        assert 'javascript' in res.content_type
