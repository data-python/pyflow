#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''
FilePath: pyapp/p30_mcp.py
Description: PyFlow 能力 MCP 服务（stdio）。

工具名、标题、描述、参数 schema 全部来自 capabilities.py，本文件不手写第二份。
能直接 import 后端引擎的一律直连：执行走 p33_mysql_exec，改名走 p17_rename。
只有「MyBatis / BeetlSQL 动态 SQL 解析」不在 Python 侧——那份引擎是前端的
src/pages/sqlDynamic.js，浏览器里实时渲染要用，所以通过子进程桥复用同一份，
不在 Python 里再写一套。

stdout 只走 JSON-RPC，日志一律走 stderr。
'''

import asyncio
import atexit
import hashlib
import json
import os
import secrets
import shutil
import subprocess
import sys
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from core import capabilities
from core import flow as flow_contract
from core.registry import Missing

# 这三个是示例能力的引擎。samples/ 整包删掉后 MCP 还得能起 —— 那正是
# "壳是底座、示例可删"的验收条件。缺了就用 Missing 顶替，工具清单里把
# 依赖它们的几个剔掉，剩下的照常工作。
try:
    from samples import p33_mysql_exec as mysqlexec
    from samples import p17_rename as rename_engine
    from samples import p17_excel_merge as excel_merge

    SAMPLES = True
except ImportError:
    mysqlexec = Missing('samples.p33_mysql_exec')
    rename_engine = Missing('samples.p17_rename')
    excel_merge = Missing('samples.p17_excel_merge')
    SAMPLES = False

# 依赖 samples 的工具。samples 不在时这些既不该出现在清单里（模型看到就会调），
# 也不该在 dispatch 里被当成可用。
SAMPLE_ACTIONS = frozenset({
    'sqlfill_profiles',
    'sqlfill_exec_confirm',
    'rename_plan',
    'excelmerge_preview',
    'excelmerge_merge_confirm',
})
from utils.p17_pdf_outline_utils import read_pdf_outlines

try:
    from mcp.server import Server
    from mcp.server.stdio import stdio_server
    from mcp.types import (
        CallToolResult,
        ListResourcesResult,
        ListToolsResult,
        ReadResourceResult,
        Resource,
        TextContent,
        TextResourceContents,
        Tool,
        ToolAnnotations,
    )
except ImportError:  # pragma: no cover - 只在没装依赖时走到
    raise SystemExit('缺少 mcp 包：pip install mcp')

MAX_PAYLOAD_CHARS = 1024 * 1024
RESOURCE_URI = 'pyflow://capabilities'
RESOURCE_NAME = 'PyFlow 能力契约'
DEFAULT_TTL_MS = 5 * 60 * 1000
DEFAULT_MAX_PENDING = 20
MAX_SAMPLE_ROWS = 10
MAX_OUTLINE_LINES = 200
MAX_HANDWRITE_TEXT = 300
HANDWRITE_FONT_EXT = ('.ttf', '.otf', '.ttc')
SUMMARY_CHARS = 2600
MAX_CONFIRM_BODY = 64 * 1024
# samples 缺失时 mysqlexec 是 Missing 替身，它的任何属性都是同一个占位函数，
# 直接 int() 会炸；而且这里兜底的默认值是所有工具共用的长度上限，
# 取到 0 会让每次调用都判成 PAYLOAD_TOO_LARGE。所以只认真的数值/字符串。
_MAX_SQL_RAW = getattr(mysqlexec, 'MAX_SQL_CHARS', 200000)
MAX_SQL_CHARS = int(_MAX_SQL_RAW) if isinstance(_MAX_SQL_RAW, (int, str)) else 200000

# 契约里的确认页描述是「本地确认页」，端口随机、只绑回环
CONFIRM_HOST = '127.0.0.1'


# ---------------------------------------------------------------- 小工具


def escape_html(value):
    text = '' if value is None else str(value)
    return (text.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')
                .replace('"', '&quot;').replace("'", '&#39;'))


def target_label(connection):
    conn = connection or {}
    database = f"/{conn.get('database')}" if conn.get('database') else ''
    return f"{conn.get('user') or ''}@{conn.get('host') or ''}:{conn.get('port') or 3306}{database}"


def log(message):
    print(f'[pyflow-mcp] {message}', file=sys.stderr, flush=True)


# ---------------------------------------------------------------- 确认单


def _fingerprint(sql_text, target):
    '''确认单绑定语句与目标，换个库或改一个字都不能复用。'''
    raw = f'{str(sql_text).strip()}\n{json.dumps(target or {}, sort_keys=True, ensure_ascii=False)}'
    return hashlib.sha256(raw.encode('utf-8')).hexdigest()


class ConfirmStore:
    '''只在内存里，不落盘；一次批准只能消费一次。'''

    def __init__(self, ttl_ms=DEFAULT_TTL_MS, max_pending=DEFAULT_MAX_PENDING):
        self.ttl_ms = ttl_ms
        self.max_pending = max_pending
        self._items = {}
        self._lock = threading.Lock()

    def _now(self):
        return int(time.time() * 1000)

    def _sweep(self):
        stamp = self._now()
        for cid, record in list(self._items.items()):
            if record['status'] == 'pending' and stamp > record['expiresAt']:
                record['status'] = 'expired'
            if record['status'] != 'pending' and stamp > record['expiresAt'] + self.ttl_ms:
                self._items.pop(cid, None)

    def _pending_count(self):
        return sum(1 for record in self._items.values() if record['status'] == 'pending')

    def create(self, **fields):
        with self._lock:
            self._sweep()
            if self._pending_count() >= self.max_pending:
                return {'ok': False, 'reason': 'too_many'}
            now = self._now()
            record = {
                'id': str(uuid.uuid4()),
                'token': secrets.token_urlsafe(24),
                'sql': fields.get('sql') or '',
                'target': fields.get('target') or {},
                'connection': fields.get('connection') or {},
                'profileRef': fields.get('profileRef') or '',
                'kind': fields.get('kind') or 'read',
                'keyword': fields.get('keyword') or '',
                'purpose': fields.get('purpose') or '',
                'profileLabel': fields.get('profileLabel') or '',
                'probe': fields.get('probe'),
                'title': fields.get('title') or '',
                'lines': fields.get('lines') or [],
                'status': 'pending',
                'createdAt': now,
                'expiresAt': now + self.ttl_ms,
                'decidedAt': None,
                'usedAt': None,
            }
            self._items[record['id']] = record
            return {'ok': True, 'record': record}

    def inspect(self, confirm_id, token=None):
        with self._lock:
            self._sweep()
            record = self._items.get(confirm_id)
            if record is None:
                return {'ok': False, 'reason': 'not_found'}
            if token is not None and not secrets.compare_digest(str(token), str(record['token'])):
                return {'ok': False, 'reason': 'bad_token'}
            return {'ok': True, 'record': record}

    def decide(self, confirm_id, token, decision):
        viewed = self.inspect(confirm_id, token)
        if not viewed['ok']:
            return viewed
        record = viewed['record']
        if record['status'] != 'pending':
            return {'ok': False, 'reason': record['status']}
        with self._lock:
            record['status'] = 'approved' if decision == 'approve' else 'denied'
            record['decidedAt'] = self._now()
        return {'ok': True, 'record': record}

    def consume(self, confirm_id, sql_text, target):
        viewed = self.inspect(confirm_id)
        if not viewed['ok']:
            return viewed
        record = viewed['record']
        if record['status'] != 'approved':
            return {'ok': False, 'reason': record['status']}
        if _fingerprint(sql_text, target) != _fingerprint(record['sql'], record['target']):
            with self._lock:
                record['status'] = 'mismatch'
            return {'ok': False, 'reason': 'mismatch'}
        with self._lock:
            record['status'] = 'used'
            record['usedAt'] = self._now()
        return {'ok': True, 'record': record}


# ---------------------------------------------------------------- 确认页


_PAGE_SHELL = '''<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'self'">
<title>__TITLE__ · PyFlow</title>
<style>
:root { color-scheme: light dark; --bg:#f5f6f8; --card:#ffffff; --text:#1f2329; --muted:#646a73; --line:#e5e6eb; --brand:#2563eb; --danger:#d1242f; --ok:#1a7f37; }
@media (prefers-color-scheme: dark) { :root { --bg:#141414; --card:#1f1f1f; --text:#e8e8e8; --muted:#a0a0a0; --line:#333; --brand:#60a5fa; --danger:#ff7b72; --ok:#3fb950; } }
* { box-sizing: border-box; }
body { margin:0; padding:24px; background:var(--bg); color:var(--text); font:15px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif; }
main { max-width:760px; margin:0 auto; background:var(--card); border:1px solid var(--line); border-radius:14px; padding:28px; }
.brand { display:flex; justify-content:space-between; align-items:center; gap:12px; margin-bottom:18px; }
.brand b { font-size:14px; letter-spacing:.08em; color:var(--muted); font-weight:600; }
.badge { display:inline-block; padding:3px 10px; border-radius:999px; font-size:13px; font-weight:600; }
.badge.read { background:rgba(37,99,235,.12); color:var(--brand); }
.badge.write { background:rgba(209,36,47,.12); color:var(--danger); }
h1 { font-size:22px; margin:0 0 6px; }
.sub { color:var(--muted); margin:0 0 20px; }
dl { display:grid; grid-template-columns:96px 1fr; gap:8px 12px; margin:0 0 18px; font-size:14px; }
dt { color:var(--muted); }
dd { margin:0; word-break:break-all; }
h2 { font-size:14px; margin:0 0 8px; color:var(--muted); font-weight:600; }
pre { margin:0 0 18px; padding:14px; background:var(--bg); border:1px solid var(--line); border-radius:10px; overflow:auto; font:13px/1.55 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; white-space:pre-wrap; word-break:break-word; max-height:340px; }
.warn { padding:12px 14px; border-radius:10px; background:rgba(209,36,47,.09); color:var(--danger); font-size:14px; margin-bottom:18px; }
.actions { display:flex; gap:12px; flex-wrap:wrap; margin-top:8px; }
button { appearance:none; border:1px solid transparent; border-radius:10px; padding:10px 20px; font-size:15px; font-weight:600; cursor:pointer; }
button.primary { background:var(--brand); color:#fff; }
button.ghost { background:transparent; color:var(--muted); border-color:var(--line); }
button.deny { background:transparent; color:var(--danger); border-color:var(--danger); }
.foot { margin-top:20px; color:var(--muted); font-size:12px; }
.state { padding:14px 16px; border-radius:10px; font-size:14px; margin:16px 0; }
.state.ok { background:rgba(26,127,55,.1); color:var(--ok); }
.state.bad { background:rgba(209,36,47,.1); color:var(--danger); }
code { font:13px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; }
</style>
</head>
<body><main>__BODY__</main></body>
</html>'''

_STATUS_TEXT = {
    'approved': ('已批准', '请回到对话，带确认单 ID 继续调用；执行完成后本链接自动作废。'),
    'denied': ('已拒绝', '这条 SQL 不会执行。'),
    'used': ('已执行', '这张确认单已经用过了，不能再次执行。'),
    'mismatch': ('已作废', 'SQL 或连接与确认单不一致，这张确认单已作废。'),
    'expired': ('已过期', '确认单超过有效期，请重新发起。'),
    'not_found': ('链接无效', '确认单不存在，可能已被清理，请重新发起。'),
    'bad_token': ('链接无效', '确认令牌不匹配。'),
}


def _layout(title, body):
    shell = _PAGE_SHELL.replace('__TITLE__', escape_html(title))
    return shell.replace('__BODY__', body)


def _kind_label(kind):
    return '写操作' if kind == 'write' else '查询'


def _render_generic_confirm_page(record):
    '''非 SQL 的写操作（如 Excel 汇总）：只列摘要行，不展示语句。'''
    expires = time.strftime('%Y-%m-%d %H:%M:%S', time.gmtime((record.get('expiresAt') or 0) / 1000))
    rows = ''.join(
        f'  <dt>{escape_html(str(item.get("label") or ""))}</dt><dd>{escape_html(str(item.get("value") or ""))}</dd>'
        for item in (record.get('lines') or [])
    )
    detail = record.get('sql') or ''
    shown = detail if len(detail) <= 4000 else f'{detail[:4000]}\n…（已截断，共 {len(detail)} 字符）'
    body = f'''
<div class="brand"><b>PYFLOW · MCP</b><span class="badge write">写操作</span></div>
<h1>{escape_html(record.get('title'))}</h1>
<p class="sub">MCP 客户端发起了这次写操作。请在看清目标后决定。</p>
<dl>
{rows}
  <dt>确认单</dt><dd><code>{escape_html(record.get('id'))}</code></dd>
</dl>
<h2>明细</h2>
<pre>{escape_html(shown)}</pre>
<div class="warn">批准后会立即写文件，无法在 PyFlow 里回滚。</div>
<form method="post" action="/c/{escape_html(record.get('id'))}">
  <input type="hidden" name="token" value="{escape_html(record.get('token'))}">
  <div class="actions">
    <button class="primary" type="submit" name="decision" value="approve">批准并执行</button>
    <button class="deny" type="submit" name="decision" value="deny">拒绝</button>
  </div>
</form>
<p class="foot">一次性链接，有效期至 {escape_html(expires)} UTC。</p>'''
    return _layout(str(record.get('title') or '确认写操作'), body)


def render_confirm_page(record):
    if record.get('title'):
        return _render_generic_confirm_page(record)
    sql_text = str(record.get('sql') or '')
    shown = sql_text
    if len(sql_text) > 8000:
        shown = f'{sql_text[:8000]}\n…（已截断，共 {len(sql_text)} 字符）'
    is_write = record.get('kind') == 'write'
    expires = time.strftime('%Y-%m-%d %H:%M:%S', time.gmtime((record.get('expiresAt') or 0) / 1000))
    probe = record.get('probe')
    rows = [
        f'  <dt>目标</dt><dd>{escape_html(target_label(record.get("connection")))}</dd>',
    ]
    if record.get('profileLabel'):
        rows.append(f'  <dt>来源</dt><dd>本机连接「{escape_html(record["profileLabel"])}」</dd>')
    if probe:
        rows.append(f'  <dt>探测</dt><dd class="warn">连不上（{escape_html(probe.get("code"))}）：{escape_html(probe.get("message"))}</dd>')
    rows.append(f'  <dt>用途</dt><dd>{escape_html(record.get("purpose") or "未填写")}</dd>')
    rows.append(f'  <dt>语句类型</dt><dd>{escape_html((record.get("keyword") or "").upper())} · {_kind_label(record.get("kind"))}</dd>')
    rows.append(f'  <dt>确认单</dt><dd><code>{escape_html(record.get("id"))}</code></dd>')
    warn = '<div class="warn">这是写操作：执行后会立即提交，无法在 PyFlow 里回滚。</div>' if is_write else ''
    button = '批准并执行' if is_write else '批准查询'
    body = f'''
<div class="brand"><b>PYFLOW · MCP</b><span class="badge {"write" if is_write else "read"}">{_kind_label(record.get("kind"))}</span></div>
<h1>确认执行 SQL</h1>
<p class="sub">MCP 客户端发起了这次执行。请在看清目标库和语句后决定。</p>
<dl>
{chr(10).join(rows)}
</dl>
<h2>SQL</h2>
<pre>{escape_html(shown)}</pre>
{warn}
<form method="post" action="/c/{escape_html(record.get("id"))}">
  <input type="hidden" name="token" value="{escape_html(record.get("token"))}">
  <div class="actions">
    <button class="primary" type="submit" name="decision" value="approve">{button}</button>
    <button class="deny" type="submit" name="decision" value="deny">拒绝</button>
  </div>
</form>
<p class="foot">一次性链接，有效期至 {escape_html(expires)} UTC。页面不会保存密码。</p>'''
    return _layout('确认执行 SQL', body)


def render_status_page(reason, extra=None):
    extra = extra or {}
    title, text = _STATUS_TEXT.get(reason) or _STATUS_TEXT['not_found']
    bad = reason in ('denied', 'expired', 'not_found', 'bad_token', 'mismatch')
    confirm_id = extra.get('confirmId')
    tail = f'<p class="sub">确认单 ID：<code>{escape_html(confirm_id)}</code></p>' if confirm_id else ''
    body = f'''
<div class="brand"><b>PYFLOW · MCP</b></div>
<h1>{escape_html(title)}</h1>
<div class="state {"bad" if bad else "ok"}">{escape_html(text)}</div>
{tail}
<p class="foot">可以直接关闭本页。</p>'''
    return _layout(title, body)


class _ConfirmHandler(BaseHTTPRequestHandler):
    store = None

    def log_message(self, fmt, *args):
        log('confirm: ' + (fmt % args))

    def _send(self, status, html_text):
        body = html_text.encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def _split(self):
        parts = [part for part in urlparse(self.path).path.split('/') if part]
        if len(parts) == 2 and parts[0] == 'c':
            return parts[1]
        return ''

    def do_GET(self):
        confirm_id = self._split()
        if not confirm_id:
            self._send(404, render_status_page('not_found'))
            return
        token = (parse_qs(urlparse(self.path).query).get('t') or [''])[0]
        found = self.store.inspect(confirm_id, token)
        if not found['ok']:
            status = 404 if found['reason'] in ('not_found', 'bad_token') else 410
            self._send(status, render_status_page(found['reason']))
            return
        record = found['record']
        if record['status'] != 'pending':
            self._send(200, render_status_page(record['status'], {'confirmId': confirm_id}))
            return
        self._send(200, render_confirm_page(record))

    def do_POST(self):
        confirm_id = self._split()
        if not confirm_id:
            self._send(404, render_status_page('not_found'))
            return
        try:
            length = int(self.headers.get('Content-Length') or 0)
        except ValueError:
            length = 0
        if length <= 0 or length > MAX_CONFIRM_BODY:
            self._send(400, render_status_page('not_found'))
            return
        raw = self.rfile.read(length).decode('utf-8', 'replace')
        form = parse_qs(raw)
        token = (form.get('token') or [''])[0]
        decision = (form.get('decision') or ['deny'])[0]
        decided = self.store.decide(confirm_id, token, 'approve' if decision == 'approve' else 'deny')
        if not decided['ok']:
            self._send(400, render_status_page(decided['reason']))
            return
        self._send(200, render_status_page(decided['record']['status'], {'confirmId': confirm_id}))


class ConfirmServer:
    '''确认页只绑 127.0.0.1，端口由系统分配；第一次需要时才起。'''

    def __init__(self, store):
        self.store = store
        self._httpd = None
        self._lock = threading.Lock()

    @property
    def port(self):
        return self._httpd.server_address[1] if self._httpd else 0

    def ensure(self):
        with self._lock:
            if self._httpd is not None:
                return
            handler = type('_BoundConfirmHandler', (_ConfirmHandler,), {'store': self.store})
            httpd = ThreadingHTTPServer((CONFIRM_HOST, 0), handler)
            httpd.daemon_threads = True
            threading.Thread(target=httpd.serve_forever, name='pyflow-confirm', daemon=True).start()
            self._httpd = httpd
            log(f'确认页服务已启动 http://{CONFIRM_HOST}:{self.port}')

    def url_for(self, record):
        self.ensure()
        return f'http://{CONFIRM_HOST}:{self.port}/c/{record["id"]}?t={record["token"]}'

    def close(self):
        with self._lock:
            if self._httpd is None:
                return
            try:
                self._httpd.shutdown()
                self._httpd.server_close()
            except Exception:
                pass
            self._httpd = None


# ---------------------------------------------------------------- JSON → CSV

JSON2CSV_MAX_ROWS = 5000
JSON2CSV_MAX_CHARS = 2400


def _cell_text(value):
    if value is None:
        return ''
    if isinstance(value, str):
        return value
    if isinstance(value, bool):
        return 'true' if value else 'false'
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    if isinstance(value, (int, float)):
        return str(value)
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'))


def _escape_cell(text, delimiter):
    if text == '':
        return ''
    needs = any(ch in text for ch in ('"', '\n', '\r', delimiter))
    return '"' + text.replace('"', '""') + '"' if needs else text


def _json_to_csv(text, delimiter=','):
    raw = text.strip() if isinstance(text, str) else ''
    if not raw:
        return {'ok': False, 'csv': '', 'columns': [], 'rowCount': 0, 'truncated': False,
                'errors': [{'code': 'EMPTY', 'message': '需要一段 JSON 原文'}]}
    if delimiter not in (',', '\t', ';'):
        delimiter = ','
    try:
        data = json.loads(raw)
    except ValueError as error:
        return {'ok': False, 'csv': '', 'columns': [], 'rowCount': 0, 'truncated': False,
                'errors': [{'code': 'INVALID_JSON', 'message': f'JSON 解析失败：{error}'}]}
    if data is None:
        return {'ok': False, 'csv': '', 'columns': [], 'rowCount': 0, 'truncated': False,
                'errors': [{'code': 'EMPTY', 'message': 'JSON 是 null，没有可转换的数据'}]}
    rows_raw = data if isinstance(data, list) else [data]
    if not rows_raw:
        return {'ok': False, 'csv': '', 'columns': [], 'rowCount': 0, 'truncated': False,
                'errors': [{'code': 'EMPTY_ARRAY', 'message': 'JSON 数组是空的，没有可转换的数据'}]}

    columns = []
    records = []
    for item in rows_raw:
        if not isinstance(item, dict):
            if not columns:
                columns.append('value')
            records.append({'value': item})
            continue
        record = {}
        for key, value in item.items():
            if key not in columns:
                columns.append(key)
            record[key] = value
        records.append(record)

    if not columns:
        return {'ok': False, 'csv': '', 'columns': [], 'rowCount': 0, 'truncated': False,
                'errors': [{'code': 'NO_COLUMNS', 'message': '没解析出任何字段，检查 JSON 结构'}]}

    truncated = len(records) > JSON2CSV_MAX_ROWS
    kept = records[:JSON2CSV_MAX_ROWS] if truncated else records
    lines = [delimiter.join(_escape_cell(_cell_text(column), delimiter) for column in columns)]
    for record in kept:
        lines.append(delimiter.join(_escape_cell(_cell_text(record.get(column)), delimiter) for column in columns))
    return {
        'ok': True,
        'csv': '\r\n'.join(lines),
        'columns': columns,
        'rowCount': len(kept),
        'total': len(records),
        'truncated': truncated,
        'maxRows': JSON2CSV_MAX_ROWS,
        'delimiter': delimiter,
        'errors': [],
    }


# ---------------------------------------------------------------- Node 桥


def _bridge_path():
    here = os.path.dirname(os.path.abspath(__file__))
    for base in (here, os.path.dirname(here)):
        candidate = os.path.join(base, 'mcp', 'bridge', 'sqlfill.mjs')
        if os.path.exists(candidate):
            return candidate
    return ''


def _node_bin():
    return os.environ.get('PYFLOW_NODE') or shutil.which('node') or ''


def call_sqlfill_bridge(op, payload):
    '''动态 SQL 解析只有一份实现（前端 src/pages/sqlDynamic.js），这里起子进程复用。'''
    script = _bridge_path()
    if not script:
        return {'ok': False, 'code': 'BRIDGE_MISSING', 'message': '找不到 mcp/bridge/sqlfill.mjs，无法解析动态 SQL'}
    node = _node_bin()
    if not node:
        return {'ok': False, 'code': 'NO_NODE', 'message': '本机没找到 node，动态 SQL 解析需要它；静态 SQL 可以直接执行'}
    try:
        proc = subprocess.run(
            [node, script, op],
            input=json.dumps(payload, ensure_ascii=False),
            capture_output=True, text=True, timeout=60,
        )
    except subprocess.TimeoutExpired:
        return {'ok': False, 'code': 'BRIDGE_TIMEOUT', 'message': '解析超时（60 秒），SQL 可能过大'}
    except OSError as error:
        return {'ok': False, 'code': 'BRIDGE_FAILED', 'message': f'起不了 node：{error}'}
    if proc.returncode != 0:
        detail = (proc.stderr or proc.stdout or '').strip()[-400:]
        return {'ok': False, 'code': 'BRIDGE_FAILED', 'message': f'解析失败：{detail or "node 退出码 " + str(proc.returncode)}'}
    try:
        return json.loads(proc.stdout)
    except ValueError:
        return {'ok': False, 'code': 'BRIDGE_FAILED', 'message': '解析结果不是合法 JSON'}


# ---------------------------------------------------------------- 能力实现

PROFILE_FIELDS = ('id', 'name', 'host', 'port', 'user', 'database', 'sslMode')


def _profiles():
    listed = mysqlexec.list_profiles()
    if not listed.get('ok'):
        return []
    return [{key: item.get(key) for key in PROFILE_FIELDS} for item in (listed.get('profiles') or [])]


def _summarize(result):
    rows = result.get('rows') or []
    columns = result.get('columns') or []
    names = [column.get('name') if isinstance(column, dict) else str(column) for column in columns]

    def build(count):
        picked = rows[:count]
        return {
            'columns': names,
            'rows': picked,
            'rowCount': result.get('rowCount', len(rows)),
            'rowsOmitted': max(0, len(rows) - count),
            'truncated': bool(result.get('truncated')) or len(rows) > count,
            'affectedRows': result.get('affectedRows') or 0,
            'changedRows': result.get('changedRows') or 0,
            'applied': bool(result.get('applied')),
            'elapsedMs': result.get('elapsedMs') or 0,
        }

    take = min(len(rows), MAX_SAMPLE_ROWS)
    body = build(take)
    while take > 0 and len(json.dumps(body, ensure_ascii=False)) > SUMMARY_CHARS:
        take = take // 2
        body = build(take)
    if len(json.dumps(body, ensure_ascii=False)) > SUMMARY_CHARS:
        # 列名本身可能很长，30 个也能超上限，再逐级砍到 10、0
        body = {**body, 'rows': [], 'rowsOmitted': len(rows), 'truncated': True}
        for limit in (30, 10, 0):
            body = {**body, 'columns': body['columns'][:limit]}
            if len(json.dumps(body, ensure_ascii=False)) <= SUMMARY_CHARS:
                break
    return body


def _normalize_connection(raw):
    if not isinstance(raw, dict):
        return None
    host = str(raw.get('host') or '').strip()
    user = str(raw.get('user') or '').strip()
    if not host or not user:
        return None
    port = raw.get('port') or 3306
    try:
        port = int(port)
    except (TypeError, ValueError):
        return None
    if port < 1 or port > 65535:
        return None
    return {
        'host': host,
        'port': port,
        'user': user,
        'password': '' if raw.get('password') is None else str(raw.get('password')),
        'database': str(raw.get('database') or ''),
        'sslMode': 'auto',
    }




def _handwrite_engine():
    '''handright 按独立 requirements 安装，缺包时返回 None，只让这一个工具降级。'''
    try:
        from utils import p15_handright_utils as engine
    except Exception:  # noqa: BLE001 - ImportError / Pillow 编译问题都归为一类
        return None
    return engine


def _saved_handwrite_settings():
    '''6-4 页面把字体和输出目录存进 HandWrite 表，没传参数时拿来兜底。'''
    try:
        from utils.tinydb_utils import get_table
        record = get_table('HandWrite') or {}
    except Exception:  # noqa: BLE001 - 配置文件坏了不该让工具挂掉
        return {}
    return record if isinstance(record, dict) else {}


class CapabilityTool:
    '''MCP 工具的实际实现；能走引擎的一律走引擎，不在这里再写一遍逻辑。'''

    def __init__(self, store=None, server=None):
        self.store = store or ConfirmStore()
        self.confirm_server = server or ConfirmServer(self.store)
        self._probe_cache = {}
        self._probe_lock = threading.Lock()

    # ---- SQL 填充

    def sqlfill_scan(self, args):
        return call_sqlfill_bridge('scan', args)

    def sqlfill_render(self, args):
        return call_sqlfill_bridge('render', args)

    def sqlfill_defaults(self, args):
        '''给 sqlfill_render 生成骨架：参数空串、条件关闭、循环一行。'''
        result = call_sqlfill_bridge('collect', args)
        if not result.get('ok'):
            return result
        defaults = result.get('defaults') or {}
        values = defaults.get('values') or {}
        return {
            'ok': True,
            'values': values,
            'decisions': defaults.get('decisions') or {},
            'rows': defaults.get('rows') or {},
            'count': len(values),
            'errors': result.get('errors') or [],
        }

    def _probe(self, profile_id):
        with self._probe_lock:
            hit = self._probe_cache.get(profile_id)
            now = time.time()
            if hit and now - hit['at'] < 60:
                return hit['result']
        outcome = mysqlexec.test({'profileId': profile_id})
        result = None if outcome.get('ok') else {
            'code': outcome.get('errorCode') or 'CONNECT_FAILED',
            'message': str(outcome.get('error') or '连不上 MySQL')[:200],
        }
        with self._probe_lock:
            self._probe_cache[profile_id] = {'at': time.time(), 'result': result}
        return result

    def sqlfill_profiles(self, args):
        items = _profiles()
        if args.get('probe') and items:
            results = {}

            def probe_one(item):
                results[item['id']] = self._probe(item['id'])

            threads = [threading.Thread(target=probe_one, args=(item,)) for item in items]
            for thread in threads:
                thread.start()
            for thread in threads:
                thread.join(timeout=30)
            for item in items:
                item['probe'] = results.get(item['id'])
        return {'ok': True, 'count': len(items), 'profiles': items}

    def _resolve_target(self, args):
        ref = str(args.get('profile') or '').strip()
        given = args.get('connection') is not None
        if ref and given:
            return {'ok': False, 'code': 'INVALID_CONNECTION', 'message': 'profile 与 connection 只能给一个'}
        if ref:
            items = _profiles()
            hits = [item for item in items if str(item.get('id')) == ref]
            if not hits:
                hits = [item for item in items if str(item.get('name') or '') == ref]
            if not hits:
                return {
                    'ok': False, 'code': 'PROFILE_NOT_FOUND',
                    'message': f'本机没有名为「{ref}」的连接，先用 sqlfill_profiles 拿 id',
                    'candidates': [item.get('name') for item in items][:10],
                }
            if len(hits) > 1:
                return {
                    'ok': False, 'code': 'PROFILE_AMBIGUOUS',
                    'message': f'有 {len(hits)} 条同名连接，改用 id',
                    'candidates': [item.get('id') for item in hits],
                }
            hit = hits[0]
            return {
                'ok': True,
                'profileRef': str(hit.get('id')),
                'profileLabel': str(hit.get('name') or hit.get('id')),
                'connection': {key: hit.get(key) for key in ('host', 'port', 'user', 'database')},
                'target': {'profile': str(hit.get('id'))},
                'probe': self._probe(str(hit.get('id'))),
            }
        connection = _normalize_connection(args.get('connection'))
        if not connection:
            return {
                'ok': False, 'code': 'INVALID_CONNECTION',
                'message': '需要 profile 或 connection（host、port(1-65535)、user、password、database）',
            }
        return {
            'ok': True,
            'profileRef': '',
            'profileLabel': '',
            'connection': connection,
            'target': {'connection': connection},
            'probe': None,
        }

    def sqlfill_exec_confirm(self, args):
        resolved = self._resolve_target(args)
        if not resolved['ok']:
            extra = {'candidates': resolved['candidates']} if resolved.get('candidates') else {}
            return {'ok': False, 'code': resolved['code'], 'message': resolved['message'], **extra}

        sql_text = args.get('sql') if isinstance(args.get('sql'), str) else ''
        if not sql_text.strip():
            return {'ok': False, 'code': 'EMPTY_SQL', 'message': 'sql 不能为空'}
        if len(sql_text) > MAX_SQL_CHARS:
            return {'ok': False, 'code': 'SQL_TOO_LARGE', 'message': f'SQL 超过 {MAX_SQL_CHARS} 字符上限'}

        purpose = str(args.get('purpose') or '').strip()[:200]
        info = mysqlexec.classify(sql_text)
        if info['statements'] > 1:
            return {'ok': False, 'code': 'MULTI_STATEMENT', 'message': '一次只能执行一条语句，禁止多语句'}
        if not info['statements']:
            return {'ok': False, 'code': 'EMPTY_SQL', 'message': 'sql 里没有可执行的语句'}

        confirm_id = str(args.get('confirmId') or '').strip()
        target = resolved['target']
        connection = resolved['connection']

        if not confirm_id:
            created = self.store.create(
                sql=sql_text,
                target=target,
                connection=connection,
                profileRef=resolved['profileRef'],
                kind=info['kind'],
                keyword=info['keyword'],
                purpose=purpose,
                profileLabel=resolved['profileLabel'],
                probe=resolved['probe'],
            )
            if not created['ok']:
                return {'ok': False, 'code': 'CONFIRM_LIMIT', 'message': '待确认的执行太多了，先处理已有的再发起'}
            record = created['record']
            payload = {
                'ok': False,
                'code': 'NEED_CONFIRM',
                'message': '已生成确认页，请用户批准后再带 confirmId 调用',
                'confirmId': record['id'],
                'confirmUrl': self.confirm_server.url_for(record),
                'kind': info['kind'],
                'keyword': info['keyword'],
                'target': target_label(connection),
                'sqlPreview': sql_text[:400] + ('…' if len(sql_text) > 400 else ''),
                'expiresInSec': round(self.store.ttl_ms / 1000),
            }
            if resolved['profileLabel']:
                payload['profile'] = resolved['profileLabel']
            if resolved['probe']:
                payload['reachable'] = False
                payload['probe'] = resolved['probe']
            return payload

        consumed = self.store.consume(confirm_id, sql_text, target)
        if not consumed['ok']:
            messages = {
                'not_found': ('CONFIRM_NOT_FOUND', '确认单不存在'),
                'bad_token': ('CONFIRM_NOT_FOUND', '确认单不存在'),
                'expired': ('CONFIRM_EXPIRED', '确认单已过期，重新发起一次'),
                'denied': ('CONFIRM_DENIED', '用户拒绝了这次执行'),
                'used': ('CONFIRM_USED', '这张确认单已经用过了'),
                'mismatch': ('CONFIRM_MISMATCH', 'SQL 或连接与确认单不一致，确认单已作废'),
            }
            code, message = messages.get(consumed['reason'], ('CONFIRM_NOT_FOUND', '确认单不可用'))
            return {'ok': False, 'code': code, 'message': message, 'confirmId': confirm_id}

        payload = {'sql': sql_text, 'confirmWrite': True}
        if resolved['profileRef']:
            # 引擎里这个键叫 profileId，不是 profile：_resolve 只认 profileId
            payload['profileId'] = resolved['profileRef']
        else:
            # 引擎的连接参数是扁平的（host/port/user…），不是嵌套 connection 对象
            payload.update(connection)
        outcome = mysqlexec.execute(payload)
        if not outcome.get('ok'):
            return {
                'ok': False,
                'code': outcome.get('errorCode') or 'MYSQL_ERROR',
                'message': str(outcome.get('error') or 'MySQL 执行失败'),
                'kind': info['kind'],
                'keyword': info['keyword'],
                'confirmId': confirm_id,
            }
        body = {
            'ok': True,
            'kind': info['kind'],
            'keyword': info['keyword'],
            'confirmId': confirm_id,
            'target': target_label(connection),
            **_summarize(outcome),
        }
        if resolved['profileLabel']:
            body['profile'] = resolved['profileLabel']
        return body

    # ---- JSON → CSV

    def json2csv_convert(self, args):
        text = args.get('json') if isinstance(args.get('json'), str) else ''
        if not text.strip():
            return {'ok': False, 'code': 'INVALID_INPUT', 'message': '需要一段 JSON 原文（对象或对象数组）'}
        delimiter = args.get('delimiter') if isinstance(args.get('delimiter'), str) else ''
        if delimiter and delimiter not in ('\\t', '\t', ';'):
            return {'ok': False, 'code': 'INVALID_INPUT', 'message': 'delimiter 只支持逗号（默认）、\\t 或 ;'}
        result = _json_to_csv(text, '\t' if delimiter == '\\t' else (delimiter or ','))
        csv_text = result['csv']
        truncated = len(csv_text) > JSON2CSV_MAX_CHARS
        return {
            'ok': result['ok'],
            'csv': csv_text[:JSON2CSV_MAX_CHARS] + '…' if truncated else csv_text,
            'csvTruncated': truncated,
            'csvChars': len(csv_text),
            'columns': result['columns'],
            'rowCount': result['rowCount'],
            'total': result.get('total', result['rowCount']),
            'truncated': result['truncated'],
            'delimiter': result['delimiter'],
            'errors': [{'code': error['code'], 'message': error['message']} for error in result['errors']],
        }

    # ---- 收尾

    def flow_run(self, args):
        '''把多个只读 action 串起来跑；dispatch 指回自己，所以 flow 里不能再出现 flow_run。'''
        flow_def = args.get('flow')
        if not isinstance(flow_def, dict):
            return {'ok': False, 'code': 'INVALID_FLOW', 'message': 'flow 必须是对象'}
        return flow_contract.run_flow(flow_def, args.get('inputs') or {}, self.dispatch)

    def dispatch(self, name, args):
        table = {
            'sqlfill_scan': self.sqlfill_scan,
            'sqlfill_render': self.sqlfill_render,
            'sqlfill_defaults': self.sqlfill_defaults,
            'sqlfill_profiles': self.sqlfill_profiles,
            'sqlfill_exec_confirm': self.sqlfill_exec_confirm,
            'json2csv_convert': self.json2csv_convert,
            'rename_plan': self.rename_plan,
            'excelmerge_preview': self.excelmerge_preview,
            'excelmerge_merge_confirm': self.excelmerge_merge_confirm,
            'pdfoutline_read': self.pdfoutline_read,
            'handwrite_render_confirm': self.handwrite_render_confirm,
            'flow_run': self.flow_run,
        }
        handler = table.get(name)
        if handler is None:
            return {'ok': False, 'code': 'HANDLER_ERROR', 'message': f'工具 {name} 在 Python 侧没有实现'}
        return handler(args or {})

    def rename_plan(self, args):
        '''只读预览：算新旧名与冲突，不碰磁盘。落盘要在桌面端确认。'''
        paths = args.get('paths')
        if not isinstance(paths, list) or not paths:
            return {'ok': False, 'code': 'INVALID_INPUT', 'message': 'paths 必须是非空数组'}
        payload = {'paths': [str(path) for path in paths]}
        template = args.get('template')
        if isinstance(template, str) and template.strip():
            payload['template'] = template
        for key in ('seqStart', 'seqStep'):
            if isinstance(args.get(key), int):
                payload[key] = args[key]
        if isinstance(args.get('trim'), bool):
            payload['trim'] = args['trim']
        if args.get('case') in ('none', 'lower', 'upper'):
            payload['case'] = args['case']
        outcome = rename_engine.plan(payload)
        if not outcome.get('ok'):
            return {
                'ok': False,
                'code': 'PLAN_FAILED',
                'message': '预览没通过，先修掉冲突再提交',
                'errors': outcome.get('errors') or [],
                'entries': (outcome.get('entries') or [])[:20],
            }
        entries = outcome.get('entries') or []
        kept = entries[:20]
        return {
            'ok': True,
            'changed': outcome.get('changed'),
            'count': len(entries),
            'entries': [{'name': item.get('name'), 'targetName': item.get('targetName'), 'changed': item.get('changed')} for item in kept],
            'entriesOmitted': max(0, len(entries) - len(kept)),
            # planId 只在本次进程内有效，拿回桌面端用不了，所以不回，避免模型误用
            'next': '预览只在 MCP 侧有效；真要改名请让用户在桌面端重新预览并确认',
        }

    # ---- Excel 汇总

    def excelmerge_preview(self, args):
        '''只读预检：回表头/行数/问题，planId 只在 MCP 进程内有效。'''
        files = args.get('files')
        if not isinstance(files, list) or not files:
            return {'ok': False, 'code': 'INVALID_INPUT', 'message': 'files 必须是非空数组'}
        paths = [str(item) for item in files if str(item).strip()]
        sheets = args.get('sheets') if isinstance(args.get('sheets'), dict) else {}
        outcome = excel_merge.preview({'files': paths, 'sheets': sheets})
        if not outcome.get('ok'):
            problems = outcome.get('problems') or []
            return {
                'ok': False,
                'code': outcome.get('error', {}).get('kind', 'PREVIEW_FAILED') if isinstance(outcome.get('error'), dict) else 'PREVIEW_FAILED',
                'message': '预检没通过，先修掉 problems 再合并',
                'problems': problems[:10],
                'problemsOmitted': max(0, len(problems) - 10),
                'files': outcome.get('files') or [],
            }
        briefs = [{'path': item.get('path'), 'sheet': item.get('sheet'),
                   'columns': item.get('columns'), 'rows': item.get('rows')}
                  for item in (outcome.get('files') or [])[:20]]
        return {
            'ok': True,
            'planId': outcome.get('planId'),
            'columns': outcome.get('columns') or [],
            'totalRows': outcome.get('totalRows') or 0,
            'files': briefs,
            'filesOmitted': max(0, len(outcome.get('files') or []) - len(briefs)),
            'next': '预检通过；要落盘请调 excelmerge_merge_confirm（会先出确认页）',
        }

    def excelmerge_merge_confirm(self, args):
        '''两阶段：第一轮建确认单，批准后带 confirmId 才真正写文件。'''
        plan_id = str(args.get('planId') or '').strip()
        output = str(args.get('output') or '').strip()
        if not plan_id:
            return {'ok': False, 'code': 'INVALID_INPUT', 'message': 'planId 不能为空，先调 excelmerge_preview'}
        if not output:
            return {'ok': False, 'code': 'INVALID_INPUT', 'message': 'output 不能为空，要给一个还不存在的 .xlsx 绝对路径'}
        if not output.lower().endswith('.xlsx'):
            return {'ok': False, 'code': 'INVALID_OUTPUT', 'message': 'output 必须以 .xlsx 结尾'}

        plan = excel_merge.inspect({'planId': plan_id})
        if not plan.get('ok'):
            return {'ok': False, 'code': 'PLAN_EXPIRED',
                    'message': (plan.get('error') or {}).get('message') or '计划不存在或已过期，请重新预检'}

        fingerprint = json.dumps({'planId': plan_id, 'output': output}, sort_keys=True, ensure_ascii=False)
        target = {'output': output}
        purpose = str(args.get('purpose') or '').strip()[:200]
        confirm_id = str(args.get('confirmId') or '').strip()

        if not confirm_id:
            lines = [
                {'label': '输出', 'value': output},
                {'label': '输入', 'value': f"{len(plan.get('files') or [])} 个文件，合计 {plan.get('totalRows')} 行"},
                {'label': '列', 'value': ' · '.join([str(item) for item in (plan.get('columns') or [])][:12])},
                {'label': '用途', 'value': purpose or '未填写'},
            ]
            created = self.store.create(sql=fingerprint, target=target, kind='write',
                                        title='确认汇总 Excel', lines=lines, purpose=purpose)
            if not created['ok']:
                return {'ok': False, 'code': 'CONFIRM_LIMIT', 'message': '待确认的写操作太多了，先处理已有的再发起'}
            record = created['record']
            return {
                'ok': False,
                'code': 'NEED_CONFIRM',
                'message': '已生成确认页，请用户批准后再带 confirmId 调用',
                'confirmId': record['id'],
                'confirmUrl': self.confirm_server.url_for(record),
                'output': output,
                'totalRows': plan.get('totalRows') or 0,
                'expiresInSec': round(self.store.ttl_ms / 1000),
            }

        consumed = self.store.consume(confirm_id, fingerprint, target)
        if not consumed['ok']:
            messages = {
                'not_found': ('CONFIRM_NOT_FOUND', '确认单不存在'),
                'bad_token': ('CONFIRM_NOT_FOUND', '确认单不存在'),
                'expired': ('CONFIRM_EXPIRED', '确认单已过期，重新发起一次'),
                'pending': ('CONFIRM_PENDING', '确认单还没批准，请先在确认页点批准'),
                'denied': ('CONFIRM_DENIED', '用户拒绝了这次汇总'),
                'used': ('CONFIRM_USED', '这张确认单已经用过了'),
                'mismatch': ('CONFIRM_MISMATCH', '计划或输出路径与确认单不一致，确认单已作废'),
            }
            code, message = messages.get(consumed['reason'], ('CONFIRM_NOT_FOUND', '确认单不可用'))
            return {'ok': False, 'code': code, 'message': message, 'confirmId': confirm_id}

        started = excel_merge.start({'planId': plan_id, 'output': output})
        if not started.get('ok'):
            return {'ok': False, 'code': 'MERGE_FAILED',
                    'message': (started.get('error') or {}).get('message') or '启动汇总失败',
                    'confirmId': confirm_id}

        job_id = started.get('jobId')
        deadline = time.time() + 120
        state = 'running'
        snapshot = {}
        while time.time() < deadline:
            snapshot = excel_merge.status(job_id)
            state = snapshot.get('state') or 'failed'
            if state != 'running':
                break
            time.sleep(0.3)
        if state == 'running':
            return {'ok': False, 'code': 'STILL_RUNNING',
                    'message': '汇总还在跑，稍后用同一 confirmId 重试会重新要确认；建议让用户在桌面端看进度',
                    'jobId': job_id, 'totalRows': started.get('totalRows') or 0}
        if state != 'done':
            return {'ok': False, 'code': 'MERGE_FAILED',
                    'message': snapshot.get('error') or f'汇总{state}', 'confirmId': confirm_id}
        return {
            'ok': True,
            'output': snapshot.get('output') or output,
            'rows': snapshot.get('processedRows') or 0,
            'columns': len(plan.get('columns') or []),
            'confirmId': confirm_id,
        }


    # ---- PDF 书签

    def pdfoutline_read(self, args):
        '''只读：解析书签成 Markdown 标题，按行与字符双重截断。'''
        path = str(args.get('pdfPath') or '').strip()
        if not path:
            return {'ok': False, 'code': 'INVALID_INPUT', 'message': 'pdfPath 不能为空'}
        if not os.path.isabs(path):
            return {'ok': False, 'code': 'INVALID_INPUT', 'message': 'pdfPath 必须是绝对路径'}
        if not path.lower().endswith('.pdf'):
            return {'ok': False, 'code': 'INVALID_INPUT', 'message': '只接受 .pdf 文件'}
        if not os.path.isfile(path):
            return {'ok': False, 'code': 'FILE_NOT_FOUND', 'message': '文件不存在'}
        try:
            text = read_pdf_outlines(path)
        except Exception as error:  # noqa: BLE001 - 加密/损坏的 PDF 都会在这里抛
            return {'ok': False, 'code': 'READ_FAILED', 'message': str(error) or '读不出这份 PDF 的书签'}
        lines = [line for line in text.split('\n') if line.strip()]
        kept = lines[:MAX_OUTLINE_LINES]
        outline = '\n'.join(kept)
        while kept and len(outline) > SUMMARY_CHARS:
            kept = kept[:max(1, len(kept) // 2)]
            outline = '\n'.join(kept)
        return {
            'ok': True,
            'count': len(lines),
            'outline': outline,
            'omitted': max(0, len(lines) - len(kept)),
        }


    # ---- 手写图

    def handwrite_render_confirm(self, args):
        '''两阶段：确认页批准后才真正渲染；只出第一页，不覆盖同名图。'''
        text = str(args.get('text') or '')
        if not text.strip():
            return {'ok': False, 'code': 'INVALID_INPUT', 'message': 'text 不能为空'}
        if len(text) > MAX_HANDWRITE_TEXT:
            return {'ok': False, 'code': 'TEXT_TOO_LONG',
                    'message': f'文本 {len(text)} 字，超过 {MAX_HANDWRITE_TEXT} 字上限',
                    'limit': MAX_HANDWRITE_TEXT}

        engine = _handwrite_engine()
        if engine is None:
            return {'ok': False, 'code': 'MISSING_DEPS',
                    'message': '这个进程没有 handright / Pillow，装 pyapp/requirements-handright.txt 后重启'}

        saved = _saved_handwrite_settings()
        output_dir = str(args.get('outputDir') or saved.get('outPath') or '').strip()
        if not output_dir:
            return {'ok': False, 'code': 'INVALID_INPUT', 'message': 'outputDir 不能为空'}
        if not os.path.isabs(output_dir):
            return {'ok': False, 'code': 'INVALID_INPUT', 'message': 'outputDir 必须是绝对路径'}
        font_path = str(args.get('fontPath') or saved.get('fontPath') or '').strip()
        if not font_path:
            return {'ok': False, 'code': 'NEED_FONT',
                    'message': '缺字体文件：传 fontPath，或先在 6-4 页面选一次字体（会记住）'}
        if not font_path.lower().endswith(HANDWRITE_FONT_EXT):
            return {'ok': False, 'code': 'INVALID_FONT', 'message': '字体只接受 .ttf / .otf / .ttc'}
        if not os.path.isfile(font_path):
            return {'ok': False, 'code': 'INVALID_FONT', 'message': '字体文件不存在'}

        target = engine.handwrite_target(text, output_dir)
        if os.path.exists(target):
            return {'ok': False, 'code': 'OUTPUT_EXISTS',
                    'message': '同目录已有同名图片，换个文本或换目录，不会覆盖',
                    'path': target}

        fingerprint = json.dumps({'text': text, 'fontPath': font_path, 'outputDir': output_dir},
                                 sort_keys=True, ensure_ascii=False)
        purpose = str(args.get('purpose') or '').strip()[:200]
        confirm_id = str(args.get('confirmId') or '').strip()

        if not confirm_id:
            head = text.strip().replace('\n', ' ')
            lines = [
                {'label': '文本', 'value': head[:80] + ('…' if len(head) > 80 else '')},
                {'label': '字数', 'value': f'{len(text)} 字（只出第一页）'},
                {'label': '字体', 'value': os.path.basename(font_path)},
                {'label': '输出', 'value': target},
                {'label': '用途', 'value': purpose or '未填写'},
            ]
            created = self.store.create(sql=fingerprint, target={'path': target}, kind='write',
                                        title='确认生成手写图片', lines=lines, purpose=purpose)
            if not created['ok']:
                return {'ok': False, 'code': 'CONFIRM_LIMIT', 'message': '待确认的写操作太多了，先处理已有的'}
            record = created['record']
            return {
                'ok': False,
                'code': 'NEED_CONFIRM',
                'message': '已生成确认页，请用户批准后再带 confirmId 调用',
                'confirmId': record['id'],
                'confirmUrl': self.confirm_server.url_for(record),
                'path': target,
                'chars': len(text),
                'expiresInSec': round(self.store.ttl_ms / 1000),
            }

        consumed = self.store.consume(confirm_id, fingerprint, {'path': target})
        if not consumed['ok']:
            messages = {
                'pending': ('CONFIRM_PENDING', '确认单还没批准，请先在确认页点批准'),
                'not_found': ('CONFIRM_NOT_FOUND', '确认单不存在'),
                'bad_token': ('CONFIRM_NOT_FOUND', '确认单不存在'),
                'expired': ('CONFIRM_EXPIRED', '确认单已过期，重新发起一次'),
                'denied': ('CONFIRM_DENIED', '用户拒绝了这次生成'),
                'used': ('CONFIRM_USED', '这张确认单已经用过了'),
                'mismatch': ('CONFIRM_MISMATCH', '文本/字体/目录与确认单不一致，确认单已作废'),
            }
            code, message = messages.get(consumed['reason'], ('CONFIRM_NOT_FOUND', '确认单不可用'))
            return {'ok': False, 'code': code, 'message': message, 'confirmId': confirm_id}

        try:
            path = engine.get_handwrite(text, font_path, output_dir)
        except Exception as error:  # noqa: BLE001 - 字体损坏、磁盘满都在这里
            return {'ok': False, 'code': 'RENDER_FAILED', 'message': str(error) or '渲染失败'}
        if not isinstance(path, str) or not os.path.isfile(path):
            return {'ok': False, 'code': 'RENDER_FAILED', 'message': '没有拿到输出图片'}
        return {
            'ok': True,
            'path': path,
            'chars': len(text),
            'bytes': os.path.getsize(path),
            'pages': 1,
            'confirmId': confirm_id,
        }

    def close(self):
        self.confirm_server.close()


# ---------------------------------------------------------------- MCP 组装


def mcp_entries(only_caps=None, only_actions=None):
    entries = []
    for cap in capabilities.CAPABILITIES:
        if only_caps and cap.get('id') not in only_caps:
            continue
        for action in cap.get('actions') or []:
            channels = action.get('channels') or ['desktop']
            if 'mcp' not in channels:
                continue
            if only_actions and action.get('name') not in only_actions:
                continue
            step = next((item for item in (cap.get('steps') or []) if item.get('id') == action.get('step')), {})
            entries.append({'cap': cap, 'action': action, 'step': step})
    return entries


def available_entries(only_caps=None, only_actions=None):
    '''清单过滤：samples 不在时，依赖示例的工具既不该列也不该调。

    抽出来是因为 build_server 和 selftest 都要用 —— 两处各写一遍的话，
    selftest 会报出实际调不了的工具，冒烟就白做了。
    '''
    entries = mcp_entries(only_caps, only_actions)
    if SAMPLES:
        return entries
    return [e for e in entries if e['action']['name'] not in SAMPLE_ACTIONS]


def tool_of(entry):
    cap, action, step = entry['cap'], entry['action'], entry['step']
    read_only = step.get('readOnly')
    title = f"{cap.get('title') or cap.get('id') or ''} · {step.get('name') or action.get('step') or ''}".strip(' ·')
    return Tool(
        name=action['name'],
        title=title or None,
        description=action.get('description') or '',
        input_schema=action.get('parameters') or {'type': 'object', 'properties': {}},
        annotations=ToolAnnotations(
            read_only_hint=bool(read_only),
            destructive_hint=read_only is False,
            idempotent_hint=bool(read_only),
            open_world_hint=False,
        ),
    )


def _text_result(payload, is_error=False):
    return CallToolResult(
        content=[TextContent(type='text', text=json.dumps(payload, ensure_ascii=False))],
        is_error=bool(is_error),
    )


def build_server(tool=None, only_caps=None, only_actions=None, name='pyflow-capabilities'):
    '''组装 MCP 服务，不绑定传输层，方便进程内测试。'''
    tool = tool or CapabilityTool()
    entries = available_entries(only_caps, only_actions)
    by_name = {entry['action']['name']: entry for entry in entries}

    async def on_list_tools(ctx, params):
        return ListToolsResult(tools=[tool_of(entry) for entry in entries])

    async def on_call_tool(ctx, params):
        tool_name = params.name
        args = params.arguments or {}
        if len(json.dumps(args, ensure_ascii=False)) > MAX_PAYLOAD_CHARS:
            return _text_result({'ok': False, 'code': 'PAYLOAD_TOO_LARGE',
                                 'message': f'请求超过 {MAX_PAYLOAD_CHARS} 字符'}, True)
        if tool_name not in by_name:
            return _text_result({'ok': False, 'code': 'UNKNOWN_TOOL', 'message': f'没有工具 {tool_name}'}, True)
        try:
            payload = await asyncio.to_thread(tool.dispatch, tool_name, args)
            return _text_result(payload, payload.get('ok') is False)
        except Exception as error:  # noqa: BLE001 - 任何异常都要变成工具结果，不能打崩 stdio
            return _text_result({'ok': False, 'code': 'HANDLER_ERROR', 'message': str(error)}, True)

    async def on_list_resources(ctx, params):
        return ListResourcesResult(resources=[Resource(
            uri=RESOURCE_URI,
            name=RESOURCE_NAME,
            mime_type='application/json',
            description='能力、通道、步骤与参数 schema；桌面端与 MCP 共用同一份。',
        )])

    async def on_read_resource(ctx, params):
        if params.uri != RESOURCE_URI:
            raise ValueError(f'未知资源：{params.uri}')
        return ReadResourceResult(contents=[TextResourceContents(
            uri=RESOURCE_URI,
            mime_type='application/json',
            text=json.dumps(capabilities.export_contract(), ensure_ascii=False),
        )])

    contract_version = str(capabilities.CONTRACT_VERSION or '0.0.0')
    return Server(
        name,
        version=contract_version,
        on_list_tools=on_list_tools,
        on_call_tool=on_call_tool,
        on_list_resources=on_list_resources,
        on_read_resource=on_read_resource,
    )


async def _serve(server):
    async with stdio_server() as (read, write):
        await server.run(read, write, server.create_initialization_options())


def selftest():
    '''给打包冒烟用：不连客户端，自报工具清单与依赖状态，stdout 一行 JSON。'''
    import p00_home
    tool = CapabilityTool()
    try:
        entries = available_entries()
        print(json.dumps({
            'ok': True,
            'name': 'pyflow-mcp',
            'contractVersion': capabilities.CONTRACT_VERSION,
            'tools': [entry['action']['name'] for entry in entries],
            'node': bool(_node_bin()),
            'bridge': bool(_bridge_path()),
            'home': p00_home.home(),
        }, ensure_ascii=False))
    finally:
        tool.close()


def main():
    if '--selftest' in sys.argv:
        selftest()
        return
    tool = CapabilityTool()
    atexit.register(tool.close)
    server = build_server(tool=tool)
    try:
        asyncio.run(_serve(server))
    except KeyboardInterrupt:
        pass
    except BrokenPipeError:
        pass
    finally:
        tool.close()


if __name__ == '__main__':
    main()
