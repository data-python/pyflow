#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''契约自检器 validate() 的逐条规则：每条规则都要有一个“坏样本”能打到它。'''

import copy

from core import capabilities


def base_cap():
    return {
        'id': 'demo',
        'title': '演示',
        'trigger': '用户需要演示时',
        'summary': '演示能力，用来验证契约规则',
        'steps': [
            {'id': 'run', 'name': '执行', 'readOnly': True, 'note': '只读：不碰库'},
        ],
        'actions': [{
            'name': 'demo_run',
            'step': 'run',
            'requiresUi': False,
            'channels': ['desktop'],
            'description': '演示用工具，直接返回结果，不弹窗。',
            'parameters': {
                'type': 'object',
                'properties': {'text': {'type': 'string', 'description': '要处理的文本'}},
                'required': ['text'],
            },
            'outputs': {
                'result': {'type': 'string', 'description': '处理后的文本'},
            },
        }],
    }


def test_action_without_outputs_rejected():
    cap = base_cap()
    del cap['actions'][0]['outputs']
    assert any('必须声明 outputs' in item for item in capabilities.validate([cap]))


def test_empty_outputs_rejected():
    cap = base_cap()
    cap['actions'][0]['outputs'] = {}
    assert any('必须声明 outputs' in item for item in capabilities.validate([cap]))


def test_outputs_envelope_field_rejected():
    cap = base_cap()
    cap['actions'][0]['outputs'] = {'ok': {'type': 'boolean', 'description': '成败'}}
    assert any('信封字段 ok' in item for item in capabilities.validate([cap]))


def test_output_missing_description_rejected():
    cap = base_cap()
    cap['actions'][0]['outputs'] = {'result': {'type': 'string'}}
    assert any('缺少 description' in item for item in capabilities.validate([cap]))


def test_outputs_not_object_rejected():
    cap = base_cap()
    cap['actions'][0]['outputs'] = 'nope'
    assert any('必须声明 outputs' in item for item in capabilities.validate([cap]))


def test_output_missing_type_rejected():
    cap = base_cap()
    cap['actions'][0]['outputs'] = {'result': {'description': '没有类型'}}
    assert any('缺少 type' in item for item in capabilities.validate([cap]))


def test_multiple_outputs_allowed():
    cap = base_cap()
    cap['actions'][0]['outputs'] = {
        'text': {'type': 'string', 'description': '文本'},
        'count': {'type': 'integer', 'description': '条数'},
    }
    assert capabilities.validate([cap]) == []


def test_base_cap_is_valid():
    assert capabilities.validate([base_cap()]) == []


def test_empty_registry_rejected():
    assert capabilities.validate([])
    assert capabilities.validate('nope')


def test_bad_capability_id():
    cap = base_cap()
    cap['id'] = 'Demo-1'
    assert any('id 必须是小写字母开头' in item for item in capabilities.validate([cap]))


def test_duplicate_capability_id():
    assert any('id 重复' in item for item in capabilities.validate([base_cap(), base_cap()]))


def test_missing_summary():
    cap = base_cap()
    cap['summary'] = '   '
    assert any('缺少 summary' in item for item in capabilities.validate([cap]))


def test_steps_must_be_non_empty():
    cap = base_cap()
    cap['steps'] = []
    assert any('必须有 steps' in item for item in capabilities.validate([cap]))


def test_duplicate_step_id():
    cap = base_cap()
    cap['steps'].append({'id': 'run', 'name': '再来一遍', 'readOnly': True, 'note': '重复'})
    assert any('step id 重复' in item for item in capabilities.validate([cap]))


def test_readonly_step_cannot_require_confirm():
    cap = base_cap()
    cap['steps'][0]['confirm'] = True
    problems = capabilities.validate([cap])
    assert any('只读步骤，不该要求二次确认' in item for item in problems)


def test_confirm_step_requires_confirmation_declared():
    cap = base_cap()
    cap['steps'] = [{'id': 'run', 'name': '执行', 'readOnly': False, 'confirm': True, 'note': '写库'}]
    cap['confirm'] = {'reason': '不可回滚'}
    cap['actions'][0]['requiresUi'] = False
    assert any('必须声明 confirmation' in item for item in capabilities.validate([cap]))


def test_ui_confirmation_requires_ui_action():
    cap = base_cap()
    cap['steps'] = [{'id': 'run', 'name': '执行', 'readOnly': False, 'confirm': True, 'note': '写库'}]
    cap['confirm'] = {'reason': '不可回滚'}
    cap['actions'][0]['requiresUi'] = False
    cap['actions'][0]['confirmation'] = 'ui'
    assert any('requiresUi 必须为 True' in item for item in capabilities.validate([cap]))


