#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''
FilePath: pyapp/capabilities.py
Description: 能力契约（Capability Contract）、能力清单与模型可调用工具声明

桌面端 AI 助手（ai_chat）消费两样东西，都从这里出：
- describe_for_model()：写进 system prompt 的能力说明，让模型知道有哪些能力；
- tool_declarations()：DeepSeek / OpenAI function-calling 的 tools 声明，让模型能真的发出调用。

前端不复制元数据，运行时用 listCapabilities() 取同一份清单；各能力实现按键名注册。
契约字段语义见 _todo/20261210-capabilities.md。
'''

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
    lines = []
    for cap in CAPABILITIES:
        lines.append(f"- [{cap['id']}] {cap['title']}：{cap['summary']}")
        lines.append(f"  触发：{cap['trigger']}")
        for step in cap['steps']:
            if step['readOnly']:
                suffix = ''
            elif step.get('confirm'):
                suffix = '；需二次确认'
            else:
                suffix = '；需用户确认'
            lines.append(f"  · {step['id']}（{step['name']}）：{step['note']}{suffix}")
        steps = {step['id']: step for step in cap['steps']}
        for action in cap.get('actions', []):
            ui = '（桌面端弹窗收集，用户确认后才继续）' if action.get('requiresUi') else ''
            target = steps.get(action.get('step')) or {}
            # 写库类调用要提醒模型“会二次确认”，免得它把用户取消当成执行失败反复重试
            twice = '；非查询语句还要用户二次确认' if target.get('confirm') else ''
            lines.append(f"  可调用工具 {action['name']}{ui}{twice}")
        if cap.get('confirm'):
            lines.append(f"  二次确认：{cap['confirm']['reason']}")
    return '\n'.join(lines)
