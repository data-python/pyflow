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
    for name in capabilities.action_names('desktop'):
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


# ---------------------------------------------------------------- 契约不合规就拒绝发请求


def test_chat_refuses_when_contract_invalid(monkeypatch, configured):
    '''契约坏了就别送模型：畸形 schema 静默拖低表现，比报错更难查。'''
    broken = capabilities.list_capabilities()[0] | {'id': 'Bad-Id'}
    monkeypatch.setattr(capabilities, 'CAPABILITIES', [broken])
    result = ai_chat.chat({'messages': [{'role': 'user', 'content': '帮我填 SQL'}]})
    assert result['ok'] is False
    assert result['error']['code'] == 'CONTRACT_INVALID'
    assert '能力契约不合规' in result['error']['message']


def test_chat_ok_when_contract_valid(monkeypatch, configured):
    monkeypatch.setattr(ai_chat.requests, 'post', lambda *a, **kw: _Response(200, {
        'model': 'deepseek-chat', 'choices': [{'message': {'content': '好'}}],
    }))
    assert ai_chat.chat({'messages': [{'role': 'user', 'content': '在吗'}]})['ok'] is True


def test_system_prompt_carries_capabilities_and_rules(monkeypatch):
    assert 'sqlfill_collect' in ai_chat.SYSTEM_PROMPT
    assert 'json2csv_convert' in ai_chat.SYSTEM_PROMPT
    # 规矩：不许臆造工具、不许假装执行
    assert '不要臆造工具名' in ai_chat.SYSTEM_PROMPT
    assert '不要假装成功' in ai_chat.SYSTEM_PROMPT


def test_tool_declarations_count_matches_actions():
    assert len(capabilities.tool_declarations()) == len(capabilities.action_names('desktop'))


def test_tool_declaration_names_unique():
    names = [item['function']['name'] for item in capabilities.tool_declarations()]
    assert len(names) == len(set(names))


# ---------------------------------------------------------------- 消息结构边界


def test_content_over_limit_rejected():
    payload = {'messages': [{'role': 'user', 'content': 'x' * (ai_chat.MAX_CONTENT_CHARS + 1)}]}
    with pytest.raises(ai_chat.ChatError):
        ai_chat._validate_messages(payload)


def test_total_chars_limit_rejected():
    chunk = 'y' * (ai_chat.MAX_CONTENT_CHARS - 10)
    payload = {'messages': [{'role': 'user', 'content': chunk}] * 9}
    with pytest.raises(ai_chat.ChatError):
        ai_chat._validate_messages(payload)


def test_messages_must_be_list():
    with pytest.raises(ai_chat.ChatError):
        ai_chat._validate_messages({'messages': 'nope'})
    with pytest.raises(ai_chat.ChatError):
        ai_chat._validate_messages([])


def test_non_object_message_rejected():
    with pytest.raises(ai_chat.ChatError):
        ai_chat._validate_messages({'messages': ['hi']})


def test_unknown_role_rejected():
    with pytest.raises(ai_chat.ChatError):
        ai_chat._validate_messages({'messages': [{'role': 'system', 'content': 'x'}]})


def test_assistant_tool_calls_are_cleaned():
    payload = {'messages': [{
        'role': 'assistant',
        'content': '',
        'tool_calls': [
            {'id': '', 'function': {'name': 'n', 'arguments': '{}'}},
            {'id': 'ok', 'function': {'name': 'sqlfill_collect', 'arguments': {'mode': 'mybatis', 'sql': 'select 1'}}},
        ],
    }, {'role': 'tool', 'tool_call_id': 'ok', 'content': '{"ok":true}'}]}
    messages = ai_chat._validate_messages(payload)
    calls = messages[0]['tool_calls']
    assert len(calls) == 1
    assert calls[0]['id'] == 'ok'
    assert json.loads(calls[0]['function']['arguments']) == {'mode': 'mybatis', 'sql': 'select 1'}


def test_empty_choices_is_bad_response(monkeypatch, configured):
    monkeypatch.setattr(ai_chat.requests, 'post', lambda *a, **kw: _Response(200, {'choices': []}))
    result = ai_chat.chat({'messages': [{'role': 'user', 'content': '在吗'}]})
    assert result['ok'] is False
    assert result['error']['code'] == 'BAD_RESPONSE'


def test_http_error_is_mapped(monkeypatch, configured):
    monkeypatch.setattr(ai_chat.requests, 'post', lambda *a, **kw: _Response(401, {'error': {'message': 'bad key'}}))
    result = ai_chat.chat({'messages': [{'role': 'user', 'content': '在吗'}]})
    assert result['ok'] is False
    assert result['error']['code'] == 'HTTP_401'
    assert 'bad key' in result['error']['message']


def test_timeout_is_mapped(monkeypatch, configured):
    import requests

    def boom(*args, **kwargs):
        raise requests.Timeout()

    monkeypatch.setattr(ai_chat.requests, 'post', boom)
    result = ai_chat.chat({'messages': [{'role': 'user', 'content': '在吗'}]})
    assert result['error']['code'] == 'TIMEOUT'


