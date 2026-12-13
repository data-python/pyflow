#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''
FilePath: pyapp/p12_ui_state.py
Description: 界面状态的持久化（SQLite）

为什么搬到 SQLite 而不是继续用 localStorage：
- 助手对话历史原来只活在前端内存里，关窗口就没了；
- 收藏虽在 localStorage，但它落在 <配置目录>/webview 里，「清除站点数据」
  会把整个目录删掉，收藏跟着丢；换 PYFLOW_HOME 也是全会话清零。
- 装新包不丢的前提是「数据在 ~/.pyflow 里」，而不在安装目录、也不在 WebView 的 profile 里。

口径：
- 一张 kv 表，key 走白名单，未知 key 直接拒绝，别让前端随手往里塞东西；
- payload 是 JSON 字符串，单键上限 4MB，超了拒绝而不是截断（截断的对话没法续聊）；
- WAL + synchronous=NORMAL：写的是界面状态，不值得每键 fsync。
'''

import json
import os
import sqlite3
import threading
import time

import p00_home

MAX_PAYLOAD_BYTES = 4 * 1024 * 1024
# 白名单：前端每多存一类界面状态，这里就得跟着加一个，
# 免得这接口长成随手可写的通用存储。
KEYS = ('favorites', 'chat', 'execProfile', 'assistantHost')
_lock = threading.RLock()


def db_path():
    return p00_home.path('ui_state.sqlite3')


def _connect():
    file = db_path()
    os.makedirs(os.path.dirname(file), exist_ok=True)
    db = sqlite3.connect(file, timeout=5)
    db.execute('PRAGMA journal_mode=WAL')
    db.execute('PRAGMA synchronous=NORMAL')
    db.execute('PRAGMA busy_timeout=5000')
    return db


def _ensure_schema(db):
    db.execute('''CREATE TABLE IF NOT EXISTS ui_state (
        key TEXT PRIMARY KEY,
        payload TEXT NOT NULL,
        updated_at INTEGER NOT NULL
    )''')


def _check_key(key):
    text = str(key or '').strip()
    if text not in KEYS:
        raise ValueError(f'不允许的界面状态 key：{text or "(空)"}')
    return text


def get(key):
    '''读一条；没存过返回 value=None，让前端自己决定要不要补默认值。'''
    try:
        name = _check_key(key)
    except ValueError as ex:
        return {'ok': False, 'error': str(ex), 'errorCode': 'BAD_KEY'}
    with _lock:
        with _connect() as db:
            _ensure_schema(db)
            row = db.execute('SELECT payload, updated_at FROM ui_state WHERE key = ?', (name,)).fetchone()
    if not row:
        return {'ok': True, 'key': name, 'value': None, 'updatedAt': 0}
    try:
        value = json.loads(row[0])
    except ValueError:
        # 库里的东西坏了不能拖垮启动：当没存过，让前端走默认值
        return {'ok': True, 'key': name, 'value': None, 'updatedAt': 0, 'corrupted': True}
    return {'ok': True, 'key': name, 'value': value, 'updatedAt': int(row[1] or 0)}


def put(key, payload=None):
    '''整条覆盖写。payload 必须是 JSON 可序列化的值。'''
    try:
        name = _check_key(key)
    except ValueError as ex:
        return {'ok': False, 'error': str(ex), 'errorCode': 'BAD_KEY'}
    if payload is None:
        return {'ok': False, 'error': '没有要保存的内容', 'errorCode': 'EMPTY'}
    try:
        text = json.dumps(payload, ensure_ascii=False, separators=(',', ':'))
    except (TypeError, ValueError) as ex:
        return {'ok': False, 'error': f'内容不能序列化成 JSON：{ex}', 'errorCode': 'BAD_PAYLOAD'}
    if len(text.encode('utf-8')) > MAX_PAYLOAD_BYTES:
        return {'ok': False,
                'error': f'内容超过 {MAX_PAYLOAD_BYTES // (1024 * 1024)}MB，没有保存；请先清掉旧对话再试',
                'errorCode': 'TOO_LARGE'}
    now = int(time.time() * 1000)
    with _lock:
        with _connect() as db:
            _ensure_schema(db)
            db.execute(
                'INSERT INTO ui_state (key, payload, updated_at) VALUES (?, ?, ?) '
                'ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at',
                (name, text, now),
            )
    return {'ok': True, 'key': name, 'bytes': len(text.encode('utf-8')), 'updatedAt': now}


def clear(key):
    try:
        name = _check_key(key)
    except ValueError as ex:
        return {'ok': False, 'error': str(ex), 'errorCode': 'BAD_KEY'}
    with _lock:
        with _connect() as db:
            _ensure_schema(db)
            db.execute('DELETE FROM ui_state WHERE key = ?', (name,))
    return {'ok': True, 'key': name}
