"""AI provider settings, read from the environment (.env). Nothing is hard-coded:
no provider, model or key. VLM and LLM are configured independently.

    VLM_API_KEY, VLM_MODEL, VLM_BASE_URL   -> camera / image analysis
    LLM_API_KEY, LLM_MODEL, LLM_BASE_URL   -> insights, assistant, seating

A service runs live when its MODEL and BASE_URL are set (the key may be empty
for local servers that need none). Otherwise it runs in labelled simulation mode.
"""
import os
from dataclasses import dataclass, field
from urllib.parse import urlparse

from backend import config


@dataclass(frozen=True)
class ProviderSettings:
    api_key: str = ''
    model: str = ''
    base_url: str = ''

    @property
    def configured(self):
        return bool(self.model and self.base_url)

    def public(self):
        """Safe to show in the UI: never includes the key."""
        return {
            'configured': self.configured, 'mode': 'live' if self.configured else 'simulation',
            'model': self.model or None, 'provider': urlparse(self.base_url).hostname if self.base_url else None,
            'keySet': bool(self.api_key),
        }


@dataclass(frozen=True)
class AISettings:
    vlm: ProviderSettings = field(default_factory=ProviderSettings)
    llm: ProviderSettings = field(default_factory=ProviderSettings)
    timeout: float = config.AI_TIMEOUT_SECONDS


def load_ai_settings(env=None):
    env = os.environ if env is None else env

    def read(prefix):
        return ProviderSettings(
            api_key=(env.get(f'{prefix}_API_KEY') or '').strip(),
            model=(env.get(f'{prefix}_MODEL') or '').strip(),
            base_url=(env.get(f'{prefix}_BASE_URL') or '').strip().rstrip('/'),
        )

    return AISettings(vlm=read('VLM'), llm=read('LLM'))
