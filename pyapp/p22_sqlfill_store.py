#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''
FilePath: pyapp/p22_sqlfill_store.py
Description: SQL 挖空填充工具的页签持久化（SQLite）

口径（_todo/20261207-sqlfill.md）：
- 每个页签独立保存一份面板状态（原始 SQL、参数值/类型、条件决策、循环行、MySQL 模式）；
- 列表只返回元数据，payload 按需读取，避免开十几个页签时一次性搬运所有 SQL；
- 保存由前端防抖后调用，写库用 WAL + synchronous=NORMAL，避免每敲一个字都 fsync；
- 页签名可重命名、页签可增删；active 按 mode 各记一份，重启后回到上次页签；
- payload 非法或缺字段时宁可报错也不写坏已有数据。
'''

import json
import os
import sqlite3
import threading
import time
import uuid
from contextlib import closing

import p00_home


def db_path():
    return p00_home.path('sqlfill.sqlite3')
MODES = ('mybatis', 'beetlsql')
MODE_ALIASES = {'beetl': 'beetlsql'}
MAX_PAYLOAD_BYTES = 4 * 1024 * 1024
MAX_TITLE = 50
_lock = threading.RLock()


def _connect():
    file = db_path()
    os.makedirs(os.path.dirname(file), exist_ok=True)
    db = sqlite3.connect(file, timeout=5)
    db.execute('PRAGMA journal_mode=WAL')
    db.execute('PRAGMA synchronous=NORMAL')
    db.execute('PRAGMA busy_timeout=5000')
    return db


def _ensure_schema(db):
    db.execute('''CREATE TABLE IF NOT EXISTS sqlfill_tabs (
        id TEXT PRIMARY KEY,
        mode TEXT NOT NULL,
        title TEXT NOT NULL,
        payload TEXT NOT NULL,
        sort_order INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    )''')
    db.execute('CREATE INDEX IF NOT EXISTS idx_sqlfill_tabs_mode ON sqlfill_tabs(mode, sort_order)')
    db.execute('CREATE TABLE IF NOT EXISTS sqlfill_ui (key TEXT PRIMARY KEY, value TEXT NOT NULL)')


def _check_mode(mode):
    mode = MODE_ALIASES.get(mode, mode)
    if mode not in MODES:
        raise ValueError('未知的填充模式')
    return mode


def _normalize_title(title, fallback='未命名'):
    text = str(title or '').strip()
    if not text:
        text = fallback
    if len(text) > MAX_TITLE:
        text = text[:MAX_TITLE]
    return text


def _dump_payload(payload):
    if not isinstance(payload, dict):
        raise ValueError('页签状态必须是对象')
    text = json.dumps(payload, ensure_ascii=False, separators=(',', ':'))
    if len(text.encode('utf-8')) > MAX_PAYLOAD_BYTES:
        raise ValueError('页签内容过大，无法保存')
    return text


def _row_to_tab(row):
    return {
        'id': row[0], 'title': row[1], 'payload': json.loads(row[2]),
        'sortOrder': row[3], 'createdAt': row[4], 'updatedAt': row[5],
    }


def _active_key(mode):
    return f'active:{mode}'


def _read_active(db, mode):
    row = db.execute('SELECT value FROM sqlfill_ui WHERE key = ?', (_active_key(mode),)).fetchone()
    return row[0] if row else ''


def _set_active(db, mode, tab_id):
    db.execute('INSERT INTO sqlfill_ui(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
               (_active_key(mode), tab_id))


def list_tabs(mode):
    '''只返回页签元数据 + 上次激活的 id，不搬运 payload。'''
    try:
        mode = _check_mode(mode)
        with _lock, closing(_connect()) as db, db:
            _ensure_schema(db)
            rows = db.execute('SELECT id, title, updated_at FROM sqlfill_tabs WHERE mode = ? ORDER BY sort_order, created_at',
                              (mode,)).fetchall()
            active = _read_active(db, mode)
            ids = {row[0] for row in rows}
            if active not in ids:
                active = rows[0][0] if rows else ''
            return {'ok': True, 'tabs': [{'id': row[0], 'title': row[1], 'updatedAt': row[2]} for row in rows], 'activeId': active}
    except (OSError, sqlite3.Error, ValueError, TypeError) as ex:
        return {'ok': False, 'error': f'读取页签失败：{ex}'}


def get_tab(mode, tab_id):
    try:
        mode = _check_mode(mode)
        with _lock, closing(_connect()) as db, db:
            _ensure_schema(db)
            row = db.execute('SELECT id, title, payload, sort_order, created_at, updated_at FROM sqlfill_tabs WHERE mode = ? AND id = ?',
                             (mode, str(tab_id))).fetchone()
            if not row:
                return {'ok': False, 'error': '页签不存在'}
            return {'ok': True, 'tab': _row_to_tab(row)}
    except (OSError, sqlite3.Error, ValueError, TypeError) as ex:
        return {'ok': False, 'error': f'读取页签失败：{ex}'}


def create_tab(mode, title=None, payload=None):
    try:
        mode = _check_mode(mode)
        payload_text = _dump_payload({} if payload is None else payload)
        now = int(time.time() * 1000)
        tab_id = uuid.uuid4().hex
        with _lock, closing(_connect()) as db, db:
            _ensure_schema(db)
            order = db.execute('SELECT COALESCE(MAX(sort_order), 0) + 1 FROM sqlfill_tabs WHERE mode = ?', (mode,)).fetchone()[0]
            db.execute('INSERT INTO sqlfill_tabs(id, mode, title, payload, sort_order, created_at, updated_at) VALUES(?, ?, ?, ?, ?, ?, ?)',
                       (tab_id, mode, _normalize_title(title), payload_text, order, now, now))
            _set_active(db, mode, tab_id)
            return {'ok': True, 'tab': {'id': tab_id, 'title': _normalize_title(title), 'payload': json.loads(payload_text),
                                        'sortOrder': order, 'createdAt': now, 'updatedAt': now}}
    except (OSError, sqlite3.Error, ValueError, TypeError) as ex:
        return {'ok': False, 'error': f'新建页签失败：{ex}'}


def save_tab(mode, tab_id, payload=None, title=None):
    try:
        mode = _check_mode(mode)
        payload_text = _dump_payload(payload) if payload is not None else None
        now = int(time.time() * 1000)
        with _lock, closing(_connect()) as db, db:
            _ensure_schema(db)
            if payload_text is None and title is None:
                return {'ok': False, 'error': '没有需要保存的内容'}
            row = db.execute('SELECT id FROM sqlfill_tabs WHERE mode = ? AND id = ?', (mode, str(tab_id))).fetchone()
            if not row:
                return {'ok': False, 'error': '页签不存在'}
            if payload_text is not None:
                db.execute('UPDATE sqlfill_tabs SET payload = ?, updated_at = ? WHERE id = ?', (payload_text, now, str(tab_id)))
            if title is not None:
                db.execute('UPDATE sqlfill_tabs SET title = ?, updated_at = ? WHERE id = ?',
                           (_normalize_title(title), now, str(tab_id)))
            return {'ok': True, 'updatedAt': now}
    except (OSError, sqlite3.Error, ValueError, TypeError) as ex:
        return {'ok': False, 'error': f'保存页签失败：{ex}'}


def rename_tab(mode, tab_id, title):
    try:
        mode = _check_mode(mode)
        if not str(title or '').strip():
            return {'ok': False, 'error': '页签名不能为空'}
        return save_tab(mode, tab_id, title=_normalize_title(title))
    except (OSError, sqlite3.Error, ValueError, TypeError) as ex:
        return {'ok': False, 'error': f'重命名失败：{ex}'}


def delete_tab(mode, tab_id):
    try:
        mode = _check_mode(mode)
        with _lock, closing(_connect()) as db, db:
            _ensure_schema(db)
            rows = db.execute('SELECT id FROM sqlfill_tabs WHERE mode = ? ORDER BY sort_order, created_at', (mode,)).fetchall()
            ids = [row[0] for row in rows]
            if str(tab_id) not in ids:
                return {'ok': False, 'error': '页签不存在'}
            db.execute('DELETE FROM sqlfill_tabs WHERE id = ?', (str(tab_id),))
            index = ids.index(str(tab_id))
            left = [item for item in ids if item != str(tab_id)]
            active = _read_active(db, mode)
            # 关掉当前页签时回到左邻，关的是第一个则落到新的第一个
            next_active = active if active in left else (left[max(index - 1, 0)] if left else '')
            if left:
                _set_active(db, mode, next_active)
            else:
                db.execute('DELETE FROM sqlfill_ui WHERE key = ?', (_active_key(mode),))
            return {'ok': True, 'nextActiveId': next_active, 'activeId': next_active}
    except (OSError, sqlite3.Error, ValueError, TypeError) as ex:
        return {'ok': False, 'error': f'删除页签失败：{ex}'}


def set_active(mode, tab_id):
    try:
        mode = _check_mode(mode)
        with _lock, closing(_connect()) as db, db:
            _ensure_schema(db)
            row = db.execute('SELECT id FROM sqlfill_tabs WHERE mode = ? AND id = ?', (mode, str(tab_id))).fetchone()
            if not row:
                return {'ok': False, 'error': '页签不存在'}
            _set_active(db, mode, str(tab_id))
            return {'ok': True}
    except (OSError, sqlite3.Error, ValueError, TypeError) as ex:
        return {'ok': False, 'error': f'切换页签失败：{ex}'}