def test_explicit_confirmation_is_valid_on_mcp():
    cap = base_cap()
    cap['steps'] = [{'id': 'run', 'name': '执行', 'readOnly': False, 'confirm': True, 'note': '写库'}]
    cap['confirm'] = {'reason': '不可回滚'}
    cap['actions'][0].update({'requiresUi': False, 'confirmation': 'explicit', 'channels': ['mcp']})
    assert capabilities.validate([cap]) == []


def test_explicit_confirmation_must_be_mcp():
    cap = base_cap()
    cap['steps'] = [{'id': 'run', 'name': '执行', 'readOnly': False, 'confirm': True, 'note': '写库'}]
    cap['confirm'] = {'reason': '不可回滚'}
    cap['actions'][0].update({'requiresUi': False, 'confirmation': 'explicit', 'channels': ['desktop']})
    assert any('必须声明 mcp 通道' in item for item in capabilities.validate([cap]))


def test_confirmation_on_readonly_step_is_rejected():
    cap = base_cap()
    cap['actions'][0]['confirmation'] = 'explicit'
    assert any('不应声明 confirmation' in item for item in capabilities.validate([cap]))


def test_confirm_declared_without_confirm_step():
    cap = base_cap()
    cap['confirm'] = {'reason': '不可回滚'}
    assert any('没有任何 step 标 confirm=True' in item for item in capabilities.validate([cap]))


def test_confirm_step_without_capability_confirm():
    cap = base_cap()
    cap['steps'] = [{'id': 'run', 'name': '执行', 'readOnly': False, 'confirm': True, 'note': '写库'}]
    cap['actions'][0]['requiresUi'] = True
    cap['actions'][0]['confirmation'] = 'ui'
    assert any('能力没有声明 confirm' in item for item in capabilities.validate([cap]))


def test_action_name_must_be_prefixed_by_capability():
    cap = base_cap()
    cap['actions'][0]['name'] = 'other_run'
    assert any('必须以能力 id 开头' in item for item in capabilities.validate([cap]))


def test_duplicate_action_name_across_capabilities():
    first, second = base_cap(), copy.deepcopy(base_cap())
    second['id'] = 'demo2'  # 名字还是 demo_run，跨能力重名
    assert any('action 名重复' in item for item in capabilities.validate([first, second]))


def test_action_step_must_exist():
    cap = base_cap()
    cap['actions'][0]['step'] = 'ghost'
    assert any('指向了不存在的 step' in item for item in capabilities.validate([cap]))


def test_requires_ui_must_be_bool():
    cap = base_cap()
    cap['actions'][0]['requiresUi'] = 'yes'
    assert any('requiresUi 必须是布尔' in item for item in capabilities.validate([cap]))


def test_parameters_must_be_object_schema():
    cap = base_cap()
    cap['actions'][0]['parameters'] = {'type': 'array', 'properties': {'a': {'type': 'string', 'description': 'a'}}, 'required': ['a']}
    assert any('type=object' in item for item in capabilities.validate([cap]))


def test_required_must_be_subset_of_properties():
    cap = base_cap()
    cap['actions'][0]['parameters']['required'] = ['missing']
    assert any('不在 properties 里' in item for item in capabilities.validate([cap]))


def test_property_needs_type_and_description():
    cap = base_cap()
    cap['actions'][0]['parameters']['properties'] = {'text': {'description': ''}}
    problems = capabilities.validate([cap])
    assert any('缺少 type' in item for item in problems)


def test_enum_must_be_unique():
    cap = base_cap()
    cap['actions'][0]['parameters']['properties'] = {
        'mode': {'type': 'string', 'description': '模式', 'enum': ['a', 'a']},
    }
    cap['actions'][0]['parameters']['required'] = ['mode']
    assert any('enum 必须是不重复的数组' in item for item in capabilities.validate([cap]))


def test_too_many_required_params():
    cap = base_cap()
    props = {f'p{index}': {'type': 'string', 'description': f'第{index}个'} for index in range(7)}
    cap['actions'][0]['parameters'] = {'type': 'object', 'properties': props, 'required': list(props)}
    assert any('必填参数超过' in item for item in capabilities.validate([cap]))


def test_too_many_tools():
    cap = base_cap()
    cap['actions'] = [
        {
            'name': f'demo_x{n}',
            'step': 'run',
            'requiresUi': False,
            'description': '批量声明的工具，用来验证数量上限。',
            'parameters': {'type': 'object', 'properties': {'t': {'type': 'string', 'description': 't'}}, 'required': ['t']},
        }
        for n in range(capabilities.LIMITS['max_tools'] + 1)
    ]
    assert any('超过上限' in item for item in capabilities.validate([cap]))


