import sys
from pathlib import Path

import pytest
import requests

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import ai_chat
import p11_ai_settings as ai_settings


@pytest.fixture(autouse=True)
def isolated_settings(tmp_path, monkeypatch):
    monkeypatch.setattr(ai_settings, 'DB_PATH', str(tmp_path / 'settings.sqlite3'))
    monkeypatch.setattr(ai_settings, 'KEY_PATH', str(tmp_path / 'settings.key'))


def clear_env(monkeypatch):
    for name in (
        'PYFLOW_DEEPSEEK_KEY', 'DEEPSEEK_API_KEY',
        'PYFLOW_DEEPSEEK_BASE', 'DEEPSEEK_BASE_URL',
        'PYFLOW_DEEPSEEK_MODEL', 'DEEPSEEK_MODEL',
    ):
        monkeypatch.delenv(name, raising=False)


class FakeResponse:
    def __init__(self, status_code=200, payload=None, text=''):
        self.status_code = status_code
        self._payload = payload
        self.text = text

    def json(self):
        if self._payload is None:
            raise ValueError('not json')
        return self._payload


def test_status_does_not_expose_key(monkeypatch):
    clear_env(monkeypatch)
    monkeypatch.setenv('DEEPSEEK_API_KEY', 'sk-secret')
    result = ai_chat.status()
    assert result['ok'] is True
    assert result['configured'] is True
    assert 'key' not in result
    assert 'sk-secret' not in str(result)


def test_chat_without_key_returns_no_key(monkeypatch):
    clear_env(monkeypatch)
    result = ai_chat.chat({'messages': [{'role': 'user', 'content': 'hi'}]})
    assert result['ok'] is False
    assert result['error']['code'] == 'NO_KEY'


def test_chat_validates_messages(monkeypatch):
    clear_env(monkeypatch)
    monkeypatch.setenv('DEEPSEEK_API_KEY', 'sk-test')
    result = ai_chat.chat({'messages': [{'role': 'system', 'content': 'hi'}]})
    assert result['ok'] is False
    assert result['error']['code'] == 'INVALID_INPUT'

    result = ai_chat.chat({'messages': [{'role': 'user', 'content': ''}]})
    assert result['ok'] is False
    assert result['error']['code'] == 'INVALID_INPUT'


def test_chat_calls_deepseek_and_returns_content(monkeypatch):
    clear_env(monkeypatch)
    monkeypatch.setenv('DEEPSEEK_API_KEY', 'sk-test')
    monkeypatch.setenv('DEEPSEEK_BASE_URL', 'https://api.deepseek.com/v1')
    monkeypatch.setenv('DEEPSEEK_MODEL', 'deepseek-chat')

    captured = {}

    def fake_post(url, headers=None, json=None, timeout=None):
        captured.update({'url': url, 'headers': headers, 'json': json, 'timeout': timeout})
        return FakeResponse(payload={
            'model': 'deepseek-chat',
            'choices': [{'message': {'role': 'assistant', 'content': '你好'}}],
            'usage': {'total_tokens': 8},
        })

    monkeypatch.setattr(ai_chat.requests, 'post', fake_post)
    result = ai_chat.chat({'messages': [{'role': 'user', 'content': '你好'}]})

    assert result['ok'] is True
    assert result['content'] == '你好'
    assert result['usage'] == {'total_tokens': 8}
    assert captured['url'] == 'https://api.deepseek.com/v1/chat/completions'
    assert captured['headers']['Authorization'] == 'Bearer sk-test'
    assert captured['json']['messages'][0]['role'] == 'system'
    assert captured['json']['messages'][-1] == {'role': 'user', 'content': '你好'}
    assert 'sk-test' not in str(result)


def test_chat_maps_http_error(monkeypatch):
    clear_env(monkeypatch)
    monkeypatch.setenv('DEEPSEEK_API_KEY', 'sk-test')

    def fake_post(url, headers=None, json=None, timeout=None):
        return FakeResponse(status_code=401, payload={'error': {'message': 'invalid key'}})

    monkeypatch.setattr(ai_chat.requests, 'post', fake_post)
    result = ai_chat.chat({'messages': [{'role': 'user', 'content': 'hi'}]})

    assert result['ok'] is False
    assert result['error']['code'] == 'HTTP_401'
    assert result['error']['message'] == 'invalid key'


def test_chat_maps_timeout(monkeypatch):
    clear_env(monkeypatch)
    monkeypatch.setenv('DEEPSEEK_API_KEY', 'sk-test')

    def fake_post(url, headers=None, json=None, timeout=None):
        raise requests.Timeout('slow')

    monkeypatch.setattr(ai_chat.requests, 'post', fake_post)
    result = ai_chat.chat({'messages': [{'role': 'user', 'content': 'hi'}]})

    assert result['ok'] is False
    assert result['error']['code'] == 'TIMEOUT'
