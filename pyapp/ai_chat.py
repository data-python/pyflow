#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''
FilePath: pyapp/ai_chat.py
Description: DeepSeek 后端代理

API key 只留在 Python 进程/设置页写入的本地加密配置里，前端通过 pywebview
的 aiChat() 调用，不接触 key。请求使用非流式 chat/completions，超时和输入长度
都设硬上限。

能力调用（function calling）：
- 工具声明来自 capabilities.tool_declarations()，本模块不做能力实现；
- 模型发起的调用原样回给前端（toolCalls），由桌面端弹窗收集/确认后执行，
  再把结果以 role=tool 的消息带回来，本模块只负责转发，不执行任何能力。
'''

import json
import time

import requests

from core import capabilities
import p16_ai_settings as ai_settings

DEFAULT_BASE = ai_settings.DEFAULT_BASE
DEFAULT_MODEL = ai_settings.DEFAULT_MODEL
MAX_MESSAGES = 40
MAX_CONTENT_CHARS = 4000
MAX_TOTAL_CHARS = 32000
MAX_TOOL_CALLS = 4
MAX_TOKENS = 2048
TIMEOUT_SECONDS = 90

SYSTEM_PROMPT = (
    '你是 PyFlow 桌面端助手。回答要简洁、直接、客观；'
    '不确定的事情直接说不知道，不要编造事实、链接或执行结果。'
    '不要声称已经执行过用户没有实际执行的操作。\n\n'
    '桌面端负责执行，你不能声称自己已经执行。遇到命中能力的需求就直接发调用，'
    '填参数、选连接、点确认这些步骤都由界面接着做，不要先在对话里问“要不要执行”。\n\n'
    '调用工具的规矩：\n'
    '1. 参数不齐就先问用户，不要编造参数值或占位符。\n'
    '2. 只要命中能力就直接发调用，不要只用文字描述你打算怎么做。\n'
    '   查询语句（SELECT / SHOW / DESC / EXPLAIN）不需要二次确认，直接调执行工具；'
    '只有增删改这类写语句才由界面弹「确认执行」，也不要你在对话里再口头问一遍。\n'
    '3. 工具返回 declined=true 表示用户取消，按用户意愿停止，不要重试。\n'
    '4. 工具返回 ok=false 时如实说明错误，不要假装成功。\n'
    '5. 只使用下面清单里列出的工具；清单里没有的能力就用文字说明做不到，不要臆造工具名。\n\n'
    '当前可用能力：\n'
    + capabilities.describe_for_model()
)


class ChatError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code
        self.message = message


def config():
    '''当前生效的代理配置（内部用，含明文 key）；前端只能拿 status()。'''
    return ai_settings.effective_config()


def status():
    return ai_settings.status()


def save_settings(payload):
    return ai_settings.save(payload)


def clear_settings():
    return ai_settings.clear()


def _tool_calls(raw):
    '''校验并收口模型返回的 tool_calls；不合法整条丢弃，避免把脏数据传给前端。'''
    if not isinstance(raw, list):
        return []
    cleaned = []
    seen_ids = set()
    for item in raw[:MAX_TOOL_CALLS]:
        if not isinstance(item, dict):
            continue
        call_id = str(item.get('id') or '').strip()
        function = item.get('function')
        if not call_id or not isinstance(function, dict):
            continue
        # 同一 id 出现两次会让后续 history 非法（tool 响应只能回填一次），这里直接丢弃后一条。
        if call_id in seen_ids:
            continue
        seen_ids.add(call_id)
        name = str(function.get('name') or '').strip()
        if not name:
            continue
        arguments = function.get('arguments')
        if not isinstance(arguments, str):
            arguments = json.dumps(arguments or {}, ensure_ascii=False)
        cleaned.append({
            'id': call_id,
            'type': 'function',
            'function': {'name': name, 'arguments': arguments},
        })
    return cleaned


def _clean_tool_calls(raw):
    '''前端回传的 assistant.tool_calls 同样要收口，形状与模型返回一致。'''
    return _tool_calls(raw)


def _validate_messages(payload):
    if not isinstance(payload, dict):
        raise ChatError('INVALID_INPUT', '请求体必须是对象')
    messages = payload.get('messages')
    if not isinstance(messages, list) or not messages:
        raise ChatError('INVALID_INPUT', 'messages 必须是非空数组')
    if len(messages) > MAX_MESSAGES:
        raise ChatError('INVALID_INPUT', f'消息最多 {MAX_MESSAGES} 条')

    cleaned = []
    total_chars = 0
    # 工具调用与 tool 响应必须成对：assistant 声明了哪些 id，就必须在下一轮之前逐个回填。
    # 缺一个 DeepSeek 会整请求 400，这里提前给出能看懂的 INVALID_INPUT。
    pending = []
    used_ids = set()
    for index, message in enumerate(messages):
        if not isinstance(message, dict):
            raise ChatError('INVALID_INPUT', f'第 {index + 1} 条消息格式不对')
        role = message.get('role')
        content = message.get('content')
        label = f'第 {index + 1} 条消息'

        if role == 'tool':
            tool_call_id = str(message.get('tool_call_id') or '').strip()
            if not tool_call_id:
                raise ChatError('INVALID_INPUT', f'{label}缺少 tool_call_id')
            if tool_call_id not in pending:
                raise ChatError('INVALID_INPUT', f'{label}的 tool_call_id 没有对应的工具调用：{tool_call_id}')
            pending.remove(tool_call_id)
            if not isinstance(content, str):
                raise ChatError('INVALID_INPUT', f'{label}的 content 必须是字符串')
            if len(content) > MAX_CONTENT_CHARS:
                raise ChatError('INVALID_INPUT', f'{label}超过 {MAX_CONTENT_CHARS} 字')
            total_chars += len(content)
            cleaned.append({'role': 'tool', 'tool_call_id': tool_call_id, 'content': content})
            continue

        if role not in ('user', 'assistant'):
            raise ChatError('INVALID_INPUT', f'{label}的 role 不支持')

        if pending:
            raise ChatError('INVALID_INPUT', f'{label}之前还有未回填的工具调用：{", ".join(pending)}')

        calls = _clean_tool_calls(message.get('tool_calls'))
        if not isinstance(content, str):
            if calls and content is None:
                content = ''
            else:
                raise ChatError('INVALID_INPUT', f'{label}的 content 必须是字符串')
        if not content.strip() and not calls:
            raise ChatError('INVALID_INPUT', f'{label}内容为空')
        if len(content) > MAX_CONTENT_CHARS:
            raise ChatError('INVALID_INPUT', f'{label}超过 {MAX_CONTENT_CHARS} 字')
        total_chars += len(content)
        # 工具参数也占请求体积：历史里的 SQL 模板往往比回复本身长，不数进来会偷偷超预算。
        for call in calls:
            total_chars += len(call['function']['arguments'])
        if total_chars > MAX_TOTAL_CHARS:
            raise ChatError('INVALID_INPUT', '对话内容过长，请缩短后重试')

        item = {'role': role, 'content': content}
        if calls:
            for call in calls:
                if call['id'] in used_ids:
                    raise ChatError('INVALID_INPUT', f'{label}的 tool_call_id 重复：{call["id"]}')
                used_ids.add(call['id'])
                pending.append(call['id'])
            item['tool_calls'] = calls
        cleaned.append(item)

    if pending:
        raise ChatError('INVALID_INPUT', f'最后一条消息之后还有未回填的工具调用：{", ".join(pending)}')
    return cleaned


def _error_message(response):
    try:
        body = response.json()
    except ValueError:
        body = None
    if isinstance(body, dict):
        err = body.get('error')
        if isinstance(err, dict) and err.get('message'):
            return str(err['message'])[:300]
        if body.get('message'):
            return str(body['message'])[:300]
    text = (response.text or '').strip()
    return text[:300] if text else f'HTTP {response.status_code}'


def chat(payload):
    cfg = config()
    if not cfg['configured']:
        return {
            'ok': False,
            'error': {
                'code': 'CONFIG_ERROR' if cfg.get('error') else 'NO_KEY',
                'message': cfg.get('error') or '尚未配置 DeepSeek API key，请在“应用设置”中填写',
            },
        }

    try:
        messages = _validate_messages(payload)
    except ChatError as error:
        return {'ok': False, 'error': {'code': error.code, 'message': error.message}}

    # 契约坏了就别往模型送：畸形 schema 会静默拖低模型表现，比直接报错更难查。
    problems = capabilities.validate()
    if problems:
        return {
            'ok': False,
            'error': {
                'code': 'CONTRACT_INVALID',
                'message': '能力契约不合规：' + '；'.join(problems[:3]),
            },
        }

    tools = capabilities.tool_declarations()
    body = {
        'model': cfg['model'],
        'messages': [{'role': 'system', 'content': SYSTEM_PROMPT}, *messages],
        'temperature': 0.3,
        'max_tokens': MAX_TOKENS,
        'stream': False,
    }
    if tools:
        body['tools'] = tools
        body['tool_choice'] = 'auto'
    endpoint = cfg['base'] + '/chat/completions'
    started = time.monotonic()

    try:
        response = requests.post(
            endpoint,
            headers={
                'Authorization': f"Bearer {cfg['key']}",
                'Content-Type': 'application/json',
                'Accept': 'application/json',
                'User-Agent': 'pyflow-ai-proxy/1.0',
            },
            json=body,
            timeout=(10, TIMEOUT_SECONDS),
        )
    except requests.Timeout:
        return {
            'ok': False,
            'error': {'code': 'TIMEOUT', 'message': f'DeepSeek 请求超过 {TIMEOUT_SECONDS} 秒'},
        }
    except requests.RequestException as error:
        return {
            'ok': False,
            'error': {'code': 'NETWORK', 'message': f'请求 DeepSeek 失败：{type(error).__name__}'},
        }

    if response.status_code < 200 or response.status_code >= 300:
        return {
            'ok': False,
            'error': {
                'code': f'HTTP_{response.status_code}',
                'message': _error_message(response),
            },
        }

    try:
        data = response.json()
    except ValueError:
        return {'ok': False, 'error': {'code': 'BAD_RESPONSE', 'message': 'DeepSeek 返回的不是 JSON'}}

    choices = data.get('choices') if isinstance(data, dict) else None
    if not isinstance(choices, list) or not choices:
        return {'ok': False, 'error': {'code': 'BAD_RESPONSE', 'message': 'DeepSeek 返回缺少 choices'}}

    message = choices[0].get('message') if isinstance(choices[0], dict) else None
    content = message.get('content') if isinstance(message, dict) else None
    tool_calls = _tool_calls(message.get('tool_calls')) if isinstance(message, dict) else []
    if not isinstance(content, str):
        content = ''
    if not content.strip() and not tool_calls:
        return {'ok': False, 'error': {'code': 'BAD_RESPONSE', 'message': 'DeepSeek 返回了空回复'}}

    return {
        'ok': True,
        'content': content,
        'toolCalls': tool_calls,
        'model': data.get('model') or cfg['model'],
        'usage': data.get('usage') if isinstance(data.get('usage'), dict) else None,
        'durationMs': round((time.monotonic() - started) * 1000),
    }
