#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''
FilePath: pyapp/capabilities.py
Description: 能力契约（Capability Contract）、能力清单与模型可调用工具声明

桌面端 AI 助手（ai_chat）消费两样东西，都从这里出：
- describe_for_model()：写进 system prompt 的能力说明，让模型知道有哪些能力；
- tool_declarations()：DeepSeek / OpenAI function-calling 的 tools 声明，让模型能真的发出调用。

前端不复制元数据，运行时用 listCapabilities() 取同一份清单；各能力实现按键名注册。
契约字段语义、接入规范见 _todo/20261210-capabilities.md；结构是否合规由 validate() 兜住。
'''

import re

CONTRACT_VERSION = '20261210-1'

# 硬上限：契约写崩了先在这里被挡住，不会把超长 prompt 或畸形 schema 送进模型。
LIMITS = {
    'max_description': 400,   # 单个工具描述上限（模型看的是这段）
    'max_prompt_chars': 2000, # describe_for_model() 整体上限，写进 system prompt
    'max_tools': 12,          # 一次请求带多少工具，太多会稀释模型注意力
    'max_required': 6,        # 必填参数超过这个数，说明该拆能力了
}

ID_PATTERN = re.compile(r'^[a-z][a-z0-9]*$')
ACTION_PATTERN = re.compile(r'^[a-z][a-z0-9_]*$')

CAPABILITIES = [
    {
        'id': 'sqlfill',
        'title': 'SQL 挖空填充',
        'trigger': '用户贴出或提到 MyBatis / BeetlSQL 模板，想补参数、生成 SQL 或执行 SQL',
        'summary': '扫描模板里的参数、条件和循环，收集参数后渲染成可执行 SQL，可选连接 MySQL 执行',
        'steps': [
            {'id': 'scan', 'name': '扫描', 'readOnly': True,
             'note': '只读：返回参数/条件/循环，不连库、不执行、不读文件'},
            {'id': 'render', 'name': '渲染', 'readOnly': True,
             'note': '只读：填参后生成 SQL 文本，不执行'},
            {'id': 'execute', 'name': '执行', 'readOnly': False, 'confirm': True,
             'note': '连接 MySQL 执行单条 SQL'},
        ],
        # actions 是模型可发出的调用；steps 只声明语义，action 才是入口。
        # requiresUi=True 表示由桌面端弹窗收集/确认，模型只给意图，拿不到就返回 declined。
        'actions': [
            {
                'name': 'sqlfill_collect',
                'step': 'scan',
                'requiresUi': True,
                'description': (
                    '把 MyBatis / BeetlSQL 模板交给桌面端：先扫出参数、条件、循环，'
                    '再弹窗让用户填写，用户确认后返回渲染好的 SQL。'
                    '用户在弹窗里取消时返回 declined=true。'
                    '模板必须完整原文传入（含 <if>、<foreach> 等标签），不要自己编造参数值。'
                ),
                'parameters': {
                    'type': 'object',
                    'properties': {
                        'mode': {
                            'type': 'string',
                            'enum': ['mybatis', 'beetlsql'],
                            'description': '模板方言：MyBatis 用 mybatis，BeetlSQL 用 beetlsql',
                        },
                        'sql': {
                            'type': 'string',
                            'description': '模板完整原文，不要截断或补全',
                        },
                    },
                    'required': ['mode', 'sql'],
                },
            },
            {
                'name': 'sqlfill_exec',
                'step': 'execute',
                'requiresUi': True,
                'description': (
                    '把一条已经渲染好的 SQL 交给桌面端执行：弹窗让用户选连接并点执行，'
                    '非查询语句会再弹一次确认（执行后立即提交、无法回滚）。'
                    '只在用户明确说要执行、落库、跑一下、查一下真实数据时才调用；'
                    '连接信息由用户在弹窗里填选，不要自己编造 host / 账号。'
                    '用户取消时返回 declined=true；写语句没经二次确认不会执行。'
                ),
                'parameters': {
                    'type': 'object',
                    'properties': {
                        'sql': {
                            'type': 'string',
                            'description': '要执行的一条完整 SQL，多条语句请分开调用',
                        },
                        'purpose': {
                            'type': 'string',
                            'description': '可选：一句话说明这次执行的目的，会展示在弹窗里给用户看',
                        },
                    },
                    'required': ['sql'],
                },
            },
        ],
        'confirm': {
            'dbWrite': True,
            'reason': '写语句执行后立即提交且无法回滚，必须由用户二次确认',
        },
    },
    {
        'id': 'json2csv',
        'title': 'JSON 转 CSV',
        'trigger': '用户贴出 JSON（对象或对象数组），想转成表格、CSV，或要粘进 Excel',
        'summary': '把 JSON 对象数组转成 CSV 文本，字段按出现顺序做表头，纯内存转换、不读写文件',
        'steps': [
            {'id': 'convert', 'name': '转换', 'readOnly': True,
             'note': '只读：只在内存里把文本转成 CSV，不读写文件、不联网、不动数据库'},
        ],
        'actions': [
            {
                'name': 'json2csv_convert',
                'step': 'convert',
                'requiresUi': False,
                'description': (
                    '把一段 JSON（对象数组或单个对象）转成 CSV 文本并直接返回，不需要用户填参、不弹窗。'
                    '用户要把数据贴进 Excel / 表格、或想要一份 CSV 时调用。'
                    'JSON 要传原文，不要改写字段名、不要截断；字段不一致时按出现顺序对齐表头。'
                ),
                'parameters': {
                    'type': 'object',
                    'properties': {
                        'json': {
                            'type': 'string',
                            'description': 'JSON 原文，对象数组或单个对象都可以',
                        },
                        'delimiter': {
                            'type': 'string',
                            'enum': [',', '\\t', ';'],
                            'description': '分隔符：逗号（默认）、制表符 \\t、分号',
                        },
                    },
                    'required': ['json'],
                },
            },
        ],
    },
]


def list_capabilities():
    '''返回结构化能力清单（前端渲染、测试校验用）。'''
    return CAPABILITIES


def action_names():
    '''所有模型可调用工具名，用于前后端一致性测试。'''
    return [action['name'] for cap in CAPABILITIES for action in cap.get('actions', [])]


def contract_meta():
    '''契约自报家门：版本、能力数、工具数、prompt 体积。前端和排查都看这个。'''
    return {
        'version': CONTRACT_VERSION,
        'capabilities': [cap['id'] for cap in CAPABILITIES],
        'actions': action_names(),
        'promptChars': len(describe_for_model()),
        'limits': dict(LIMITS),
    }


def validate(caps=None):
    '''契约自检。返回问题列表，空列表表示合规；每条都写清楚在哪、错在哪。'''
    caps = CAPABILITIES if caps is None else caps
    problems = []

    def bad(message):
        problems.append(message)

    if not isinstance(caps, list) or not caps:
        return ['能力清单必须是非空列表']

    seen_ids = set()
    seen_actions = set()

    for index, cap in enumerate(caps):
        where = f'第 {index + 1} 个能力'
        if not isinstance(cap, dict):
            bad(f'{where}不是对象')
            continue

        cap_id = cap.get('id')
        if not isinstance(cap_id, str) or not ID_PATTERN.match(cap_id or ''):
            bad(f'{where}的 id 必须是小写字母开头的短标识：{cap_id!r}')
            continue
        where = f'能力 [{cap_id}]'
        if cap_id in seen_ids:
            bad(f'{where}的 id 重复')
        seen_ids.add(cap_id)

        for field in ('title', 'trigger', 'summary'):
            value = cap.get(field)
            if not isinstance(value, str) or not value.strip():
                bad(f'{where}缺少 {field}')
            elif len(value) > 200:
                bad(f'{where}的 {field} 超过 200 字')

        steps = cap.get('steps')
        if not isinstance(steps, list) or not steps:
            bad(f'{where}必须有 steps')
            steps = []

        step_ids = set()
        confirms = 0
        for step in steps:
            if not isinstance(step, dict):
                bad(f'{where}的 steps 里有非对象项')
                continue
            step_id = step.get('id')
            if not isinstance(step_id, str) or not ID_PATTERN.match(step_id or ''):
                bad(f'{where}的 step id 不合法：{step_id!r}')
                continue
            if step_id in step_ids:
                bad(f'{where}的 step id 重复：{step_id}')
            step_ids.add(step_id)
            if not isinstance(step.get('name'), str) or not step['name'].strip():
                bad(f'{where}的 step {step_id} 缺少 name')
            if not isinstance(step.get('note'), str) or not step['note'].strip():
                bad(f'{where}的 step {step_id} 缺少 note')
            if not isinstance(step.get('readOnly'), bool):
                bad(f'{where}的 step {step_id} 的 readOnly 必须是布尔')
            if step.get('confirm'):
                confirms += 1
                if step.get('readOnly'):
                    bad(f'{where}的 step {step_id} 是只读步骤，不该要求二次确认')

        actions = cap.get('actions')
        if not isinstance(actions, list) or not actions:
            bad(f'{where}必须至少声明一个 action')
            actions = []

        for action in actions:
            if not isinstance(action, dict):
                bad(f'{where}的 actions 里有非对象项')
                continue
            name = action.get('name')
            if not isinstance(name, str) or not ACTION_PATTERN.match(name or ''):
                bad(f'{where}的 action 名不合法：{name!r}')
                continue
            if name in seen_actions:
                bad(f'action 名重复：{name}')
            seen_actions.add(name)
            if not name.startswith(f'{cap_id}_'):
                bad(f'action {name} 必须以能力 id 开头（{cap_id}_）')

            step = action.get('step')
            if step not in step_ids:
                bad(f'action {name} 指向了不存在的 step：{step!r}')

            if not isinstance(action.get('requiresUi'), bool):
                bad(f'action {name} 的 requiresUi 必须是布尔')

            description = action.get('description')
            if not isinstance(description, str) or not description.strip():
                bad(f'action {name} 缺少 description')
            elif len(description) > LIMITS['max_description']:
                bad(f'action {name} 的 description 超过 {LIMITS["max_description"]} 字')

            # 有二次确认的步骤，必须由桌面端弹窗承接；否则模型可能以为能直接执行
            target = next((item for item in steps if item.get('id') == step), {})
            if target.get('confirm') and action.get('requiresUi') is not True:
                bad(f'action {name} 落在需要二次确认的步骤上，requiresUi 必须为 True')

            params = action.get('parameters')
            if not isinstance(params, dict) or params.get('type') != 'object':
                bad(f'action {name} 的 parameters 必须是 type=object')
                continue
            properties = params.get('properties')
            required = params.get('required', [])
            if not isinstance(properties, dict) or not properties:
                bad(f'action {name} 的 parameters.properties 必须是非空对象')
                continue
            if not isinstance(required, list) or any(not isinstance(item, str) for item in required):
                bad(f'action {name} 的 parameters.required 必须是字符串数组')
                continue
            if len(required) > LIMITS['max_required']:
                bad(f'action {name} 的必填参数超过 {LIMITS["max_required"]} 个')
            for item in required:
                if item not in properties:
                    bad(f'action {name} 的必填参数 {item} 不在 properties 里')
            for prop, schema in properties.items():
                if not isinstance(schema, dict) or not schema.get('type'):
                    bad(f'action {name} 的参数 {prop} 缺少 type')
                    continue
                if not isinstance(schema.get('description'), str) or not schema['description'].strip():
                    bad(f'action {name} 的参数 {prop} 缺少 description')
                enum = schema.get('enum')
                if enum is not None and (not isinstance(enum, list) or len(set(map(str, enum))) != len(enum)):
                    bad(f'action {name} 的参数 {prop} 的 enum 必须是不重复的数组')

        if cap.get('confirm'):
            if not isinstance(cap['confirm'], dict) or not cap['confirm'].get('reason'):
                bad(f'{where}的 confirm 必须带 reason')
            if not confirms:
                bad(f'{where}声明了 confirm，但没有任何 step 标 confirm=True')
        if confirms and not cap.get('confirm'):
            bad(f'{where}有步骤要求二次确认，但能力没有声明 confirm')

    if len(seen_actions) > LIMITS['max_tools']:
        bad(f'工具数 {len(seen_actions)} 超过上限 {LIMITS["max_tools"]}')
    if len(_describe(caps)) > LIMITS['max_prompt_chars']:
        bad(f'能力清单 prompt 超过 {LIMITS["max_prompt_chars"]} 字，模型会开始忽略细节')
    return problems


def tool_declarations():
    '''OpenAI / DeepSeek function-calling 的工具声明。'''
    tools = []
    for cap in CAPABILITIES:
        for action in cap.get('actions', []):
            tools.append({
                'type': 'function',
                'function': {
                    'name': action['name'],
                    'description': action['description'],
                    'parameters': action['parameters'],
                },
            })
    return tools


def describe_for_model():
    '''生成给大模型看的能力清单，作为 system prompt 的固定组成部分。'''
    return _describe(CAPABILITIES)


def _describe(caps):
    '''describe_for_model 的实现：校验时也要按“传进来的那份”算体积。

    这里必须对缺字段免疫：validate() 会拿坏样本进来算 prompt 体积，
    如果这里 KeyError，校验器自己先崩，反而看不到真正的问题。
    '''
    lines = []
    for cap in caps:
        if not isinstance(cap, dict):
            continue
        lines.append(f"- [{cap.get('id', '?')}] {cap.get('title', '')}：{cap.get('summary', '')}")
        lines.append(f"  触发：{cap.get('trigger', '')}")
        steps_raw = cap.get('steps')
        steps_list = steps_raw if isinstance(steps_raw, list) else []
        for step in steps_list:
            if not isinstance(step, dict):
                continue
            if step.get('readOnly', True):
                suffix = ''
            elif step.get('confirm'):
                suffix = '；需二次确认'
            else:
                suffix = '；需用户确认'
            lines.append(f"  · {step.get('id', '?')}（{step.get('name', '')}）：{step.get('note', '')}{suffix}")
        steps = {step.get('id'): step for step in steps_list if isinstance(step, dict)}
        actions_raw = cap.get('actions')
        for action in actions_raw if isinstance(actions_raw, list) else []:
            if not isinstance(action, dict):
                continue
            ui = '（桌面端弹窗收集，用户确认后才继续）' if action.get('requiresUi') else ''
            target = steps.get(action.get('step')) or {}
            # 写库类调用要提醒模型“会二次确认”，免得它把用户取消当成执行失败反复重试
            twice = '；非查询语句还要用户二次确认' if target.get('confirm') else ''
            lines.append(f"  可调用工具 {action.get('name', '?')}{ui}{twice}")
        confirm = cap.get('confirm')
        if isinstance(confirm, dict):
            lines.append(f"  二次确认：{confirm.get('reason', '')}")
    return '\n'.join(lines)
