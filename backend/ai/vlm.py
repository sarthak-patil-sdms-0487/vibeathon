"""Vision model (VLM) service: reads a photo of the dining room and reports,
per table, how many people sit there and whether it needs cleaning."""
import base64

from backend.ai.client import AIError, ChatClient, extract_json

PROMPT = (
    'You are the camera analyst for a restaurant dining room. Look at the photo and report on each listed table '
    'that you can actually see: how many people are sitting at it, whether it is occupied, and whether it needs '
    'cleaning (used plates, glasses or napkins left with no guests). Skip tables you cannot see. '
    'Reply with JSON only, in this shape: '
    '{"tables": [{"label": "T1", "people": 0, "occupied": false, "needsCleaning": false, "confidence": 0.0}]}'
)


def normalise(items, known_labels):
    """Keep only well-formed readings for tables we know."""
    result = []
    for item in items if isinstance(items, list) else []:
        if not isinstance(item, dict):
            continue
        label = str(item.get('label', '')).strip().upper()
        if label not in known_labels:
            continue
        try:
            people = max(0, min(30, int(item.get('people', 0) or 0)))
        except (TypeError, ValueError):
            people = 0
        try:
            confidence = max(0.0, min(1.0, float(item['confidence']))) if item.get('confidence') is not None else None
        except (TypeError, ValueError):
            confidence = None
        occupied = item.get('occupied')
        result.append({'label': label, 'people': people,
                       'occupied': bool(occupied) if occupied is not None else people > 0,
                       'needsCleaning': bool(item.get('needsCleaning', False)), 'confidence': confidence})
    return result


class VLMService:
    def __init__(self, settings, transport=None, timeout=30):
        self.settings = settings
        self.client = ChatClient(settings, transport, timeout)

    @property
    def configured(self):
        return self.settings.configured

    def public(self):
        return self.settings.public()

    def analyze(self, image_bytes, mime, tables):
        if not image_bytes:
            raise AIError('No image to analyse.')
        listing = '\n'.join(f"- {t['label']}: {t['capacity']} seats, {t['zone']}" for t in tables)
        data_url = f"data:{mime or 'image/jpeg'};base64,{base64.b64encode(image_bytes).decode('ascii')}"
        messages = [
            {'role': 'system', 'content': PROMPT},
            {'role': 'user', 'content': [
                {'type': 'text', 'text': f'Tables in this room:\n{listing}'},
                {'type': 'image_url', 'image_url': {'url': data_url}},
            ]},
        ]
        reply = self.client.chat(messages, max_tokens=1500)
        return normalise(extract_json(reply).get('tables'), {t['label'] for t in tables})
