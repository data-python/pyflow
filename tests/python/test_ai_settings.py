import os
import sqlite3

import pytest

import ai_chat
import p11_ai_settings as ai_settings

ENV_NAMES = (
    'PYFLOW_DEEPSEEK_KEY', 'DEEPSEEK_API_KEY',
    'PYFLOW_DEEPSEEK_BASE', 'DEEPSEEK_BASE_URL',
    'PYFLOW_DEEPSEEK_MODEL', 'DEEPSEEK_MODEL',
)


@pytest.fixture(autouse=True)
def isolated_settings(tmp_path, monkeypatch):
    """每个用例独立数据库和主密钥，不碰开发者真实的 ~/.pyflow。"""
    monkeypatch.setattr(ai_settings, 'DB_PATH', str(tmp_path / 'settings.sqlite3'))
    monkeypatch.setattr(ai_settings, 'KEY_PATH', str(tmp_path / 'settings.key'))
    for name in ENV_NAMES:
        monkeypatch.delenv(name, raising=False)


def save_key(key='sk-local-secret-1234', base='https://api.deepseek.com', model='deepseek-chat'):
    return ai_settings.save({'apiKey': key, 'baseUrl': base, 'model': model})


def test_save_encrypts_key_and_status_never_exposes_it():
    result = save_key()
    assert result['ok'] is True
    assert result['configured'] is True
    assert result['keySource'] == 'local'
    assert 'sk-local-secret' not in str(result)
    assert 'apiKey' not in result
    assert 'key' not in result

    cfg = ai_settings.effective_config()
    assert cfg['key'] == 'sk-local-secret-1234'
    assert cfg['configured'] is True

    with sqlite3.connect(ai_settings.DB_PATH) as db:
        encrypted = db.execute('SELECT api_key FROM ai_settings WHERE id = 1').fetchone()[0]
    assert encrypted.startswith('v1:')
    assert 'sk-local-secret' not in encrypted

    for suffix in ('', '-wal', '-shm'):
        path = ai_settings.DB_PATH + suffix
        if os.path.exists(path):
            assert b'sk-local-secret' not in open(path, 'rb').read()


def test_saved_key_survives_new_connections_and_reads():
    save_key('sk-persist-1234')
    # 没有进程内缓存；每次 status / chat 都重新读 SQLite，模拟重启后的读取路径
    for _ in range(3):
        cfg = ai_settings.effective_config()
        assert cfg['key'] == 'sk-persist-1234'
        assert cfg['keySource'] == 'local'


def test_blank_key_keeps_existing_and_clear_removes_it():
    save_key('sk-keep-1234', base='https://api.deepseek.com/v1', model='deepseek-chat')
    result = ai_settings.save({'apiKey': '', 'baseUrl': 'https://api.deepseek.com/v2', 'model': 'deepseek-chat'})
    assert result['ok'] is True
    assert result['configured'] is True
    cfg = ai_settings.effective_config()
    assert cfg['key'] == 'sk-keep-1234'
    assert cfg['base'] == 'https://api.deepseek.com/v2'

    cleared = ai_settings.clear()
    assert cleared['ok'] is True
    assert cleared['configured'] is False
    assert cleared['keySource'] == 'none'
    with sqlite3.connect(ai_settings.DB_PATH) as db:
        assert db.execute('SELECT COUNT(*) FROM ai_settings').fetchone()[0] == 0


def test_first_save_without_key_is_rejected():
    result = ai_settings.save({'apiKey': '', 'baseUrl': 'https://api.deepseek.com'})
    assert result['ok'] is False
    assert result['error']['code'] == 'NO_KEY'


def test_env_fallback_and_local_key_precedence(monkeypatch):
    monkeypatch.setenv('DEEPSEEK_API_KEY', 'sk-env-1234')
    status = ai_settings.status()
    assert status['configured'] is True
    assert status['keySource'] == 'env'

    save_key('sk-local-1234')
    assert ai_settings.status()['keySource'] == 'local'
    assert ai_settings.effective_config()['key'] == 'sk-local-1234'

    ai_settings.clear()
    assert ai_settings.status()['keySource'] == 'env'
    assert ai_settings.effective_config()['key'] == 'sk-env-1234'


def test_validation_rejects_bad_base_model_and_key():
    for payload in (
        {'apiKey': 'sk-valid-1234', 'baseUrl': 'ftp://api.deepseek.com'},
        {'apiKey': 'sk-valid-1234', 'baseUrl': 'https://api.deepseek.com?x=1'},
        {'apiKey': 'sk-valid-1234', 'model': 'deepseek chat'},
        {'apiKey': 'short', 'model': 'deepseek-chat'},
        {'apiKey': 'sk-valid-1234\nsecond', 'model': 'deepseek-chat'},
    ):
        result = ai_settings.save(payload)
        assert result['ok'] is False, payload
        assert result['error']['code'].startswith('INVALID')


def test_corrupt_ciphertext_reports_config_error_instead_of_crashing():
    save_key('sk-valid-1234')
    with sqlite3.connect(ai_settings.DB_PATH) as db:
        db.execute("UPDATE ai_settings SET api_key = 'v1:broken' WHERE id = 1")
        db.commit()

    status = ai_settings.status()
    assert status['configured'] is False
    assert status['keySource'] == 'error'
    assert '本地 key' in status['error']

    reply = ai_chat.chat({'messages': [{'role': 'user', 'content': 'hi'}]})
    assert reply['ok'] is False
    assert reply['error']['code'] == 'CONFIG_ERROR'
    assert 'sk-valid-1234' not in str(reply)


def test_master_key_file_is_private():
    save_key()
    mode = os.stat(ai_settings.KEY_PATH).st_mode & 0o777
    if os.name == 'posix':
        assert mode == 0o600


def test_chat_uses_saved_key_until_cleared(monkeypatch):
    save_key('sk-chat-secret-1234')
    captured = {}

    class Reply:
        status_code = 200
        text = ''

        def json(self):
            return {
                'model': 'deepseek-chat',
                'choices': [{'message': {'role': 'assistant', 'content': 'ok'}}],
            }

    def fake_post(url, headers=None, json=None, timeout=None):
        captured['headers'] = headers
        return Reply()

    monkeypatch.setattr(ai_chat.requests, 'post', fake_post)
    result = ai_chat.chat({'messages': [{'role': 'user', 'content': 'hi'}]})
    assert result['ok'] is True
    assert captured['headers']['Authorization'] == 'Bearer sk-chat-secret-1234'

    ai_settings.clear()
    refused = ai_chat.chat({'messages': [{'role': 'user', 'content': 'hi'}]})
    assert refused['ok'] is False
    assert refused['error']['code'] == 'NO_KEY'
