#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''Flow 契约的逐条规则：每条都要有一个坏样本能打到它。'''

from core import flow as flow_contract


def base_flow():
    return {
        'version': '1',
        'id': 'demo',
        'title': '演示',
        'inputs': {
            'type': 'object',
            'properties': {
                'paths': {'type': 'array', 'description': '要改名的文件绝对路径'},
            },
            'required': ['paths'],
        },
        'nodes': [
            {'id': 'plan', 'op': 'rename_plan', 'args': {'paths': {'$in': 'paths'}}},
        ],
    }


def test_base_flow_is_valid():
    assert flow_contract.validate_flow(base_flow()) == []


def test_flow_must_be_object():
    assert flow_contract.validate_flow('nope')


def test_bad_version():
    flow = base_flow()
    flow['version'] = '2'
    assert any('version 必须是' in item for item in flow_contract.validate_flow(flow))


def test_missing_title():
    flow = base_flow()
    del flow['title']
    assert any('缺少 title' in item for item in flow_contract.validate_flow(flow))


def test_bad_id():
    flow = base_flow()
    flow['id'] = 'Demo-1'
    assert any('id 必须是小写字母开头' in item for item in flow_contract.validate_flow(flow))


def test_empty_nodes():
    flow = base_flow()
    flow['nodes'] = []
    assert any('必须是非空数组' in item for item in flow_contract.validate_flow(flow))


def test_duplicate_node_id():
    flow = base_flow()
    flow['nodes'].append({'id': 'plan', 'op': 'rename_plan', 'args': {'paths': {'$in': 'paths'}}})
    assert any('id 重复' in item for item in flow_contract.validate_flow(flow))


def test_unknown_op():
    flow = base_flow()
    flow['nodes'][0]['op'] = 'nope_op'
    assert any('op 不是已注册的 action' in item for item in flow_contract.validate_flow(flow))


def test_arg_not_in_signature():
    flow = base_flow()
    flow['nodes'][0]['args']['nope'] = 1
    assert any('参数 nope 不在' in item for item in flow_contract.validate_flow(flow))


def test_missing_required_arg():
    flow = base_flow()
    flow['nodes'][0]['args'] = {}
    assert any('缺少必填参数 paths' in item for item in flow_contract.validate_flow(flow))


def test_in_ref_unknown_input():
    flow = base_flow()
    flow['nodes'][0]['args']['paths'] = {'$in': 'nope'}
    assert any('引用了不存在的输入 nope' in item for item in flow_contract.validate_flow(flow))


def test_from_ref_unknown_node():
    flow = base_flow()
    flow['nodes'].append({
        'id': 'render',
        'op': 'sqlfill_render',
        'args': {'mode': 'mybatis', 'sql': 'select 1', 'values': {'$from': 'ghost.count'}},
    })
    assert any('指向不存在的节点 ghost' in item for item in flow_contract.validate_flow(flow))


def test_from_ref_unknown_field():
    flow = base_flow()
    flow['nodes'].append({
        'id': 'render',
        'op': 'sqlfill_render',
        'args': {'mode': 'mybatis', 'sql': 'select 1', 'values': {'$from': 'plan.nope'}},
    })
    assert any('只产出' in item for item in flow_contract.validate_flow(flow))


def test_self_reference():
    flow = {
        'version': '1',
        'id': 'self',
        'title': '自引用',
        'inputs': {'type': 'object', 'properties': {}},
        'nodes': [
            {
                'id': 'render',
                'op': 'sqlfill_render',
                'args': {'mode': 'mybatis', 'sql': 'select 1', 'values': {'$from': 'render.sql'}},
            },
        ],
    }
    assert any('不能引用自己' in item for item in flow_contract.validate_flow(flow))


def test_cycle_detected():
    flow = {
        'version': '1',
        'id': 'cyc',
        'title': '环',
        'inputs': {'type': 'object', 'properties': {}},
        'nodes': [
            {'id': 'a', 'op': 'sqlfill_render', 'args': {'mode': 'mybatis', 'sql': {'$from': 'b.sql'}}},
            {'id': 'b', 'op': 'sqlfill_render', 'args': {'mode': 'mybatis', 'sql': {'$from': 'a.sql'}}},
        ],
    }
    assert any('存在环' in item for item in flow_contract.validate_flow(flow))


