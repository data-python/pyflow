#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''契约上限的默认值与可调性：默认 20，允许在 1..64 之间上下调。'''

import json

import pytest

from core import capabilities


@pytest.fixture(autouse=True)
def isolated_limits(tmp_path, monkeypatch):
    '''每条用例一份独立的 limits.json，不碰真实 home。'''
    file = tmp_path / 'limits.json'
    monkeypatch.setattr(capabilities, '_limits_file', lambda: str(file))
    yield file


def test_default_is_20():
    assert capabilities.LIMITS['max_tools'] == 20
    assert capabilities.effective_limits()['max_tools'] == 20


def test_raise_limit():
    assert capabilities.set_limit('max_tools', 30)['ok'] is True
    assert capabilities.effective_limits()['max_tools'] == 30


def test_lower_limit():
    assert capabilities.set_limit('max_tools', 8)['ok'] is True
    assert capabilities.effective_limits()['max_tools'] == 8


def test_lowered_limit_makes_validate_red():
    '''调到 8 之后，mcp 通道那 12 个工具必须被判超限。'''
    capabilities.set_limit('max_tools', 8)
    problems = capabilities.validate()
    assert any('mcp 通道工具数' in item and '超过上限 8' in item for item in problems)


def test_default_limit_keeps_validate_green():
    assert capabilities.validate() == []


def test_raised_limit_keeps_validate_green():
    capabilities.set_limit('max_tools', 40)
    assert capabilities.validate() == []


def test_reject_below_range():
    result = capabilities.set_limit('max_tools', 0)
    assert result['ok'] is False
    assert '1..64' in result['error']


def test_reject_above_range():
    result = capabilities.set_limit('max_tools', 65)
    assert result['ok'] is False
    assert '1..64' in result['error']


def test_reject_non_integer():
    assert capabilities.set_limit('max_tools', '8')['ok'] is False


def test_reject_bool():
    '''bool 是 int 的子类，不能让它混过去。'''
    assert capabilities.set_limit('max_tools', True)['ok'] is False


def test_reject_unknown_limit():
    result = capabilities.set_limit('max_description', 100)
    assert result['ok'] is False
    assert '不允许调整' in result['error']


def test_persists_to_disk(isolated_limits):
    capabilities.set_limit('max_tools', 16)
    assert json.loads(isolated_limits.read_text('utf-8')) == {'max_tools': 16}


def test_survives_reread():
    '''没有内存缓存，每次读文件，等价于进程重启后仍然生效。'''
    capabilities.set_limit('max_tools', 16)
    assert capabilities.effective_limits()['max_tools'] == 16
    assert capabilities.effective_limits()['max_tools'] == 16


def test_broken_file_falls_back(isolated_limits):
    isolated_limits.write_text('not json', 'utf-8')
    assert capabilities.effective_limits()['max_tools'] == 20


def test_out_of_range_value_is_clamped(isolated_limits):
    '''有人手改 limits.json 写了 999，读的时候夹回 64，不能当真。'''
    isolated_limits.write_text(json.dumps({'max_tools': 999}), 'utf-8')
    assert capabilities.effective_limits()['max_tools'] == 64


def test_extra_keys_are_ignored(isolated_limits):
    isolated_limits.write_text(json.dumps({'max_tools': 25, '乱写的': 1}), 'utf-8')
    assert capabilities.effective_limits()['max_tools'] == 25


def test_other_limits_untouched(isolated_limits):
    capabilities.set_limit('max_tools', 25)
    limits = capabilities.effective_limits()
    assert limits['max_description'] == 400
    assert limits['max_prompt_chars'] == 2000
    assert limits['max_required'] == 6