def test_prompt_budget_is_enforced():
    caps = []
    for n in range(12):
        cap = base_cap()
        cap['id'] = f'demo{n}'
        cap['summary'] = '很长的能力说明。' * 20
        cap['trigger'] = '很长的触发条件。' * 20
        cap['actions'][0]['name'] = f'demo{n}_run'
        caps.append(cap)
    problems = capabilities.validate(caps)
    assert any('通道能力清单超过' in item for item in problems)


def test_description_budget_is_enforced():
    cap = base_cap()
    cap['actions'][0]['description'] = '啰嗦描述。' * 100
    assert any('description 超过' in item for item in capabilities.validate([cap]))


def test_real_registry_is_valid():
    assert capabilities.validate() == [], '仓库里的能力契约必须自检通过'


def test_contract_meta_shape():
    meta = capabilities.contract_meta()
    assert meta['version'] == capabilities.CONTRACT_VERSION
    assert meta['actions'] == capabilities.action_names()
    assert meta['capabilities'] == [cap['id'] for cap in capabilities.list_capabilities()]
    for channel in capabilities.CHANNELS:
        assert meta['channels'][channel] == capabilities.action_names(channel)
        assert meta['promptChars'][channel] == len(capabilities.describe_for_model(channel))
        assert meta['promptChars'][channel] <= capabilities.LIMITS['max_prompt_chars']
    assert meta['limits']['max_tools'] == capabilities.LIMITS['max_tools']


def test_contract_version_shape():
    assert capabilities.CONTRACT_VERSION
    import re
    assert re.fullmatch(r'\d{8}-[0-9]+', capabilities.CONTRACT_VERSION)


def test_declarations_match_registry():
    names = capabilities.action_names('desktop')
    tools = capabilities.tool_declarations()
    assert [tool['function']['name'] for tool in tools] == names
    assert all(tool['type'] == 'function' for tool in tools)
    actions = {action['name']: action for cap in capabilities.list_capabilities() for action in cap['actions']}
    for tool in tools:
        action = actions[tool['function']['name']]
        assert tool['function']['description'] == action['description']
        # 参数 schema 原样引用，不在两处各维护一份
        assert tool['function']['parameters'] is action['parameters']


def test_describe_covers_every_thing_model_needs():
    for channel in capabilities.CHANNELS:
        text = capabilities.describe_for_model(channel)
        for cap in capabilities.list_capabilities():
            actions = [a for a in cap['actions'] if channel in capabilities.action_channels(a)]
            if not actions:
                assert f"[{cap['id']}]" not in text, f'{cap["id"]} 不该出现在 {channel} 清单里'
                continue
            assert f"[{cap['id']}]" in text
            steps = {step['id']: step for step in cap['steps']}
            for action in actions:
                assert action['name'] in text
                target = steps[action['step']]
                if action.get('confirmation') == 'explicit':
                    assert 'MCP 显式确认页' in text
                elif action['requiresUi']:
                    # 面板这件事在清单开头统一说一次，块内只留 ※
                    assert '桌面端面板里操作' in text
                    assert '※' in text
                if target.get('confirm') and action.get('confirmation') != 'explicit':
                    # 要人点头这件事必须让模型看到：要么在 step note 里说清哪类语句要确认，
                    # 要么由生成器追加「需二次确认」后缀（sqlfill 属于前者）
                    assert '需二次确认' in text or '确认' in str(target.get('note', ''))


def test_validation_returns_readable_strings():
    problems = capabilities.validate()
    assert isinstance(problems, list)
    assert all(isinstance(item, str) and item for item in problems)
    assert len(problems) <= 3  # ai_chat 只回前 3 条，别让契约错误淹没上下文


def test_missing_title_and_trigger():
    cap = base_cap()
    cap['title'] = ''
    cap['trigger'] = ' '
    problems = capabilities.validate([cap])
    assert any('缺少 title' in item for item in problems)
    assert any('缺少 trigger' in item for item in problems)


def test_step_without_note():
    cap = base_cap()
    cap['steps'][0]['note'] = ''
    assert any('缺少 note' in item for item in capabilities.validate([cap]))


def test_step_readonly_must_be_bool():
    cap = base_cap()
    del cap['steps'][0]['readOnly']
    assert any('readOnly 必须是布尔' in item for item in capabilities.validate([cap]))


def test_action_without_description():
    cap = base_cap()
    cap['actions'][0]['description'] = ''
    assert any('缺少 description' in item for item in capabilities.validate([cap]))


