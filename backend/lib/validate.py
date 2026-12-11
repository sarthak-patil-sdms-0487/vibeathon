"""Input checks shared by both APIs. Each returns the clean value or raises
ApiError(400) with a message that can be shown to the user as is."""
import re
from datetime import date

from backend.lib.errors import ApiError
from backend.lib.timeutil import to_minutes

_DATE = re.compile(r'\d{4}-\d{2}-\d{2}')
_PHONE_CHARS = re.compile(r'[\d\s()+.\-]*')


def _bad(message):
    return ApiError(400, message)


def parse_date(value):
    text = str(value or '').strip()
    if not _DATE.fullmatch(text):
        raise _bad('Date must be YYYY-MM-DD.')
    try:
        date.fromisoformat(text)
    except ValueError:
        raise _bad(f'{text} is not a real date.') from None
    return text


def parse_time(value):
    try:
        return to_minutes(str(value or '').strip())
    except ValueError:
        raise _bad('Time must be HH:MM, e.g. 19:00.') from None


def parse_party_size(value):
    try:
        size = int(str(value).strip())
    except (TypeError, ValueError):
        raise _bad('Number of guests must be a whole number.') from None
    if not 1 <= size <= 50:
        raise _bad('Number of guests must be between 1 and 50.')
    return size


def parse_name(value, required=True):
    name = ' '.join(str(value or '').split())
    if not name and required:
        raise _bad('Please enter a name.')
    if len(name) > 60:
        raise _bad('Name must be 60 characters or fewer.')
    return name


def parse_phone(value):
    phone = str(value or '').strip()
    digits = re.sub(r'\D', '', phone)
    if not (7 <= len(digits) <= 15) or not _PHONE_CHARS.fullmatch(phone):
        raise _bad('Please enter a valid phone number (7 to 15 digits).')
    return phone


def parse_phone4(value):
    text = str(value or '').strip()
    if not re.fullmatch(r'\d{4}', text):
        raise _bad('Enter the last 4 digits of your phone number.')
    return text


def parse_code(value):
    return str(value or '').strip().upper()


def parse_notes(value):
    notes = ' '.join(str(value or '').split())
    if len(notes) > 200:
        raise _bad('Notes must be 200 characters or fewer.')
    return notes


def parse_number(value, label, *, low, high, whole=False):
    """A number between low and high (inclusive) with a clear message."""
    try:
        number = float(value)
    except (TypeError, ValueError):
        raise _bad(f'{label} must be a number.') from None
    if number != number or not (low <= number <= high):  # NaN check, then range
        raise _bad(f'{label} must be between {low:g} and {high:g}.')
    if whole:
        if number != int(number):
            raise _bad(f'{label} must be a whole number.')
        return int(number)
    return round(number, 2)


def parse_label(value, label='Label', max_length=20):
    text = ' '.join(str(value or '').split())
    if not text:
        raise _bad(f'Please enter a {label.lower()}.')
    if len(text) > max_length:
        raise _bad(f'{label} must be {max_length} characters or fewer.')
    return text
