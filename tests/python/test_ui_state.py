# -*- coding: utf-8 -*-
'''界面状态持久化：键白名单、超限拒绝、坏数据不拖垮启动。'''

import json
import sqlite3

from pyapp import p12_ui_state as ui


def test_missing_key_returns_null_not_default():
    got = ui.get('favorites')
    assert got['ok'] is True
    assert got['value'] is None
    # 是不是「没存过」由前端判断，后端不替它决定默认收藏
    assert got['updatedAt'] == 0


def test_put_then_get_roundtrip():
    assert ui.put('favorites', ['Settings', 'Rename'])['ok'] is True
    got = ui.get('favorites')
    assert got['value'] == ['Settings', 'Rename']
    assert got['updatedAt'] > 0


def test_put_overwrites_whole_record():
    ui.put('chat', {'messages': [{'role': 'user', 'content': '甲'}]})
    ui.put('chat', {'messages': [{'role': 'user', 'content': '乙'}], 'wire': []})
    got = ui.get('chat')
    assert got['value']['messages'][0]['content'] == '乙'
    assert got['value']['wire'] == []


def test_unknown_key_rejected():
    out = ui.put('随便写的', {'a': 1})
    assert out['ok'] is False and out['errorCode'] == 'BAD_KEY'
    assert ui.get('随便写的')['ok'] is False
    assert ui.clear('随便写的')['ok'] is False


def test_too_large_payload_rejected_not_truncated():
    big = 'x' * (ui.MAX_PAYLOAD_BYTES + 1)
    out = ui.put('chat', {'messages': [{'role': 'user', 'content': big}]})
    assert out['ok'] is False and out['errorCode'] == 'TOO_LARGE'
    # 被拒就是一条都没写进去，不能留半截历史
    assert ui.get('chat')['value'] is None


def test_corrupted_payload_falls_back_to_null(tmp_path):
    ui.put('favorites', ['Settings'])
    with sqlite3.connect(ui.db_path()) as db:
        db.execute("UPDATE ui_state SET payload = '不是 JSON' WHERE key = 'favorites'")
    got = ui.get('favorites')
    assert got['ok'] is True
    assert got['value'] is None
    assert got.get('corrupted') is True


def test_clear_removes_record():
    ui.put('chat', {'messages': []})
    assert ui.clear('chat')['ok'] is True
    assert ui.get('chat')['value'] is None


def test_db_lives_in_home(tmp_path):
    ui.put('favorites', [])
    # 换配置目录整套数据跟着走：文件必须在 p00_home 里，不在安装目录
    assert ui.db_path().startswith(str(tmp_path))


def test_payload_keeps_unicode():
    ui.put('chat', {'messages': [{'role': 'user', 'content': '中文 与 空格'}]})
    raw = sqlite3.connect(ui.db_path()).execute(
        "SELECT payload FROM ui_state WHERE key = 'chat'").fetchone()[0]
    assert '中文 与 空格' in raw
    assert json.loads(raw)['messages'][0]['content'] == '中文 与 空格'


def test_new_ui_state_keys_are_accepted():
    '''上次连接与助手形态也在同一张表里：前端新增这两类是为了让配置跟着配置目录走。'''
    for key, payload in (('execProfile', 'p2'), ('assistantHost', {'pinned': True, 'width': 460})):
        assert ui.put(key, payload)['ok'] is True
        assert ui.get(key)['value'] == payload
