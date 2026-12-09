import json
import sqlite3

import pytest

import p22_sqlfill_store as sqlfill_store


@pytest.fixture(autouse=True)
def isolated_db(tmp_path, monkeypatch):
    monkeypatch.setattr(sqlfill_store, 'DB_PATH', str(tmp_path / 'sqlfill.sqlite3'))


def test_empty_list_and_active_fallback():
    assert sqlfill_store.list_tabs('mybatis') == {'ok': True, 'tabs': [], 'activeId': ''}
    first = sqlfill_store.create_tab('mybatis', '查询', {'rawSql': 'select 1'})['tab']
    second = sqlfill_store.create_tab('mybatis', '更新', {'rawSql': 'update t set a = 1'})['tab']
    listed = sqlfill_store.list_tabs('mybatis')
    assert [tab['id'] for tab in listed['tabs']] == [first['id'], second['id']]
    assert listed['activeId'] == second['id']
    assert 'payload' not in listed['tabs'][0]
    assert sqlfill_store.set_active('mybatis', first['id'])['ok']
    assert sqlfill_store.list_tabs('mybatis')['activeId'] == first['id']


def test_payload_roundtrip_and_title_defaults():
    payload = {'rawSql': 'select #{id}', 'values': {'id': {'type': 'number', 'value': '42'}},
               'rows': {'foreach@10': [[{'name': {'type': 'string', 'value': '研发部'}}]]}}
    created = sqlfill_store.create_tab('beetl', '  ', payload)
    assert created['ok'] and created['tab']['title'] == '未命名'
    loaded = sqlfill_store.get_tab('beetl', created['tab']['id'])
    assert loaded['ok'] and loaded['tab']['payload'] == payload
    assert loaded['tab']['payload'] is not payload


def test_save_payload_and_title_and_isolation_by_mode():
    tab = sqlfill_store.create_tab('mybatis', '原', {'rawSql': 'a'})['tab']
    saved = sqlfill_store.save_tab('mybatis', tab['id'], {'rawSql': 'b'}, '新名')
    assert saved['ok']
    loaded = sqlfill_store.get_tab('mybatis', tab['id'])['tab']
    assert loaded['title'] == '新名' and loaded['payload'] == {'rawSql': 'b'}
    assert sqlfill_store.get_tab('beetl', tab['id'])['ok'] is False
    assert sqlfill_store.save_tab('beetl', tab['id'], {'rawSql': 'c'})['ok'] is False


def test_rename_rejects_blank_and_truncates_long_title():
    tab = sqlfill_store.create_tab('mybatis', '原名')['tab']
    assert sqlfill_store.rename_tab('mybatis', tab['id'], '   ')['ok'] is False
    assert sqlfill_store.get_tab('mybatis', tab['id'])['tab']['title'] == '原名'
    long_title = 'x' * 80
    assert sqlfill_store.rename_tab('mybatis', tab['id'], long_title)['ok']
    assert sqlfill_store.get_tab('mybatis', tab['id'])['tab']['title'] == 'x' * sqlfill_store.MAX_TITLE


def test_delete_active_returns_left_neighbor_and_survives_empty():
    ids = [sqlfill_store.create_tab('mybatis', f'tab{i}')['tab']['id'] for i in range(3)]
    sqlfill_store.set_active('mybatis', ids[1])
    deleted = sqlfill_store.delete_tab('mybatis', ids[1])
    assert deleted == {'ok': True, 'nextActiveId': ids[0], 'activeId': ids[0]}
    assert [item['id'] for item in sqlfill_store.list_tabs('mybatis')['tabs']] == [ids[0], ids[2]]
    assert sqlfill_store.delete_tab('mybatis', ids[0])['nextActiveId'] == ids[2]
    last = sqlfill_store.delete_tab('mybatis', ids[2])
    assert last == {'ok': True, 'nextActiveId': '', 'activeId': ''}
    assert sqlfill_store.list_tabs('mybatis')['tabs'] == []


def test_invalid_payload_mode_and_oversized_are_rejected(monkeypatch):
    assert sqlfill_store.list_tabs('mysql')['ok'] is False
    assert sqlfill_store.create_tab('mybatis', 'x', 'bad')['ok'] is False
    tab = sqlfill_store.create_tab('mybatis', 'ok', {'rawSql': 'select 1'})['tab']
    monkeypatch.setattr(sqlfill_store, 'MAX_PAYLOAD_BYTES', 20)
    assert sqlfill_store.save_tab('mybatis', tab['id'], {'rawSql': 'x' * 100})['ok'] is False
    assert sqlfill_store.get_tab('mybatis', tab['id'])['tab']['payload'] == {'rawSql': 'select 1'}


def test_unknown_tab_and_active_are_reported():
    assert sqlfill_store.get_tab('mybatis', 'missing')['ok'] is False
    assert sqlfill_store.save_tab('mybatis', 'missing', {})['ok'] is False
    assert sqlfill_store.rename_tab('mybatis', 'missing', 'x')['ok'] is False
    assert sqlfill_store.delete_tab('mybatis', 'missing')['ok'] is False
    assert sqlfill_store.set_active('mybatis', 'missing')['ok'] is False


def test_beetl_alias_is_stored_as_beetlsql():
    tab = sqlfill_store.create_tab('beetl', 'B')['tab']
    assert [item['id'] for item in sqlfill_store.list_tabs('beetlsql')['tabs']] == [tab['id']]
    assert sqlfill_store.list_tabs('beetl')['tabs'][0]['id'] == tab['id']
    assert sqlfill_store.get_tab('beetlsql', tab['id'])['ok']


def test_stored_payload_is_json_text():
    tab = sqlfill_store.create_tab('mybatis', '查', {'rawSql': "select '#{id}'"})['tab']
    with sqlite3.connect(sqlfill_store.DB_PATH) as db:
        raw = db.execute('SELECT payload FROM sqlfill_tabs WHERE id = ?', (tab['id'],)).fetchone()[0]
    assert json.loads(raw) == {'rawSql': "select '#{id}'"}
