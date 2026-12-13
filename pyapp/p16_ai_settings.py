#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''
FilePath: pyapp/p16_ai_settings.py
Description: AI 助手配置的本地持久化

口径：
- 用户在设置页填写的 key 只保存到本机 SQLite，前端之后只拿到“已配置”状态；
- key 落库前用 AES-256-GCM 加密，主密钥单独存放，不写进数据库；
- Windows 主密钥用 DPAPI 绑定当前用户，macOS/Linux 用 0600 权限文件；
- 没点“清除”之前，重启应用仍从 SQLite 解密使用；
- 环境变量仍作为兜底，本地保存的 key 优先。
'''

import base64
import ctypes
import os
import sqlite3
import sys
import threading
import time
from contextlib import closing
from urllib.parse import urlparse

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

import p00_home

DEFAULT_BASE = 'https://api.deepseek.com'
DEFAULT_MODEL = 'deepseek-chat'

def db_path():
    return p00_home.path('settings.sqlite3')


def key_path():
    return p00_home.path('settings.key')

MAX_KEY_CHARS = 512
MAX_BASE_CHARS = 300
MAX_MODEL_CHARS = 100
AAD = b'pyflow.ai.settings.v1'
DB_LOCK = threading.RLock()
KEY_LOCK = threading.RLock()


class SettingsError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code
        self.message = message


def _env(name, *aliases):
    for key in (name, *aliases):
        value = os.environ.get(key)
        if value:
            return value.strip()
    return ''


def _ensure_dir(path):
    directory = os.path.dirname(os.path.abspath(path))
    os.makedirs(directory, exist_ok=True)
    try:
        os.chmod(directory, 0o700)
    except OSError:
        pass


def _harden_file(path):
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass


# ---------------------------------------------------------------- 主密钥


def _dpapi_protect(data):
    '''Windows DPAPI：把主密钥绑到当前登录用户，别的账户解不开。'''
    if sys.platform != 'win32':
        raise SettingsError('KEY_PLATFORM', '当前系统不支持 DPAPI')

    class DataBlob(ctypes.Structure):
        _fields_ = [('cbData', ctypes.c_uint32), ('pbData', ctypes.POINTER(ctypes.c_ubyte))]

    def make_blob(raw):
        buffer = ctypes.create_string_buffer(raw, len(raw))
        return DataBlob(len(raw), ctypes.cast(buffer, ctypes.POINTER(ctypes.c_ubyte))), buffer

    crypt32 = ctypes.windll.crypt32
    kernel32 = ctypes.windll.kernel32
    crypt32.CryptProtectData.argtypes = [
        ctypes.POINTER(DataBlob), ctypes.c_wchar_p, ctypes.POINTER(DataBlob),
        ctypes.c_void_p, ctypes.c_void_p, ctypes.c_uint32, ctypes.POINTER(DataBlob),
    ]
    crypt32.CryptProtectData.restype = ctypes.c_int
    kernel32.LocalFree.argtypes = [ctypes.c_void_p]
    kernel32.LocalFree.restype = ctypes.c_void_p

    source, source_buffer = make_blob(data)
    entropy_raw = b'pyflow-settings-key-v1'
    entropy, entropy_buffer = make_blob(entropy_raw)
    output = DataBlob()
    ok = crypt32.CryptProtectData(
        ctypes.byref(source), 'PyFlow 设置密钥', ctypes.byref(entropy),
        None, None, 0x1, ctypes.byref(output),
    )
    if not ok:
        raise SettingsError('KEY_PROTECT_FAILED', 'Windows DPAPI 无法保护本地密钥')
    try:
        return ctypes.string_at(output.pbData, output.cbData)
    finally:
        kernel32.LocalFree(ctypes.cast(output.pbData, ctypes.c_void_p))


def _dpapi_unprotect(blob):
    if sys.platform != 'win32':
        raise SettingsError('KEY_PLATFORM', '当前系统不支持 DPAPI')

    class DataBlob(ctypes.Structure):
        _fields_ = [('cbData', ctypes.c_uint32), ('pbData', ctypes.POINTER(ctypes.c_ubyte))]

    def make_blob(raw):
        buffer = ctypes.create_string_buffer(raw, len(raw))
        return DataBlob(len(raw), ctypes.cast(buffer, ctypes.POINTER(ctypes.c_ubyte))), buffer

    crypt32 = ctypes.windll.crypt32
    kernel32 = ctypes.windll.kernel32
    crypt32.CryptUnprotectData.argtypes = [
        ctypes.POINTER(DataBlob), ctypes.POINTER(ctypes.c_wchar_p), ctypes.POINTER(DataBlob),
        ctypes.c_void_p, ctypes.c_void_p, ctypes.c_uint32, ctypes.POINTER(DataBlob),
    ]
    crypt32.CryptUnprotectData.restype = ctypes.c_int
    kernel32.LocalFree.argtypes = [ctypes.c_void_p]
    kernel32.LocalFree.restype = ctypes.c_void_p

    source, source_buffer = make_blob(blob)
    entropy_raw = b'pyflow-settings-key-v1'
    entropy, entropy_buffer = make_blob(entropy_raw)
    output = DataBlob()
    description = ctypes.c_wchar_p()
    ok = crypt32.CryptUnprotectData(
        ctypes.byref(source), ctypes.byref(description), ctypes.byref(entropy),
        None, None, 0x1, ctypes.byref(output),
    )
    if not ok:
        raise SettingsError('KEY_DECRYPT_FAILED', 'Windows DPAPI 无法解开本地密钥')
    try:
        return ctypes.string_at(output.pbData, output.cbData)
    finally:
        if description:
            kernel32.LocalFree(ctypes.cast(description, ctypes.c_void_p))
        kernel32.LocalFree(ctypes.cast(output.pbData, ctypes.c_void_p))


def _wrap_master_key(raw):
    if sys.platform == 'win32':
        return b'DPAPI1\n' + _dpapi_protect(raw)
    return b'RAW1\n' + raw


def _unwrap_master_key(blob):
    if blob.startswith(b'DPAPI1\n'):
        return _dpapi_unprotect(blob[len(b'DPAPI1\n'):])
    if blob.startswith(b'RAW1\n'):
        return blob[len(b'RAW1\n'):]
    raise SettingsError('KEY_FORMAT', '本地密钥文件格式无法识别')


def _master_key():
    '''读取或生成 32 字节主密钥；密钥文件与 SQLite 分开存放。'''
    path = key_path()
    with KEY_LOCK:
        if os.path.exists(path):
            with open(path, 'rb') as handle:
                raw = _unwrap_master_key(handle.read())
            if len(raw) != 32:
                raise SettingsError('KEY_FORMAT', '本地密钥长度不对')
            return raw

        _ensure_dir(path)
        raw = os.urandom(32)
        wrapped = _wrap_master_key(raw)
        temp = f'{path}.{os.getpid()}.tmp'
        try:
            with open(temp, 'wb') as handle:
                handle.write(wrapped)
            _harden_file(temp)
            os.replace(temp, path)
            _harden_file(path)
        finally:
            if os.path.exists(temp):
                os.remove(temp)
        return raw


def _seal_secret(text):
    key = _master_key()
    nonce = os.urandom(12)
    encrypted = AESGCM(key).encrypt(nonce, text.encode('utf-8'), AAD)
    return 'v1:' + base64.b64encode(nonce + encrypted).decode('ascii')


def _open_secret(value):
    if not isinstance(value, str) or not value.startswith('v1:'):
        raise SettingsError('KEY_FORMAT', '本地 key 密文格式无法识别')
    try:
        payload = base64.b64decode(value[3:], validate=True)
    except (ValueError, TypeError):
        raise SettingsError('KEY_FORMAT', '本地 key 密文格式无法识别')
    if len(payload) < 12 + 16:
        raise SettingsError('KEY_FORMAT', '本地 key 密文长度不对')
    nonce, encrypted = payload[:12], payload[12:]
    try:
        return AESGCM(_master_key()).decrypt(nonce, encrypted, AAD).decode('utf-8')
    except UnicodeDecodeError:
        raise SettingsError('KEY_DECRYPT_FAILED', '本地 key 解密失败')
    except Exception:
        raise SettingsError('KEY_DECRYPT_FAILED', '本地 key 解密失败，可能主密钥已变化')


def seal_secret(text):
    '''对外复用的本地密文封装（MySQL 连接密码等）：同一把主密钥、同一套 AES-256-GCM。'''
    return _seal_secret(text)


def open_secret(value):
    '''对应 seal_secret；解不开统一抛 SettingsError。'''
    return _open_secret(value)


# ---------------------------------------------------------------- SQLite


def _connect():
    file = db_path()
    _ensure_dir(file)
    db = sqlite3.connect(file, timeout=5)
    db.execute('PRAGMA journal_mode=WAL')
    db.execute('PRAGMA synchronous=NORMAL')
    db.execute('PRAGMA busy_timeout=5000')
    return db


def _ensure_schema(db):
    db.execute('''CREATE TABLE IF NOT EXISTS ai_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        api_key TEXT,
        base_url TEXT NOT NULL,
        model TEXT NOT NULL,
        updated_at INTEGER NOT NULL
    )''')
    db.commit()


def _open_db():
    db = _connect()
    _ensure_schema(db)
    return db


def _harden_db():
    for suffix in ('', '-wal', '-shm'):
        path = db_path() + suffix
        if os.path.exists(path):
            _harden_file(path)


def _read_row():
    try:
        with DB_LOCK, closing(_open_db()) as db:
            return db.execute(
                'SELECT api_key, base_url, model, updated_at FROM ai_settings WHERE id = 1'
            ).fetchone()
    except (OSError, sqlite3.Error) as ex:
        raise SettingsError('DB_ERROR', f'读取本地设置失败：{ex}')


def _write_row(api_key, base_url, model):
    now = int(time.time() * 1000)
    with DB_LOCK, closing(_open_db()) as db:
        db.execute(
            '''INSERT INTO ai_settings(id, api_key, base_url, model, updated_at)
               VALUES(1, ?, ?, ?, ?)
               ON CONFLICT(id) DO UPDATE SET
                 api_key = excluded.api_key,
                 base_url = excluded.base_url,
                 model = excluded.model,
                 updated_at = excluded.updated_at''',
            (api_key, base_url, model, now),
        )
        db.commit()
        _harden_db()
    return now


def _delete_row():
    with DB_LOCK, closing(_open_db()) as db:
        db.execute('DELETE FROM ai_settings WHERE id = 1')
        db.commit()
        _harden_db()


# ---------------------------------------------------------------- 校验


def _normalize_base(value):
    text = str(value or '').strip()
    if not text:
        return ''
    if len(text) > MAX_BASE_CHARS:
        raise SettingsError('INVALID_BASE', f'Base URL 最多 {MAX_BASE_CHARS} 个字符')
    if any(ch.isspace() for ch in text):
        raise SettingsError('INVALID_BASE', 'Base URL 不能包含空白字符')
    parsed = urlparse(text)
    if parsed.scheme not in ('http', 'https') or not parsed.netloc:
        raise SettingsError('INVALID_BASE', 'Base URL 必须是 http(s) 地址')
    if parsed.username or parsed.password:
        raise SettingsError('INVALID_BASE', 'Base URL 不能带用户名或密码')
    if parsed.query or parsed.fragment:
        raise SettingsError('INVALID_BASE', 'Base URL 不能带查询参数或片段')
    return text.rstrip('/')


def _normalize_model(value):
    text = str(value or '').strip()
    if not text:
        return ''
    if len(text) > MAX_MODEL_CHARS:
        raise SettingsError('INVALID_MODEL', f'模型名最多 {MAX_MODEL_CHARS} 个字符')
    if any(ch.isspace() for ch in text):
        raise SettingsError('INVALID_MODEL', '模型名不能包含空白字符')
    return text


def _normalize_key(value):
    text = str(value or '').strip()
    if not text:
        return ''
    if len(text) > MAX_KEY_CHARS:
        raise SettingsError('INVALID_KEY', f'API key 最多 {MAX_KEY_CHARS} 个字符')
    if any(ord(ch) < 32 or ch in '\x7f' for ch in text):
        raise SettingsError('INVALID_KEY', 'API key 不能包含换行或控制字符')
    if len(text) < 8:
        raise SettingsError('INVALID_KEY', 'API key 太短')
    return text


# ---------------------------------------------------------------- 生效配置


def effective_config():
    '''内部使用：返回含明文 key 的配置；绝不把这个 dict 直接回给前端。'''
    error = ''
    key = ''
    source = 'none'
    row = None

    try:
        row = _read_row()
    except SettingsError as ex:
        error = ex.message

    base = _env('PYFLOW_DEEPSEEK_BASE', 'DEEPSEEK_BASE_URL') or DEFAULT_BASE
    model = _env('PYFLOW_DEEPSEEK_MODEL', 'DEEPSEEK_MODEL') or DEFAULT_MODEL
    updated_at = 0

    if row:
        stored_key, stored_base, stored_model, stored_at = row
        updated_at = int(stored_at or 0)
        base = stored_base or base
        model = stored_model or model
        if stored_key:
            try:
                key = _open_secret(stored_key)
                source = 'local'
            except SettingsError as ex:
                error = ex.message
                source = 'error'

    if not key:
        env_key = _env('PYFLOW_DEEPSEEK_KEY', 'DEEPSEEK_API_KEY')
        if env_key:
            key = env_key
            source = 'env'

    return {
        'key': key,
        'base': base.rstrip('/'),
        'model': model,
        'configured': bool(key),
        'keySource': source,
        'envConfigured': bool(_env('PYFLOW_DEEPSEEK_KEY', 'DEEPSEEK_API_KEY')),
        'updatedAt': updated_at,
        'error': error,
    }


def status():
    '''前端可读状态：只返回是否存在、来源、地址、模型，绝不返回 key。'''
    cfg = effective_config()
    result = {
        'ok': True,
        'configured': cfg['configured'],
        'keySource': cfg['keySource'],
        'envConfigured': cfg['envConfigured'],
        'baseUrl': cfg['base'],
        'model': cfg['model'],
        'updatedAt': cfg['updatedAt'],
        'storage': 'sqlite',
    }
    if cfg['error']:
        result['error'] = cfg['error']
    return result


def save(payload):
    '''保存设置。apiKey 留空表示沿用已保存的 key；首次保存必须给 key。'''
    if not isinstance(payload, dict):
        return {'ok': False, 'error': {'code': 'INVALID_INPUT', 'message': '请求体必须是对象'}}

    try:
        row = _read_row()
        existing_key = row[0] if row else None
        existing_base = row[1] if row else ''
        existing_model = row[2] if row else ''

        api_key = _normalize_key(payload.get('apiKey'))
        base_value = _normalize_base(payload.get('baseUrl')) or existing_base or DEFAULT_BASE
        model_value = _normalize_model(payload.get('model')) or existing_model or DEFAULT_MODEL

        if api_key:
            encrypted = _seal_secret(api_key)
        else:
            encrypted = existing_key
            if encrypted:
                _open_secret(encrypted)  # 确认旧密文还能解，避免把坏数据继续保存
            elif not _env('PYFLOW_DEEPSEEK_KEY', 'DEEPSEEK_API_KEY'):
                return {
                    'ok': False,
                    'error': {'code': 'NO_KEY', 'message': '请填写 API key'},
                }

        _write_row(encrypted, base_value, model_value)
    except SettingsError as ex:
        return {'ok': False, 'error': {'code': ex.code, 'message': ex.message}}
    except (OSError, sqlite3.Error) as ex:
        return {'ok': False, 'error': {'code': 'DB_ERROR', 'message': f'保存本地设置失败：{ex}'}}

    return status()


def clear():
    '''删除本地保存的 key 和地址配置；环境变量仍按原逻辑兜底。'''
    try:
        _delete_row()
    except (OSError, sqlite3.Error, SettingsError) as ex:
        return {'ok': False, 'error': {'code': 'DB_ERROR', 'message': f'清除本地设置失败：{ex}'}}
    return status()
