"""All business settings in one place so the demo is easy to tune.

Values from a local `.env` file are loaded into the environment first
(existing environment variables win). See .env.example.
"""
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def load_dotenv(path):
    """Tiny .env reader: KEY=VALUE lines, # comments, optional quotes."""
    path = Path(path)
    if not path.is_file():
        return
    for line in path.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith('#') or '=' not in line:
            continue
        key, value = line.split('=', 1)
        key, value = key.strip(), value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in '"\'':
            value = value[1:-1]
        os.environ.setdefault(key, value)


load_dotenv(ROOT / '.env')

FRONTEND_DIR = ROOT / 'frontend'
PORT = int(os.environ.get('PORT', 4000))  # 3000 is taken by another app on this machine
DB_PATH = os.environ.get('DB_PATH', str(ROOT / 'data' / 'restaurant.db'))

RESTAURANT_NAME = 'Bistro'  # synthetic restaurant
HOLD_MINUTES = 90                # every booking holds its table this long
SLOT_STEP_MINUTES = 30           # guests pick times on this grid
FIRST_SEATING = '17:00'
LAST_SEATING = '21:30'
LATE_GRACE_MINUTES = 15          # "running late" / overdue window
GUEST_MAX_EXTRA_SEATS = 2        # a guest picking a table in 3D may leave at most 2 seats empty

# Floors of the 3D restaurant. Table positions are metres from the centre of the building.
FLOORS = [{'level': 0, 'name': 'Ground floor'}, {'level': 1, 'name': 'First floor'}]
FLOOR_BOUNDS = {'x': (-11.5, 11.5), 'z': (-7.5, 7.8)}
SERVICE_STATUSES = ('available', 'cleaning', 'out_of_service')
CLEANING_MINUTES = 10            # a table freed less than this long ago still needs cleaning

# Money (synthetic). Costs used for table-wise profitability.
CURRENCY = os.environ.get('CURRENCY', '$')
TAX_RATE = 0.08
LABOR_COST_PER_COVER = 6.00      # service staff time per guest
OVERHEAD_PER_SEATING = 4.00      # linen, cleaning, utilities per table turn

# AI: see backend/ai/settings.py. Keys are read from the environment only.
AI_TIMEOUT_SECONDS = float(os.environ.get('AI_TIMEOUT_SECONDS', 30))
