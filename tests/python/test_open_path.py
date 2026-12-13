import sys

from utils import open_path_utils


def test_open_path_rejects_empty():
    res = open_path_utils.open_path('  ')
    assert res['ok'] is False
    assert res['error'] == '路径为空'


def test_open_path_missing_path(tmp_path):
    res = open_path_utils.open_path(str(tmp_path / 'nope.txt'))
    assert res['ok'] is False
    assert res['error'] == '路径不存在'


def test_open_path_uses_default_program(tmp_path, monkeypatch):
    target = tmp_path / 'outline.txt'
    target.write_text('# 第一章', encoding='utf-8')
    opened = []

    if sys.platform == 'win32':
        monkeypatch.setattr(open_path_utils.os, 'startfile', opened.append, raising=False)
    else:
        class FakePopen:
            def __init__(self, cmd, *args, **kwargs):
                opened.append(cmd)

        monkeypatch.setattr(open_path_utils.subprocess, 'Popen', FakePopen)

    res = open_path_utils.open_path(str(target))

    assert res['ok'] is True
    assert res['path'] == str(target)
    assert opened
