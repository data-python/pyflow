#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''flow 持久化：存、取、列、删，以及保存前的校验拦截。

每条用例用独立临时目录，不碰真实的 flow.sqlite3。
'''

import time

import pytest

from core import flow_store


@pytest.fixture(autouse=True)
def isolated_db(tmp_path, monkeypatch):
    monkeypatch.setattr(flow_store, 'db_path', lambda: str(tmp_path / 'flow.sqlite3'))
    yield


def sample_flow(flow_id='demo', title='示例'):
    return {
        'version': '1',
        'id': flow_id,
        'title': title,
        'inputs': {'type': 'object', 'properties': {}},
        'nodes': [{'id': 'n', 'op': 'sqlfill_scan', 'args': {'mode': 'mybatis', 'sql': 'select 1'}}],
    }


def test_save_and_get_roundtrip():
    saved = flow_store.save_flow(sample_flow())
    assert saved['ok'] is True
    assert saved['id'] == 'demo'
    got = flow_store.get_flow('demo')
    assert got['ok'] is True
    assert got['flow']['id'] == 'demo'
    assert got['flow']['nodes'][0]['op'] == 'sqlfill_scan'


def test_list_returns_metadata_only():
    flow_store.save_flow(sample_flow())
    listed = flow_store.list_flows()
    assert listed['ok'] is True
    assert len(listed['flows']) == 1
    item = listed['flows'][0]
    assert item['id'] == 'demo'
    assert item['title'] == '示例'
    assert item['nodes'] == 1
    assert 'payload' not in item


def test_save_rejects_invalid_flow():
    bad = {'version': '1', 'id': 'bad', 'title': '坏', 'nodes': [{'id': 'n', 'op': 'nope', 'args': {}}]}
    result = flow_store.save_flow(bad)
    assert result['ok'] is False
    assert result['problems']
    assert flow_store.get_flow('bad')['ok'] is False


def test_force_saves_draft():
    bad = {'version': '1', 'id': 'draft', 'title': '草稿', 'nodes': [{'id': 'n', 'op': 'nope', 'args': {}}]}
    result = flow_store.save_flow(bad, force=True)
    assert result['ok'] is True
    assert flow_store.get_flow('draft')['ok'] is True


def test_save_updates_existing():
    flow_store.save_flow(sample_flow(title='旧'))
    flow_store.save_flow(sample_flow(title='新'))
    listed = flow_store.list_flows()
    assert len(listed['flows']) == 1
    assert listed['flows'][0]['title'] == '新'


def test_save_requires_id():
    result = flow_store.save_flow({'version': '1', 'title': '没 id', 'nodes': []})
    assert result['ok'] is False
    assert 'id' in result['error']


def test_save_rejects_non_object():
    assert flow_store.save_flow('nope')['ok'] is False


def test_delete():
    flow_store.save_flow(sample_flow())
    assert flow_store.delete_flow('demo')['deleted'] == 1
    assert flow_store.get_flow('demo')['ok'] is False


def test_delete_missing():
    assert flow_store.delete_flow('ghost')['deleted'] == 0


def test_get_missing():
    assert flow_store.get_flow('ghost')['ok'] is False


def test_list_empty():
    listed = flow_store.list_flows()
    assert listed['ok'] is True
    assert listed['flows'] == []


def test_list_sorted_by_updated():
    '''后保存的排前面。'''
    flow_store.save_flow(sample_flow('a', 'A'))
    time.sleep(0.01)
    flow_store.save_flow(sample_flow('b', 'B'))
    ids = [item['id'] for item in flow_store.list_flows()['flows']]
    assert ids == ['b', 'a']


def test_payload_over_limit_rejected():
    '''超过 1 MiB 直接拒，别把库撑爆。'''
    big = sample_flow()
    big['nodes'][0]['args']['sql'] = 'x' * (1024 * 1024)
    result = flow_store.save_flow(big)
    assert result['ok'] is False
    assert '1 MiB' in result['error']
    assert flow_store.get_flow('demo')['ok'] is False


def test_title_truncated_to_60():
    saved = flow_store.save_flow(sample_flow(title='标' * 100))
    assert saved['ok'] is True
    assert len(saved['title']) == 60
    assert flow_store.list_flows()['flows'][0]['title'] == '标' * 60


def test_title_falls_back_to_id():
    '''空白标题只有 force 存草稿才走得到：validate_flow 会先拦普通保存。'''
    flow = sample_flow()
    flow['title'] = '   '
    assert flow_store.save_flow(flow)['ok'] is False
    assert flow_store.save_flow(flow, force=True)['title'] == 'demo'


def test_broken_payload_reports_minus_one():
    '''库里的 payload 被手工改坏了，列表不能跟着崩。'''
    flow_store.save_flow(sample_flow())
    db = flow_store._connect()
    try:
        db.execute("UPDATE flows SET payload = 'not json' WHERE id = 'demo'")
        db.commit()
    finally:
        db.close()
    listed = flow_store.list_flows()
    assert listed['ok'] is True
    assert listed['flows'][0]['nodes'] == -1
