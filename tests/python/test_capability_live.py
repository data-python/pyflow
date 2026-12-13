#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''真机验证：打真实 DeepSeek / 真实 MySQL。默认全部跳过，必须显式开开关。

跑法（在仓库根）：
    PYFLOW_LIVE_AI=1 DEEPSEEK_API_KEY=sk-xxx ./pyenv/bin/python -m pytest tests/python/test_capability_live.py -q
    PYFLOW_LIVE_MYSQL=1 ./pyenv/bin/python -m pytest tests/python/test_capability_live.py -q

口径：
- AI 用例只验“模型真的会挑能力、工具名合法”，不把模型措辞写死，避免天天飘；
- MySQL 用例只跑 SELECT 与“写语句被拦下要确认”，绝不执行任何写库动作；
- 没有 key / 没有保存连接就 skip，不让 CI 因为缺凭据变红。
'''

import os

import pytest

import ai_chat
from core import capabilities
from samples import p33_mysql_exec as mysql_exec

LIVE_AI = os.environ.get('PYFLOW_LIVE_AI') == '1'
LIVE_MYSQL = os.environ.get('PYFLOW_LIVE_MYSQL') == '1'


def _profiles():
    return mysql_exec.list_profiles().get('profiles') or []


def _skip_ai():
    if not LIVE_AI:
        return '未开启：需要 PYFLOW_LIVE_AI=1'
    if not ai_chat.status().get('configured'):
        return '未配置 DeepSeek key（设置页保存，或给 DEEPSEEK_API_KEY 环境变量）'
    return None


def _skip_mysql():
    if not LIVE_MYSQL:
        return '未开启：需要 PYFLOW_LIVE_MYSQL=1'
    if not _profiles():
        return '本机没有保存的 MySQL 连接（先在 SQL 填充页保存一个）'
    return None


@pytest.mark.skipif(_skip_ai() is not None, reason=_skip_ai() or '')
def test_live_ai_answers_with_real_model():
    '''真模型能正常回话：这条只证明链路通，不锁措辞。'''
    result = ai_chat.chat({'messages': [{'role': 'user', 'content': '一句话说明 MyBatis 的 #{} 和 ${} 区别'}]})
    assert result['ok'], result.get('error')
    assert (result.get('content') or '').strip(), '真模型返回了空内容'


@pytest.mark.skipif(_skip_ai() is not None, reason=_skip_ai() or '')
def test_live_ai_picks_capability_tool():
    '''真模型看到能力清单后，调用的工具名必须都在契约里（防止 prompt 与声明漂移）。'''
    result = ai_chat.chat({'messages': [{
        'role': 'user',
        'content': '帮我把这个 MyBatis 模板补上参数生成 SQL：'
                   "SELECT id, user_name FROM sys_user WHERE tenant_id = #{tenantId,jdbcType=BIGINT}",
    }]})
    assert result['ok'], result.get('error')
    names = [call['function']['name'] for call in result.get('toolCalls') or []]
    assert names, f'模型没挑任何能力，返回的是：{result.get("content")}'
    for name in names:
        assert name in capabilities.action_names(), f'模型调了契约里没有的工具：{name}'


@pytest.mark.skipif(_skip_mysql() is not None, reason=_skip_mysql() or '')
def test_live_mysql_read_query():
    '''真实连接跑只读查询，验证连接、执行、取行数一条链路。'''
    profile = _profiles()[0]
    result = mysql_exec.execute({'profileId': profile['id'], 'sql': 'SELECT 1 AS ok'})
    assert result['ok'], result.get('error')
    assert result['rowCount'] == 1
    assert result['columns'][0]['name'] == 'ok'


@pytest.mark.skipif(_skip_mysql() is not None, reason=_skip_mysql() or '')
def test_live_mysql_write_is_blocked_until_confirmed():
    '''写语句在没带 confirmWrite 时必须被拦下，而且不建连（这条也保证真机不会误删数据）。'''
    profile = _profiles()[0]
    result = mysql_exec.execute({
        'profileId': profile['id'],
        'sql': 'DELETE FROM __pyflow_live_probe__ WHERE id = -1',
    })
    assert result['ok'] is False
    assert result.get('needConfirm') is True
    assert result.get('errorCode') == 'NEED_CONFIRM'
    assert result.get('keyword') == 'delete'
