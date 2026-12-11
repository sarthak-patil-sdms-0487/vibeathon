"""Text model (LLM) service: plain replies and JSON replies."""
from backend.ai.client import ChatClient, extract_json


class LLMService:
    def __init__(self, settings, transport=None, timeout=30):
        self.settings = settings
        self.client = ChatClient(settings, transport, timeout)

    @property
    def configured(self):
        return self.settings.configured

    def public(self):
        return self.settings.public()

    def reply(self, messages, max_tokens=900):
        return self.client.chat(messages, max_tokens=max_tokens)

    def json(self, system, user, max_tokens=1200):
        text = self.client.chat([{'role': 'system', 'content': system}, {'role': 'user', 'content': user}],
                                max_tokens=max_tokens)
        return extract_json(text)
