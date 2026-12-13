#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''能力契约结构与 model 清单描述的回归测试。'''

from core import capabilities


def test_capabilities_non_empty():
    caps = capabilities.list_capabilities()
    assert isinstance(caps, list)
    assert caps, '能力清单不能为空'


def test_capability_schema_fields():
    for cap in capabilities.list_capabilities():
        for field in ('id', 'title', 'trigger', 'summary', 'steps'):
            assert field in cap, f'能力 {cap.get("id")} 缺少字段 {field}'
        assert cap['steps'], f'能力 {cap["id"]} 必须有 steps'
        for step in cap['steps']:
            assert 'id' in step and 'readOnly' in step and 'note' in step


def test_capability_ids_unique():
    ids = [cap['id'] for cap in capabilities.list_capabilities()]
    assert len(ids) == len(set(ids)), f'能力 id 必须唯一：{ids}'


def test_sqlfill_registered():
    by_id = {cap['id']: cap for cap in capabilities.list_capabilities()}
    assert 'sqlfill' in by_id
    sqlfill = by_id['sqlfill']
    step_ids = [step['id'] for step in sqlfill['steps']]
    assert step_ids == ['scan', 'render', 'connect', 'execute']
    # 执行步骤必须非只读，且写库要二次确认
    execute = sqlfill['steps'][-1]
    assert execute['readOnly'] is False
    assert execute.get('confirm') is True
    assert sqlfill.get('confirm', {}).get('dbWrite') is True


def test_describe_for_model_mentions_ids():
    for channel in capabilities.CHANNELS:
        text = capabilities.describe_for_model(channel)
        for cap in capabilities.list_capabilities():
            if any(channel in capabilities.action_channels(action) for action in cap['actions']):
                assert f"[{cap['id']}]" in text
                assert cap['trigger'] in text


def test_sqlfill_actions_declared():
    '''桌面端两个入口 + MCP 五个无弹框入口，参数形状稳定。'''
    by_id = {cap['id']: cap for cap in capabilities.list_capabilities()}
    actions = {item['name']: item for item in by_id['sqlfill']['actions']}

    assert set(actions) == {
        'sqlfill_collect', 'sqlfill_exec', 'sqlfill_scan', 'sqlfill_render',
        'sqlfill_defaults', 'sqlfill_profiles', 'sqlfill_exec_confirm',
    }
    # 只钉本能力自己的顺序：加新能力时全量清单会变，这里不该跟着红
    all_names = capabilities.action_names()
    assert [name for name in all_names if name.startswith('sqlfill_')] == [
        'sqlfill_collect', 'sqlfill_exec', 'sqlfill_scan', 'sqlfill_render',
        'sqlfill_defaults', 'sqlfill_profiles', 'sqlfill_exec_confirm',
    ]
    for channel in ('desktop', 'mcp'):
        names = capabilities.action_names(channel)
        assert [name for name in names if name.startswith('sqlfill_')] == [
            name for name in all_names if name.startswith('sqlfill_') and name in names
        ]
    assert actions['sqlfill_exec_confirm']['confirmation'] == 'explicit'
    assert actions['sqlfill_exec_confirm']['requiresUi'] is False
    assert actions['sqlfill_exec_confirm']['parameters']['required'] == ['sql']
    assert 'connection' not in actions['sqlfill_exec_confirm']['parameters']['required']
    assert 'profile' in actions['sqlfill_exec_confirm']['parameters']['properties']
    assert 'connection' in actions['sqlfill_exec_confirm']['parameters']['properties']
    assert actions['sqlfill_collect']['parameters']['required'] == ['mode', 'sql']
    assert actions['sqlfill_exec']['parameters']['required'] == ['sql']
    # 执行是写库路径，必须由桌面端弹窗承接，不能模型直接落库
    assert actions['sqlfill_exec']['requiresUi'] is True
    assert actions['sqlfill_exec']['step'] == 'execute'
    assert actions['sqlfill_collect']['step'] == 'scan'