def test_network_error_is_mapped(monkeypatch, configured):
    import requests

    def boom(*args, **kwargs):
        raise requests.ConnectionError('down')

    monkeypatch.setattr(ai_chat.requests, 'post', boom)
    result = ai_chat.chat({'messages': [{'role': 'user', 'content': '在吗'}]})
    assert result['error']['code'] == 'NETWORK'


def test_no_key_reports_config_error(monkeypatch, tmp_path):
    monkeypatch.setattr(ai_settings, 'DB_PATH', str(tmp_path / 'empty.sqlite3'))
    monkeypatch.setattr(ai_settings, 'KEY_PATH', str(tmp_path / 'empty.key'))
    monkeypatch.delenv('DEEPSEEK_API_KEY', raising=False)
    monkeypatch.delenv('PYFLOW_DEEPSEEK_KEY', raising=False)
    result = ai_chat.chat({'messages': [{'role': 'user', 'content': '在吗'}]})
    assert result['ok'] is False
    assert result['error']['code'] == 'NO_KEY'


def test_tool_message_without_call_is_rejected():
    with pytest.raises(ai_chat.ChatError) as excuse:
        ai_chat._validate_messages({'messages': [{'role': 'tool', 'tool_call_id': 'ghost', 'content': '{}'}]})
    assert excuse.value.code == 'INVALID_INPUT'
    assert '没有对应的工具调用' in excuse.value.message


def test_missing_tool_response_is_rejected():
    payload = {'messages': [
        {'role': 'assistant', 'content': '', 'tool_calls': [
            {'id': 'c1', 'function': {'name': 'x', 'arguments': '{}'}},
        ]},
        {'role': 'user', 'content': '算了'},
    ]}
    with pytest.raises(ai_chat.ChatError) as excuse:
        ai_chat._validate_messages(payload)
    assert '未回填' in excuse.value.message and 'c1' in excuse.value.message


def test_pending_at_end_is_rejected():
    payload = {'messages': [
        {'role': 'user', 'content': '跑一下'},
        {'role': 'assistant', 'content': '', 'tool_calls': [
            {'id': 'c1', 'function': {'name': 'x', 'arguments': '{}'}},
        ]},
    ]}
    with pytest.raises(ai_chat.ChatError) as excuse:
        ai_chat._validate_messages(payload)
    assert '最后一条消息之后' in excuse.value.message


def test_paired_tool_calls_pass():
    payload = {'messages': [
        {'role': 'user', 'content': '跑一下'},
        {'role': 'assistant', 'content': '', 'tool_calls': [
            {'id': 'c1', 'function': {'name': 'x', 'arguments': '{}'}},
            {'id': 'c2', 'function': {'name': 'y', 'arguments': '{}'}},
        ]},
        {'role': 'tool', 'tool_call_id': 'c2', 'content': '{"ok":true}'},
        {'role': 'tool', 'tool_call_id': 'c1', 'content': '{"ok":true}'},
        {'role': 'assistant', 'content': '都跑完了'},
    ]}
    messages = ai_chat._validate_messages(payload)
    assert [item['role'] for item in messages] == ['user', 'assistant', 'tool', 'tool', 'assistant']


def test_wrong_tool_call_id_is_rejected():
    payload = {'messages': [
        {'role': 'assistant', 'content': '', 'tool_calls': [
            {'id': 'c1', 'function': {'name': 'x', 'arguments': '{}'}},
        ]},
        {'role': 'tool', 'tool_call_id': 'c2', 'content': '{}'},
    ]}
    with pytest.raises(ai_chat.ChatError) as excuse:
        ai_chat._validate_messages(payload)
    assert 'c2' in excuse.value.message


def test_duplicate_tool_call_id_is_collapsed():
    payload = {'messages': [
        {'role': 'assistant', 'content': '', 'tool_calls': [
            {'id': 'c1', 'function': {'name': 'x', 'arguments': '{}'}},
            {'id': 'c1', 'function': {'name': 'y', 'arguments': '{}'}},
        ]},
        {'role': 'tool', 'tool_call_id': 'c1', 'content': '{"ok":true}'},
    ]}
    messages = ai_chat._validate_messages(payload)
    assert [call['id'] for call in messages[0]['tool_calls']] == ['c1']
    assert len(messages[0]['tool_calls']) == 1


def test_tool_arguments_count_toward_size_budget():
    call = {'id': 'c1', 'function': {'name': 'x', 'arguments': '"' + 'a' * 33000 + '"'}}
    payload = {'messages': [
        {'role': 'assistant', 'content': '', 'tool_calls': [call]},
    ]}
    with pytest.raises(ai_chat.ChatError) as excuse:
        ai_chat._validate_messages(payload)
    assert '过长' in excuse.value.message


def test_duplicate_call_id_in_model_response_is_dropped():
    calls = ai_chat._tool_calls([
        {'id': 'c1', 'function': {'name': 'x', 'arguments': '{}'}},
        {'id': 'c1', 'function': {'name': 'y', 'arguments': '{}'}},
        {'id': 'c2', 'function': {'name': 'z', 'arguments': '{}'}},
    ])
    assert [call['id'] for call in calls] == ['c1', 'c2']
    assert calls[0]['function']['name'] == 'x'
