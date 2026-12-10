#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''工具调用回路的后端契约：工具声明、消息结构、模型返回的 tool_calls 收口。'''

import json

import pytest

import ai_chat
import capabilities
import p11_ai_settings as ai_settings


# ---------------------------------------------------------------- 工具声明


def test_tool_declarations_shape():
    tools = capabilities.tool_declarations()
    assert tools, '至少声明一个可调用工具'
    for tool in tools:
        assert tool['type'] == 'function'
        function = tool['function']
        assert function['name']
        assert function['description']
        params = function['parameters']
        assert params['type'] == 'object'
        assert 'properties' in params and 'required' in params


def test_sqlfill_collect_is_declared():
    names = capabilities.action_names()
    assert 'sqlfill_collect' in names
    tool = next(item for item in capabilities.tool_declarations() if item['function']['name'] == 'sqlfill_collect')
    params = tool['function']['parameters']
    assert params['properties']['mode']['enum'] == ['mybatis', 'beetlsql']
    assert set(params['required']) == {'mode', 'sql'}


def test_actions_are_reachable_from_list_capabilities():
    by_id = {cap['id']: cap for cap in capabilities.list_capabilities()}
    actions = {item['name']: item for item in by_id['sqlfill']['actions']}
    collect = actions['sqlfill_collect']
    assert collect['requiresUi'] is True
    assert collect['step'] in [step['id'] for step in by_id['sqlfill']['steps']]


def test_every_action_name_is_prefixed_and_lowercase():
    for name in capabilities.action_names():
        assert name.islower()
        assert '_' in name


def test_describe_for_model_mentions_action_names():
    text = capabilities.describe_for_model()
    for name in capabilities.action_names():
        assert name in text


# ---------------------------------------------------------------- 消息结构


def test_plain_text_messages_still_work():
    messages = ai_chat._validate_messages({'messages': [
        {'role': 'user', 'content': '你好'},
        {'role': 'assistant', 'content': '你好，有什么可以帮你'},
    ]})
    assert messages == [
        {'role': 'user', 'content': '你好'},
        {'role': 'assistant', 'content': '你好，有什么可以帮你'},
    ]


def test_assistant_message_carries_tool_calls():
    messages = ai_chat._validate_messages({'messages': [
        {'role': 'user', 'content': '把这个 SQL 生成出来'},
        {
            'role': 'assistant',
            'content': '',
            'tool_calls': [{
                'id': 'call_1',
                'type': 'function',
                'function': {'name': 'sqlfill_collect', 'arguments': json.dumps({'mode': 'mybatis', 'sql': 'select 1'})},
            }],
        },
        {'role': 'tool', 'tool_call_id': 'call_1', 'content': '{"ok": true}'},
    ]})
    assistant = messages[1]
    assert assistant['content'] == ''
    assert assistant['tool_calls'][0]['id'] == 'call_1'
    assert assistant['tool_calls'][0]['function']['name'] == 'sqlfill_collect'
    assert messages[2] == {'role': 'tool', 'tool_call_id': 'call_1', 'content': '{"ok": true}'}


def test_assistant_without_content_and_without_calls_is_rejected():
    with pytest.raises(ai_chat.ChatError):
        ai_chat._validate_messages({'messages': [{'role': 'assistant', 'content': ''}]})


def test_tool_message_requires_tool_call_id():
    with pytest.raises(ai_chat.ChatError):
        ai_chat._validate_messages({'messages': [{'role': 'tool', 'content': '{}'}]})


def test_tool_message_content_must_be_string():
    with pytest.raises(ai_chat.ChatError):
        ai_chat._validate_messages({'messages': [{'role': 'tool', 'tool_call_id': 'a', 'content': {'ok': True}}]})


def test_too_many_messages_rejected():
    payload = {'messages': [{'role': 'user', 'content': 'x'} for _ in range(ai_chat.MAX_MESSAGES + 1)]}
    with pytest.raises(ai_chat.ChatError):
        ai_chat._validate_messages(payload)


# ---------------------------------------------------------------- 模型返回收口


def test_tool_calls_are_normalized():
    calls = ai_chat._tool_calls([
        {'id': 'a', 'type': 'function', 'function': {'name': 'sqlfill_collect', 'arguments': '{}'}},
        {'id': '', 'function': {'name': 'x', 'arguments': '{}'}},
        {'id': 'b', 'function': {'name': '', 'arguments': '{}'}},
        'not-a-dict',
    ])
    assert len(calls) == 1
    assert calls[0]['id'] == 'a'
    assert calls[0]['type'] == 'function'


def test_tool_calls_arguments_serialized_when_object():
    calls = ai_chat._tool_calls([{'id': 'a', 'function': {'name': 'n', 'arguments': {'mode': 'mybatis'}}}])
    assert json.loads(calls[0]['function']['arguments']) == {'mode': 'mybatis'}


def test_tool_calls_capped():
    raw = [{'id': f'c{i}', 'function': {'name': 'n', 'arguments': '{}'}} for i in range(ai_chat.MAX_TOOL_CALLS + 4)]
    assert len(ai_chat._tool_calls(raw)) == ai_chat.MAX_TOOL_CALLS


# ---------------------------------------------------------------- 请求体


class _Response:
    def __init__(self, status_code, payload):
        self.status_code = status_code
        self._payload = payload
        self.text = json.dumps(payload)

    def json(self):
        return self._payload


@pytest.fixture()
def configured(monkeypatch, tmp_path):
    monkeypatch.setattr(ai_settings, 'DB_PATH', str(tmp_path / 'settings.sqlite3'))
    monkeypatch.setattr(ai_settings, 'KEY_PATH', str(tmp_path / 'settings.key'))
    ai_settings.save({'apiKey': 'sk-test-1234', 'baseUrl': 'https://api.deepseek.com', 'model': 'deepseek-chat'})


def test_chat_sends_tools_and_returns_tool_calls(monkeypatch, configured):
    captured = {}

    def fake_post(url, headers=None, json=None, timeout=None):
        captured['body'] = json
        return _Response(200, {
            'model': 'deepseek-chat',
            'choices': [{'message': {
                'content': '',
                'tool_calls': [{
                    'id': 'call_1',
                    'type': 'function',
                    'function': {'name': 'sqlfill_collect', 'arguments': '{"mode":"mybatis","sql":"select 1"}'},
                }],
            }}],
            'usage': {'total_tokens': 12},
        })

    monkeypatch.setattr(ai_chat.requests, 'post', fake_post)
    result = ai_chat.chat({'messages': [{'role': 'user', 'content': '帮我填这个 SQL'}]})

    assert result['ok'] is True
    assert result['content'] == ''
    assert result['toolCalls'][0]['function']['name'] == 'sqlfill_collect'
    body = captured['body']
    assert body['tool_choice'] == 'auto'
    assert body['tools'][0]['function']['name'] == 'sqlfill_collect'
    assert body['messages'][0]['role'] == 'system'
    assert 'sqlfill_collect' in body['messages'][0]['content']


def test_chat_plain_reply_has_empty_tool_calls(monkeypatch, configured):
    monkeypatch.setattr(ai_chat.requests, 'post', lambda *a, **kw: _Response(200, {
        'model': 'deepseek-chat',
        'choices': [{'message': {'content': '先贴模板再谈参数'}}],
    }))
    result = ai_chat.chat({'messages': [{'role': 'user', 'content': '怎么用'}]})
    assert result['ok'] is True
    assert result['content'] == '先贴模板再谈参数'
    assert result['toolCalls'] == []
