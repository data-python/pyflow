'''Qt6 下载落盘接管：纯逻辑（建议名、路径 API 分流、覆盖确认）单测，不需要真的 Qt。'''

import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..', 'pyapp'))

from utils import qt_download_utils as qd


class Qt6Download:
    '''Qt6 的 QWebEngineDownloadRequest：只有 setDownloadDirectory/FileName'''

    def __init__(self, name='报表.xlsx'):
        self._name = name
        self.dir = ''
        self.file = ''
        self.accepted = 0
        self.canceled = 0

    def suggestedFileName(self):
        return self._name

    def setDownloadDirectory(self, folder):
        self.dir = folder

    def setDownloadFileName(self, name):
        self.file = name

    def accept(self):
        self.accepted += 1

    def cancel(self):
        self.canceled += 1


class Qt5Download:
    '''Qt5 的 QWebEngineDownloadItem：只有 setPath'''

    def __init__(self, url_path='/dl/a.png'):
        self._path = url_path
        self.path = ''

    def url(self):
        class _Url:
            def __init__(self, path):
                self._path = path

            def path(self):
                return self._path

        return _Url(self._path)

    def setPath(self, path):
        self.path = path

    def accept(self):
        self.canceled = 0

    def cancel(self):
        self.canceled = 1


def test_suggest_name_prefers_backend_name_then_url():
    assert qd.suggest_name(Qt6Download()) == '报表.xlsx'
    assert qd.suggest_name(Qt5Download('/dl/a.png')) == 'a.png'
    assert qd.suggest_name(Qt5Download('/')) == 'download'


def test_suffix():
    assert qd.suffix('a.tar.gz') == 'gz'
    assert qd.suffix('noext') == '*'


def test_apply_target_uses_qt6_api_and_splits_dir_name():
    item = Qt6Download()
    assert qd.apply_target(item, '/tmp/out/x.xlsx') == 'qt6'
    assert item.dir == '/tmp/out'
    assert item.file == 'x.xlsx'


def test_apply_target_falls_back_to_qt5_setpath():
    item = Qt5Download()
    assert qd.apply_target(item, '/tmp/out/x.png') == 'qt5'
    assert item.path == '/tmp/out/x.png'


def test_apply_target_reports_none_when_api_missing():
    class Weird:
        pass

    assert qd.apply_target(Weird(), '/tmp/x') == 'none'


def test_conflict_only_asks_when_file_exists():
    asked = []
    assert qd.decide_conflict(False, lambda: asked.append(1) or True) is True
    assert asked == []
    assert qd.decide_conflict(True, lambda: asked.append(1) or False) is False
    assert asked == [1]


def test_install_refuses_without_profile():
    class Window:
        native = object()

    result = qd.install(Window())
    assert result['ok'] is False
    assert 'QWebEngineProfile' in result['reason']
