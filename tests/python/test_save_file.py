'''保存对话框的返回值归一化：各后端都返回单元素元组，前端只认字符串或 None。'''

import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..', 'pyapp'))

import api as api_module


class FakeWindow:
    '''冒充 pywebview 窗口，只记下被传入的对话框参数'''

    def __init__(self, result):
        self.result = result
        self.calls = []

    def create_file_dialog(self, dialog_type, **kwargs):
        self.calls.append((dialog_type, kwargs))
        return self.result


@pytest.fixture()
def make_api(monkeypatch):
    def _make(result):
        instance = api_module.API()
        instance._window = FakeWindow(result)
        return instance

    return _make


def test_returns_first_path_from_tuple(make_api, monkeypatch):
    import webview

    instance = make_api(('/tmp/out.csv',))
    assert instance.saveFile('out.csv', ['CSV (*.csv)']) == '/tmp/out.csv'

    dialog_type, kwargs = instance._window.calls[0]
    assert dialog_type == webview.FileDialog.SAVE
    assert kwargs['save_filename'] == 'out.csv'
    assert kwargs['file_types'] == ('CSV (*.csv)',)


def test_cancel_returns_none(make_api):
    assert make_api(None).saveFile('x.txt') is None


def test_plain_string_is_passed_through(make_api):
    # 万一某个后端直接给字符串，也不能变成取第一个字符
    assert make_api('/tmp/a.txt').saveFile() == '/tmp/a.txt'


def test_empty_args_use_defaults(make_api):
    import webview

    instance = make_api(('/tmp/a.txt',))
    instance.saveFile()
    dialog_type, kwargs = instance._window.calls[0]
    assert dialog_type == webview.FileDialog.SAVE
    assert kwargs['file_types'] == ()
    assert kwargs['save_filename'] == ''


def test_open_folders_normalizes_to_list(monkeypatch):
    import api as api_module
    import webview

    instance = api_module.API()
    instance._window = FakeWindow(('/a', '/b'))

    assert instance.openFolders() == ['/a', '/b']
    dialog_type, kwargs = instance._window.calls[0]
    assert dialog_type == webview.FileDialog.FOLDER
    assert kwargs['allow_multiple'] is True


def test_open_folders_cancel_gives_empty_list():
    import api as api_module

    for result in (None, (), ('',)):
        instance = api_module.API()
        instance._window = FakeWindow(result)
        assert instance.openFolders() == []


def test_open_folders_single_path_from_qt():
    '''Qt 的单选后端会回单元素元组，也要能当列表用'''
    import api as api_module

    instance = api_module.API()
    instance._window = FakeWindow(('/only',))
    assert instance.openFolders() == ['/only']