def test_topology_layers():
    flow = {
        'version': '1',
        'id': 'chain',
        'title': '链',
        'inputs': {'type': 'object', 'properties': {'sql': {'type': 'string', 'description': '模板'}}},
        'nodes': [
            {'id': 'scan', 'op': 'sqlfill_scan', 'args': {'mode': 'mybatis', 'sql': {'$in': 'sql'}}},
            {
                'id': 'render',
                'op': 'sqlfill_render',
                'args': {'mode': 'mybatis', 'sql': 'select 1', 'values': {'$from': 'scan.params'}},
            },
        ],
    }
    assert flow_contract.validate_flow(flow) == []
    assert flow_contract.topo_layers(flow) == [['scan'], ['render']]


def test_parallel_first_layer():
    flow = {
        'version': '1',
        'id': 'par',
        'title': '并发',
        'inputs': {'type': 'object', 'properties': {'paths': {'type': 'array', 'description': '路径'}}},
        'nodes': [
            {'id': 'a', 'op': 'rename_plan', 'args': {'paths': {'$in': 'paths'}}},
            {'id': 'b', 'op': 'rename_plan', 'args': {'paths': {'$in': 'paths'}}},
        ],
    }
    assert flow_contract.validate_flow(flow) == []
    assert flow_contract.topo_layers(flow) == [['a', 'b']]


def test_resolve_args_literal_and_input():
    node = {'id': 'plan', 'op': 'rename_plan', 'args': {'paths': {'$in': 'paths'}, 'template': 'x-{seq}'}}
    resolved = flow_contract.resolve_args(node, {'paths': ['/a.txt']}, {})
    assert resolved == {'paths': ['/a.txt'], 'template': 'x-{seq}'}


def test_resolve_args_from_upstream():
    node = {
        'id': 'render',
        'op': 'sqlfill_render',
        'args': {'mode': 'mybatis', 'sql': 'select 1', 'values': {'$from': 'scan.params'}},
    }
    resolved = flow_contract.resolve_args(node, {}, {'scan': {'params': ['p1']}})
    assert resolved == {'mode': 'mybatis', 'sql': 'select 1', 'values': ['p1']}


def test_resolve_args_missing_input_raises():
    node = {'id': 'plan', 'op': 'rename_plan', 'args': {'paths': {'$in': 'nope'}}}
    try:
        flow_contract.resolve_args(node, {}, {})
    except KeyError as error:
        assert 'nope' in str(error)
    else:
        raise AssertionError('缺输入必须抛 KeyError')


def test_resolve_args_missing_upstream_raises():
    node = {
        'id': 'render',
        'op': 'sqlfill_render',
        'args': {'mode': 'mybatis', 'sql': 'select 1', 'values': {'$from': 'ghost.x'}},
    }
    try:
        flow_contract.resolve_args(node, {}, {})
    except KeyError as error:
        assert 'ghost' in str(error)
    else:
        raise AssertionError('缺上游必须抛 KeyError')


def test_ref_shape_must_be_exclusive():
    flow = base_flow()
    flow['nodes'][0]['args']['template'] = {'$in': 'paths', '$from': 'plan.entries'}
    assert any('必须只包含 $in 或 $from 一个键' in item for item in flow_contract.validate_flow(flow))


def test_inputs_required_must_exist():
    flow = base_flow()
    flow['inputs']['required'] = ['nope']
    assert any('必填输入 nope 不在 properties 里' in item for item in flow_contract.validate_flow(flow))


def test_default_value_filled():
    node = {'id': 'conv', 'op': 'json2csv_convert', 'args': {'json': '[{"a":1}]', 'delimiter': ';'}}
    resolved = flow_contract.resolve_args(node, {}, {})
    assert resolved['json'] == '[{"a":1}]'
    assert resolved['delimiter'] == ';'


# ---- 边界：结构

def test_flow_not_object_detail():
    assert flow_contract.validate_flow(123) == ['flow 必须是对象']


