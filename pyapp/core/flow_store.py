#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''
FilePath: pyapp/samples/p04_flow_store.py
Description: 流程编排的持久化（SQLite）

口径（_todo/20261212-ct.md）：
- 一条 flow 一个文件级记录：id、标题、完整 JSON、创建与更新时间；
- 列表只返回元数据，payload 按 id 读，开着很多条也不一次搬完；
- 保存默认先过 validate_flow，不合法的 flow 不写库；force=true 才存草稿；
- 用 WAL + synchronous=NORMAL，保存是用户动作，不追求每键 fsync。
'''

import json
import os
import sqlite3
import threading
import time
from contextlib import closing

import p00_home
from core import flow as flow_contract


def db_path():
    return p00_home.path('flow.sqlite3')


MAX_PAYLOAD_BYTES = 1024 * 1024
MAX_TITLE = 60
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
    db.execute('''CREATE TABLE IF NOT EXISTS flows (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        payload TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    )''')


def _normalize_title(flow):
    text = str(flow.get('title') or '').strip()
    if not text:
        text = str(flow.get('id') or '未命名')
    return text[:MAX_TITLE]


def _dump(payload):
    text = json.dumps(payload, ensure_ascii=False, separators=(',', ':'))
    if len(text.encode('utf-8')) > MAX_PAYLOAD_BYTES:
        raise ValueError('flow 超过 1 MiB，无法保存')
    return text


def list_flows():
    '''只列元数据：id、标题、节点数、更新时间。'''
    try:
        with _lock, closing(_connect()) as db, db:
            _ensure_schema(db)
            rows = db.execute('SELECT id, title, payload, updated_at FROM flows ORDER BY updated_at DESC').fetchall()
        items = []
        for row in rows:
            try:
                nodes = len((json.loads(row[2]) or {}).get('nodes') or [])
            except ValueError:
                nodes = -1
            items.append({'id': row[0], 'title': row[1], 'nodes': nodes, 'updatedAt': row[3]})
        return {'ok': True, 'flows': items}
    except (OSError, sqlite3.Error) as ex:
        return {'ok': False, 'error': f'读取 flow 列表失败：{ex}'}


def get_flow(flow_id):
    try:
        key = str(flow_id or '').strip()
        if not key:
            return {'ok': False, 'error': '缺少 id'}
        with _lock, closing(_connect()) as db, db:
            _ensure_schema(db)
            row = db.execute('SELECT payload FROM flows WHERE id = ?', (key,)).fetchone()
        if not row:
            return {'ok': False, 'error': f'没有这条 flow：{key}'}
        return {'ok': True, 'flow': json.loads(row[0])}
    except (OSError, sqlite3.Error, ValueError) as ex:
        return {'ok': False, 'error': f'读取失败：{ex}'}


def save_flow(flow, force=False):
    '''保存一条 flow；force=false 时先过静态校验，不合法不写库。'''
    try:
        if not isinstance(flow, dict):
            return {'ok': False, 'error': 'flow 必须是对象'}
        flow_id = str(flow.get('id') or '').strip()
        if not flow_id:
            return {'ok': False, 'error': 'flow 缺少 id'}

        if not force:
            problems = flow_contract.validate_flow(flow)
            if problems:
                return {'ok': False, 'error': '校验没过，不保存', 'problems': problems}

        title = _normalize_title(flow)
        payload = _dump(flow)
        now = int(time.time() * 1000)
        with _lock, closing(_connect()) as db, db:
            _ensure_schema(db)
            db.execute(
                '''INSERT INTO flows(id, title, payload, created_at, updated_at)
                   VALUES(?, ?, ?, ?, ?)
                   ON CONFLICT(id) DO UPDATE SET title = excluded.title,
                     payload = excluded.payload, updated_at = excluded.updated_at''',
                (flow_id, title, payload, now, now),
            )
        return {'ok': True, 'id': flow_id, 'title': title, 'updatedAt': now}
    except (OSError, sqlite3.Error, ValueError, TypeError) as ex:
        return {'ok': False, 'error': f'保存失败：{ex}'}


def delete_flow(flow_id):
    try:
        key = str(flow_id or '').strip()
        if not key:
            return {'ok': False, 'error': '缺少 id'}
        with _lock, closing(_connect()) as db, db:
            _ensure_schema(db)
            cursor = db.execute('DELETE FROM flows WHERE id = ?', (key,))
        return {'ok': True, 'deleted': cursor.rowcount}
    except (OSError, sqlite3.Error) as ex:
        return {'ok': False, 'error': f'删除失败：{ex}'}
