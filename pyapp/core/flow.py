#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''
FilePath: pyapp/core/flow.py
Description: Flow 契约——把能力 action 连成有向无环图的最小规范

只做三件事，不多做：
- validate_flow()：结构、引用、必填参数、环
- topo_layers()：分层，同层可并发
- resolve_args()：把 $in / $from 换成真实值

刻意不做：图级循环、子图、检查点、表达式语言、条件分支。
分支用节点内部参数表达，循环用「节点内部循环」，都不上图。

方案与边界见 _todo/20261212-flow.md；节点侧契约见 capabilities.py。
'''

from core import capabilities

FLOW_VERSION = '1'

# 两种引用，只有两种：
#   {"$in": "field"}         取自 flow inputs
#   {"$from": "node.field"}  取自上游节点的 outputs
REF_IN = '$in'
REF_FROM = '$from'

RESERVED_NODE_IDS = ('inputs',)
# flow 里不许再调 flow_run：那会递归，而且没有终止条件
RESERVED_OPS = ('flow_run',)


def _action_index(caps):
    '''action 名 -> (action, capability) 的索引。'''
    index = {}
    for cap in caps or []:
        if not isinstance(cap, dict):
            continue
        for action in cap.get('actions') or []:
            if isinstance(action, dict) and isinstance(action.get('name'), str):
                index[action['name']] = (action, cap)
    return index


def _is_ref(value):
    '''是不是一个引用对象：只允许恰好一个 $in 或 $from 键。'''
    if not isinstance(value, dict):
        return False
    keys = set(value.keys())
    return keys == {REF_IN} or keys == {REF_FROM}


def _bad(problems, where, message):
    problems.append(f'{where}：{message}')


def validate_flow(flow, caps=None):
    '''校验一条 flow，返回人可读的问题列表；空列表表示可以执行。

    这里只做静态检查，不执行任何节点，也不碰磁盘。
    '''
    problems = []
    if not isinstance(flow, dict):
        return ['flow 必须是对象']

    if flow.get('version') != FLOW_VERSION:
        _bad(problems, 'flow', f"version 必须是 '{FLOW_VERSION}'，当前 {flow.get('version')!r}")

    flow_id = flow.get('id')
    if not isinstance(flow_id, str) or not capabilities.ID_PATTERN.match(flow_id or ''):
        _bad(problems, 'flow', f'id 必须是小写字母开头的小写字母数字串，当前 {flow_id!r}')
    if not isinstance(flow.get('title'), str) or not flow.get('title', '').strip():
        _bad(problems, 'flow', '缺少 title')

    inputs = flow.get('inputs', {'type': 'object', 'properties': {}})
    if not isinstance(inputs, dict) or inputs.get('type') != 'object':
        _bad(problems, 'flow.inputs', '必须是 type=object 的 JSON Schema')
        inputs = {'type': 'object', 'properties': {}}
    input_props = inputs.get('properties') or {}
    if not isinstance(input_props, dict):
        _bad(problems, 'flow.inputs', 'properties 必须是对象')
        input_props = {}
    input_required = inputs.get('required') or []
    if not isinstance(input_required, list) or any(not isinstance(item, str) for item in input_required):
        _bad(problems, 'flow.inputs', 'required 必须是字符串数组')
        input_required = []
    for item in input_required:
        if item not in input_props:
            _bad(problems, 'flow.inputs', f'必填输入 {item} 不在 properties 里')

    nodes = flow.get('nodes')
    if not isinstance(nodes, list) or not nodes:
        _bad(problems, 'flow.nodes', '必须是非空数组')
        return problems

    index = _action_index(caps if caps is not None else capabilities.list_capabilities())

    seen_ids = set()
    by_id = {}
    for position, node in enumerate(nodes):
        where = f'flow.nodes[{position}]'
        if not isinstance(node, dict):
            _bad(problems, where, '必须是对象')
            continue
        node_id = node.get('id')
        if not isinstance(node_id, str) or not node_id.strip():
            _bad(problems, where, '缺少 id')
            continue
        if node_id in RESERVED_NODE_IDS:
            _bad(problems, where, f'id {node_id} 是保留字')
            continue
        if node_id in seen_ids:
            _bad(problems, where, f'id 重复：{node_id}')
            continue
        seen_ids.add(node_id)
        by_id[node_id] = node

        op = node.get('op')
        if not isinstance(op, str) or op not in index:
            _bad(problems, where, f'op 不是已注册的 action：{op!r}')
            continue
        if op in RESERVED_OPS:
            _bad(problems, where, f'{op} 不能在 flow 里再调一次，会递归')
            continue

        action, _cap = index[op]
        if action.get('requiresUi'):
            _bad(
                problems, where,
                f'{op} 必须由桌面端弹窗完成（requiresUi=True），flow 里跑不了；'
                f'改用只读的 plan / preview 节点，写操作留给人点',
            )
        params = action.get('parameters') or {}
        properties = params.get('properties') or {}
        required = params.get('required') or []

        args = node.get('args', {})
        if not isinstance(args, dict):
            _bad(problems, where, 'args 必须是对象')
            args = {}

        for key, value in args.items():
            if key not in properties:
                _bad(problems, where, f'参数 {key} 不在 {op} 的签名里')
                continue
            if _is_ref(value):
                # 引用目标在第二遍统一解析；这里只保证形状对
                if not isinstance(list(value.values())[0], str):
                    _bad(problems, where, f'参数 {key} 的引用值必须是字符串')
            elif isinstance(value, dict) and (REF_IN in value or REF_FROM in value):
                _bad(problems, where, f'参数 {key} 的引用必须只包含 $in 或 $from 一个键')

        for key in required:
            if key not in args:
                _bad(problems, where, f'缺少必填参数 {key}（可以给字面值或 $in/$from 引用）')

    # 第二遍：解析引用，够不够拓扑排序放在这里一起判
    edges = {}
    for node_id, node in by_id.items():
        op = node.get('op')
        entry = index.get(op)
        if not entry:
            continue
        action, _cap = entry
        deps = set()
        # 第一遍已经报过「args 必须是对象」，这里不能假设它真是字典，否则校验器自己先崩
        args = node.get('args') if isinstance(node.get('args'), dict) else {}
        for key, value in args.items():
            if not _is_ref(value):
                continue
            if REF_IN in value:
                field = value[REF_IN]
                if field not in input_props:
                    _bad(problems, f'flow.nodes[{node_id}]', f'引用了不存在的输入 {field}')
                continue
            target = value[REF_FROM]
            if not isinstance(target, str) or '.' not in target:
                _bad(problems, f'flow.nodes[{node_id}]', f'$from 必须是 "节点.字段"，当前 {target!r}')
                continue
            source_id, field = target.split('.', 1)
            if source_id not in by_id:
                _bad(problems, f'flow.nodes[{node_id}]', f'$from 指向不存在的节点 {source_id}')
                continue
            source = by_id[source_id]
            source_entry = index.get(source.get('op'))
            if not source_entry:
                continue
            outputs = source_entry[0].get('outputs') or {}
            if field not in outputs:
                _bad(
                    problems,
                    f'flow.nodes[{node_id}]',
                    f'$from 指向 {source_id}.{field}，但 {source.get("op")} 只产出 {sorted(outputs)}',
                )
                continue
            if source_id == node_id:
                _bad(problems, f'flow.nodes[{node_id}]', '节点不能引用自己')
                continue
            deps.add(source_id)
        edges[node_id] = deps

    if problems:
        return problems

    # 环检测：Kahn，判完顺便就能拿到分层
    layers, leftover = _kahn(edges)
    if leftover:
        _bad(problems, 'flow', f'存在环：{" -> ".join(sorted(leftover))}')
    return problems


def _kahn(edges):
    '''按依赖分层。返回 (层列表, 剩余无法排序的节点集合)。'''
    indegree = {node: len(deps) for node, deps in edges.items()}
    children = {node: [] for node in edges}
    for node, deps in edges.items():
        for dep in deps:
            children.setdefault(dep, []).append(node)

    ready = sorted([node for node, count in indegree.items() if count == 0])
    layers = []
    done = set()
    while ready:
        layers.append(ready)
        done.update(ready)
        next_ready = []
        for node in ready:
            for child in children.get(node, []):
                indegree[child] -= 1
                if indegree[child] == 0:
                    next_ready.append(child)
        ready = sorted(next_ready)
    leftover = {node for node in edges if node not in done}
    return layers, leftover


def topo_layers(flow, caps=None):
    '''返回分层结果；图有问题时抛 ValueError，带上 validate_flow 的原文。'''
    problems = validate_flow(flow, caps)
    if problems:
        raise ValueError('\n'.join(problems))
    index = _action_index(caps if caps is not None else capabilities.list_capabilities())
    edges = {}
    for node in flow['nodes']:
        deps = set()
        for value in (node.get('args') or {}).values():
            if _is_ref(value) and REF_FROM in value:
                deps.add(value[REF_FROM].split('.', 1)[0])
        edges[node['id']] = deps
    layers, leftover = _kahn(edges)
    if leftover:
        raise ValueError(f'存在环：{sorted(leftover)}')
    return layers


def resolve_args(node, flow_inputs, results, caps=None):
    '''把节点 args 里的引用换成真实值。

    flow_inputs 是调用方给的输入字典；results 是 {节点 id: 该节点 outputs 字典}。
    引用不到就抛 KeyError——上层按节点失败处理，不要悄悄填 None。
    '''
    index = _action_index(caps if caps is not None else capabilities.list_capabilities())
    entry = index.get(node.get('op'))
    if entry:
        properties = (entry[0].get('parameters') or {}).get('properties') or {}
    else:
        properties = {}

    resolved = {}
    for key, value in (node.get('args') or {}).items():
        if not _is_ref(value):
            resolved[key] = value
            continue
        if REF_IN in value:
            field = value[REF_IN]
            if field not in flow_inputs:
                raise KeyError(f'输入 {field} 没有给值')
            resolved[key] = flow_inputs[field]
            continue
        source_id, field = value[REF_FROM].split('.', 1)
        if source_id not in results:
            raise KeyError(f'上游节点 {source_id} 还没有结果')
        if field not in results[source_id]:
            raise KeyError(f'上游节点 {source_id} 没有输出 {field}')
        resolved[key] = results[source_id][field]

    # 默认值兜底：签名里写了 default 的，没传就用它
    for key, schema in properties.items():
        if key not in resolved and isinstance(schema, dict) and 'default' in schema:
            resolved[key] = schema['default']
    return resolved


def _emit(on_event, event):
    '''事件回调是外部代码，它抛异常不该把 flow 一起搞崩。'''
    if on_event is None:
        return
    try:
        on_event(event)
    except Exception:  # noqa: BLE001 - 故意吞掉，进度显示坏了不影响执行
        pass


def _cancel_requested(should_cancel):
    '''取消回调同样是外部代码；它坏了就当没取消，别把正常执行也带崩。'''
    if should_cancel is None:
        return False
    try:
        return bool(should_cancel())
    except Exception:  # noqa: BLE001 - 同上
        return False


def run_flow(flow, inputs, dispatch, on_event=None, caps=None, should_cancel=None):
    '''按依赖顺序执行一条 flow。

    dispatch(action_name, args) 由调用方注入：桌面端接 api_core，MCP 端接 CapabilityTool。
    flow 层自己不认识任何一端，也不碰文件系统和网络。

    should_cancel 是可选的取消探针：每个节点开始前问一次，返回真就停。
    停的粒度是节点，正在跑的节点不打断——节点内部要不要能中断是它自己的事。

    返回成功 {'ok': True, 'results': {节点 id: 该节点完整返回}, 'layers': [[节点 id]]}
    或失败 {'ok': False, 'code', 'message', 'node', 'layers'}；取消时 code 为 CANCELLED。

    这一版是串行执行：层内也按顺序跑。分层信息在 flow_start 事件里带出去了，
    将来要并发只改这个函数，不动契约。
    '''
    caps = caps if caps is not None else capabilities.list_capabilities()
    problems = validate_flow(flow, caps)
    if problems:
        return {'ok': False, 'code': 'INVALID_FLOW', 'message': '\n'.join(problems), 'layers': []}

    layers = topo_layers(flow, caps)
    by_id = {node['id']: node for node in flow['nodes']}
    results = {}

    _emit(on_event, {'type': 'flow_start', 'flow': flow.get('id'), 'layers': layers})

    for layer in layers:
        for node_id in layer:
            if _cancel_requested(should_cancel):
                _emit(on_event, {
                    'type': 'flow_cancel', 'node': node_id, 'done': sorted(results),
                })
                return {
                    'ok': False, 'code': 'CANCELLED', 'message': '已取消，已完成节点的结果保留',
                    'node': node_id, 'layers': layers,
                }
            node = by_id[node_id]
            op = node.get('op')

            try:
                args = resolve_args(node, inputs, results, caps)
            except KeyError as error:
                message = str(error)
                _emit(on_event, {
                    'type': 'node_error', 'node': node_id, 'code': 'MISSING_INPUT', 'message': message,
                })
                return {'ok': False, 'code': 'MISSING_INPUT', 'message': message, 'node': node_id, 'layers': layers}

            _emit(on_event, {'type': 'node_start', 'node': node_id, 'op': op})
            try:
                result = dispatch(op, args)
            except Exception as error:  # noqa: BLE001 - 节点实现抛什么都要收成一条事件
                message = f'{type(error).__name__}: {error}'
                _emit(on_event, {
                    'type': 'node_error', 'node': node_id, 'code': 'NODE_FAILED', 'message': message,
                })
                return {'ok': False, 'code': 'NODE_FAILED', 'message': message, 'node': node_id, 'layers': layers}

            if not isinstance(result, dict):
                message = f'{op} 返回了 {type(result).__name__}，不是字典'
                _emit(on_event, {
                    'type': 'node_error', 'node': node_id, 'code': 'NODE_FAILED', 'message': message,
                })
                return {'ok': False, 'code': 'NODE_FAILED', 'message': message, 'node': node_id, 'layers': layers}

            if not result.get('ok'):
                # 用户拒绝单独成一档：它不是技术失败，也不该被上层当成可重试的错误
                declined = bool(result.get('declined')) or result.get('code') == 'DECLINED'
                code = 'DECLINED' if declined else (result.get('code') or 'NODE_FAILED')
                message = str(result.get('message') or '')
                _emit(on_event, {
                    'type': 'node_error', 'node': node_id, 'code': code, 'message': message,
                })
                return {'ok': False, 'code': code, 'message': message, 'node': node_id, 'layers': layers}

            results[node_id] = result
            _emit(on_event, {'type': 'node_end', 'node': node_id, 'ok': True})

    _emit(on_event, {'type': 'flow_end', 'ok': True})
    return {'ok': True, 'results': results, 'layers': layers}