def test_node_not_object():
    flow = base_flow()
    flow['nodes'] = ['nope']
    assert any('必须是对象' in item for item in flow_contract.validate_flow(flow))


def test_node_missing_id():
    flow = base_flow()
    flow['nodes'] = [{'op': 'rename_plan', 'args': {'paths': {'$in': 'paths'}}}]
    assert any('缺少 id' in item for item in flow_contract.validate_flow(flow))


def test_reserved_node_id():
    flow = base_flow()
    flow['nodes'][0]['id'] = 'inputs'
    assert any('保留字' in item for item in flow_contract.validate_flow(flow))


def test_node_args_not_object():
    flow = base_flow()
    flow['nodes'][0]['args'] = ['nope']
    assert any('args 必须是对象' in item for item in flow_contract.validate_flow(flow))


def test_inputs_not_object():
    flow = base_flow()
    flow['inputs'] = {'type': 'string'}
    assert any('必须是 type=object' in item for item in flow_contract.validate_flow(flow))


# ---- 确认门：requiresUi 的 action 不许进 flow

def test_ui_only_action_rejected():
    '''requiresUi=True 的 action 必须由桌面端弹窗完成，flow 静态就拦住。'''
    flow = {
        'version': '1',
        'id': 'badui',
        'title': '带 UI 节点',
        'inputs': {'type': 'object', 'properties': {}},
        'nodes': [{'id': 'apply', 'op': 'rename_apply', 'args': {'planId': 'x'}}],
    }
    problems = flow_contract.validate_flow(flow)
    assert any('requiresUi=True' in item for item in problems), problems
    assert any('rename_apply' in item for item in problems), problems


def test_desktop_only_actions_all_rejected():
    '''六个 requiresUi 的 action 逐个试，一个都不能漏。'''
    cases = [
        ('sqlfill_collect', {'mode': 'mybatis', 'sql': 'select 1'}),
        ('sqlfill_exec', {'sql': 'select 1'}),
        ('rename_collect', {'paths': ['/a.txt']}),
        ('rename_apply', {'planId': 'x'}),
        ('excelmerge_merge', {'planId': 'x', 'output': '/tmp/x.xlsx'}),
        ('handwrite_render', {}),
    ]
    for op, args in cases:
        flow = {
            'version': '1', 'id': 'badui', 'title': '带 UI 节点',
            'inputs': {'type': 'object', 'properties': {}},
            'nodes': [{'id': 'n', 'op': op, 'args': args}],
        }
        problems = flow_contract.validate_flow(flow)
        assert any('requiresUi=True' in item for item in problems), f'{op} 没被拦：{problems}'


def test_explicit_confirmation_action_allowed():
    '''confirmation=explicit 的写操作不拦：它自己会返回 NEED_CONFIRM + confirmUrl。'''
    flow = {
        'version': '1',
        'id': 'okexp',
        'title': '显式确认',
        'inputs': {'type': 'object', 'properties': {}},
        'nodes': [{'id': 'run', 'op': 'sqlfill_exec_confirm', 'args': {'sql': 'select 1'}}],
    }
    assert flow_contract.validate_flow(flow) == []


# ---- 边界：引用

def test_from_without_dot():
    flow = base_flow()
    flow['nodes'].append({
        'id': 'render',
        'op': 'sqlfill_render',
        'args': {'mode': 'mybatis', 'sql': 'select 1', 'values': {'$from': 'plan'}},
    })
    assert any('必须是 "节点.字段"' in item for item in flow_contract.validate_flow(flow))


def test_from_value_not_string():
    flow = base_flow()
    flow['nodes'][0]['args']['template'] = {'$from': 123}
    assert any('引用值必须是字符串' in item for item in flow_contract.validate_flow(flow))


def test_in_value_not_string():
    flow = base_flow()
    flow['nodes'][0]['args']['paths'] = {'$in': 42}
    assert any('引用值必须是字符串' in item for item in flow_contract.validate_flow(flow))


def test_empty_ref_object_is_literal():
    '''{} 不是引用，当成字面值处理，不报引用错误。'''
    flow = base_flow()
    flow['nodes'][0]['args']['template'] = {}
    assert flow_contract.validate_flow(flow) == []