def test_tool_declarations_shape():
    tools = capabilities.tool_declarations()
    assert [item['function']['name'] for item in tools] == capabilities.action_names('desktop')
    for item in tools:
        assert item['type'] == 'function'
        function = item['function']
        assert function['description'].strip()
        assert function['parameters']['type'] == 'object'
        assert isinstance(function['parameters']['properties'], dict)
        for name in function['parameters']['required']:
            assert name in function['parameters']['properties']


def test_describe_marks_second_confirm():
    '''模型看到的能力清单里必须写明“非查询语句要二次确认”，否则它会以为一次点击就落库。'''
    text = capabilities.describe_for_model()
    assert 'sqlfill_exec' in text
    assert '需二次确认' in text
    assert '无法回滚' in text
    assert '二次确认：' in text



def _action_files():
    '''src/core 下所有 *Actions.js，一个能力一个文件。'''
    from pathlib import Path

    root = Path(__file__).resolve().parents[2] / 'src' / 'core'
    return sorted(root.glob('*Actions.js'))


def test_frontend_action_list_matches_contract():
    '''前后端各写一遍键名最容易漂移：这里直接读前端源码核对，漂了就红。'''
    import re

    front = set()
    for source in _action_files():
        text = source.read_text(encoding='utf-8')
        for match in re.finditer(r'=\s*\[(.*?)\]', text, re.S):
            front.update(re.findall(r"['\"]([a-z0-9_]+)['\"]", match.group(1)))
    # 前端常量只覆盖桌面端通道；MCP 动作由 mcp 服务自己的测试兜
    expected = set(capabilities.action_names('desktop'))
    assert front == expected, f'前端 {sorted(front)} 与契约 {sorted(expected)} 不一致'


def test_every_action_is_implemented_as_handler():
    '''契约里声明的每个 action，前端都得有同名 handler，否则模型一调就是 UNKNOWN_TOOL。'''
    import re

    text = '\n'.join(source.read_text(encoding='utf-8') for source in _action_files())
    for name in capabilities.action_names('desktop'):
        assert re.search(rf'async\s+{name}\s*\(', text), f'前端缺少 handler：{name}'


def test_json2csv_registered_as_second_capability():
    '''第二个能力必须走同一份契约：只读、无弹框、参数必填 json。'''
    by_id = {cap['id']: cap for cap in capabilities.list_capabilities()}
    assert 'json2csv' in by_id
    cap = by_id['json2csv']
    assert [step['id'] for step in cap['steps']] == ['convert']
    assert cap['steps'][0]['readOnly'] is True
    action = cap['actions'][0]
    assert action['name'] == 'json2csv_convert'
    assert action['requiresUi'] is False
    assert action['parameters']['required'] == ['json']
    assert 'confirm' not in cap, '纯转换不需要二次确认'



def test_frontend_registry_matches_contract_capabilities():
    '''前端注册表要覆盖所有有桌面通道的能力；纯 MCP 能力（如 flow）不要求有前端工厂。'''
    import re
    from pathlib import Path

    text = (Path(__file__).resolve().parents[2] / 'src' / 'core' / 'capabilityRegistry.js').read_text(encoding='utf-8')
    block = re.search(r'CAPABILITY_FACTORIES\s*=\s*\{(.*?)\n\}', text, re.S)
    assert block, '找不到 CAPABILITY_FACTORIES'
    keys = set(re.findall(r'^\s{2}([a-z][a-z0-9]*)\s*:', block.group(1), re.M))

    all_ids = {cap['id'] for cap in capabilities.list_capabilities()}
    desktop_ids = {
        cap['id'] for cap in capabilities.list_capabilities()
        if any('desktop' in capabilities.action_channels(action) for action in cap['actions'])
    }
    assert keys <= all_ids, f'注册表里有契约没有的能力：{sorted(keys - all_ids)}'
    assert keys >= desktop_ids, f'有桌面入口的能力缺前端工厂：{sorted(desktop_ids - keys)}'
