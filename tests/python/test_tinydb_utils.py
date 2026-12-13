import importlib
import os
import sys

import pytest


@pytest.fixture()
def tdb(tmp_path, monkeypatch):
    '''把 tinydb 的数据目录指到临时目录，避免污染 ~/.pyflow/pyflow_data.json'''
    monkeypatch.setattr(os.path, 'expanduser', lambda path: str(tmp_path))
    sys.modules.pop('utils.tinydb_utils', None)
    module = importlib.import_module('utils.tinydb_utils')

    yield module

    module.db.close()
    sys.modules.pop('utils.tinydb_utils', None)


def test_insert_and_list(tdb):
    first_id = tdb.insert_table('temp', {'user': 'admin'})
    ids = tdb.insert_table_multiple('temp', [{'user': 'root'}, {'user': 'guest'}])

    assert first_id == 1
    assert ids == [2, 3]
    assert [row['user'] for row in tdb.list_table('temp')] == ['admin', 'root', 'guest']


def test_get_first_last_and_by_condition(tdb):
    assert tdb.get_table('empty') is None

    tdb.insert_table_multiple('temp', [{'user': 'a', 'age': 1}, {'user': 'b', 'age': 2}])

    assert tdb.get_table('temp')['user'] == 'a'
    assert tdb.get_table_last('temp')['user'] == 'b'
    assert tdb.get_table_by_condition('temp', 'user', 'b')['age'] == 2
    assert tdb.get_table_by_condition('temp', 'user', 'nobody') is None


def test_update_by_condition(tdb):
    tdb.insert_table('temp', {'user': 'a', 'vip': False})

    tdb.update_table_by_condition('temp', {'vip': True}, 'user', 'a')

    assert tdb.get_table_by_condition('temp', 'user', 'a')['vip'] is True


def test_upsert_by_id_and_condition(tdb):
    tdb.upsert_table('temp', {'user': 'a'}, 7)
    assert tdb.get_table_by_condition('temp', 'user', 'a') is not None

    tdb.upsert_table('temp', {'user': 'a', 'vip': True}, 7)
    assert tdb.get_table_by_condition('temp', 'user', 'a')['vip'] is True

    tdb.upsert_table_by_condition('temp', {'user': 'b', 'vip': False}, 'user', 'b')
    tdb.upsert_table_by_condition('temp', {'user': 'b', 'vip': True}, 'user', 'b')

    rows = [row for row in tdb.list_table('temp') if row['user'] == 'b']
    assert len(rows) == 1
    assert rows[0]['vip'] is True


def test_remove_and_drop_table(tdb):
    tdb.insert_table_multiple('temp', [{'user': 'a'}, {'user': 'b'}, {'user': 'c'}])

    tdb.remove_table('temp', 1)
    assert [row['user'] for row in tdb.list_table('temp')] == ['b', 'c']

    tdb.remove_table_by_condition('temp', 'user', 'b')
    assert [row['user'] for row in tdb.list_table('temp')] == ['c']

    tdb.remove_table_batch('temp', [3])
    assert tdb.list_table('temp') == []

    tdb.delete_table('temp')
    assert tdb.list_table('temp') == []
