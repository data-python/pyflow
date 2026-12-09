#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''
FilePath: pyapp/ai_chat.py
Description: DeepSeek 后端代理

API key 只留在 Python 进程的环境变量里，前端通过 pywebview 的 aiChat()
调用，不接触 key。请求使用非流式 chat/completions，超时和输入长度都设硬上限。
'''

import os
import time

import requests

DEFAULT_BASE = 'https://api.deepseek.com'
DEFAULT_MODEL = 'deepseek-chat'
MAX_MESSAGES = 20
MAX_CONTENT_CHARS = 4000
MAX_TOTAL_CHARS = 16000
MAX_TOKENS = 2048
TIMEOUT_SECONDS = 60

SYSTEM_PROMPT = (
    '你是 PyFlow 桌面端助手。回答要简洁、直接、客观；'
    '不确定的事情直接说不知道，不要编造事实、链接或执行结果。'
    '不要声称已经执行过用户没有实际执行的操作。'
)


class ChatError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code
        self.message = message


def _env(name, *aliases):
    for key in (name, *aliases):
        value = os.environ.get(key)
        if value:
            return value.strip()
    return ''


def config():
    '''当前生效的代理配置；只返回非敏感字段，永远不返回 key。'''
    key = _env('PYFLOW_DEEPSEEK_KEY', 'DEEPSEEK_API_KEY')
    base = _env('PYFLOW_DEEPSEEK_BASE', 'DEEPSEEK_BASE_URL') or DEFAULT_BASE
    model = _env('PYFLOW_DEEPSEEK_MODEL', 'DEEPSEEK_MODEL') or DEFAULT_MODEL
    return {
        'key': key,
        'base': base.rstrip('/'),
        'model': model,
        'configured': bool(key),
    }


def status():
    cfg = config()
    return {
        'ok': True,
        'configured': cfg['configured'],
        'baseUrl': cfg['base'],
        'model': cfg['model'],
    }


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
    for index, message in enumerate(messages):
        if not isinstance(message, dict):
            raise ChatError('INVALID_INPUT', f'第 {index + 1} 条消息格式不对')
        role = message.get('role')
        content = message.get('content')
        if role not in ('user', 'assistant'):
            raise ChatError('INVALID_INPUT', f'第 {index + 1} 条消息的 role 不支持')
        if not isinstance(content, str) or not content.strip():
            raise ChatError('INVALID_INPUT', f'第 {index + 1} 条消息内容为空')
        if len(content) > MAX_CONTENT_CHARS:
            raise ChatError('INVALID_INPUT', f'第 {index + 1} 条消息超过 {MAX_CONTENT_CHARS} 字')
        total_chars += len(content)
        if total_chars > MAX_TOTAL_CHARS:
            raise ChatError('INVALID_INPUT', '对话内容过长，请缩短后重试')
        cleaned.append({'role': role, 'content': content})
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
                'code': 'NO_KEY',
                'message': '后端未配置 DeepSeek key，请设置环境变量 DEEPSEEK_API_KEY',
            },
        }

    try:
        messages = _validate_messages(payload)
    except ChatError as error:
        return {'ok': False, 'error': {'code': error.code, 'message': error.message}}

    body = {
        'model': cfg['model'],
        'messages': [{'role': 'system', 'content': SYSTEM_PROMPT}, *messages],
        'temperature': 0.3,
        'max_tokens': MAX_TOKENS,
        'stream': False,
    }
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
    if not isinstance(content, str) or not content.strip():
        return {'ok': False, 'error': {'code': 'BAD_RESPONSE', 'message': 'DeepSeek 返回了空回复'}}

    return {
        'ok': True,
        'content': content,
        'model': data.get('model') or cfg['model'],
        'usage': data.get('usage') if isinstance(data.get('usage'), dict) else None,
        'durationMs': round((time.monotonic() - started) * 1000),
    }
