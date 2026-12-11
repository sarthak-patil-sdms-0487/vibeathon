"""Provider-neutral chat client over plain HTTP (standard library only).

Speaks the OpenAI-compatible Chat Completions format
(POST {BASE_URL}/chat/completions), which many hosted providers and local
model servers accept. A provider with a different format gets its own
adapter here; nothing else in the app changes.

`transport` is injectable so tests never touch the network.
"""
import json
import re
import urllib.error
import urllib.request


class AIError(Exception):
    """Any failure talking to an AI provider. The app falls back to simulation."""


def http_transport(url, headers, payload, timeout):
    request = urllib.request.Request(url, data=json.dumps(payload).encode(), headers=headers, method='POST')
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return json.loads(response.read().decode('utf-8'))
    except urllib.error.HTTPError as error:
        detail = error.read().decode('utf-8', 'replace')[:300]
        try:
            detail = json.loads(detail).get('error', {}).get('message', detail)
        except (ValueError, AttributeError):
            pass
        raise AIError(f'HTTP {error.code} from provider: {detail}') from None
    except (urllib.error.URLError, TimeoutError, OSError) as error:
        raise AIError(f'Could not reach the provider: {getattr(error, "reason", error)}') from None
    except ValueError:
        raise AIError('The provider returned a response that is not JSON.') from None


class ChatClient:
    def __init__(self, settings, transport=None, timeout=30):
        self.settings, self.transport, self.timeout = settings, transport or http_transport, timeout

    def chat(self, messages, *, max_tokens=900):
        if not self.settings.configured:
            raise AIError('Not configured.')
        headers = {'Content-Type': 'application/json', 'Accept': 'application/json'}
        if self.settings.api_key:
            headers['Authorization'] = f'Bearer {self.settings.api_key}'
        payload = {'model': self.settings.model, 'messages': messages, 'max_tokens': max_tokens}
        data = self.transport(f'{self.settings.base_url}/chat/completions', headers, payload, self.timeout)
        try:
            content = data['choices'][0]['message']['content']
        except (KeyError, IndexError, TypeError):
            raise AIError('Unexpected response shape from the provider.') from None
        if isinstance(content, list):  # some providers return content parts
            content = ''.join(part.get('text', '') for part in content if isinstance(part, dict))
        if not content or not str(content).strip():
            raise AIError('The provider returned an empty reply.')
        return str(content).strip()


def extract_json(text):
    """The first JSON object in a reply, tolerating ```json fences and prose around it."""
    fenced = re.search(r'```(?:json)?\s*(\{.*?\})\s*```', text, re.S)
    candidate = fenced.group(1) if fenced else text[text.find('{'):text.rfind('}') + 1]
    try:
        data = json.loads(candidate)
    except ValueError:
        raise AIError('The reply did not contain valid JSON.') from None
    if not isinstance(data, dict):
        raise AIError('The reply JSON was not an object.')
    return data
