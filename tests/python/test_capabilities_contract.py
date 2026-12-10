#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''契约自检器 validate() 的逐条规则：每条规则都要有一个“坏样本”能打到它。'''

import copy

import capabilities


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
            'description': '演示用工具，直接返回结果，不弹窗。',
            'parameters': {
                'type': 'object',
                'properties': {'text': {'type': 'string', 'description': '要处理的文本'}},
                'required': ['text'],
            },
        }],
    }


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


def test_confirm_step_requires_ui_action():
    cap = base_cap()
    cap['steps'] = [{'id': 'run', 'name': '执行', 'readOnly': False, 'confirm': True, 'note': '写库'}]
    cap['confirm'] = {'reason': '不可回滚'}
    cap['actions'][0]['requiresUi'] = False
    assert any('requiresUi 必须为 True' in item for item in capabilities.validate([cap]))


def test_confirm_declared_without_confirm_step():
    cap = base_cap()
    cap['confirm'] = {'reason': '不可回滚'}
    assert any('没有任何 step 标 confirm=True' in item for item in capabilities.validate([cap]))


def test_confirm_step_without_capability_confirm():
    cap = base_cap()
    cap['steps'] = [{'id': 'run', 'name': '执行', 'readOnly': False, 'confirm': True, 'note': '写库'}]
    cap['actions'][0]['requiresUi'] = True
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
    assert any('prompt 超过' in item for item in problems)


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
    assert meta['promptChars'] == len(capabilities.describe_for_model())
    assert meta['promptChars'] <= capabilities.LIMITS['max_prompt_chars']
    assert meta['limits']['max_tools'] == capabilities.LIMITS['max_tools']


def test_contract_version_shape():
    assert capabilities.CONTRACT_VERSION
    import re
    assert re.fullmatch(r'\d{8}-[0-9]+', capabilities.CONTRACT_VERSION)


def test_declarations_match_registry():
    names = capabilities.action_names()
    tools = capabilities.tool_declarations()
    assert [tool['function']['name'] for tool in tools] == names
    assert all(tool['type'] == 'function' for tool in tools)
    for tool, cap in zip(tools, [cap for cap in capabilities.list_capabilities() for _ in cap.get('actions', [])], strict=True):
        action = next(item for item in cap['actions'] if item['name'] == tool['function']['name'])
        assert tool['function']['description'] == action['description']
        # 参数 schema 原样引用，不在两处各维护一份
        assert tool['function']['parameters'] is action['parameters']


def test_describe_covers_every_thing_model_needs():
    text = capabilities.describe_for_model()
    for cap in capabilities.list_capabilities():
        assert f"[{cap['id']}]" in text
        steps = {step['id']: step for step in cap['steps']}
        for step in cap['steps']:
            assert f"{step['id']}（{step['name']}）" in text
        for action in cap.get('actions', []):
            assert action['name'] in text
            target = steps.get(action['step'])
            if action['requiresUi']:
                assert '桌面端弹窗收集' in text
            if target.get('confirm'):
                assert '非查询语句还要用户二次确认' in text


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
    assert len(meta['actions']) == len(capabilities.tool_declarations())
    assert meta['promptChars'] == len(capabilities.describe_for_model())
    assert meta['limits'] == capabilities.LIMITS
    # 返回副本，调用方改 limits 不能污染运行时
    meta['limits']['max_tools'] = 1
    assert capabilities.LIMITS['max_tools'] == 12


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