def test_contract_meta_matches_registry():
    meta = capabilities.contract_meta()
    caps = capabilities.list_capabilities()
    assert meta['version'] == capabilities.CONTRACT_VERSION
    assert meta['capabilities'] == [cap['id'] for cap in caps]
    assert meta['actions'] == capabilities.action_names()
    assert len(meta['actions']) == len(capabilities.action_names())
    assert meta['channels']['desktop'] == capabilities.action_names('desktop')
    assert len(meta['channels']['desktop']) == len(capabilities.tool_declarations())
    assert meta['promptChars']['desktop'] == len(capabilities.describe_for_model())
    assert meta['limits'] == capabilities.effective_limits()
    assert meta['limitRanges'] == {
        name: list(rng) for name, rng in capabilities.LIMIT_RANGES.items()
    }
    # 返回副本，调用方改 limits 不能污染运行时
    meta['limits']['max_tools'] = 1
    assert capabilities.LIMITS['max_tools'] == capabilities.effective_limits()['max_tools']


def test_validation_never_crashes_on_broken_samples():
    broken = [
        'nope',
        {},
        {'id': 'x'},
        {'id': 'x', 'steps': 'nope', 'actions': 'nope'},
        {'id': 'x', 'title': 't', 'trigger': 'g', 'summary': 's', 'steps': [{}], 'actions': [{}]},
        {'id': 'x', 'title': 't', 'trigger': 'g', 'summary': 's', 'confirm': 'yes', 'steps': [
            {'id': 'run', 'name': 'n', 'note': 'n', 'readOnly': True}], 'actions': []},
        {'id': 'x', 'title': 't', 'trigger': 'g', 'summary': 's', 'steps': [
            {'id': 'run', 'name': 'n', 'note': 'n', 'readOnly': True}], 'actions': [
            {'name': 'x_run', 'step': 'run', 'requiresUi': False, 'description': 'd',
             'parameters': {'type': 'object', 'properties': {'a': {}}}}, ]},
    ]
    for sample in broken:
        problems = capabilities.validate([sample] if not isinstance(sample, list) else sample)
        assert isinstance(problems, list), sample
        assert problems, f'坏样本应至少报一个问题：{sample}'


def test_channels_rules():
    cap = base_cap()
    del cap['actions'][0]['channels']
    assert any('channels 必须是' in item for item in capabilities.validate([cap]))

    cap = base_cap()
    cap['actions'][0]['channels'] = ['desktop', 'server']
    assert any('channels 必须是' in item for item in capabilities.validate([cap]))

    cap = base_cap()
    cap['actions'][0]['channels'] = ['desktop', 'desktop']
    assert any('channels 有重复' in item for item in capabilities.validate([cap]))


def test_ui_action_cannot_be_exposed_to_mcp():
    cap = base_cap()
    cap['actions'][0]['requiresUi'] = True
    cap['actions'][0]['channels'] = ['desktop', 'mcp']
    assert any('不能暴露给 MCP' in item for item in capabilities.validate([cap]))

    # 同样的动作只给桌面端就合规
    cap['actions'][0]['channels'] = ['desktop']
    assert capabilities.validate([cap]) == []


def test_mcp_only_action_is_valid():
    cap = base_cap()
    cap['actions'][0]['channels'] = ['mcp']
    assert capabilities.validate([cap]) == []


def test_real_channels_are_consistent():
    channels = {channel: capabilities.action_names(channel) for channel in capabilities.CHANNELS}
    assert channels['desktop'], '桌面端至少要有工具'
    assert channels['mcp'], 'MCP 至少要有工具'
    assert 'sqlfill_scan' in channels['mcp'] and 'sqlfill_render' in channels['mcp']
    assert 'sqlfill_scan' not in channels['desktop'], '桌面端模型不需要这两个细粒度入口'
    by_name = {action['name']: action for cap in capabilities.list_capabilities() for action in cap['actions']}
    for name in channels['mcp']:
        assert by_name[name]['requiresUi'] is False, f'MCP 工具不能弹窗：{name}'


def test_mcp_contract_snapshot_is_current():
    import json
    from pathlib import Path

    root = Path(__file__).resolve().parents[2]
    snapshot = json.loads((root / 'mcp' / 'contract.json').read_text(encoding='utf-8'))
    expected = json.loads(json.dumps(capabilities.export_contract(), ensure_ascii=False))
    assert snapshot == expected, 'mcp/contract.json 过期，请运行 scripts/export-capabilities.py'

    assert snapshot['contractVersion'] == capabilities.CONTRACT_VERSION
    assert snapshot['limits'] == capabilities.LIMITS
    assert snapshot['capabilities'] == capabilities.list_capabilities()
