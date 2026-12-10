import os

import pytest

import p00_home
import p11_ai_settings as ai_settings
from samples import p22_mysql_exec as mysql_exec
from samples import p22_sqlfill_store as sqlfill_store
from samples import p91_rename as rename
from utils import site_data_utils


@pytest.fixture(autouse=True)
def clean_home(monkeypatch):
    '''本文件自己控制 home，先清掉 conftest 的临时目录与环境变量。'''
    monkeypatch.delenv('PYFLOW_HOME', raising=False)
    monkeypatch.delenv('PYFLOW_STORAGE_DIR', raising=False)
    p00_home.reset()
    yield
    p00_home.reset()


def test_default_points_to_user_home():
    assert p00_home.home() == os.path.join(os.path.expanduser('~'), '.pyflow')
    assert p00_home.path('a.sqlite3') == os.path.join(os.path.expanduser('~'), '.pyflow', 'a.sqlite3')


def test_env_overrides_default(monkeypatch, tmp_path):
    monkeypatch.setenv('PYFLOW_HOME', str(tmp_path))
    assert p00_home.home() == str(tmp_path)
    assert p00_home.path('sub', 'x.json') == str(tmp_path / 'sub' / 'x.json')


def test_set_home_wins_over_env_and_reset_restores(monkeypatch, tmp_path):
    monkeypatch.setenv('PYFLOW_HOME', str(tmp_path / 'env'))
    p00_home.set_home(str(tmp_path / 'runtime'))
    assert p00_home.home() == str(tmp_path / 'runtime')
    p00_home.reset()
    assert p00_home.home() == str(tmp_path / 'env')


def test_empty_set_home_is_ignored(tmp_path):
    p00_home.set_home('')
    assert p00_home.home() == os.path.join(os.path.expanduser('~'), '.pyflow')


def test_ensure_creates_directory(tmp_path):
    p00_home.set_home(str(tmp_path / 'new'))
    assert os.path.isdir(p00_home.ensure())
    assert os.path.isdir(p00_home.ensure('webview'))


def test_all_modules_read_the_same_root(tmp_path):
    p00_home.set_home(str(tmp_path))
    assert ai_settings.db_path() == str(tmp_path / 'settings.sqlite3')
    assert ai_settings.key_path() == str(tmp_path / 'settings.key')
    assert mysql_exec.db_path() == str(tmp_path / 'sqlfill.sqlite3')
    assert sqlfill_store.db_path() == str(tmp_path / 'sqlfill.sqlite3')
    assert rename.undo_dir() == str(tmp_path / 'rename_undo')
    assert rename.selection_db() == str(tmp_path / 'rename.sqlite3')
    assert site_data_utils.pending_flag() == str(tmp_path / '.site-data-pending')
    assert site_data_utils.storage_dir() == str(tmp_path / 'webview')


def test_storage_dir_env_still_wins(monkeypatch, tmp_path):
    monkeypatch.setenv('PYFLOW_STORAGE_DIR', str(tmp_path / 'custom'))
    p00_home.set_home(str(tmp_path))
    assert site_data_utils.storage_dir() == str(tmp_path / 'custom')
    assert site_data_utils.pending_flag() == str(tmp_path / '.site-data-pending')


def test_switch_takes_effect_without_restart(tmp_path):
    first = tmp_path / 'a'
    second = tmp_path / 'b'
    p00_home.set_home(str(first))
    ai_settings.save({'apiKey': 'sk-switch-1', 'baseUrl': 'https://api.deepseek.com', 'model': 'deepseek-chat'})
    assert ai_settings.status()['configured'] is True

    p00_home.set_home(str(second))
    assert ai_settings.status()['configured'] is False

    p00_home.set_home(str(first))
    assert ai_settings.status()['configured'] is True


def test_sqlfill_tabs_follow_home(tmp_path):
    p00_home.set_home(str(tmp_path / 'a'))
    created = sqlfill_store.create_tab('mybatis', '查询', {'rawSql': 'select 1'})
    assert created['tab']['id']

    p00_home.set_home(str(tmp_path / 'b'))
    assert sqlfill_store.list_tabs('mybatis')['tabs'] == []


def test_argv_home_forms():
    assert p00_home.from_argv(['main.py', '--dev']) == ''
    assert p00_home.from_argv(['main.py', '--home=/tmp/h1']) == '/tmp/h1'
    p00_home.reset()
    assert p00_home.from_argv(['main.py', '--dev', '--home', '/tmp/h2']) == '/tmp/h2'
    p00_home.reset()
    assert p00_home.from_argv(['main.py', '--home']) == ''


def test_pointer_only_written_when_persisting(tmp_path, monkeypatch):
    monkeypatch.setenv('HOME', str(tmp_path))
    p00_home.set_home(str(tmp_path / 'a'))
    assert p00_home.read_pointer() == ''
    assert not os.path.exists(p00_home.pointer_path())

    p00_home.set_home(str(tmp_path / 'b'), persist=True)
    assert p00_home.read_pointer() == str(tmp_path / 'b')
    assert os.path.exists(p00_home.pointer_path())


def test_reset_clears_pointer(tmp_path, monkeypatch):
    monkeypatch.setenv('HOME', str(tmp_path))
    p00_home.set_home(str(tmp_path / 'a'), persist=True)
    assert p00_home.read_pointer()
    p00_home.reset()
    assert p00_home.read_pointer() == ''
    assert not os.path.exists(p00_home.pointer_path())


def test_pointer_ignores_relative_and_empty(tmp_path, monkeypatch):
    monkeypatch.setenv('HOME', str(tmp_path))
    target = p00_home.pointer_path()
    os.makedirs(os.path.dirname(target), exist_ok=True)
    for content in ('relative/x\n', '\n', ''):
        with open(target, 'w', encoding='utf-8') as handle:
            handle.write(content)
        assert p00_home.read_pointer() == ''


def test_describe_reports_pointer(tmp_path, monkeypatch):
    monkeypatch.setenv('HOME', str(tmp_path))
    p00_home.set_home(str(tmp_path / 'a'), persist=True)
    info = p00_home.describe()
    assert info['pointer'] == str(tmp_path / 'a')
    assert info['pointerPath'] == p00_home.pointer_path()
    p00_home.reset(persist=True)


def test_argv_persists_pointer(tmp_path, monkeypatch):
    monkeypatch.setenv('HOME', str(tmp_path))
    assert p00_home.from_argv(['main.py', f'--home={tmp_path / "c"}']) == str(tmp_path / 'c')
    assert p00_home.read_pointer() == str(tmp_path / 'c')
    p00_home.reset(persist=True)
