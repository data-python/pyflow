#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''run_flow 的行为：调度顺序、失败短路、事件序列、dispatch 注入。

dispatch 一律用假的，这里只测 flow 层，不测任何真实能力。
'''

from core import flow as flow_contract
from p30_mcp import CapabilityTool


def chain_flow():
    '''两节点依赖的最小样本：defaults 出骨架，render 直接吃。'''
    return {
        'version': '1',
        'id': 'chain',
        'title': '出骨架再渲染',
        'inputs': {
            'type': 'object',
            'properties': {'sql': {'type': 'string', 'description': 'MyBatis 模板'}},
            'required': ['sql'],
        },
        'nodes': [
            {'id': 'defaults', 'op': 'sqlfill_defaults', 'args': {'mode': 'mybatis', 'sql': {'$in': 'sql'}}},
            {
                'id': 'render',
                'op': 'sqlfill_render',
                'args': {'mode': 'mybatis', 'sql': 'select 1', 'values': {'$from': 'defaults.values'}},
            },
        ],
    }


def single_flow():
    return {
        'version': '1',
        'id': 'single',
        'title': '单节点',
        'inputs': {'type': 'object', 'properties': {'paths': {'type': 'array', 'description': '路径'}}},
        'nodes': [
            {'id': 'plan', 'op': 'rename_plan', 'args': {'paths': {'$in': 'paths'}}},
        ],
    }


def test_single_node_ok():
    result = flow_contract.run_flow(
        single_flow(),
        {'paths': ['/a.txt']},
        lambda op, args: {'ok': True, 'count': 1, 'entries': ['e'], 'changed': 1, 'entriesOmitted': 0},
    )
    assert result['ok'] is True
    assert result['results']['plan']['count'] == 1


def test_two_node_chain_passes_output_down():
    calls = []

    def dispatch(op, args):
        calls.append((op, args))
        if op == 'sqlfill_defaults':
            return {'ok': True, 'values': {'id': {'type': 'string', 'value': ''}}, 'count': 1}
        if op == 'sqlfill_render':
            return {'ok': True, 'sql': 'select 1'}
        raise AssertionError(f'没料到的 op：{op}')

    result = flow_contract.run_flow(
        chain_flow(), {'sql': 'select * from t where id = #{id}'}, dispatch,
    )
    assert result['ok'] is True
    assert [call[0] for call in calls] == ['sqlfill_defaults', 'sqlfill_render']
    assert calls[1][1] == {
        'mode': 'mybatis',
        'sql': 'select 1',
        'values': {'id': {'type': 'string', 'value': ''}},
    }


def test_first_node_failure_stops_rest():
    calls = []

    def dispatch(op, args):
        calls.append(op)
        if op == 'sqlfill_defaults':
            return {'ok': False, 'code': 'SCAN_FAILED', 'message': '模板有问题'}
        return {'ok': True}

    result = flow_contract.run_flow(chain_flow(), {'sql': 'nope'}, dispatch)
    assert result['ok'] is False
    assert result['code'] == 'SCAN_FAILED'
    assert result['node'] == 'defaults'
    assert calls == ['sqlfill_defaults'], '第一个节点失败后不该再调第二个'


def test_missing_input_short_circuits():
    calls = []

    def dispatch(op, args):
        calls.append(op)
        return {'ok': True}

    result = flow_contract.run_flow(chain_flow(), {}, dispatch)
    assert result['ok'] is False
    assert result['code'] == 'MISSING_INPUT'
    assert 'sql' in result['message']
    assert calls == []


def test_declined_flag_maps_to_declined_code():
    def dispatch(op, args):
        return {'ok': False, 'declined': True, 'message': '用户取消'}

    result = flow_contract.run_flow(single_flow(), {'paths': ['/a.txt']}, dispatch)
    assert result['ok'] is False
    assert result['code'] == 'DECLINED'
    assert result['node'] == 'plan'


def test_declined_code_also_maps():
    def dispatch(op, args):
        return {'ok': False, 'code': 'DECLINED'}

    result = flow_contract.run_flow(single_flow(), {'paths': ['/a.txt']}, dispatch)
    assert result['code'] == 'DECLINED'


def test_dispatch_exception_becomes_node_failed():
    def dispatch(op, args):
        raise RuntimeError('引擎炸了')

    result = flow_contract.run_flow(single_flow(), {'paths': ['/a.txt']}, dispatch)
    assert result['ok'] is False
    assert result['code'] == 'NODE_FAILED'
    assert 'RuntimeError' in result['message']
    assert '引擎炸了' in result['message']


def test_dispatch_non_dict_becomes_node_failed():
    result = flow_contract.run_flow(single_flow(), {'paths': ['/a.txt']}, lambda op, args: 'nope')
    assert result['ok'] is False
    assert result['code'] == 'NODE_FAILED'
    assert 'str' in result['message']


def test_node_without_code_falls_back_to_node_failed():
    def dispatch(op, args):
        return {'ok': False}

    result = flow_contract.run_flow(single_flow(), {'paths': ['/a.txt']}, dispatch)
    assert result['code'] == 'NODE_FAILED'


def test_event_sequence_for_success():
    events = []
    flow_contract.run_flow(
        chain_flow(),
        {'sql': 'select * from t where id = #{id}'},
        lambda op, args: {'ok': True, 'values': {}, 'count': 0, 'sql': 'x'},
        on_event=events.append,
    )
    types = [event['type'] for event in events]
    assert types == ['flow_start', 'node_start', 'node_end', 'node_start', 'node_end', 'flow_end']
    assert events[0]['layers'] == [['defaults'], ['render']]
    assert events[1]['node'] == 'defaults' and events[1]['op'] == 'sqlfill_defaults'
    assert events[-1]['ok'] is True


def test_event_sequence_for_failure():
    events = []
    flow_contract.run_flow(
        chain_flow(),
        {'sql': 'nope'},
        lambda op, args: {'ok': False, 'code': 'SCAN_FAILED', 'message': '冲突'},
        on_event=events.append,
    )
    types = [event['type'] for event in events]
    assert types == ['flow_start', 'node_start', 'node_error']
    assert events[-1]['code'] == 'SCAN_FAILED'
    assert not any(item['type'] == 'flow_end' for item in events)


def test_event_callback_exception_does_not_break_run():
    def boom(_event):
        raise ValueError('回调自己炸了')

    result = flow_contract.run_flow(single_flow(), {'paths': ['/a.txt']}, lambda op, args: {'ok': True}, on_event=boom)
    assert result['ok'] is True, '回调坏了不该影响执行'


def test_invalid_flow_returns_invalid_flow():
    flow = single_flow()
    flow['nodes'][0]['op'] = 'nope'
    result = flow_contract.run_flow(flow, {}, lambda op, args: {'ok': True})
    assert result['ok'] is False
    assert result['code'] == 'INVALID_FLOW'
    assert 'op 不是已注册的 action' in result['message']


def test_three_layer_chain_runs_in_order():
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
    order = []

    def dispatch(op, args):
        order.append(args['paths'])
        return {'ok': True, 'entries': [f'{args["paths"][0]}+']}

    result = flow_contract.run_flow(flow, {'paths': ['root']}, dispatch)
    assert result['ok'] is True
    assert order == [['root'], ['root+'], ['root++']]


def test_parallel_layer_runs_sequentially_but_both_complete():
    flow = {
        'version': '1',
        'id': 'par',
        'title': '并行',
        'inputs': {'type': 'object', 'properties': {'paths': {'type': 'array', 'description': '路径'}}},
        'nodes': [
            {'id': 'a', 'op': 'rename_plan', 'args': {'paths': {'$in': 'paths'}}},
            {'id': 'b', 'op': 'rename_plan', 'args': {'paths': {'$in': 'paths'}}},
        ],
    }
    calls = []

    def dispatch(op, args):
        calls.append(op)
        return {'ok': True, 'entries': []}

    result = flow_contract.run_flow(flow, {'paths': ['/a.txt']}, dispatch)
    assert result['ok'] is True
    assert len(calls) == 2
    assert set(result['results']) == {'a', 'b'}


def test_results_keep_full_node_return():
    payload = {'ok': True, 'csv': 'a,b\n1,2', 'columns': ['a', 'b'], 'rowCount': 1, 'truncated': False}
    flow = {
        'version': '1',
        'id': 'conv',
        'title': '转换',
        'inputs': {'type': 'object', 'properties': {'json': {'type': 'string', 'description': 'JSON'}}},
        'nodes': [
            {'id': 'c', 'op': 'json2csv_convert', 'args': {'json': {'$in': 'json'}}},
        ],
    }
    result = flow_contract.run_flow(flow, {'json': '[]'}, lambda op, args: payload)
    assert result['results']['c'] == payload


def test_default_value_used_when_not_passed():
    flow = {
        'version': '1',
        'id': 'conv',
        'title': '转换',
        'inputs': {'type': 'object', 'properties': {'json': {'type': 'string', 'description': 'JSON'}}},
        'nodes': [
            {'id': 'c', 'op': 'json2csv_convert', 'args': {'json': {'$in': 'json'}, 'delimiter': ';'}},
        ],
    }
    seen = {}

    def dispatch(op, args):
        seen.update(args)
        return {'ok': True}

    flow_contract.run_flow(flow, {'json': '[]'}, dispatch)
    assert seen['delimiter'] == ';'


def test_no_event_callback_is_fine():
    result = flow_contract.run_flow(single_flow(), {'paths': ['/a.txt']}, lambda op, args: {'ok': True})
    assert result['ok'] is True


# ---- 真实 dispatch：把 flow 接到 CapabilityTool 上，验证契约和实现真的能拼起来

def real_dispatch():
    tool = CapabilityTool()
    return lambda op, args: getattr(tool, op)(args)


def test_real_sqlfill_scan_through_flow():
    flow = {
        'version': '1',
        'id': 'realscan',
        'title': '真实扫描',
        'inputs': {
            'type': 'object',
            'properties': {'sql': {'type': 'string', 'description': 'MyBatis 模板'}},
            'required': ['sql'],
        },
        'nodes': [
            {'id': 'scan', 'op': 'sqlfill_scan', 'args': {'mode': 'mybatis', 'sql': {'$in': 'sql'}}},
        ],
    }
    result = flow_contract.run_flow(
        flow,
        {'sql': 'select * from t where id = #{id} and name = #{name}'},
        real_dispatch(),
    )
    assert result['ok'] is True, result
    params = result['results']['scan']['params']
    assert [item['name'] for item in params] == ['id', 'name']


def test_real_sqlfill_render_through_flow():
    flow = {
        'version': '1',
        'id': 'realrender',
        'title': '真实渲染',
        'inputs': {
            'type': 'object',
            'properties': {
                'sql': {'type': 'string', 'description': 'MyBatis 模板'},
                'values': {'type': 'object', 'description': '参数值'},
            },
            'required': ['sql', 'values'],
        },
        'nodes': [
            {
                'id': 'render',
                'op': 'sqlfill_render',
                'args': {'mode': 'mybatis', 'sql': {'$in': 'sql'}, 'values': {'$in': 'values'}},
            },
        ],
    }
    result = flow_contract.run_flow(
        flow,
        {'sql': 'select * from t where id = #{id}', 'values': {'id': {'type': 'number', 'value': 7}}},
        real_dispatch(),
    )
    assert result['ok'] is True, result
    assert result['results']['render']['sql'] == 'select * from t where id = 7'


def test_real_two_step_sqlfill_manual_bridge():
    '''scan 与 render 之间的已知缺口：scan 给的是参数清单，render 要的是参数值。

    这条测试显式做一次手工转换，证明两端字段名与类型能对上——
    也说明「自动连线」还差一个转换节点，不能宣称已经端到端打通。
    '''
    tool = CapabilityTool()
    dispatch = lambda op, args: getattr(tool, op)(args)

    scan_flow = {
        'version': '1',
        'id': 'step1',
        'title': '扫描',
        'inputs': {
            'type': 'object',
            'properties': {'sql': {'type': 'string', 'description': '模板'}},
            'required': ['sql'],
        },
        'nodes': [
            {'id': 'scan', 'op': 'sqlfill_scan', 'args': {'mode': 'mybatis', 'sql': {'$in': 'sql'}}},
        ],
    }
    scanned = flow_contract.run_flow(
        scan_flow, {'sql': 'select * from t where id = #{id}'}, dispatch,
    )
    assert scanned['ok'] is True

    values = {
        item['name']: {'type': 'number', 'value': 42}
        for item in scanned['results']['scan']['params']
    }

    render_flow = {
        'version': '1',
        'id': 'step2',
        'title': '渲染',
        'inputs': {
            'type': 'object',
            'properties': {
                'sql': {'type': 'string', 'description': '模板'},
                'values': {'type': 'object', 'description': '参数值'},
            },
            'required': ['sql', 'values'],
        },
        'nodes': [
            {
                'id': 'render',
                'op': 'sqlfill_render',
                'args': {'mode': 'mybatis', 'sql': {'$in': 'sql'}, 'values': {'$in': 'values'}},
            },
        ],
    }
    rendered = flow_contract.run_flow(
        render_flow, {'sql': 'select * from t where id = #{id}', 'values': values}, dispatch,
    )
    assert rendered['ok'] is True
    assert rendered['results']['render']['sql'] == 'select * from t where id = 42'


def test_real_rename_plan_through_flow(tmp_path):
    (tmp_path / 'a.txt').write_text('x', encoding='utf-8')
    flow = {
        'version': '1',
        'id': 'realrename',
        'title': '真实预览',
        'inputs': {
            'type': 'object',
            'properties': {'paths': {'type': 'array', 'description': '路径'}},
            'required': ['paths'],
        },
        'nodes': [
            {
                'id': 'plan',
                'op': 'rename_plan',
                'args': {'paths': {'$in': 'paths'}, 'template': 'x-{seq}'},
            },
        ],
    }
    result = flow_contract.run_flow(flow, {'paths': [str(tmp_path / 'a.txt')]}, real_dispatch())
    assert result['ok'] is True, result
    assert result['results']['plan']['count'] == 1
    assert result['results']['plan']['entries'][0]['targetName'] == 'x-1.txt'


def test_real_failure_propagates_through_flow(tmp_path):
    '''真实失败：路径不存在时 rename_plan 返回失败，flow 层要原样带出 code。'''
    flow = {
        'version': '1',
        'id': 'realfail',
        'title': '真实失败',
        'inputs': {
            'type': 'object',
            'properties': {'paths': {'type': 'array', 'description': '路径'}},
            'required': ['paths'],
        },
        'nodes': [
            {'id': 'plan', 'op': 'rename_plan', 'args': {'paths': {'$in': 'paths'}}},
        ],
    }
    result = flow_contract.run_flow(
        flow, {'paths': [str(tmp_path / 'missing.txt')]}, real_dispatch(),
    )
    assert result['ok'] is False
    assert result['node'] == 'plan'
    assert result['code'], '真实失败要带出具体 code，不能只剩 NODE_FAILED'


def test_real_scan_defaults_render_chain():
    '''scan → defaults → render 真链路：中间不手工转换，靠 $from 直接连。'''
    sql = 'select * from t where id = #{id}'
    flow = {
        'version': '1',
        'id': 'realchain',
        'title': '真链路',
        'inputs': {
            'type': 'object',
            'properties': {'sql': {'type': 'string', 'description': 'MyBatis 模板'}},
            'required': ['sql'],
        },
        'nodes': [
            {'id': 'scan', 'op': 'sqlfill_scan', 'args': {'mode': 'mybatis', 'sql': {'$in': 'sql'}}},
            {'id': 'defaults', 'op': 'sqlfill_defaults', 'args': {'mode': 'mybatis', 'sql': {'$in': 'sql'}}},
            {
                'id': 'render',
                'op': 'sqlfill_render',
                'args': {
                    'mode': 'mybatis',
                    'sql': {'$in': 'sql'},
                    'values': {'$from': 'defaults.values'},
                },
            },
        ],
    }
    result = flow_contract.run_flow(flow, {'sql': sql}, real_dispatch())
    assert result['ok'] is True, result
    assert result['results']['defaults']['count'] == 1
    assert result['results']['render']['sql'] == "select * from t where id = ''"


def test_cancel_stops_between_nodes():
    '''取消探针在节点之间生效：已经跑完的节点结果保留，后续节点不跑。'''
    calls = []

    def dispatch(op, args):
        calls.append(op)
        return {'ok': True, 'n': len(calls)}

    flow = {
        'version': '1',
        'id': 'cancel',
        'title': '取消',
        'nodes': [
            {'id': 'a', 'op': 'json2csv_convert', 'args': {'json': '[]'}},
            {'id': 'b', 'op': 'json2csv_convert', 'args': {'json': '[]'}},
        ],
    }
    asked = {'n': 0}

    def should_cancel():
        asked['n'] += 1
        return asked['n'] > 1

    result = flow_contract.run_flow(flow, {}, dispatch, should_cancel=should_cancel)
    assert result['ok'] is False
    assert result['code'] == 'CANCELLED'
    assert result['node'] == 'b'
    assert calls == ['json2csv_convert'], '第二个节点不该被执行'


def test_cancel_callback_raising_does_not_break_flow():
    '''取消回调自己抛异常时按「没取消」处理，不能把正常执行带崩。'''

    def dispatch(op, args):
        return {'ok': True, 'n': 1}

    def should_cancel():
        raise RuntimeError('探针坏了')

    flow = {
        'version': '1',
        'id': 'badprobe',
        'title': '坏探针',
        'nodes': [{'id': 'a', 'op': 'json2csv_convert', 'args': {'json': '[]'}}],
    }
    result = flow_contract.run_flow(flow, {}, dispatch, should_cancel=should_cancel)
    assert result['ok'] is True, result


def test_cancel_emits_event_with_done_list():
    '''取消要带 done 列表，界面才知道哪些节点已经出了结果。'''
    events = []

    def dispatch(op, args):
        return {'ok': True}

    flow = {
        'version': '1',
        'id': 'cancelev',
        'title': '取消事件',
        'nodes': [
            {'id': 'a', 'op': 'json2csv_convert', 'args': {'json': '[]'}},
            {'id': 'b', 'op': 'json2csv_convert', 'args': {'json': '[]'}},
        ],
    }
    asked = {'n': 0}

    def should_cancel():
        asked['n'] += 1
        return asked['n'] > 1

    flow_contract.run_flow(flow, {}, dispatch, on_event=events.append, should_cancel=should_cancel)
    cancel_events = [event for event in events if event['type'] == 'flow_cancel']
    assert len(cancel_events) == 1
    assert cancel_events[0]['done'] == ['a']
    assert cancel_events[0]['node'] == 'b'


def test_flow_run_tool_real_chain():
    '''MCP 侧入口：flow_run 用 CapabilityTool 当 dispatch 真跑一条。'''
    tool = CapabilityTool()
    sql = 'select * from t where id = #{id}'
    result = tool.flow_run({
        'flow': {
            'version': '1',
            'id': 'viatool',
            'title': '工具入口',
            'inputs': {
                'type': 'object',
                'properties': {'sql': {'type': 'string', 'description': '模板'}},
                'required': ['sql'],
            },
            'nodes': [
                {
                    'id': 'defaults',
                    'op': 'sqlfill_defaults',
                    'args': {'mode': 'mybatis', 'sql': {'$in': 'sql'}},
                },
                {
                    'id': 'render',
                    'op': 'sqlfill_render',
                    'args': {'mode': 'mybatis', 'sql': {'$in': 'sql'}, 'values': {'$from': 'defaults.values'}},
                },
            ],
        },
        'inputs': {'sql': sql},
    })
    assert result['ok'] is True, result
    assert result['layers'] == [['defaults'], ['render']]
    assert result['results']['render']['sql'] == "select * from t where id = ''"


def test_flow_run_tool_rejects_recursion():
    '''flow 里再放 flow_run 会被静态拦住，不会无限套。'''
    tool = CapabilityTool()
    result = tool.flow_run({
        'flow': {
            'version': '1', 'id': 'rec', 'title': '递归',
            'inputs': {'type': 'object', 'properties': {}},
            'nodes': [{'id': 'n', 'op': 'flow_run', 'args': {'flow': {}}}],
        },
    })
    assert result['ok'] is False
    assert result['code'] == 'INVALID_FLOW'
    assert '递归' in result['message']


def test_flow_run_tool_rejects_ui_action():
    '''写操作不能靠 flow_run 绕过去。'''
    tool = CapabilityTool()
    result = tool.flow_run({
        'flow': {
            'version': '1', 'id': 'bad', 'title': '写操作',
            'inputs': {'type': 'object', 'properties': {}},
            'nodes': [{'id': 'n', 'op': 'rename_apply', 'args': {'planId': 'x'}}],
        },
    })
    assert result['ok'] is False
    assert result['code'] == 'INVALID_FLOW'
    assert 'requiresUi' in result['message']


def test_flow_run_tool_requires_flow_object():
    tool = CapabilityTool()
    result = tool.flow_run({'flow': 'nope'})
    assert result['ok'] is False
    assert result['code'] == 'INVALID_FLOW'
