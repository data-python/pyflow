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

import json
import os
import re

import p00_home

CONTRACT_VERSION = '20261213-1'

# 默认上限：契约写崩了先在这里被挡住，不会把超长 prompt 或畸形 schema 送进模型。
LIMITS = {
    'max_description': 400,   # 单个工具描述上限（模型看的是这段）
    'max_prompt_chars': 4000, # describe_for_model() 整体上限，写进 system prompt
    'max_tools': 28,          # 每通道工具数上限，可在 LIMIT_RANGES 范围内调整
    'max_required': 6,        # 必填参数超过这个数，说明该拆能力了
}

# 允许运行时调整的上限及取值范围；没列在这里的只能改代码。
LIMIT_RANGES = {
    'max_tools': (1, 64),
    'max_prompt_chars': (1200, 8000),
}


def _limits_file():
    return p00_home.path('limits.json')


def effective_limits():
    '''生效上限：默认值被 limits.json 里的覆盖项盖掉，越界的值自动夹回范围。'''
    values = dict(LIMITS)
    try:
        with open(_limits_file(), 'r', encoding='utf-8') as handle:
            saved = json.load(handle)
    except (OSError, ValueError):
        return values
    if not isinstance(saved, dict):
        return values
    for name, (low, high) in LIMIT_RANGES.items():
        raw = saved.get(name)
        if isinstance(raw, bool) or not isinstance(raw, int):
            continue
        values[name] = max(low, min(high, raw))
    return values


def set_limit(name, value):
    '''改一个可调上限并落盘；不在 LIMIT_RANGES 里的直接拒。'''
    if name not in LIMIT_RANGES:
        return {'ok': False, 'error': f'{name} 不允许调整'}
    if isinstance(value, bool) or not isinstance(value, int):
        return {'ok': False, 'error': '上限必须是整数'}
    low, high = LIMIT_RANGES[name]
    if not low <= value <= high:
        return {'ok': False, 'error': f'{name} 要在 {low}..{high} 之间'}
    file = _limits_file()
    data = {}
    try:
        with open(file, 'r', encoding='utf-8') as handle:
            saved = json.load(handle)
        if isinstance(saved, dict):
            data = saved
    except (OSError, ValueError):
        data = {}
    data[name] = value
    try:
        os.makedirs(os.path.dirname(file), exist_ok=True)
        with open(file, 'w', encoding='utf-8') as handle:
            json.dump(data, handle, ensure_ascii=False, indent=2)
    except OSError as ex:
        return {'ok': False, 'error': f'写入失败：{ex}'}
    return {'ok': True, 'name': name, 'value': value, 'limits': effective_limits()}

ID_PATTERN = re.compile(r'^[a-z][a-z0-9]*$')
ACTION_PATTERN = re.compile(r'^[a-z][a-z0-9_]*$')