# ---- 边界：拓扑

def test_multi_level_chain_layers():
    flow = {
        'version': '1',
        'id': 'chain3',
        'title': '三级链',
        'inputs': {'type': 'object', 'properties': {'paths': {'type': 'array', 'description': '路径'}}},
        'nodes': [
            {'id': 'a', 'op': 'rename_plan', 'args': {'paths': {'$in': 'paths'}}},
            {'id': 'b', 'op': 'rename_plan', 'args': {'paths': {'$from': 'a.entries'}}},
            {'id': 'c', 'op': 'rename_plan', 'args': {'paths': {'$from': 'b.entries'}}},
        ],
    }
    assert flow_contract.validate_flow(flow) == []
    assert flow_contract.topo_layers(flow) == [['a'], ['b'], ['c']]


def test_diamond_layers():
    '''菱形：a 出 b、c，b 和 c 都进 d，中间两层应同层。'''
    flow = {
        'version': '1',
        'id': 'diamond',
        'title': '菱形',
        'inputs': {'type': 'object', 'properties': {'paths': {'type': 'array', 'description': '路径'}}},
        'nodes': [
            {'id': 'a', 'op': 'rename_plan', 'args': {'paths': {'$in': 'paths'}}},
            {'id': 'b', 'op': 'rename_plan', 'args': {'paths': {'$from': 'a.entries'}}},
            {'id': 'c', 'op': 'rename_plan', 'args': {'paths': {'$from': 'a.entries'}}},
            {'id': 'd', 'op': 'rename_plan', 'args': {'paths': {'$from': 'b.entries'}, 'template': 'x-{seq}'}},
        ],
    }
    assert flow_contract.validate_flow(flow) == []
    assert flow_contract.topo_layers(flow) == [['a'], ['b', 'c'], ['d']]


def test_topo_layers_raises_on_bad_flow():
    flow = base_flow()
    flow['nodes'][0]['op'] = 'nope'
    try:
        flow_contract.topo_layers(flow)
    except ValueError as error:
        assert 'op 不是已注册的 action' in str(error)
    else:
        raise AssertionError('坏图必须抛 ValueError')


def test_topology_ignores_literal_strings():
    '''字面值里出现 $from 字样不该被当成引用。'''
    flow = base_flow()
    flow['nodes'][0]['args']['template'] = 'prefix-$from-x-{seq}'
    assert flow_contract.validate_flow(flow) == []


# ---- 边界：resolve

def test_resolve_multi_level():
    flow = {
        'version': '1',
        'id': 'chain3',
        'title': '三级链',
        'inputs': {'type': 'object', 'properties': {'paths': {'type': 'array', 'description': '路径'}}},
        'nodes': [
            {'id': 'a', 'op': 'rename_plan', 'args': {'paths': {'$in': 'paths'}}},
            {'id': 'b', 'op': 'rename_plan', 'args': {'paths': {'$from': 'a.entries'}}},
        ],
    }
    layers = flow_contract.topo_layers(flow)
    assert layers == [['a'], ['b']]
    results = {'a': {'entries': ['e1', 'e2']}}
    first = flow_contract.resolve_args(flow['nodes'][0], {'paths': ['/x.txt']}, results)
    assert first == {'paths': ['/x.txt']}
    second = flow_contract.resolve_args(flow['nodes'][1], {'paths': ['/x.txt']}, results)
    assert second == {'paths': ['e1', 'e2']}


def test_resolve_keeps_unknown_extra_args():
    '''签名外的键在 validate 阶段就被挡，resolve 不该自己删——保留现场便于排查。'''
    node = {'id': 'conv', 'op': 'json2csv_convert', 'args': {'json': '[]', 'unknown': 1}}
    resolved = flow_contract.resolve_args(node, {}, {})
    assert resolved['unknown'] == 1


def test_resolve_does_not_mutate_node():
    node = {'id': 'conv', 'op': 'json2csv_convert', 'args': {'json': '[]'}}
    before = dict(node['args'])
    flow_contract.resolve_args(node, {}, {})
    assert node['args'] == before
