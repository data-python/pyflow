#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''
FilePath: pyapp/samples/p33_http_debug.py
Description: 本地 HTTP 接口调试（场景私有，_todo/20261207-hp.md）

口径（都是硬规则，不猜也不兜底）：
- 只发 http/https；method 白名单；URL ≤ 2048 字符，header ≤ 100 条 / 合计 32 KiB，body ≤ 1 MiB；
- HTTPS 默认验证证书，只有用户对本次请求显式关掉才 verify=False，结果里带 note 说明；
- 响应走 stream，按解压后的实际读取字节算，到 5 MiB 立刻停并关响应，不先拿 content 再截；
- 不调 raise_for_status：401/500 是正常结果，照样把状态码、头、内容给前端；
- 默认不跟随重定向；用户打开时最多跟 5 跳，并把跳转链回给页面看；
- 取消是协作的：在网络块之间检查，取消后关 Session 与响应；正在阻塞的读取以读超时为边界。
'''

import base64
import threading
import time
import uuid

MAX_URL_CHARS = 2048
MAX_HEADERS = 100
MAX_HEADER_BYTES = 32 * 1024
MAX_BODY_BYTES = 1024 * 1024
MAX_RESPONSE_BYTES = 5 * 1024 * 1024
MAX_BINARY_BYTES = 256 * 1024
MAX_REDIRECTS = 5
CONNECT_TIMEOUT = 5
READ_TIMEOUT = 15
DEADLINE_SECONDS = 60
KEEP_JOBS = 20
METHODS = ('GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS')
TEXT_TYPES = ('application/json', 'application/xml', 'application/javascript',
              'application/x-www-form-urlencoded', 'application/problem+json')
TEXT_SUFFIXES = ('+json', '+xml')

_lock = threading.Lock()
_jobs = {}


class HttpError(Exception):
    '''带 kind 的业务错误：前端按 kind 给可读提示'''

    def __init__(self, kind, message):
        super().__init__(message)
        self.kind = kind
        self.message = message

    def as_dict(self):
        return {'kind': self.kind, 'message': self.message}


# ---------------------------------------------------------------- 入参校验

def _header_items(payload):
    '''接受 [{'name','value'}] 或 {'Name': 'Value'}，返回有序二元组列表'''
    raw = payload.get('headers')
    items = []
    if not raw:
        return items
    if isinstance(raw, dict):
        pairs = raw.items()
    else:
        collected = []
        for entry in raw:
            if not isinstance(entry, dict):
                raise HttpError('headers', 'header 每一项都要是 {name, value}')
            collected.append((entry.get('name'), entry.get('value')))
        pairs = collected
    for name, value in pairs:
        if not name or not str(name).strip():
            continue
        items.append((str(name).strip(), '' if value is None else str(value)))
    return items


def clean_request(payload):
    url = (payload.get('url') or '').strip()
    if not url:
        raise HttpError('url', '没有填 URL')
    if len(url) > MAX_URL_CHARS:
        raise HttpError('url', f'URL 超过 {MAX_URL_CHARS} 字符')
    if not (url.startswith('http://') or url.startswith('https://')):
        raise HttpError('url', '只支持 http:// 与 https://')

    method = (payload.get('method') or 'GET').strip().upper()
    if method not in METHODS:
        raise HttpError('method', f'不支持的方法：{method}')

    headers = _header_items(payload)
    if len(headers) > MAX_HEADERS:
        raise HttpError('headers', f'header 最多 {MAX_HEADERS} 条')
    total = sum(len(name) + len(value) for name, value in headers)
    if total > MAX_HEADER_BYTES:
        raise HttpError('headers', f'header 合计 {total} 字节，超过 {MAX_HEADER_BYTES // 1024} KiB')

    body = payload.get('body') or ''
    if isinstance(body, bytes):
        body_bytes = body
    else:
        body_bytes = str(body).encode('utf-8')
    if len(body_bytes) > MAX_BODY_BYTES:
        raise HttpError('body', f'body {len(body_bytes)} 字节，超过 1 MiB')

    timeout = payload.get('timeout')
    if timeout is None:
        read_timeout = READ_TIMEOUT
    else:
        if not isinstance(timeout, (int, float)) or not 1 <= timeout <= 120:
            raise HttpError('timeout', '超时只能填 1～120 秒')
        read_timeout = float(timeout)

    return {
        'url': url,
        'method': method,
        'headers': headers,
        'body': body_bytes if method not in ('GET', 'HEAD') else None,
        'verify': bool(payload.get('verify', True)),
        'follow': bool(payload.get('follow')),
        'readTimeout': read_timeout,
    }


def _is_text(content_type, body_bytes):
    if not content_type:
        return _looks_text(body_bytes)
    base = content_type.split(';')[0].strip().lower()
    if base.startswith('text/'):
        return True
    if base in TEXT_TYPES or base.endswith(TEXT_SUFFIXES):
        return True
    return False


def _looks_text(body_bytes):
    sample = body_bytes[:1024]
    if not sample:
        return True
    if b'\x00' in sample:
        return False
    try:
        sample.decode('utf-8')
        return True
    except UnicodeDecodeError:
        return False


def _charset(content_type):
    for part in (content_type or '').split(';'):
        piece = part.strip()
        if piece.lower().startswith('charset='):
            return piece.split('=', 1)[1].strip('"\' ') or 'utf-8'
    return 'utf-8'


# ---------------------------------------------------------------- 执行

def _run_job(req, job):
    started = time.monotonic()
    session = None
    response = None
    try:
        import requests

        session = requests.Session()
        with _lock:
            job['session'] = session

        kwargs = {
            'method': req['method'],
            'url': req['url'],
            # requests 只吃 dict 形态；重复同名 header 以最后一条为准（页面按行编辑）
            'headers': dict(req['headers']),
            'verify': req['verify'],
            'allow_redirects': False,
            'stream': True,
            'timeout': (CONNECT_TIMEOUT, req['readTimeout']),
        }
        if req['body'] is not None:
            kwargs['data'] = req['body']

        response = session.request(**kwargs)
        chain = []
        if req['follow']:
            while response.is_redirect:
                location = response.headers.get('Location', '')
                chain.append({'status': response.status_code, 'location': location})
                if len(chain) > MAX_REDIRECTS:
                    raise HttpError('redirect', f'重定向超过 {MAX_REDIRECTS} 跳，已停止')
                with _lock:
                    if job['cancel']:
                        raise HttpError('cancel', '用户取消')
                response.close()
                response = session.get(response.url if not location else
                                       requests.compat.urljoin(response.url, location),
                                       stream=True, verify=req['verify'],
                                       timeout=(CONNECT_TIMEOUT, req['readTimeout']))
        with _lock:
            job['response'] = response
            job['status'] = response.status_code
            job['headers'] = [[name, value] for name, value in response.headers.items()]
            job['redirects'] = chain

        content_type = response.headers.get('Content-Type', '')
        buffer = bytearray()
        truncated = False
        deadline = started + DEADLINE_SECONDS
        for chunk in response.iter_content(chunk_size=64 * 1024):
            if not chunk:
                continue
            with _lock:
                if job['cancel']:
                    raise HttpError('cancel', '用户取消')
            if time.monotonic() > deadline:
                truncated = True
                break
            room = MAX_RESPONSE_BYTES - len(buffer)
            if len(chunk) >= room:
                buffer.extend(chunk[:room])
                truncated = True
                break
            buffer.extend(chunk)
            with _lock:
                job['readBytes'] = len(buffer)

        raw = bytes(buffer)
        text_mode = _is_text(content_type, raw)
        if text_mode:
            encoding = _charset(content_type)
            try:
                body_text = raw.decode(encoding, errors='replace')
            except LookupError:
                body_text = raw.decode('utf-8', errors='replace')
            binary = ''
        else:
            body_text = ''
            binary = base64.b64encode(raw[:MAX_BINARY_BYTES]).decode('ascii')

        with _lock:
            job['contentType'] = content_type
            job['bytes'] = len(raw)
            job['truncated'] = truncated
            job['text'] = body_text
            job['base64'] = binary
            job['elapsedMs'] = int((time.monotonic() - started) * 1000)
            job['note'] = '' if req['verify'] else '本次请求已关闭证书验证（仅此一次）'
            job['state'] = 'done'
    except HttpError as ex:
        with _lock:
            job['state'] = 'canceled' if ex.kind == 'cancel' else 'failed'
            job['error'] = {} if ex.kind == 'cancel' else ex.as_dict()
    except Exception as ex:
        with _lock:
            # 取消后关响应会让读取抛 ChunkedEncodingError 之类，这是预期的收尾，不算失败
            if job['cancel']:
                job['state'] = 'canceled'
            else:
                job['state'] = 'failed'
                job['error'] = _classify(ex)
            job['elapsedMs'] = int((time.monotonic() - started) * 1000)
    finally:
        for target in (response, session):
            try:
                if target is not None:
                    target.close()
            except Exception:
                pass
        with _lock:
            job['session'] = None
            job['response'] = None


def _classify(ex):
    name = type(ex).__name__
    text = f'{name}: {ex}'
    lowered = text.lower()
    try:
        import requests
        tls_errors = (requests.exceptions.SSLError,)
        timeout_errors = (requests.exceptions.Timeout,)
        connect_errors = (requests.exceptions.ConnectionError,)
        invalid = (requests.exceptions.InvalidURL, requests.exceptions.MissingSchema)
    except Exception:
        tls_errors = timeout_errors = connect_errors = invalid = ()

    if tls_errors and isinstance(ex, tls_errors):
        return {'kind': 'tls', 'message': f'证书验证失败（可对本次请求关闭验证）：{ex}'}
    if timeout_errors and isinstance(ex, timeout_errors):
        return {'kind': 'timeout', 'message': f'请求超时：{ex}'}
    if invalid and isinstance(ex, invalid):
        return {'kind': 'url', 'message': f'URL 不合法：{ex}'}
    if connect_errors and isinstance(ex, connect_errors):
        return {'kind': 'network', 'message': f'连不上：{ex}'}
    if 'timed out' in lowered:
        return {'kind': 'timeout', 'message': text}
    return {'kind': 'internal', 'message': text}


# ---------------------------------------------------------------- 对外动作

def start(payload):
    payload = payload or {}
    req = clean_request(payload)
    job_id = uuid.uuid4().hex[:12]
    job = {
        'id': job_id, 'state': 'running', 'url': req['url'], 'method': req['method'],
        'status': 0, 'headers': [], 'contentType': '', 'text': '', 'base64': '',
        'bytes': 0, 'readBytes': 0, 'truncated': False, 'elapsedMs': 0, 'redirects': [],
        'error': {}, 'note': '', 'cancel': False, 'session': None, 'response': None,
    }
    with _lock:
        _jobs[job_id] = job
        while len(_jobs) > KEEP_JOBS:
            _jobs.pop(next(iter(_jobs)))
    threading.Thread(target=_run_job, args=(req, job), name=f'http-debug-{job_id}', daemon=True).start()
    return {'ok': True, 'jobId': job_id}


def state(job_id):
    with _lock:
        job = _jobs.get(job_id)
        if not job:
            raise HttpError('job', '任务不存在或已过期')
        snapshot = {key: job[key] for key in ('id', 'state', 'method', 'url', 'status', 'headers',
                                              'contentType', 'text', 'base64', 'bytes',
                                              'truncated', 'elapsedMs', 'redirects', 'error', 'note')}
    snapshot['ok'] = True
    return snapshot


def cancel(job_id):
    with _lock:
        job = _jobs.get(job_id)
        if not job:
            raise HttpError('job', '任务不存在或已过期')
        job['cancel'] = True
        response = job['response']
    # 关闭响应能让阻塞中的读取尽快退出；没有就等下一次块间检查
    try:
        if response is not None:
            response.close()
    except Exception:
        pass
    return {'ok': True, 'state': job['state'], 'note': '已请求取消，正在关闭连接'}


def dispatch(action, payload=None):
    payload = payload or {}
    handlers = {
        'start': start,
        'state': lambda p: state(p.get('jobId')),
        'cancel': lambda p: cancel(p.get('jobId')),
    }
    handler = handlers.get(action)
    if not handler:
        return {'ok': False, 'error': {'kind': 'action', 'message': f'不支持的动作：{action}'}}
    try:
        return handler(payload)
    except HttpError as ex:
        return {'ok': False, 'error': ex.as_dict()}
    except Exception as ex:
        return {'ok': False, 'error': {'kind': 'internal', 'message': f'{type(ex).__name__}: {ex}'}}
