'''站点数据清理：能删、删不动留标记、Qt 不跨线程清 cookie 三条路径。'''

import importlib
import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..', 'pyapp'))


@pytest.fixture()
def site(tmp_path, monkeypatch):
    '''把 profile 目录与标记文件都挪到临时目录，绝不碰真实的 ~/.pyflow'''
    sys.modules.pop('utils.site_data_utils', None)
    module = importlib.import_module('utils.site_data_utils')

    yield module

    sys.modules.pop('utils.site_data_utils', None)


class FakeWindow:
    def __init__(self):
        self.cleared = 0

    def clear_cookies(self):
        self.cleared += 1


def test_winforms_purges_directory_and_clears_cookies(site, tmp_path):
    profile = tmp_path / 'webview'
    profile.mkdir()
    (profile / 'Cookies').write_text('x', encoding='utf-8')

    window = FakeWindow()
    res = site.clear_site_data(window, target=str(profile),
                               flag=str(tmp_path / '.pending'), backend='winforms')

    assert res == {'cookies': 'cleared', 'storage': 'purged'}
    assert window.cleared == 1
    assert not profile.exists()


def test_qt_never_touches_cookie_store(site, tmp_path):
    '''Qt 的 clear_cookies 不做线程 marshal，工作线程里调会 SIGTRAP，必须跳过'''
    profile = tmp_path / 'webview'
    profile.mkdir()

    window = FakeWindow()
    res = site.clear_site_data(window, target=str(profile),
                               flag=str(tmp_path / '.pending'), backend='qt')

    assert window.cleared == 0
    assert res == {'cookies': 'cleared', 'storage': 'purged'}  # 目录删净，cookie 一并没了


def test_qt_locked_directory_needs_restart(site, tmp_path, monkeypatch):
    profile = tmp_path / 'webview'
    profile.mkdir()
    flag = tmp_path / '.pending'
    monkeypatch.setattr(site, '_remove', lambda _path: False)

    res = site.clear_site_data(FakeWindow(), target=str(profile),
                               flag=str(flag), backend='qt')

    assert res == {'cookies': 'restart', 'storage': 'pending'}
    assert flag.exists()


def test_missing_directory_reports_empty(site, tmp_path):
    res = site.clear_site_data(FakeWindow(), target=str(tmp_path / 'none'),
                               flag=str(tmp_path / '.p'), backend='cocoa')
    assert res == {'cookies': 'cleared', 'storage': 'empty'}


def test_purge_pending_only_when_flag_exists(site, tmp_path):
    flag = tmp_path / '.pending'
    assert site.purge_pending(target=str(tmp_path / 'webview'), flag=str(flag)) is False

    (tmp_path / 'webview').mkdir()
    flag.write_text('pending\n', encoding='utf-8')
    assert site.purge_pending(target=str(tmp_path / 'webview'), flag=str(flag)) is True
    assert not flag.exists()
    assert not (tmp_path / 'webview').exists()


def test_purge_pending_keeps_flag_when_remove_fails(site, tmp_path, monkeypatch):
    flag = tmp_path / '.pending'
    flag.write_text('pending\n', encoding='utf-8')
    monkeypatch.setattr(site, '_remove', lambda _path: False)

    assert site.purge_pending(target=str(tmp_path / 'webview'), flag=str(flag)) is False
    assert flag.exists()


def test_clear_pending_flag_when_purged(site, tmp_path, monkeypatch):
    monkeypatch.setattr(site, '_remove', lambda _path: True)
    flag = tmp_path / '.pending'
    flag.write_text('pending\n', encoding='utf-8')

    site.clear_site_data(FakeWindow(), target=str(tmp_path / 'webview'),
                         flag=str(flag), backend='winforms')
    assert not flag.exists()