# 所有 action 共用的信封字段，由运行时统一填，不进 outputs：
# ok 表示成败，code/message 是失败原因，declined 是用户拒绝。
ENVELOPE_FIELDS = ('ok', 'code', 'message', 'declined')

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
            {'id': 'connect', 'name': '选连接', 'readOnly': True,
             'note': '只读：列出本机保存的 MySQL 连接元信息，不回显密码、不连库'},
            {'id': 'execute', 'name': '执行', 'readOnly': False, 'confirm': True,
             'note': '连接 MySQL 执行单条 SQL：查询直接出结果，增删改由界面弹确认'},
        ],
        # actions 是模型可发出的调用；steps 只声明语义，action 才是入口。
        # requiresUi=True 表示由桌面端弹窗收集/确认，模型只给意图，拿不到就返回 declined。
        'actions': [
            {
                'name': 'sqlfill_collect',
                'step': 'scan',
                'requiresUi': True,
                'channels': ['desktop'],
                'outputs': {
                    'sql': {'type': 'string', 'description': '用户填参后渲染出的可执行 SQL'},
                },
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
                'confirmation': 'ui',
                'channels': ['desktop'],
                'outputs': {
                    'columns': {'type': 'array', 'description': '查询结果的列名；非查询语句为空'},
                    'rows': {'type': 'array', 'description': '查询结果的行；非查询语句为空'},
                    'rowCount': {'type': 'integer', 'description': '查询行数或受影响行数'},
                    'rowsOmitted': {'type': 'integer', 'description': '被截断未展示的行数'},
                    'truncated': {'type': 'boolean', 'description': '结果是否被截断'},
                    'affectedRows': {'type': 'integer', 'description': '写语句影响的行数'},
                    'changedRows': {'type': 'integer', 'description': '写语句实际改动的行数（MySQL 语义）'},
                    'elapsedMs': {'type': 'integer', 'description': '执行耗时，毫秒'},
                },
                'description': (
                    '把一条已经渲染好的 SQL 交给桌面端执行：弹窗让用户选连接并点执行，'
                    '非查询语句会再弹一次确认（执行后立即提交、无法回滚）。'
                    '用户给出查询语句、或说查一下 / 跑一下时就调用，不要先在对话里征求同意；'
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
            # 以下两个动作不弹窗，给 MCP / 脚本 / 其他 agent 用；桌面端模型默认走 sqlfill_collect。
            {
                'name': 'sqlfill_scan',
                'step': 'scan',
                'requiresUi': False,
                'channels': ['mcp'],
                'outputs': {
                    'params': {'type': 'array', 'description': '扫描出的参数：名字、类型、出现次数与位置'},
                    'conditions': {'type': 'array', 'description': '条件分支与可选项'},
                    'loops': {'type': 'array', 'description': '循环块与字段'},
                    'errors': {'type': 'array', 'description': '解析错误'},
                    'dynamic': {'type': 'boolean', 'description': '模板是否含动态标签（if / foreach 等）'},
                    'statement': {'type': 'string', 'description': '剥掉语句外壳后的标签名（select / insert / update / delete / script），片段为空串'},
                },
                'description': (
                    '只读扫描 MyBatis / BeetlSQL 模板，返回参数、条件、循环和稳定 key，不渲染、不连库。'
                    '需要先知道模板要哪些参数时调用；拿到 key 后用 sqlfill_render 填参渲染。'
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
                            'description': (
                                '模板完整原文，不要截断或补全。可以是一整条 <select>/<insert>/<update>/<delete>/<script> '
                                '语句（外壳会被剥掉，只解析语句体，行号仍对回原文），也可以只是语句体片段；一次只接受一条语句'
                            ),
                        },
                    },
                    'required': ['mode', 'sql'],
                },
            },
            {
                'name': 'sqlfill_render',
                'step': 'render',
                'requiresUi': False,
                'channels': ['mcp'],
                'outputs': {
                    'sql': {'type': 'string', 'description': '渲染后的 SQL；缺参数时可能为空'},
                    'assumptions': {'type': 'array', 'description': '渲染时采用的假设'},
                    'params': {'type': 'array', 'description': '渲染后各参数的取值与类型'},
                    'conditions': {'type': 'array', 'description': '条件求值结果'},
                    'loops': {'type': 'array', 'description': '循环展开结果'},
                    'errors': {'type': 'array', 'description': '渲染错误'},
                    'statement': {'type': 'string', 'description': '剥掉语句外壳后的标签名，片段为空串；返回的 sql 不含 XML 外壳'},
                },
                'description': (
                    '按 values / decisions / rows 把模板渲染成可执行 SQL，返回 SQL 与假设清单，不执行、不连库。'
                    '缺参数时 sql 为 null 并带 INVALID_VALUE；条件 key 来自 sqlfill_scan。'
                    '写操作能否执行由调用方环境决定，本工具只生成文本。'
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
                        'values': {
                            'type': 'object',
                            'description': '参数值：{name: {type, value}}，type 取 string/number/date/datetime/boolean/null/identifier',
                        },
                        'decisions': {
                            'type': 'object',
                            'description': '条件覆盖：{kind@offset: true/false/分支序号/"otherwise"}，key 来自 sqlfill_scan',
                        },
                        'rows': {
                            'type': 'object',
                            'description': '循环行：{kind@offset: [{field: {type, value}}]}',
                        },
                        'options': {
                            'type': 'object',
                            'description': '可选项：escapeBackslash 默认 true（按 MySQL 习惯双写反斜杠）',
                        },
                    },
                    'required': ['mode', 'sql'],
                },
            },
            {
                'name': 'sqlfill_defaults',
                'step': 'render',
                'requiresUi': False,
                'channels': ['mcp'],
                'outputs': {
                    'values': {
                        'type': 'object',
                        'description': '参数骨架：{name: {type, value}}，值统一为空串，调用方改 value 后再喂 render',
                    },
                    'decisions': {'type': 'object', 'description': '条件骨架：{kind@offset: false}，全部默认关闭'},
                    'rows': {
                        'type': 'object',
                        'description': '循环骨架：{kind@offset: [{field: {type, value}}]}，每块一行空值',
                    },
                    'count': {'type': 'integer', 'description': '参数个数'},
                    'errors': {'type': 'array', 'description': '扫描阶段的解析错误'},
                },
                'description': (
                    '扫一遍模板，产出 sqlfill_render 能直接吃的 values / decisions / rows 骨架：'
                    '参数全填空串、条件默认关闭、循环每块一行。这是骨架不是值，'
                    '调用方改 value 后再喂 render；别把空串当已填好的参数直接执行。'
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
                'name': 'sqlfill_profiles',
                'step': 'connect',
                'requiresUi': False,
                'channels': ['mcp'],
                'outputs': {
                    'count': {'type': 'integer', 'description': '保存的连接条数'},
                    'profiles': {
                        'type': 'array',
                        'description': '连接元信息：id、名字、主机、端口、用户、默认库、ssl 模式，不含密码',
                    },
                },
                'description': (
                    '列出本机「SQL 填充」里保存的 MySQL 连接，供 sqlfill_exec_confirm 选 profile。'
                    '每条只给 id、名字、主机、端口、用户、默认库和 ssl 模式，不含密码。'
                    '不要凭猜测拼 profile 名字：先调这个工具拿 id，再用 id 执行，名字重复时尤其要这样。'
                    'probe=true 会顺便并发探一次连通性，死连接要等满建连超时，默认不探。'
                ),
                'parameters': {
                    'type': 'object',
                    'properties': {
                        'probe': {
                            'type': 'boolean',
                            'description': '可选：是否探测连通性（默认 false）；传 true 会并发建连，慢但能提前发现死配置',
                        },
                    },
                },
            },
            {
                'name': 'sqlfill_exec_confirm',
                'step': 'execute',
                'requiresUi': False,
                'confirmation': 'explicit',
                'channels': ['mcp'],
                'outputs': {
                    'columns': {'type': 'array', 'description': '查询结果的列名；非查询语句为空'},
                    'rows': {'type': 'array', 'description': '查询结果的行；非查询语句为空'},
                    'rowCount': {'type': 'integer', 'description': '查询行数或受影响行数'},
                    'rowsOmitted': {'type': 'integer', 'description': '被截断未展示的行数'},
                    'truncated': {'type': 'boolean', 'description': '结果是否被截断'},
                    'affectedRows': {'type': 'integer', 'description': '写语句影响的行数'},
                    'changedRows': {'type': 'integer', 'description': '写语句实际改动的行数（MySQL 语义）'},
                    'elapsedMs': {'type': 'integer', 'description': '执行耗时，毫秒'},
                    'confirmId': {'type': 'string', 'description': '待用户批准的确认单 id'},
                    'confirmUrl': {'type': 'string', 'description': '本地确认页地址'},
                    'target': {'type': 'string', 'description': '这次要连的库，形如 user@host:port/db'},
                },
                'description': (
                    '两阶段显式确认后执行一条 SQL：第一次调用返回 NEED_CONFIRM 与本地确认页地址，'
                    '用户在浏览器里看过目标库与 SQL 并点“批准”后，带同一个 confirmId 再调用一次才真正执行。'
                    '连接二选一：传 profile 复用本机「SQL 填充」里保存的连接（不要密码），或直接传 '
                    'connection（host/port/user/password/database）。连接只用于本次执行、不落盘、不回显密码。'
                    '一次一条语句；写语句执行后立即提交、无法回滚。'
                ),
                'parameters': {
                    'type': 'object',
                    'properties': {
                        'profile': {
                            'type': 'string',
                            'maxLength': 128,
                            'description': (
                                '可选：本机「SQL 填充」里保存的连接名或 id，密码由主密钥解密后只在本次使用；'
                                '与 connection 二选一，同名多条时改用 id'
                            ),
                        },
                        'connection': {
                            'type': 'object',
                            'description': '连接信息：{host, port, user, password, database}，端口默认 3306；与 profile 二选一',
                            'properties': {
                                'host': {'type': 'string', 'description': 'MySQL 主机名或 IP'},
                                'port': {'type': 'integer', 'minimum': 1, 'maximum': 65535, 'description': '端口，默认 3306'},
                                'user': {'type': 'string', 'description': '用户名'},
                                'password': {'type': 'string', 'maxLength': 512, 'description': '密码，只用于本次执行'},
                                'database': {'type': 'string', 'maxLength': 64, 'description': '默认库名，可空'},
                            },
                            'required': ['host', 'user'],
                        },
                        'sql': {
                            'type': 'string',
                            'maxLength': 200000,
                            'description': '要执行的一条完整 SQL，多条语句请拆开逐条调用',
                        },
                        'purpose': {
                            'type': 'string',
                            'maxLength': 200,
                            'description': '可选：一句话说明执行目的，会展示在确认页上',
                        },
                        'confirmId': {
                            'type': 'string',
                            'description': '可选：首次调用不要传；用户批准后，把返回的 confirmId 带回来执行',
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
        'id': 'rename',
        'title': '批量重命名',
        'trigger': '用户要把一批文件按规则统一改名，例如加序号、换日期、批量替换文件名里的词',
        'summary': '按命名模板给一批本地文件生成新名字，先预览确认后再整批改名，改动可回滚',
        'steps': [
            {'id': 'preview', 'name': '预览', 'readOnly': True,
             'note': '只读：按模板算出新旧名并检查冲突，不碰磁盘'},
            {'id': 'execute', 'name': '改名', 'readOnly': False, 'confirm': True,
             'note': '按预览结果整批改名，失败自动回滚'},
        ],
        'confirm': {'reason': '改名会直接动用户磁盘上的文件，预览确认后才允许落盘'},
        'actions': [
            {
                'name': 'rename_collect',
                'step': 'preview',
                'requiresUi': True,
                'channels': ['desktop'],
                'outputs': {
                    'planId': {'type': 'string', 'description': '本次预览落地的计划 id，供 rename_apply 使用'},
                    'count': {'type': 'integer', 'description': '参与改名的文件数'},
                    'entries': {'type': 'array', 'description': '新旧名对照，含 name / targetName / changed'},
                },
                'description': (
                    '把一批文件路径交给桌面端：弹窗让用户填命名模板、看新旧名对照，返回预览结果。'
                    '这一步不改任何文件，用户想真改还要再调 rename_apply。'
                    '路径必须是真实存在的绝对路径，不要自己拼或猜。'
                    '用户取消时返回 declined=true。'
                ),
                'parameters': {
                    'type': 'object',
                    'properties': {
                        'paths': {
                            'type': 'array',
                            'items': {'type': 'string'},
                            'description': '要改名的文件绝对路径列表',
                        },
                        'template': {
                            'type': 'string',
                            'description': '可选：命名模板，支持 {name} {seq} {seq:3} {date} {date:YYYY-MM} {parent}；不给就让用户在弹窗里填',
                        },
                        'purpose': {
                            'type': 'string',
                            'description': '可选：一句话说明这次改名要干什么，展示在弹窗顶部',
                        },
                    },
                    'required': ['paths'],
                },
            },
            {
                'name': 'rename_plan',
                'step': 'preview',
                'requiresUi': False,
                'channels': ['mcp'],
                'outputs': {
                    'changed': {'type': 'integer', 'description': '需要改名的文件数'},
                    'count': {'type': 'integer', 'description': '总条目数'},
                    'entries': {'type': 'array', 'description': '新旧名对照，最多 20 条'},
                    'entriesOmitted': {'type': 'integer', 'description': '被截断未展示的条目数'},
                },
                'description': (
                    '只读预览：按模板给一批文件算新名字并检查冲突，不碰磁盘。'
                    '返回新旧名对照（最多 20 条）与冲突错误，供用户确认方案是否可行。'
                    '真正的改名只能由用户在桌面端确认执行，MCP 侧永远不落盘。'
                    '模板支持 {name} {seq} {seq:3} {date} {date:YYYY-MM} {parent}。'
                ),
                'parameters': {
                    'type': 'object',
                    'properties': {
                        'paths': {
                            'type': 'array',
                            'items': {'type': 'string'},
                            'description': '要改名的文件绝对路径列表',
                        },
                        'template': {
                            'type': 'string',
                            'description': '可选：命名模板，支持 {name} {seq} {seq:3} {date} {date:YYYY-MM} {parent}',
                        },
                        'seqStart': {
                            'type': 'integer',
                            'description': '可选：序号起点，默认 1',
                        },
                        'seqStep': {
                            'type': 'integer',
                            'description': '可选：序号步长，默认 1',
                        },
                        'trim': {
                            'type': 'boolean',
                            'description': '可选：是否去掉文件名首尾空格，默认 true',
                        },
                        'case': {
                            'type': 'string',
                            'enum': ['none', 'lower', 'upper'],
                            'description': '可选：大小写处理，默认 none',
                        },
                    },
                    'required': ['paths'],
                },
            },
            {
                'name': 'rename_apply',
                'step': 'execute',
                'requiresUi': True,
                'confirmation': 'ui',
                'channels': ['desktop'],
                'outputs': {
                    'renamed': {'type': 'integer', 'description': '成功改名的文件数'},
                    'failed': {'type': 'array', 'description': '失败条目与原因；整批回滚时全量在这里'},
                },
                'description': (
                    '把上一次 rename_collect 的预览结果交给桌面端执行：弹窗再列一次新旧名，'
                    '用户点确认才真的改名，失败会整批回滚。'
                    '只在用户明确说了执行、改吧、确定要改时才调用；没预览过不要直接调用。'
                    '用户取消时返回 declined=true。'
                ),
                'parameters': {
                    'type': 'object',
                    'properties': {
                        'planId': {
                            'type': 'string',
                            'description': 'rename_collect 返回的 planId；不传则由弹窗沿用最近一次预览',
                        },
                        'purpose': {
                            'type': 'string',
                            'description': '可选：一句话说明这次执行的目的，展示在弹窗里',
                        },
                    },
                    'required': [],
                },
            },
        ],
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
                'channels': ['desktop', 'mcp'],
                'outputs': {
                    'csv': {'type': 'string', 'description': 'CSV 文本'},
                    'columns': {'type': 'array', 'description': '表头字段，按出现顺序'},
                    'rowCount': {'type': 'integer', 'description': '数据行数'},
                    'truncated': {'type': 'boolean', 'description': '结果是否被截断'},
                },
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
    {
        'id': 'excelmerge',
        'title': '同表头 XLSX 汇总',
        'trigger': '用户要把多个表头一致的 .xlsx 纵向合并成一份，或想先确认这些文件能不能合、有没有脏数据',
        'summary': '预检多份 XLSX 的表头/工作表/行数与定位到坐标的问题，一致时汇总成新文件，并在原列后追加来源文件、工作表与行号',
        'steps': [
            {'id': 'preview', 'name': '预检', 'readOnly': True,
             'note': '只读：读表头与数据行做校验，不写文件、不覆盖、不联网'},
            {'id': 'merge', 'name': '汇总', 'readOnly': False, 'confirm': True,
             'note': '写新的 .xlsx，绝不覆盖输入文件；源文件在预检后被改过则整批作废'},
        ],
        'confirm': {'fileWrite': True, 'reason': '会按用户选定的路径写出一个新的 .xlsx 文件'},
        'actions': [
            {
                'name': 'excelmerge_preview',
                'step': 'preview',
                'requiresUi': False,
                'channels': ['desktop', 'mcp'],
                'outputs': {
                    'planId': {'type': 'string', 'description': '预检通过的计划 id，供 merge 使用'},
                    'files': {'type': 'array', 'description': '每份文件的表头、行数与选中工作表'},
                    'columns': {'type': 'array', 'description': '基准表头'},
                    'totalRows': {'type': 'integer', 'description': '合计数据行数'},
                    'filesOmitted': {'type': 'integer', 'description': '列表里被截断未展示的文件数'},
                },
                'description': (
                    '预检多份 .xlsx：返回每份文件的表头、行数、选中的工作表和定位到坐标的问题，'
                    '全部一致时给出 planId。只读，不写文件。'
                    '用户要把同表头的多个 Excel 合成一份、或不确定能不能合时先调它。'
                    '文件要给绝对路径，最多 50 个，一批一次传完；不要自己补列、改表头或猜工作表名。'
                ),
                'parameters': {
                    'type': 'object',
                    'properties': {
                        'files': {
                            'type': 'array',
                            'items': {'type': 'string'},
                            'description': '.xlsx 绝对路径数组，顺序即合并顺序，第一个文件的表头作为基准',
                        },
                        'sheets': {
                            'type': 'object',
                            'description': '可选：{文件绝对路径: 工作表名}；不传时用每个文件的第一个可见工作表',
                        },
                    },
                    'required': ['files'],
                },
            },
            {
                'name': 'excelmerge_merge',
                'step': 'merge',
                'requiresUi': True,
                'confirmation': 'ui',
                'channels': ['desktop'],
                'outputs': {
                    'output': {'type': 'string', 'description': '写出的 .xlsx 绝对路径'},
                    'rowCount': {'type': 'integer', 'description': '汇总后的数据行数'},
                },
                'description': (
                    '在桌面端弹窗里选输出位置并确认后，把预检通过的 planId 汇总成新 .xlsx，'
                    '原列后追加来源文件、工作表、行号，绝不覆盖输入文件。'
                    '必须先用 excelmerge_preview 拿到 planId；用户在弹窗取消时返回 declined=true。'
                    '输出文件已存在、扩展名不是 .xlsx、或源文件在预检后被改过，都会直接失败。'
                ),
                'parameters': {
                    'type': 'object',
                    'properties': {
                        'planId': {
                            'type': 'string',
                            'description': 'excelmerge_preview 返回的 planId，只在本次桌面会话内有效',
                        },
                        'output': {
                            'type': 'string',
                            'description': '可选：建议的输出 .xlsx 绝对路径，用户可在弹窗里改',
                        },
                        'purpose': {
                            'type': 'string',
                            'description': '可选：一句话说明这次汇总的目的，展示在弹窗里',
                        },
                    },
                    'required': ['planId'],
                },
            },
            {
                'name': 'excelmerge_merge_confirm',
                'step': 'merge',
                'requiresUi': False,
                'confirmation': 'explicit',
                'channels': ['mcp'],
                'outputs': {
                    'output': {'type': 'string', 'description': '写出的 .xlsx 绝对路径'},
                    'rowCount': {'type': 'integer', 'description': '汇总后的数据行数'},
                    'totalRows': {'type': 'integer', 'description': '待汇总的总行数（确认阶段就有）'},
                    'confirmId': {'type': 'string', 'description': '待用户批准的确认单 id'},
                    'confirmUrl': {'type': 'string', 'description': '本地确认页地址'},
                },
                'description': (
                    '同 excelmerge_merge，但走 MCP 无界面通道：第一次不带 confirmId 会生成确认页，'
                    '返回 NEED_CONFIRM 与 confirmUrl；用户批准后带同一个 confirmId 再调一次才真正写文件。'
                    'planId 只在 MCP 进程内有效，不要拿桌面端的 planId 来用。'
                    '输出必须是还不存在的 .xlsx 绝对路径。'
                ),
                'parameters': {
                    'type': 'object',
                    'properties': {
                        'planId': {
                            'type': 'string',
                            'description': 'excelmerge_preview 在 MCP 侧返回的 planId',
                        },
                        'output': {
                            'type': 'string',
                            'description': '输出 .xlsx 绝对路径，必须不存在',
                        },
                        'purpose': {
                            'type': 'string',
                            'description': '可选：一句话说明这次汇总的目的，展示在确认页上',
                        },
                        'confirmId': {
                            'type': 'string',
                            'description': '第一轮返回的确认单 ID；批准后再带它调用',
                        },
                    },
                    'required': ['planId', 'output'],
                },
            },
        ],
    },
    {
        'id': 'excel2csv',
        'title': 'Excel 批量转 CSV',
        'trigger': '用户要把一个或多个 .xlsx 里的工作表转成 CSV，或想先看这些工作簿有哪些 sheet、各多少行',
        'summary': '逐个工作表写出 UTF-8 CSV，可选 BOM 与公式型文本转义；源 .xlsx 只读，不改不删',
        'steps': [
            {'id': 'estimate', 'name': '预检', 'readOnly': True,
             'note': '只读：列出每个工作簿的工作表、行列数与隐藏情况，不写文件'},
            {'id': 'convert', 'name': '转换', 'readOnly': False, 'confirm': True,
             'note': '每个选中的工作表写一个 .csv，不覆盖输入 .xlsx；源文件在预检后被改过则整批作废'},
        ],
        'confirm': {'fileWrite': True, 'reason': '会按用户选定的目录写出若干 .csv 文件'},
        'actions': [
            {
                'name': 'excel2csv_estimate',
                'step': 'estimate',
                'requiresUi': False,
                'channels': ['desktop', 'mcp'],
                'outputs': {
                    'files': {'type': 'array', 'description': '每份工作簿的工作表清单、行列数与是否隐藏'},
                    'totalSheets': {'type': 'integer', 'description': '默认可转换的可见工作表数'},
                },
                'description': (
                    '只读预检多个 .xlsx：列出每个工作簿有哪些工作表、各多少行列、哪些是隐藏表。'
                    '用户问"这个 Excel 有几个 sheet""能不能转 CSV"时先调它。'
                    '只支持 .xlsx；公式格没有缓存值、超行数列数上限会直接报错并给坐标。'
                    '文件给绝对路径，一批一次传完，不要自己猜工作表名。'
                ),
                'parameters': {
                    'type': 'object',
                    'properties': {
                        'paths': {
                            'type': 'array',
                            'items': {'type': 'string'},
                            'description': '.xlsx 绝对路径数组',
                        },
                    },
                    'required': ['paths'],
                },
            },
            {
                'name': 'excel2csv_convert',
                'step': 'convert',
                'requiresUi': True,
                'confirmation': 'ui',
                'channels': ['desktop'],
                'outputs': {
                    'files': {'type': 'integer', 'description': '写出的 CSV 个数'},
                    'outputs': {'type': 'array', 'description': '写出的 .csv 绝对路径'},
                    'sheets': {'type': 'integer', 'description': '转换的工作表总数'},
                    'rows': {'type': 'integer', 'description': '写出的数据行合计'},
                },
                'description': (
                    '在桌面端面板里让用户勾选工作表、选输出目录并确认，然后把每个选中的工作表写成 .csv。'
                    '不覆盖输入 .xlsx；同名 CSV 会被拒绝。用户在面板取消时返回 declined=true。'
                    '不传目的也行，但说一句 purpose 会在面板上展示给用户看。'
                ),
                'parameters': {
                    'type': 'object',
                    'properties': {
                        'paths': {
                            'type': 'array',
                            'items': {'type': 'string'},
                            'description': '.xlsx 绝对路径数组',
                        },
                        'purpose': {
                            'type': 'string',
                            'description': '可选：一句话说明这次转换的目的，展示在面板里',
                        },
                    },
                    'required': ['paths'],
                },
            },
        ],
    },
    {
        'id': 'pdfoutline',
        'title': 'PDF 书签大纲',
        'trigger': '用户想快速了解一本 PDF 的章节结构、目录，或手上有一份扫描书/电子书需要按章节定位',
        'summary': '读取 PDF 内嵌书签，按层级还原成 Markdown 标题列表，只读原文件、不写任何文件',
        'steps': [
            {'id': 'outline', 'name': '读大纲', 'readOnly': True,
             'note': '只读：解析书签层级，不写文件、不改原 PDF'},
        ],
        'actions': [
            {
                'name': 'pdfoutline_read',
                'step': 'outline',
                'requiresUi': False,
                'channels': ['desktop', 'mcp'],
                'outputs': {
                    'count': {'type': 'integer', 'description': '书签总行数'},
                    'outline': {'type': 'string', 'description': 'Markdown 标题列表，# 为一级'},
                    'omitted': {'type': 'integer', 'description': '被截断未展示的行数'},
                },
                'description': (
                    '读 PDF 内嵌书签并返回 Markdown 标题列表（# 为一级）。只读，不写文件。'
                    '用户问某本 PDF 有哪些章节、想按目录定位内容时用它；'
                    'PDF 没有书签会返回空列表，不要据此编造章节。只接受本机绝对路径。'
                ),
                'parameters': {
                    'type': 'object',
                    'properties': {
                        'pdfPath': {
                            'type': 'string',
                            'description': 'PDF 的绝对路径',
                        },
                    },
                    'required': ['pdfPath'],
                },
            },
        ],
    },
    {
        'id': 'pdf',
        'title': 'PDF 页面操作',
        'trigger': '用户要把多份 PDF 合成一份、按页码范围拆出新文件，或把倒着的页面转正',
        'summary': '用 pypdf 合并、按范围拆分、按范围旋转；输出一律是新文件，绝不覆盖输入',
        'steps': [
            {'id': 'estimate', 'name': '预检', 'readOnly': True,
             'note': '只读：报页数与文件大小，不写任何文件'},
            {'id': 'write', 'name': '写出', 'readOnly': False, 'confirm': True,
             'note': '合并/拆分/旋转都会落一份新 PDF，输出路径已存在就拒绝'},
        ],
        'actions': [
            {
                'name': 'pdf_estimate',
                'step': 'estimate',
                'requiresUi': False,
                'channels': ['desktop', 'mcp'],
                'outputs': {
                    'totalPages': {'type': 'integer', 'description': '选中文件合计页数'},
                    'files': {
                        'type': 'array',
                        'description': '每个文件的 path / pages / bytes',
                    },
                },
                'description': (
                    '报出这些 PDF 各自的页数和总大小，不写文件。'
                    '要判断页码范围有没有越界、先看合起来多厚时用它；'
                    '只接受本机绝对路径，不下载、不读远程地址。'
                ),
                'parameters': {
                    'type': 'object',
                    'properties': {
                        'files': {
                            'type': 'array',
                            'items': {'type': 'string'},
                            'description': 'PDF 绝对路径数组，至少一个',
                        },
                    },
                    'required': ['files'],
                },
            },
            {
                'name': 'pdf_merge',
                'step': 'write',
                'requiresUi': True,
                'confirmation': 'ui',
                'channels': ['desktop'],
                'outputs': {
                    'output': {'type': 'string', 'description': '写出的 PDF 绝对路径'},
                    'pages': {'type': 'integer', 'description': '合并后的总页数'},
                },
                'description': (
                    '把多份 PDF 按 files 的顺序合成一份，写到新路径。'
                    '输出文件不能是任何一个输入文件；输出位置由用户在弹窗里定，'
                    '不要自己编一个路径传进来。至少两份才合并。'
                ),
                'parameters': {
                    'type': 'object',
                    'properties': {
                        'files': {
                            'type': 'array',
                            'items': {'type': 'string'},
                            'description': '要合并的 PDF 绝对路径数组，顺序即合并顺序，至少两个',
                        },
                        'output': {
                            'type': 'string',
                            'description': '建议的输出绝对路径，可留空由用户在弹窗里选',
                        },
                        'purpose': {
                            'type': 'string',
                            'description': '一句话说明为什么合并，展示在确认条上，最多 200 字',
                        },
                    },
                    'required': ['files'],
                },
            },
            {
                'name': 'pdf_split',
                'step': 'write',
                'requiresUi': True,
                'confirmation': 'ui',
                'channels': ['desktop'],
                'outputs': {
                    'output': {'type': 'string', 'description': '写出的 PDF 绝对路径'},
                    'pages': {'type': 'integer', 'description': '拆出的页数'},
                },
                'description': (
                    '按页码范围从一份 PDF 拆出新文件。ranges 形如 1-3,5,8-10，页号从 1 开始。'
                    '输出不能覆盖原文件；页码越界会直接报错，先用 pdf_estimate 看总页数。'
                ),
                'parameters': {
                    'type': 'object',
                    'properties': {
                        'file': {'type': 'string', 'description': '源 PDF 的绝对路径'},
                        'ranges': {'type': 'string', 'description': '页码范围，如 1-3,5,8-10'},
                        'output': {'type': 'string', 'description': '建议的输出绝对路径，可留空'},
                        'purpose': {'type': 'string', 'description': '一句话说明为什么要拆，最多 200 字'},
                    },
                    'required': ['file', 'ranges'],
                },
            },
            {
                'name': 'pdf_rotate',
                'step': 'write',
                'requiresUi': True,
                'confirmation': 'ui',
                'channels': ['desktop'],
                'outputs': {
                    'output': {'type': 'string', 'description': '写出的 PDF 绝对路径'},
                    'pages': {'type': 'integer', 'description': '处理后的总页数'},
                },
                'description': (
                    '把一份 PDF 的部分页旋转 90 的整数倍（-360～360，不能是 0）。'
                    'ranges 留空表示全部页；输出不能覆盖原文件。用来把扫描件转正。'
                ),
                'parameters': {
                    'type': 'object',
                    'properties': {
                        'file': {'type': 'string', 'description': '源 PDF 的绝对路径'},
                        'angle': {'type': 'integer', 'description': '顺时针角度，90 / 180 / 270 / -90 等'},
                        'ranges': {'type': 'string', 'description': '要旋转的页面范围，留空表示全部页'},
                        'output': {'type': 'string', 'description': '建议的输出绝对路径，可留空'},
                        'purpose': {'type': 'string', 'description': '一句话说明为什么要转，最多 200 字'},
                    },
                    'required': ['file', 'angle'],
                },
            },
        ],
        'confirm': {'reason': '合并、拆分、旋转都会写出一份新 PDF，输出位置先让用户点头'},
    },
    {
        'id': 'handwrite',
        'title': '模拟手写图片',
        'trigger': '用户想把一段文字做成手写效果的图片，或要一张看起来像手写的便签、便条、签名样张',
        'summary': '用本机字体文件把文本渲染成手写风格图片，只输出第一页 .webp，同名图片已存在就拒绝',
        'steps': [
            {'id': 'render', 'name': '生成', 'readOnly': False, 'confirm': True,
             'note': '写一个新的 .webp；同目录已有同名图片时整批拒绝，不覆盖'},
        ],
        'confirm': {'fileWrite': True, 'reason': '会在用户选定的目录写出一个新的 .webp 图片'},
        'actions': [
            {
                'name': 'handwrite_render',
                'step': 'render',
                'requiresUi': True,
                'confirmation': 'ui',
                'channels': ['desktop'],
                'outputs': {
                    'output': {'type': 'string', 'description': '写出的 .webp 绝对路径'},
                },
                'description': (
                    '在桌面弹窗里确认文本、字体和输出目录后，把手写文本渲染成 .webp 图片。'
                    '只输出第一页，长文本会被裁掉；同名图片已存在就失败，不覆盖。'
                    '字体要给本机字体文件路径，没给时用 6-4 页面存过的那个；缺 handright 依赖会回 MISSING_DEPS。'
                ),
                'parameters': {
                    'type': 'object',
                    'properties': {
                        'text': {'type': 'string', 'description': '要写的文本，最多 300 字'},
                        'fontPath': {'type': 'string', 'description': '可选：本机字体文件（.ttf/.otf/.ttc）绝对路径'},
                        'outputDir': {'type': 'string', 'description': '可选：输出目录，默认用 6-4 页面存过的目录或桌面'},
                        'purpose': {'type': 'string', 'description': '可选：一句话说明用途，展示在弹窗里'},
                    },
                    'required': ['text'],
                },
            },
            {
                'name': 'handwrite_render_confirm',
                'step': 'render',
                'requiresUi': False,
                'confirmation': 'explicit',
                'channels': ['mcp'],
                'outputs': {
                    'output': {'type': 'string', 'description': '写出的 .webp 绝对路径'},
                    'confirmId': {'type': 'string', 'description': '待用户批准的确认单 id'},
                    'confirmUrl': {'type': 'string', 'description': '本地确认页地址'},
                },
                'description': (
                    '同 handwrite_render，但走 MCP 无界面通道：第一次不带 confirmId 会生成确认页，'
                    '返回 NEED_CONFIRM 与 confirmUrl；用户批准后带同一个 confirmId 再调才写图。'
                    '只输出第一页，同名图片已存在时回 OUTPUT_EXISTS。'
                ),
                'parameters': {
                    'type': 'object',
                    'properties': {
                        'text': {'type': 'string', 'description': '要写的文本，最多 300 字'},
                        'outputDir': {'type': 'string', 'description': '输出目录的绝对路径'},
                        'fontPath': {'type': 'string', 'description': '可选：字体文件绝对路径，缺省用页面存过的'},
                        'purpose': {'type': 'string', 'description': '可选：一句话说明用途，展示在确认页上'},
                        'confirmId': {'type': 'string', 'description': '第一轮返回的确认单 ID；批准后再带它调用'},
                    },
                    'required': ['text', 'outputDir'],
                },
            },
        ],
    },
    {
        'id': 'mdimage',
        'title': 'Markdown 图片本地化',
        'trigger': '用户的 Markdown 笔记里引用了网络图片，想下载到本地并改成相对路径，好离线看或换机器打开',
        'summary': '扫描 md 里指向外网的图片，整批下载到笔记目录的 assets 下、把链接改成本地相对路径；改写前整篇备份，可按批次撤销',
        'steps': [
            {'id': 'scan', 'name': '扫描', 'readOnly': True,
             'note': '只读：列出每个 md 里的网络图片、已在本地或内嵌的图片，不下载、不改文件'},
            {'id': 'localize', 'name': '本地化', 'readOnly': False, 'confirm': True,
             'note': '下载图片、改写 md 链接；每篇改写前备份，失败的图片保持原链接不动'},
        ],
        'confirm': {'fileWrite': True, 'reason': '会下载图片并改写用户的 Markdown 源文件（已备份，可撤销）'},
        'actions': [
            {
                'name': 'mdimage_scan',
                'step': 'scan',
                'requiresUi': False,
                'channels': ['desktop', 'mcp'],
                'outputs': {
                    'files': {'type': 'integer', 'description': '扫描到的 Markdown 文件数'},
                    'totalImages': {'type': 'integer', 'description': '待下载的网络图片引用数（含重复引用）'},
                    'uniqueImages': {'type': 'integer', 'description': '去重后的远程图片数'},
                },
                'description': (
                    '只读扫描一个笔记目录里的 .md：统计引用了多少外网图片、去重后多少张、多少已是本地或内嵌。'
                    '用户问"我的笔记里有几张网络图片""能不能离线"时先调它。'
                    '目录要给绝对路径；要把子目录一起算进来就传 recursive=true。不下载、不改任何文件。'
                ),
                'parameters': {
                    'type': 'object',
                    'properties': {
                        'dir': {
                            'type': 'string',
                            'description': '笔记目录的绝对路径',
                        },
                        'recursive': {
                            'type': 'boolean',
                            'description': '可选：是否连子目录一起扫，默认只扫这一层',
                        },
                    },
                    'required': ['dir'],
                },
            },
            {
                'name': 'mdimage_localize',
                'step': 'localize',
                'requiresUi': True,
                'confirmation': 'ui',
                'channels': ['desktop'],
                'outputs': {
                    'files': {'type': 'integer', 'description': '被改写的 Markdown 文件数'},
                    'images': {'type': 'integer', 'description': '成功落地的图片数'},
                    'assetsDir': {'type': 'string', 'description': '图片落到的 assets 目录绝对路径'},
                    'batchId': {'type': 'string', 'description': '本次批次 id，用于撤销'},
                },
                'description': (
                    '在桌面端面板里让用户看过扫描结果、确认改写范围后，把网络图片下载到笔记目录的 assets 下，'
                    '并把 md 里的链接改成相对路径。改写前每篇都备份，可以按 batchId 撤销。'
                    '下载失败或同名冲突的图片保持原链接不动，不做半截替换。用户在面板取消时返回 declined=true。'
                ),
                'parameters': {
                    'type': 'object',
                    'properties': {
                        'dir': {
                            'type': 'string',
                            'description': '笔记目录的绝对路径',
                        },
                        'recursive': {
                            'type': 'boolean',
                            'description': '可选：是否连子目录一起处理，默认只处理这一层',
                        },
                        'purpose': {
                            'type': 'string',
                            'description': '可选：一句话说明这次本地化的目的，展示在面板里',
                        },
                    },
                    'required': ['dir'],
                },
            },
        ],
    },
    {
        'id': 'flow',
        'title': '流程编排',
        'trigger': '要把多个只读工具串成一条流程、一步步传值时',
        'summary': '按 DAG 串多个只读 action，节点间用 $in / $from 传值；写操作不许进 flow',
        'steps': [
            {'id': 'run', 'name': '运行', 'readOnly': True,
             'note': '只读：只调度已注册的只读 action，自己不做任何 IO'},
        ],
        'actions': [
            {
                'name': 'flow_run',
                'step': 'run',
                'requiresUi': False,
                'channels': ['mcp'],
                'outputs': {
                    'results': {'type': 'object', 'description': '每个节点的完整返回，键是节点 id'},
                    'layers': {'type': 'array', 'description': '执行分层：每层是节点 id 数组'},
                },
                'description': (
                    '按 DAG 串多个只读 action：节点间用 {"$in":"字段"} 取 flow 输入、'
                    '{"$from":"节点.字段"} 取上游输出。只能串只读 action——'
                    'requiresUi 的写操作会被静态拦住，请分开调对应工具的 *_confirm 版本。'
                    '节点失败立即停，原样带出 code 与出错节点。'
                ),
                'parameters': {
                    'type': 'object',
                    'properties': {
                        'flow': {
                            'type': 'object',
                            'description': 'flow 定义：version=1、id、title、inputs、nodes；nodes 每项 {id, op, args}',
                        },
                        'inputs': {'type': 'object', 'description': 'flow 输入，按 inputs 的 schema 给'},
                    },
                    'required': ['flow'],
                },
            },
        ],
    },
]


def list_capabilities():
    '''返回结构化能力清单（前端渲染、测试校验用）。'''
    return CAPABILITIES


CHANNELS = ('desktop', 'mcp')


def action_channels(action):
    '''action 所属通道；未写时按桌面端，保持老契约可用。'''
    channels = action.get('channels')
    return channels if isinstance(channels, list) else ['desktop']


def action_names(channel=None):
    '''模型/客户端可调用的工具名。channel=None 返回全部，用于契约核对。'''
    names = []
    for cap in CAPABILITIES:
        for action in cap.get('actions', []):
            if channel is None or channel in action_channels(action):
                names.append(action['name'])
    return names


def contract_meta():
    '''契约自报家门：版本、能力、各通道工具与 prompt 体积。前端、MCP、排查都看这个。'''
    return {
        'version': CONTRACT_VERSION,
        'capabilities': [cap['id'] for cap in CAPABILITIES],
        'actions': action_names(),
        'channels': {channel: action_names(channel) for channel in CHANNELS},
        'promptChars': {channel: len(_describe(CAPABILITIES, channel)) for channel in CHANNELS},
        'limits': effective_limits(),
        'limitRanges': {name: list(rng) for name, rng in LIMIT_RANGES.items()},
    }


def export_contract():
    '''导出给 MCP / 其他 agent 的契约快照（mcp/contract.json 由此生成）。'''
    return {
        'contractVersion': CONTRACT_VERSION,
        'generatedBy': 'pyapp/capabilities.py',
        'limits': effective_limits(),
        'limitRanges': {name: list(rng) for name, rng in LIMIT_RANGES.items()},
        'capabilities': CAPABILITIES,
    }


def validate(caps=None):
    '''契约自检。返回问题列表，空列表表示合规；每条都写清楚在哪、错在哪。'''
    caps = CAPABILITIES if caps is None else caps
    limits = effective_limits()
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

            channels = action.get('channels')
            if not isinstance(channels, list) or not channels or any(item not in CHANNELS for item in channels):
                bad(f'action {name} 的 channels 必须是非空数组，取值 {list(CHANNELS)}')
            elif len(set(channels)) != len(channels):
                bad(f'action {name} 的 channels 有重复')
            elif action.get('requiresUi') is True and 'mcp' in channels:
                bad(f'action {name} 依赖桌面弹窗，不能暴露给 MCP')

            description = action.get('description')
            if not isinstance(description, str) or not description.strip():
                bad(f'action {name} 缺少 description')
            elif len(description) > limits['max_description']:
                bad(f'action {name} 的 description 超过 {limits["max_description"]} 字')

            # 有二次确认的步骤：确认可以由桌面弹窗承接（ui），也可以由 MCP 显式确认页承接（explicit）。
            target = next((item for item in steps if item.get('id') == step), {})
            confirmation = action.get('confirmation')
            if target.get('confirm'):
                if confirmation not in ('ui', 'explicit'):
                    bad(f'action {name} 落在需要确认的步骤上，必须声明 confirmation=ui|explicit')
                elif confirmation == 'ui' and action.get('requiresUi') is not True:
                    bad(f'action {name} 由桌面弹窗确认，requiresUi 必须为 True')
                elif confirmation == 'explicit' and action.get('requiresUi') is not False:
                    bad(f'action {name} 由 MCP 显式确认页承接，requiresUi 必须为 False')
                elif confirmation == 'explicit' and 'mcp' not in action_channels(action):
                    bad(f'action {name} 使用显式确认，必须声明 mcp 通道')
            elif confirmation:
                bad(f'action {name} 不在需要确认的步骤上，不应声明 confirmation')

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
            if len(required) > limits['max_required']:
                bad(f'action {name} 的必填参数超过 {limits["max_required"]} 个')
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

            # outputs 是 flow 连线的唯一依据：没有它，下游只能靠猜字段名。
            outputs = action.get('outputs')
            if not isinstance(outputs, dict) or not outputs:
                bad(f'action {name} 必须声明 outputs，flow 才能把它接到下游')
                continue
            for prop, schema in outputs.items():
                if prop in ENVELOPE_FIELDS:
                    bad(f'action {name} 的 outputs 不能用信封字段 {prop}，它由运行时统一填')
                    continue
                if not isinstance(schema, dict) or not schema.get('type'):
                    bad(f'action {name} 的输出 {prop} 缺少 type')
                    continue
                if not isinstance(schema.get('description'), str) or not schema['description'].strip():
                    bad(f'action {name} 的输出 {prop} 缺少 description')

        if cap.get('confirm'):
            if not isinstance(cap['confirm'], dict) or not cap['confirm'].get('reason'):
                bad(f'{where}的 confirm 必须带 reason')
            if not confirms:
                bad(f'{where}声明了 confirm，但没有任何 step 标 confirm=True')
        if confirms and not cap.get('confirm'):
            bad(f'{where}有步骤要求二次确认，但能力没有声明 confirm')

    for channel in CHANNELS:
        channel_actions = [
            action for cap in caps if isinstance(cap, dict)
            for action in (cap.get('actions') if isinstance(cap.get('actions'), list) else [])
            if isinstance(action, dict) and channel in action_channels(action)
        ]
        if len(channel_actions) > limits['max_tools']:
            bad(f'{channel} 通道工具数 {len(channel_actions)} 超过上限 {limits["max_tools"]}')
        if len(_describe(caps, channel)) > limits['max_prompt_chars']:
            bad(f'{channel} 通道能力清单超过 {limits["max_prompt_chars"]} 字：先看能不能删减或按场景分组，再考虑调高上限')
    return problems


def tool_declarations(channel='desktop'):
    '''OpenAI / DeepSeek function-calling 的工具声明；默认只给桌面端该有的工具。'''
    tools = []
    for cap in CAPABILITIES:
        for action in cap.get('actions', []):
            if channel not in action_channels(action):
                continue
            tools.append({
                'type': 'function',
                'function': {
                    'name': action['name'],
                    'description': action['description'],
                    'parameters': action['parameters'],
                },
            })
    return tools


def describe_for_model(channel='desktop'):
    '''生成给大模型看的能力清单；MCP 通道只描述它真能调到的动作。'''
    return _describe(CAPABILITIES, channel)


def _describe(caps, channel='desktop'):
    '''describe_for_model 的实现：校验时也要按“传进来的那份”算体积。

    这里必须对缺字段免疫：validate() 会拿坏样本进来算 prompt 体积，
    如果这里 KeyError，校验器自己先崩，反而看不到真正的问题。
    '''
    lines = []
    # 「弹窗收集、确认后才执行」在几乎每个写文件能力上都一样，
    # 与其逐块重复这句话，不如在清单开头说一次、块里只留 ※
    ui_legend = any(
        isinstance(action, dict) and action.get('requiresUi') and channel in action_channels(action)
        for cap in caps if isinstance(cap, dict)
        for action in (cap.get('actions') if isinstance(cap.get('actions'), list) else [])
    )
    if ui_legend:
        lines.append('标 ※ 的工具在桌面端面板里操作（填参数或选连接），用户点了执行才继续；用户取消就返回 declined，不要重试。')
    for cap in caps:
        if not isinstance(cap, dict):
            continue
        actions_raw = cap.get('actions')
        actions = [
            action for action in (actions_raw if isinstance(actions_raw, list) else [])
            if isinstance(action, dict) and channel in action_channels(action)
        ]
        if not actions:
            # 该能力在本通道没有入口，整块不出现，免得模型看到调不到的东西
            continue
        # 标题行带上触发场景，省掉单独一行「触发：」
        lines.append(
            f"- [{cap.get('id', '?')}] {cap.get('title', '')}：{cap.get('summary', '')}"
            f"（用于：{cap.get('trigger', '')}）"
        )
        steps_raw = cap.get('steps')
        steps_list = [step for step in (steps_raw if isinstance(steps_raw, list) else []) if isinstance(step, dict)]
        steps = {step.get('id'): step for step in steps_list}
        used_steps = {action.get('step') for action in actions}
        by_step = {}
        for action in actions:
            by_step.setdefault(action.get('step'), []).append(action)
        # 一步一行：步骤说明后面直接跟这一步能调的工具名。
        # 同一个 step 里有多个 action（pdf 的合并/拆分/旋转）合成一行，
        # 文字量随能力数线性涨，拆成两行会把 2000 字清单撑爆。
        for step in steps_list:
            step_id = step.get('id')
            if step_id not in used_steps:
                continue
            if step.get('readOnly', True):
                suffix = ''
            elif '确认' in str(step.get('note', '')):
                # note 自己讲清了哪类语句要确认时不再追加，否则读成「查询也要确认」
                suffix = ''
            elif step.get('confirm'):
                suffix = '；需二次确认'
            else:
                suffix = '；需用户确认'
            step_actions = by_step.get(step_id, [])
            names = ' / '.join(action.get('name', '?') for action in step_actions)
            ui = ''
            if any(action.get('confirmation') == 'explicit' for action in step_actions):
                ui = '（先返回 MCP 显式确认页，用户批准后才执行）'
            elif any(action.get('requiresUi') for action in step_actions):
                ui = ' ※'
            lines.append(f"  · {step_id}（{step.get('name', '')}）：{step.get('note', '')}{suffix} → {names}{ui}")
        confirm = cap.get('confirm')
        if isinstance(confirm, dict) and any((steps.get(action.get('step')) or {}).get('confirm') for action in actions):
            lines.append(f"  二次确认：{confirm.get('reason', '')}")
    return '\n'.join(lines)
