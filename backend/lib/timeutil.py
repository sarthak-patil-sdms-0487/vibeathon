"""Time helpers. Booking times are stored as minutes after midnight
(19:00 = 1140) so overlap checks are simple number comparisons."""
import re
from datetime import datetime

_HHMM = re.compile(r'([01]\d|2[0-3]):([0-5]\d)')


def to_minutes(hhmm):
    """'19:00' -> 1140. Raises ValueError for anything that is not a real HH:MM time."""
    match = _HHMM.fullmatch(hhmm or '')
    if not match:
        raise ValueError(f'Invalid time "{hhmm}": use HH:MM, e.g. 19:00')
    return int(match[1]) * 60 + int(match[2])


def to_hhmm(minutes):
    """1140 -> '19:00'"""
    return f'{minutes // 60:02d}:{minutes % 60:02d}'


def today_iso(now=None):
    """Local date as YYYY-MM-DD."""
    return (now or datetime.now()).date().isoformat()
