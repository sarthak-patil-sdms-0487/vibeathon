"""Phase 1: time helpers used by every booking rule."""
from datetime import datetime

import pytest

from backend.lib.timeutil import to_hhmm, to_minutes, today_iso


def test_to_minutes_converts_hhmm_to_minutes_after_midnight():
    assert to_minutes('00:00') == 0
    assert to_minutes('19:00') == 1140
    assert to_minutes('21:30') == 1290


@pytest.mark.parametrize('bad', ['25:00', '19:60', '7pm', '', '9:00', None])
def test_to_minutes_rejects_badly_formed_or_impossible_times(bad):
    with pytest.raises(ValueError, match='HH:MM'):
        to_minutes(bad)


def test_to_hhmm_converts_minutes_back_to_hhmm():
    assert to_hhmm(0) == '00:00'
    assert to_hhmm(1140) == '19:00'
    assert to_hhmm(1290) == '21:30'


def test_today_iso_formats_a_local_date():
    assert today_iso(datetime(2026, 12, 11, 23, 30)) == '2026-12-11'
    assert today_iso(datetime(2026, 1, 5)) == '2026-01-05'
