#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''flowOps：节点库导出。前端表单全靠这份数据建控件，形状错了表单就崩。'''

from core import capabilities
from core.api_core import ApiCore


def api():
    '''构造函数要 webview 窗口，这里只测方法，绕过 __init__。'''
    return object.__new__(ApiCore)


def all_actions():
    out = []
    for cap in capabilities.CAPABILITIES:
        for action in cap.get('actions') or []:
            out.append((cap, action))
    return out


def test_returns_ok_and_ops():
    res = api().flowOps()
    assert res['ok'] is True
    assert isinstance(res['ops'], list)
    assert res['ops']


def test_op_count_matches_contract():
    assert len(api().flowOps()['ops']) == len(all_actions())


def test_names_are_unique():
    names = [op['name'] for op in api().flowOps()['ops']]
    assert len(names) == len(set(names))


def test_every_op_has_required_fields():
    for op in api().flowOps()['ops']:
        for key in ('name', 'capability', 'capabilityTitle', 'step',
                    'requiresUi', 'channels', 'parameters', 'outputs'):
            assert key in op, f'{op.get("name")} 缺 {key}'
        assert op['name']
        assert op['capabilityTitle']


def test_parameters_are_object_schema():
    for op in api().flowOps()['ops']:
        params = op['parameters']
        assert params.get('type') == 'object', op['name']
        assert isinstance(params.get('properties'), dict), op['name']


def test_outputs_not_empty():
    for op in api().flowOps()['ops']:
        assert op['outputs'], f'{op["name"]} 没声明 outputs'


def test_outputs_fields_have_type_and_description():
    for op in api().flowOps()['ops']:
        for field, spec in op['outputs'].items():
            assert 'type' in spec, f'{op["name"]}.{field} 缺 type'
            assert spec.get('description'), f'{op["name"]}.{field} 缺 description'


def test_outputs_exclude_envelope_fields():
    '''ok / code / message / declined 由运行时填，不该出现在节点输出里。'''
    for op in api().flowOps()['ops']:
        for field in capabilities.ENVELOPE_FIELDS:
            assert field not in op['outputs'], f'{op["name"]} 里混进了信封字段 {field}'


def test_requires_ui_is_bool():
    for op in api().flowOps()['ops']:
        assert isinstance(op['requiresUi'], bool), op['name']


def test_channels_are_non_empty_list():
    for op in api().flowOps()['ops']:
        assert isinstance(op['channels'], list), op['name']
        assert op['channels'], op['name']
        for channel in op['channels']:
            assert channel in ('mcp', 'desktop'), f'{op["name"]} 的通道 {channel} 不认识'


def test_matches_contract_names():
    contract_names = {action['name'] for _, action in all_actions()}
    ops_names = {op['name'] for op in api().flowOps()['ops']}
    assert ops_names == contract_names


def test_capability_grouping():
    '''每个 op 的 capability 必须真的存在，且标题对得上。'''
    by_id = {cap['id']: cap['title'] for cap in capabilities.CAPABILITIES}
    for op in api().flowOps()['ops']:
        assert op['capability'] in by_id
        assert op['capabilityTitle'] == by_id[op['capability']]


def test_step_comes_from_action():
    for _, action in all_actions():
        hit = next(op for op in api().flowOps()['ops'] if op['name'] == action['name'])
        assert hit['step'] == action.get('step')


def test_returns_deep_copy():
    '''调用方改返回值不能污染契约本身。'''
    first = api().flowOps()
    first['ops'][0]['parameters'].setdefault('properties', {})['被塞的'] = {'type': 'string'}
    first['ops'][0]['outputs']['被塞的'] = {'type': 'string', 'description': 'x'}
    second = api().flowOps()
    assert '被塞的' not in second['ops'][0]['parameters'].get('properties', {})
    assert '被塞的' not in second['ops'][0]['outputs']


def test_desktop_only_ops_are_marked():
    '''requiresUi 的 op 必须能被前端识别出来，否则表单会让人往 flow 里塞写操作。'''
    ops = {op['name']: op for op in api().flowOps()['ops']}
    for name in ('sqlfill_collect', 'sqlfill_exec', 'rename_collect',
                 'rename_apply', 'excelmerge_merge', 'handwrite_render'):
        assert ops[name]['requiresUi'] is True, name
    for name in ('sqlfill_scan', 'sqlfill_render', 'flow_run'):
        assert ops[name]['requiresUi'] is False, name


def test_step_title_present():
    for op in api().flowOps()['ops']:
        assert op.get('stepTitle'), f'{op["name"]} 缺 stepTitle'


def test_step_title_matches_contract_steps():
    '''stepTitle 必须来自契约的 steps 表，不是随手编的。'''
    titles = {}
    for cap in capabilities.CAPABILITIES:
        for step in cap.get('steps') or []:
            titles[(cap['id'], step['id'])] = step.get('name')
    for op in api().flowOps()['ops']:
        expect = titles.get((op['capability'], op['step']))
        if expect:
            assert op['stepTitle'] == expect, op['name']


def test_matches_contract_snapshot():
    '''flowOps 和 mcp/contract.json 得是同一份东西，否则桌面端和 MCP 端会看到两套。'''
    import json
    from pathlib import Path

    root = Path(__file__).resolve().parents[2]
    snapshot = json.loads((root / 'mcp' / 'contract.json').read_text('utf-8'))
    ops = {op['name']: op for op in api().flowOps()['ops']}
    for cap in snapshot['capabilities']:
        for action in cap.get('actions') or []:
            op = ops[action['name']]
            assert op['capability'] == cap['id']
            assert op['capabilityTitle'] == cap['title']
            assert op['requiresUi'] == bool(action.get('requiresUi'))
            assert op['channels'] == list(action.get('channels') or [])
            assert op['parameters'] == action.get('parameters')
            assert op['outputs'] == action.get('outputs')
