#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''
FilePath: pyapp/p33_mysql_exec.py
Description: MySQL 连接配置与单语句执行（SQL 挖空填充页的“执行链路”）

口径（_todo/20261207-sqlfill.md「执行链路：MySQL 连接弹框」）：
- 一次只执行一条语句；扫出第二条就整段拒绝，不拆分、不猜、不截取第一段；
- 读/写按首个关键字判定（WITH 再看主体里有没有写关键字），不解析完整语义；
- 写语句必须由前端带 confirmWrite=True 才执行，后端不信任前端 UI；
- 连接 autocommit=True，写语句执行后立即提交，不可回滚，弹框里明写；
- 结果集最多 500 行、单格最多 2000 字符，超出标记 truncated；
- 连接密码用 ai_settings 的本地主密钥 AES-256-GCM 加密后存 SQLite，列表接口不回密码；
- 只支持 MySQL；不建连接池、不做事务编排、不记录执行历史。
'''

import base64
import datetime
import decimal
import os
import re
import sqlite3
import threading
import time
import uuid
from contextlib import closing

import p00_home


def db_path():
    return p00_home.path('sqlfill.sqlite3')

MAX_ROWS = 500
MAX_CELL_CHARS = 2000
MAX_SQL_CHARS = 200000
MAX_NAME = 50
MAX_HOST = 255
MAX_USER = 100
MAX_DATABASE = 64
CONNECT_TIMEOUT = 5
READ_TIMEOUT = 30
WRITE_TIMEOUT = 30
DEFAULT_PORT = 3306
SSL_MODES = ('auto', 'require', 'verify')
MAX_SSL_CA = 500

READ_KEYWORDS = {'select', 'show', 'desc', 'describe', 'explain', 'help'}
WRITE_HINTS = ('insert', 'update', 'delete', 'replace', 'merge', 'create', 'alter',
               'drop', 'truncate', 'rename', 'grant', 'revoke', 'lock', 'unlock')

_lock = threading.RLock()


class SqlExecError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code
        self.message = message


# ---------------------------------------------------------------- 连接配置存储


def _connect():
    file = db_path()
    os.makedirs(os.path.dirname(file), exist_ok=True)
    db = sqlite3.connect(file, timeout=5)
    db.execute('PRAGMA journal_mode=WAL')
    db.execute('PRAGMA synchronous=NORMAL')
    db.execute('PRAGMA busy_timeout=5000')
    return db


def _ensure_schema(db):
    db.execute('''CREATE TABLE IF NOT EXISTS mysql_conns (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        host TEXT NOT NULL,
        port INTEGER NOT NULL,
        user TEXT NOT NULL,
        password TEXT NOT NULL,
        database TEXT NOT NULL DEFAULT '',
        ssl_mode TEXT NOT NULL DEFAULT 'auto',
        ssl_ca TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    )''')
    # 老库（2026-12-09 之前建的）补列：SQLite 的 ADD COLUMN 带默认值是幂等安全的
    cols = {row[1] for row in db.execute('PRAGMA table_info(mysql_conns)')}
    if 'ssl_mode' not in cols:
        db.execute("ALTER TABLE mysql_conns ADD COLUMN ssl_mode TEXT NOT NULL DEFAULT 'auto'")
    if 'ssl_ca' not in cols:
        db.execute("ALTER TABLE mysql_conns ADD COLUMN ssl_ca TEXT NOT NULL DEFAULT ''")


def _seal(text):
    # 复用 AI 设置那套主密钥与 AES-256-GCM，避免再养一把本地密钥
    import p16_ai_settings as ai_settings
    return ai_settings.seal_secret(text)


def _open(text):
    import p16_ai_settings as ai_settings
    return ai_settings.open_secret(text)


def _text(value, limit, field):
    value = '' if value is None else str(value).strip()
    if len(value) > limit:
        raise SqlExecError('INVALID', f'{field} 超过 {limit} 字符')
    return value


def _port(value):
    if value in (None, ''):
        return DEFAULT_PORT
    try:
        port = int(value)
    except (TypeError, ValueError):
        raise SqlExecError('INVALID', '端口必须是数字')
    if not 1 <= port <= 65535:
        raise SqlExecError('INVALID', '端口必须在 1-65535 之间')
    return port


def _default_name(host, port, user, database):
    tail = f'/{database}' if database else ''
    return f'{user}@{host}:{port}{tail}'[:MAX_NAME]


def _normalize(payload, require_password=False):
    if not isinstance(payload, dict):
        raise SqlExecError('INVALID', '连接参数必须是对象')
    host = _text(payload.get('host'), MAX_HOST, '主机')
    user = _text(payload.get('user'), MAX_USER, '用户名')
    if not host:
        raise SqlExecError('INVALID', '主机不能为空')
    if any(ch.isspace() for ch in host):
        raise SqlExecError('INVALID', '主机里不能有空白字符')
    if not user:
        raise SqlExecError('INVALID', '用户名不能为空')
    password = payload.get('password')
    password = '' if password is None else str(password)
    if require_password and not password:
        raise SqlExecError('INVALID', '测试连接需要填写密码（本地无密码账户请留空但已保存过密码时用“已保存密码”重测）')
    if len(password) > 512:
        raise SqlExecError('INVALID', '密码过长')
    ssl_mode = str(payload.get('sslMode') or 'auto').strip().lower()
    if ssl_mode not in SSL_MODES:
        raise SqlExecError('INVALID', 'SSL 模式只能是 auto / require / verify')
    ssl_ca = _text(payload.get('sslCa'), MAX_SSL_CA, 'CA 证书路径')
    if ssl_ca and not os.path.exists(os.path.expanduser(ssl_ca)):
        raise SqlExecError('INVALID', 'CA 证书文件不存在')
    return {
        'host': host,
        'port': _port(payload.get('port')),
        'user': user,
        'password': password,
        'database': _text(payload.get('database'), MAX_DATABASE, '数据库名'),
        'sslMode': ssl_mode,
        'sslCa': ssl_ca,
    }


def list_profiles():
    '''只回元数据，不回密码密文，也不回明文。'''
    try:
        with _lock, closing(_connect()) as db, db:
            _ensure_schema(db)
            rows = db.execute('SELECT id, name, host, port, user, database, password, ssl_mode, ssl_ca, updated_at FROM mysql_conns ORDER BY updated_at DESC').fetchall()
            return {'ok': True, 'profiles': [{
                'id': row[0], 'name': row[1], 'host': row[2], 'port': row[3], 'user': row[4],
                'database': row[5], 'hasPassword': bool(row[6]), 'sslMode': row[7], 'sslCa': row[8],
                'updatedAt': row[9],
            } for row in rows]}
    except (OSError, sqlite3.Error) as ex:
        return {'ok': False, 'error': f'读取连接配置失败：{ex}'}


def save_profile(payload=None):
    try:
        payload = payload or {}
        conn = _normalize(payload)
        name = _text(payload.get('name'), MAX_NAME, '连接名') or _default_name(conn['host'], conn['port'], conn['user'], conn['database'])
        profile_id = str(payload.get('id') or '').strip()
        keep = bool(payload.get('keepPassword'))
        now = int(time.time() * 1000)
        with _lock, closing(_connect()) as db, db:
            _ensure_schema(db)
            if profile_id:
                row = db.execute('SELECT password FROM mysql_conns WHERE id = ?', (profile_id,)).fetchone()
                if not row:
                    return {'ok': False, 'error': '连接配置不存在'}
                sealed = row[0] if keep else (_seal(conn['password']) if conn['password'] else '')
                db.execute('UPDATE mysql_conns SET name = ?, host = ?, port = ?, user = ?, password = ?, database = ?, ssl_mode = ?, ssl_ca = ?, updated_at = ? WHERE id = ?',
                           (name, conn['host'], conn['port'], conn['user'], sealed, conn['database'],
                            conn['sslMode'], conn['sslCa'], now, profile_id))
                return {'ok': True, 'id': profile_id, 'updatedAt': now}
            profile_id = uuid.uuid4().hex
            # 空密码也存空串，UI 用 hasPassword 区分“没配过”和“确实为空”
            sealed = _seal(conn['password']) if conn['password'] else ''
            db.execute('INSERT INTO mysql_conns(id, name, host, port, user, password, database, ssl_mode, ssl_ca, created_at, updated_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                       (profile_id, name, conn['host'], conn['port'], conn['user'], sealed, conn['database'],
                        conn['sslMode'], conn['sslCa'], now, now))
            return {'ok': True, 'id': profile_id, 'updatedAt': now}
    except SqlExecError as ex:
        return {'ok': False, 'error': ex.message}
    except (OSError, sqlite3.Error) as ex:
        return {'ok': False, 'error': f'保存连接配置失败：{ex}'}


def delete_profile(profile_id):
    try:
        with _lock, closing(_connect()) as db, db:
            _ensure_schema(db)
            row = db.execute('SELECT id FROM mysql_conns WHERE id = ?', (str(profile_id),)).fetchone()
            if not row:
                return {'ok': False, 'error': '连接配置不存在'}
            db.execute('DELETE FROM mysql_conns WHERE id = ?', (str(profile_id),))
            return {'ok': True}
    except (OSError, sqlite3.Error) as ex:
        return {'ok': False, 'error': f'删除连接配置失败：{ex}'}


def _resolve(payload):
    '''profileId 优先级高于手填参数：命中的记录用库里的密码，其余字段仍可被 payload 覆盖。'''
    payload = payload or {}
    profile_id = str(payload.get('profileId') or '').strip()
    stored = None
    if profile_id:
        with _lock, closing(_connect()) as db, db:
            _ensure_schema(db)
            row = db.execute('SELECT host, port, user, password, database, ssl_mode, ssl_ca FROM mysql_conns WHERE id = ?', (profile_id,)).fetchone()
        if not row:
            raise SqlExecError('NO_PROFILE', '连接配置不存在')
        stored = {'host': row[0], 'port': row[1], 'user': row[2], 'database': row[4], 'sealed': row[3],
                  'sslMode': row[5], 'sslCa': row[6]}
    merged = dict(payload)
    if stored:
        for key in ('host', 'port', 'user', 'database'):
            if not str(merged.get(key) or '').strip():
                merged[key] = stored[key]
        if not str(merged.get('sslMode') or '').strip():
            merged['sslMode'] = stored['sslMode']
        if 'sslCa' not in merged:
            merged['sslCa'] = stored['sslCa']
        if not str(merged.get('password') or '') and stored['sealed']:
            try:
                merged['password'] = _open(stored['sealed'])
            except Exception:
                raise SqlExecError('KEY_DECRYPT_FAILED', '本地保存的连接密码解不开，请重新填写并保存')
    return _normalize(merged)


# ---------------------------------------------------------------- SQL 预处理


def _scan_sql(sql):
    '''剥掉注释与字符串内容，只留结构字符，用于判首关键字和数语句条数。'''
    text = str(sql or '')
    out = []
    i = 0
    n = len(text)
    quote = ''
    while i < n:
        ch = text[i]
        if quote:
            if ch == quote:
                if i + 1 < n and text[i + 1] == quote and quote in ("'", '"'):
                    i += 2
                    continue
                quote = ''
            elif ch == '\\' and quote in ("'", '"'):
                i += 2
                continue
            out.append(' ')
            i += 1
            continue
        if ch in ("'", '"', '`'):
            quote = ch
            out.append(' ')
            i += 1
            continue
        if ch == '-' and i + 1 < n and text[i + 1] == '-' and (i + 2 >= n or text[i + 2].isspace()):
            while i < n and text[i] != '\n':
                i += 1
            out.append(' ')
            continue
        if ch == '#':
            while i < n and text[i] != '\n':
                i += 1
            out.append(' ')
            continue
        if ch == '/' and i + 1 < n and text[i + 1] == '*':
            end = text.find('*/', i + 2)
            i = n if end < 0 else end + 2
            out.append(' ')
            continue
        if ch == ';':
            out.append(';')
            i += 1
            continue
        out.append(ch)
        i += 1
    return ''.join(out)


def classify(sql):
    '''返回 {'kind': 'read'|'write', 'keyword': 首关键字, 'statements': 条数}。'''
    sig = _scan_sql(sql)
    non_empty = [seg for seg in sig.split(';') if seg.strip()]
    if not non_empty:
        return {'kind': 'read', 'keyword': '', 'statements': 0}
    body = non_empty[0].strip()
    match = re.match(r'[A-Za-z]+', body)
    keyword = match.group(0).lower() if match else ''
    if keyword in READ_KEYWORDS:
        kind = 'read'
    elif keyword == 'with':
        # CTE 后面可能是 SELECT 也可能接 INSERT/UPDATE/DELETE，按主体里有没有写关键字定
        kind = 'write' if re.search(r'\b(insert|update|delete|replace|merge)\b', body, re.I) else 'read'
    else:
        # 写关键字、会话/事务语句、认不出来的，一律按写处理，让用户确认后再发
        kind = 'write'
    return {'kind': kind, 'keyword': keyword, 'statements': len(non_empty)}


def _cell(value):
    if value is None:
        return None
    if isinstance(value, decimal.Decimal):
        return str(value)
    if isinstance(value, datetime.datetime):
        return value.isoformat(sep=' ', timespec='seconds')
    if isinstance(value, (datetime.date, datetime.time)):
        return value.isoformat()
    if isinstance(value, (bytes, bytearray, memoryview)):
        raw = bytes(value)
        return f'<binary {len(raw)}B>'
    if isinstance(value, str) and len(value) > MAX_CELL_CHARS:
        return value[:MAX_CELL_CHARS] + '…'
    if isinstance(value, (int, float, bool)):
        return value
    return str(value)


# ---------------------------------------------------------------- 执行


def _certifi_ca():
    try:
        import certifi
    except ImportError:
        return ''
    return certifi.where()


def _ssl_kwargs(conn):
    '''auto 交给驱动（先尝试 TLS、允许降级、不校验）；require 强制 TLS 不校验；verify 校验证书链。

    注意 pymysql 1.2 的坑：单独传 ssl_verify_cert=False 不会建 SSL context（条件表达式里
    False 判定为假），必须同时给 ssl_ca 才真正要求 TLS；实测该组合 cipher 有值。
    '''

    mode = conn.get('sslMode') or 'auto'
    if mode == 'auto':
        return {}
    ca = os.path.expanduser(conn.get('sslCa') or _certifi_ca())
    if not ca or not os.path.exists(ca):
        raise SqlExecError('INVALID', 'SSL 需要 CA 证书：没找到内置 certifi 证书，请填写 CA 路径')
    if mode == 'require':
        return {'ssl_ca': ca, 'ssl_verify_cert': False}
    return {'ssl_ca': ca, 'ssl_verify_cert': True, 'ssl_verify_identity': False}


def _connect_mysql(conn):
    try:
        import pymysql
    except ImportError:
        raise SqlExecError('NO_DRIVER', '缺少 PyMySQL 依赖，请重新安装 pyflow 的 Python 依赖')
    try:
        return pymysql.connect(
            host=conn['host'], port=conn['port'], user=conn['user'],
            password=conn['password'], database=conn['database'] or None,
            charset='utf8mb4', connect_timeout=CONNECT_TIMEOUT,
            read_timeout=READ_TIMEOUT, write_timeout=WRITE_TIMEOUT,
            autocommit=True, cursorclass=pymysql.cursors.SSCursor,
            **_ssl_kwargs(conn),
        )
    except SqlExecError:
        raise
    except Exception as ex:
        raise SqlExecError('CONNECT', _friendly(ex))


def _friendly(ex):
    '''把驱动异常翻成一句人话，同时保留原始码，别吞。'''
    args = getattr(ex, 'args', ())
    code = args[0] if args and isinstance(args[0], int) else None
    message = args[1] if len(args) > 1 else str(ex)
    # pymysql 把 TLS 失败也塞进 2003，直接按“连不上”报会把人带沟里
    low = str(message).lower()
    if 'certificate verify failed' in low:
        return 'TLS 证书校验失败：服务端证书不受信任（自签或 CA 不匹配），可改用「强制加密」或填写正确 CA'
    if code == 2003 and ('ssl' in low or 'tls' in low):
        return f'TLS 握手失败（2003）：{str(message)[:200]}'
    known = {
        2003: '连不上 MySQL：主机/端口不对，或服务没开',
        1045: '认证失败：用户名或密码不对',
        1049: '数据库不存在',
        1044: '当前账号没有该库的权限',
        1130: 'MySQL 不允许该主机连接（bind-address / 授权主机限制）',
    }
    if code in known:
        return f'{known[code]}（{code}）'
    if code is not None:
        return f'MySQL 报错 {code}：{message}'
    return str(message)


def test(payload=None):
    payload = payload or {}
    try:
        conn = _resolve(payload)
        started = time.perf_counter()
        handle = _connect_mysql(conn)
        try:
            with handle.cursor() as cursor:
                cursor.execute('SELECT VERSION()')
                version = (cursor.fetchone() or [''])[0]
        finally:
            handle.close()
        return {'ok': True, 'serverVersion': str(version), 'elapsedMs': round((time.perf_counter() - started) * 1000)}
    except SqlExecError as ex:
        return {'ok': False, 'error': ex.message, 'errorCode': ex.code}
    except Exception as ex:
        return {'ok': False, 'error': _friendly(ex)}


def _payload_sql(payload):
    sql = str(payload.get('sql') or '')
    if not sql.strip():
        raise SqlExecError('EMPTY_SQL', '没有可执行的 SQL')
    if len(sql) > MAX_SQL_CHARS:
        raise SqlExecError('SQL_TOO_LONG', f'SQL 超过 {MAX_SQL_CHARS} 字符')
    return sql


def execute(payload=None):
    payload = payload or {}
    try:
        sql = _payload_sql(payload)
        info = classify(sql)
        if info['statements'] > 1:
            return {'ok': False, 'error': '一次只执行一条语句：检测到多条，请拆开逐条执行', 'errorCode': 'MULTI_STATEMENT'}
        if info['statements'] == 0:
            return {'ok': False, 'error': '没有可执行的 SQL', 'errorCode': 'EMPTY_SQL'}
        if info['kind'] == 'write' and not payload.get('confirmWrite'):
            return {'ok': False, 'needConfirm': True, 'kind': 'write', 'keyword': info['keyword'],
                    'error': '这条不是查询，执行后立即提交且无法回滚，需要先确认', 'errorCode': 'NEED_CONFIRM'}
        conn = _resolve(payload)
        started = time.perf_counter()
        handle = _connect_mysql(conn)
        try:
            # 连接统一用 SSCursor，不把结果全部拉进内存：只取 501 行，多的一行用来判“还有更多”
            with handle.cursor() as cursor:
                cursor.execute(sql)
                columns = []
                rows = []
                truncated = False
                if cursor.description:
                    columns = [{'name': item[0]} for item in cursor.description]
                    fetched = cursor.fetchmany(MAX_ROWS + 1)
                    truncated = len(fetched) > MAX_ROWS
                    rows = [[_cell(value) for value in row] for row in fetched[:MAX_ROWS]]
                row_count = len(rows)
                affected = 0 if cursor.description else max(cursor.rowcount, 0)
                applied = info['kind'] == 'write'
                if applied:
                    # 只读语句不 commit：SSCursor 还没读完结果时发 COMMIT 会打乱协议
                    try:
                        handle.commit()
                    except Exception:
                        # autocommit 已开，commit 只是兜底；失败不掩盖主结果
                        pass
                result = {
                    'ok': True, 'kind': info['kind'], 'keyword': info['keyword'],
                    'columns': columns, 'rows': rows, 'rowCount': row_count,
                    'affectedRows': affected,
                    'truncated': truncated, 'maxRows': MAX_ROWS, 'applied': applied,
                    'elapsedMs': round((time.perf_counter() - started) * 1000),
                }
                # 连接用完即关，use 的副作用只在本次会话里；把库名回给前端，由弹框改默认库，
                # 否则下次执行又是没有库的状态，等于这次切库白切
                if info['keyword'] == 'use':
                    try:
                        with handle.cursor() as cursor2:
                            cursor2.execute('SELECT DATABASE()')
                            fetched = cursor2.fetchone()
                        result['currentDatabase'] = (fetched[0] or '') if fetched else ''
                    except Exception:
                        result['currentDatabase'] = ''
                return result
        finally:
            handle.close()
    except SqlExecError as ex:
        return {'ok': False, 'error': ex.message, 'errorCode': ex.code}
    except Exception as ex:
        return {'ok': False, 'error': _friendly(ex), 'errorCode': 'MYSQL'}
