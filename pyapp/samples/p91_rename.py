#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''
FilePath: pyapp/p91_rename.py
Description: 批量重命名（场景私有：同目录改基本名，两阶段执行、可撤销、可恢复）

口径（_todo/20261207-rn.md）：
- 规则与文件操作全部在这里，前端只提交规则、显示计划；
- 只改同一目录下的基本名，不移动、不改内容、不跟随符号链接；
- 执行分两拍：先全部 src→临时名，再临时名→目标名，天然解掉链与环；
- 执行前写批次日志（<配置目录>/rename_undo），每步更新，崩溃后能对账恢复；
- 目标已存在、批内多对一、源文件在预览后被改，一律拒绝或整组回退，绝不覆盖。
'''

import json
import os
import re
import sqlite3
import time
from contextlib import closing
from datetime import datetime
import unicodedata
import uuid
import threading

import p00_home

def undo_dir():
    return p00_home.path('rename_undo')


def selection_db():
    return p00_home.path('rename.sqlite3')
LOG_KEEP = 20

PLACEHOLDER_RE = re.compile(r'{([^{}]*)}')
VALID_PLACEHOLDERS = ('name', 'parent', 'seq', 'date')
_DATE_TOKENS = (('YYYY', '%Y'), ('MM', '%m'), ('DD', '%d'), ('HH', '%H'), ('mm', '%M'), ('ss', '%S'))

_WIN_RESERVED = {'CON', 'PRN', 'AUX', 'NUL'} | {f'COM{i}' for i in range(1, 10)} | {f'LPT{i}' for i in range(1, 10)}
_WIN_BAD_CHARS = set('<>:"/\\|?*')

_lock = threading.Lock()
_plans = {}
_jobs = {}
_WRITE_COUNT = 0
_selection_lock = threading.Lock()


def selection(payload=None):
    '''只持久化本页添加的目录及展开条件；空列表用于忘记目录。'''
    try:
        state = None
        if payload is not None:
            if not isinstance(payload, dict):
                return {'ok': False, 'error': '文件夹配置无效'}
            folders = payload.get('folders', [])
            if not isinstance(folders, list) or any(not isinstance(path, str) or not path.strip() for path in folders):
                return {'ok': False, 'error': '文件夹列表无效'}
            unique = {}
            for path in folders:
                path = os.path.abspath(path)
                unique.setdefault(os.path.normcase(path), path)
            state = {'folders': list(unique.values()), 'recursive': bool(payload.get('recursive')),
                     'include': str(payload.get('include') or ''), 'exclude': str(payload.get('exclude') or '')}
        with _selection_lock:
            os.makedirs(os.path.dirname(selection_db()), exist_ok=True)
            with closing(sqlite3.connect(selection_db(), timeout=5)) as db, db:
                db.execute('CREATE TABLE IF NOT EXISTS rename_selection (id INTEGER PRIMARY KEY CHECK(id = 1), state TEXT NOT NULL)')
                if state is not None:
                    db.execute('INSERT INTO rename_selection VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET state = excluded.state',
                               (json.dumps(state, ensure_ascii=False),))
                row = db.execute('SELECT state FROM rename_selection WHERE id = 1').fetchone()
                return {'ok': True, **(json.loads(row[0]) if row else {'folders': [], 'recursive': False, 'include': '', 'exclude': ''})}
    except (OSError, sqlite3.Error, ValueError, TypeError) as ex:
        return {'ok': False, 'error': f'保存或读取文件夹失败：{ex}'}


def matching(payload):
    '''识别已符合模板结构的文件，不按本批序号或修改时间重新比对；name 允许任意非空文字。'''
    template = (payload.get('template') or '').strip()
    matched = []
    for path in payload.get('paths') or []:
        stem = os.path.splitext(os.path.basename(path))[0]
        parts, names, dates = [], [], []
        end = 0
        try:
            for index, placeholder in enumerate(PLACEHOLDER_RE.finditer(template)):
                parts.append(re.escape(template[end:placeholder.start()]))
                token = placeholder.group(1)
                group = f'p{index}'
                if token == 'name':
                    parts.append(f'(?P<{group}>.+?)')
                    names.append(group)
                elif token == 'parent':
                    parts.append(re.escape(os.path.basename(os.path.dirname(path))))
                elif token == 'seq' or token.startswith('seq:'):
                    width = token.split(':', 1)[1] if ':' in token else '1'
                    if not width.isdigit() or not 1 <= int(width) <= 256:
                        raise ValueError('序号宽度无效')
                    parts.append('[0-9]{' + str(int(width)) + ',}')
                elif token == 'date' or token.startswith('date:'):
                    fmt = token.split(':', 1)[1] if ':' in token else 'YYYYMMDD'
                    date_parts, date_end = [], 0
                    for field in re.finditer('YYYY|MM|DD|HH|mm|ss', fmt):
                        date_parts.append(re.escape(fmt[date_end:field.start()]))
                        date_parts.append('[0-9]{4}' if field[0] == 'YYYY' else '[0-9]{2}')
                        date_end = field.end()
                    date_parts.append(re.escape(fmt[date_end:]))
                    parts.append(f'(?P<{group}>' + ''.join(date_parts) + ')')
                    strptime_format = fmt.replace('%', '%%')
                    for field, directive in _DATE_TOKENS:
                        strptime_format = strptime_format.replace(field, directive)
                    dates.append((group, strptime_format))
                else:
                    raise ValueError('未知占位符')
                end = placeholder.end()
            parts.append(re.escape(template[end:]))
            result = re.fullmatch(''.join(parts), stem) if template else None
            if result is None:
                continue
            for group, fmt in dates:
                datetime.strptime(result[group], fmt)
            if any(_preprocess(result[group], payload.get('trim'), payload.get('case'), payload.get('replacements')) != result[group] for group in names):
                continue
            matched.append(path)
        except (ValueError, RenameError, re.error):
            continue
    return {'ok': True, 'matchedPaths': matched}


class RenameError(Exception):
    def __init__(self, kind, message, path=''):
        super().__init__(message)
        self.kind = kind
        self.message = message
        self.path = path

    def as_dict(self):
        return {'kind': self.kind, 'message': self.message, 'path': self.path}


# ---------------------------------------------------------------- 基础工具

def _natural_key(text):
    '''自然排序：a2 排在 a10 前面'''
    parts = re.split(r'(\d+)', text.lower())
    return [(0, int(p), '') if p.isdigit() else (1, 0, p) for p in parts if p]


def _identity(path):
    st = os.stat(path)
    return {'size': st.st_size, 'mtime': st.st_mtime_ns, 'dev': st.st_dev, 'ino': st.st_ino}


def _same_identity(a, b):
    return (a['size'] == b['size'] and a['mtime'] == b['mtime']
            and a['dev'] == b['dev'] and a['ino'] == b['ino'])


def _is_windows():
    return os.name == 'nt'


def _dir_case_insensitive(directory, sample_name):
    '''判断目录是否大小写不敏感：拿一个已存在的名字换大小写再查一次'''
    other = sample_name.swapcase()
    if other == sample_name:
        return False
    a = os.path.join(directory, sample_name)
    b = os.path.join(directory, other)
    if not os.path.exists(b):
        return False
    try:
        return os.stat(a).st_ino == os.stat(b).st_ino and os.stat(a).st_dev == os.stat(b).st_dev
    except OSError:
        return False


def _norm(name, insensitive):
    name = unicodedata.normalize('NFC', name)
    return name.casefold() if insensitive else name


def _check_name(name, path, directory):
    '''校验新基本名：非空、不含分隔符、平台非法字符/保留名/长度'''
    if not name:
        raise RenameError('name', '新名称是空的', path)
    if '/' in name or '\\' in name:
        raise RenameError('name', '只能改基本名，不能带路径分隔符', path)
    if _is_windows():
        if any(ch in _WIN_BAD_CHARS for ch in name):
            raise RenameError('name', f'名称含 Windows 非法字符：{name}', path)
        if name.endswith(' ') or name.endswith('.'):
            raise RenameError('name', f'名称不能以空格或点结尾：{name!r}', path)
        stem = name.split('.')[0].upper()
        if stem in _WIN_RESERVED:
            raise RenameError('name', f'Windows 保留名：{name}', path)
        if len(os.path.join(directory, name)) >= 260:
            raise RenameError('name', f'完整路径超过 260 字符：{name}', path)


def _format_date(mtime, fmt):
    text = fmt or 'YYYYMMDD'
    for token, percent in _DATE_TOKENS:
        text = text.replace(token, percent)
    return time.strftime(text, time.localtime(mtime))


def _render(template, entry, seq):
    '''渲染模板，未知占位一律报错，不做"忽略"'''
    def repl(match):
        token = match.group(1)
        if token == 'name':
            return entry['stem']
        if token == 'parent':
            return os.path.basename(os.path.dirname(entry['src']))
        if token == 'date':
            return _format_date(entry['_mtime'], 'YYYYMMDD')
        if token.startswith('date:'):
            return _format_date(entry['_mtime'], token.split(':', 1)[1])
        if token == 'seq':
            return str(seq)
        if token.startswith('seq:'):
            width = token.split(':', 1)[1]
            if not width.isdigit() or int(width) < 1:
                raise RenameError('template', f'序号宽度不合法：{{{token}}}', entry['src'])
            return str(seq).zfill(int(width))
        raise RenameError('template', f'未知占位符：{{{token}}}', entry['src'])

    return PLACEHOLDER_RE.sub(repl, template)


def _preprocess(stem, trim, case, replacements):
    if trim:
        stem = stem.strip()
    for item in replacements or []:
        old = item.get('from')
        new = item.get('to') or ''
        if not old:
            raise RenameError('rule', '替换规则的“查找”不能为空')
        stem = stem.replace(old, new)
    if case == 'lower':
        stem = stem.lower()
    elif case == 'upper':
        stem = stem.upper()
    return stem


def _split_name(filename):
    stem, ext = os.path.splitext(filename)
    return stem, ext


# ---------------------------------------------------------------- 展开

def _match(name, pattern):
    '''只支持 *.ext 与 * 通配，够用且不会误伤'''
    if not pattern:
        return False
    pattern = pattern.strip().lower()
    escaped = re.escape(pattern).replace('\\*', '.*')
    return re.match(f'^{escaped}$', name.lower()) is not None


def expand(payload):
    '''把拖进来的文件/文件夹扩成候选列表；空目录不报错，直接跳过'''
    files = [p for p in (payload.get('files') or []) if p]
    folders = [p for p in (payload.get('folders') or []) if p]
    recursive = bool(payload.get('recursive'))
    include = (payload.get('include') or '').strip()
    exclude = (payload.get('exclude') or '').strip()

    collected = []
    skipped = []

    def accept(name):
        if include and not _match(name, include):
            return False
        if exclude and _match(name, exclude):
            return False
        return True

    for path in files:
        if os.path.islink(path):
            skipped.append({'path': path, 'reason': '不跟随符号链接'})
            continue
        if not os.path.isfile(path):
            skipped.append({'path': path, 'reason': '不是普通文件'})
            continue
        if not accept(os.path.basename(path)):
            skipped.append({'path': path, 'reason': '被过滤规则排除'})
            continue
        collected.append(path)

    for folder in folders:
        if not os.path.isdir(folder):
            skipped.append({'path': folder, 'reason': '文件夹不存在'})
            continue
        if recursive:
            for root, _dirs, names in os.walk(folder):
                for name in names:
                    full = os.path.join(root, name)
                    if os.path.islink(full):
                        skipped.append({'path': full, 'reason': '不跟随符号链接'})
                        continue
                    if accept(name):
                        collected.append(full)
        else:
            for entry in os.scandir(folder):
                if entry.is_symlink():
                    skipped.append({'path': entry.path, 'reason': '不跟随符号链接'})
                    continue
                if entry.is_file() and accept(entry.name):
                    collected.append(entry.path)

    seen = {}
    for path in collected:
        seen[os.path.abspath(path)] = True
    unique = []

    items = []
    for path in seen:
        real = os.path.abspath(path)
        try:
            st = os.stat(real)
        except OSError:
            skipped.append({'path': real, 'reason': '读不到文件信息'})
            continue
        items.append((os.path.basename(real), real, st))

    items.sort(key=lambda row: (_natural_key(row[0]), row[1]))
    result = []
    for name, real, st in items:
        unique.append(real)
        result.append({
            'path': real,
            'name': name,
            'size': st.st_size,
            'mtime': int(st.st_mtime),
            'mtimeText': time.strftime('%Y-%m-%d %H:%M', time.localtime(st.st_mtime)),
        })

    return {'ok': True, 'files': result, 'skipped': skipped}


# ---------------------------------------------------------------- 计划

def plan(payload):
    paths = [p for p in (payload.get('paths') or []) if p]
    raw_template = payload.get('template')
    template = (raw_template or '').strip()
    if not template:
        return {'ok': False, 'errors': [{'kind': 'template', 'message': '命名模板不能为空', 'path': ''}]}
    seq_start = int(payload.get('seqStart') or 1)
    seq_step = int(payload.get('seqStep') or 1)
    trim = bool(payload.get('trim'))
    case = payload.get('case') or 'none'
    replacements = payload.get('replacements') or []

    if not paths:
        return {'ok': False, 'errors': [{'kind': 'input', 'message': '没有选择文件', 'path': ''}]}

    entries = []
    errors = []
    dirs = {}
    planned = 0

    for index, path in enumerate(paths):
        real = os.path.abspath(path)
        if not os.path.isfile(real):
            errors.append({'kind': 'format', 'message': '文件不存在或不是普通文件', 'path': real})
            continue
        if os.path.islink(real):
            errors.append({'kind': 'format', 'message': '不跟随符号链接', 'path': real})
            continue

        st = os.stat(real)
        directory = os.path.dirname(real)
        stem, ext = _split_name(os.path.basename(real))
        insensitive = dirs.setdefault(directory, _dir_case_insensitive(directory, os.path.basename(real)))

        entry = {
            'src': real,
            'dir': directory,
            'ext': ext,
            'stem': stem,
            '_mtime': st.st_mtime,
            'identity': _identity(real),
            'index': index,
        }
        try:
            entry['stem'] = _preprocess(stem, trim, case, replacements)
        except RenameError as ex:
            errors.append(ex.as_dict())
            continue

        try:
            rendered = _render(template, entry, seq_start + planned * seq_step)
        except RenameError as ex:
            errors.append(ex.as_dict())
            continue

        target_name = rendered + ext
        try:
            _check_name(target_name, real, directory)
        except RenameError as ex:
            errors.append(ex.as_dict())
            continue

        entry['dst'] = os.path.join(directory, target_name)
        entry['name'] = target_name
        entry['insensitive'] = insensitive
        entry['_key'] = _norm(target_name, insensitive)
        entry['_src_key'] = _norm(os.path.basename(real), insensitive)
        entries.append(entry)
        planned += 1

    # 批内目标重复（同一目录下多对一）
    by_target = {}
    for entry in entries:
        key = (entry['dir'], entry['_key'])
        if key in by_target:
            errors.append({'kind': 'conflict', 'path': entry['src'],
                           'message': f'两条规则指向同一目标名：{entry["name"]}'})
        by_target[key] = entry

    # 外部占用：目录里已有该名字，且不是本批要改的文件
    src_keys = {(e['dir'], e['_src_key']) for e in entries}
    scanned = {}
    for entry in entries:
        directory = entry['dir']
        if directory not in scanned:
            try:
                scanned[directory] = {_norm(name, entry['insensitive']): name for name in os.listdir(directory)}
            except OSError:
                scanned[directory] = {}
        existing = scanned[directory].get(entry['_key'])
        if existing is None:
            continue
        if (directory, entry['_key']) in src_keys:
            continue                       # 命中本批其它文件的现名 → 链/环，两阶段能解
        errors.append({'kind': 'conflict', 'path': entry['src'],
                       'message': f'目标已存在且不属于本批：{existing}'})

    errors.sort(key=lambda item: item.get('path', ''))
    if errors:
        return {'ok': False, 'errors': errors, 'entries': _public_entries(entries)}

    plan_id = uuid.uuid4().hex[:12]
    with _lock:
        _plans[plan_id] = {
            'id': plan_id,
            'created': time.monotonic(),
            'entries': entries,
            'template': template,
        }
        for key in sorted(_plans, key=lambda k: _plans[k]['created'])[:-10]:
            _plans.pop(key, None)

    return {'ok': True, 'planId': plan_id, 'entries': _public_entries(entries),
            'changed': sum(1 for e in entries if e['name'] != os.path.basename(e['src']))}


def _public_entries(entries):
    return [{
        'index': e['index'],
        'src': e['src'],
        'name': os.path.basename(e['src']),
        'target': e['dst'],
        'targetName': e['name'],
        'changed': e['name'] != os.path.basename(e['src']),
    } for e in entries]


# ---------------------------------------------------------------- 日志

def _log_path(batch_id):
    return os.path.join(undo_dir(), f'{batch_id}.json')


def _write_log(log):
    os.makedirs(undo_dir(), exist_ok=True)
    path = _log_path(log['id'])
    tmp = f'{path}.tmp'
    data = json.dumps(log, ensure_ascii=False, indent=1)
    with open(tmp, 'w', encoding='utf-8') as fp:
        fp.write(data)
        fp.flush()
        os.fsync(fp.fileno())
    os.replace(tmp, path)
    global _WRITE_COUNT
    _WRITE_COUNT += 1
    if _WRITE_COUNT % 20 == 1:
        _prune_logs()


def _prune_logs():
    try:
        files = [os.path.join(undo_dir(), name) for name in os.listdir(undo_dir()) if name.endswith('.json')]
    except OSError:
        return
    files.sort(key=lambda p: os.path.getmtime(p), reverse=True)
    for path in files[LOG_KEEP:]:
        try:
            with open(path, encoding='utf-8') as fp:
                log = json.load(fp)
            # 含待恢复成员的日志不按最近 N 份删除
            if any(e.get('stage') == 'tmp' for e in log.get('entries', [])):
                continue
            if log.get('state') in ('planned', 'applying', 'undoing'):
                continue
            os.remove(path)
        except (OSError, ValueError):
            continue


def _load_log(batch_id):
    path = _log_path(batch_id)
    if not os.path.isfile(path):
        raise RenameError('batch', '批次日志不存在', path)
    try:
        with open(path, encoding='utf-8') as fp:
            return json.load(fp)
    except ValueError:
        raise RenameError('batch', '批次日志损坏', path)


def batches():
    logs = []
    if os.path.isdir(undo_dir()):
        for name in os.listdir(undo_dir()):
            if not name.endswith('.json'):
                continue
            try:
                with open(os.path.join(undo_dir(), name), encoding='utf-8') as fp:
                    log = json.load(fp)
            except (OSError, ValueError):
                continue
            logs.append({
                'id': log['id'], 'createdAt': log.get('createdAt'),
                'state': log.get('state'), 'counts': log.get('counts', {}),
                'needsRecovery': any(e.get('stage') == 'tmp' for e in log.get('entries', [])),
            })
    logs.sort(key=lambda item: item.get('createdAt') or '', reverse=True)
    return {'ok': True, 'batches': logs}


# ---------------------------------------------------------------- 执行

def _move(src, dst):
    '''排他的改名：目标存在就失败，绝不覆盖'''
    if os.path.lexists(dst):
        raise RenameError('conflict', f'目标已存在：{dst}', src)
    os.rename(src, dst)


def start_apply(plan_id):
    with _lock:
        plan_item = _plans.get(plan_id)
    if not plan_item:
        return {'ok': False, 'error': {'kind': 'plan', 'message': '计划不存在或已过期，请重新预览'}}

    entries = plan_item['entries']
    # 预览之后源文件被改过就整批作废
    for entry in entries:
        try:
            if not _same_identity(entry['identity'], _identity(entry['src'])):
                return {'ok': False, 'error': {'kind': 'source',
                                               'message': f'源文件在预览后被修改：{entry["src"]}'}}
        except OSError:
            return {'ok': False, 'error': {'kind': 'source', 'message': f'源文件不见了：{entry["src"]}'}}

    batch_id = uuid.uuid4().hex[:12]
    log = {
        'id': batch_id,
        'createdAt': time.strftime('%Y-%m-%dT%H:%M:%S'),
        'state': 'planned',
        'entries': [{
            'src': e['src'], 'tmp': f'{e["src"]}~rename~{batch_id}',
            'dst': e['dst'], 'stage': 'src',
            'identity': e['identity'], 'insensitive': e['insensitive'],
        } for e in entries if e['name'] != os.path.basename(e['src'])],
    }
    _write_log(log)

    if not log['entries']:
        log['state'] = 'done'
        log['counts'] = {'dst': 0}
        _write_log(log)
        with _lock:
            _plans.pop(plan_id, None)
        return {'ok': True, 'empty': True, 'batchId': batch_id, 'total': 0,
                'jobId': '', 'message': '所有文件的新名与原一致，无需执行'}

    # 计划一次性：开工即消费，防止同一个 planId 重复提交
    with _lock:
        _plans.pop(plan_id, None)

    job_id = uuid.uuid4().hex[:12]
    job = {'id': job_id, 'batchId': batch_id, 'state': 'running', 'phase': 'prepare',
           'processed': 0, 'total': len(log['entries']), 'errors': [], 'cancel': False}
    with _lock:
        _jobs[job_id] = job

    threading.Thread(target=_run_apply, args=(plan_item, log, job), name=f'rename-{job_id}',
                     daemon=True).start()
    return {'ok': True, 'jobId': job_id, 'batchId': batch_id, 'total': job['total']}


def _run_apply(plan_item, log, job):
    entries = log['entries']

    def fail(kind, message, path=''):
        job['errors'].append({'kind': kind, 'message': message, 'path': path})

    # 第一拍：src → 临时名（同目录，先把所有位置腾空）
    job['phase'] = 'stage1'
    log['state'] = 'applying'
    _write_log(log)
    for entry in entries:
        if job['cancel']:
            _rollback_all(entries, job)
            log['state'] = 'canceled'
            _write_log(log)
            job['state'] = 'canceled'
            return
        try:
            if not _same_identity(entry['identity'], _identity(entry['src'])):
                fail('source', '源文件在执行中被修改，停止该文件', entry['src'])
                continue
            _move(entry['src'], entry['tmp'])
            entry['stage'] = 'tmp'
            _write_log(log)
            job['processed'] += 1
        except (RenameError, OSError) as ex:
            fail('stage1', getattr(ex, 'message', str(ex)), entry['src'])

    # 第二拍：临时名 → 目标名
    job['phase'] = 'stage2'
    for entry in entries:
        if entry['stage'] != 'tmp':
            continue
        try:
            _move(entry['tmp'], entry['dst'])
            entry['stage'] = 'dst'
            _write_log(log)
        except (RenameError, OSError) as ex:
            fail('stage2', getattr(ex, 'message', str(ex)), entry['dst'])
            # 目标被别人占用：把文件退回原名，不留临时名
            try:
                _move(entry['tmp'], entry['src'])
                entry['stage'] = 'src'
                _write_log(log)
            except (RenameError, OSError):
                fail('rollback', '回退原名失败，保留临时名待恢复', entry['tmp'])

    counts = {}
    for entry in entries:
        counts[entry['stage']] = counts.get(entry['stage'], 0) + 1
    log['counts'] = counts

    if any(e['stage'] != 'dst' for e in entries):
        has_tmp = any(e['stage'] == 'tmp' for e in entries)
        log['state'] = 'failed' if not has_tmp else 'failed'
        job['state'] = 'failed' if not has_tmp else 'recovery'
    else:
        log['state'] = 'done'
        job['state'] = 'done'

    job['phase'] = 'finished'
    _write_log(log)


def _rollback_all(entries, job):
    for entry in entries:
        if entry['stage'] != 'tmp':
            continue
        try:
            _move(entry['tmp'], entry['src'])
            entry['stage'] = 'src'
        except (RenameError, OSError) as ex:
            job['errors'].append({'kind': 'rollback', 'message': getattr(ex, 'message', str(ex)),
                                  'path': entry['tmp']})


def status(job_id):
    with _lock:
        job = _jobs.get(job_id)
        if not job:
            return {'ok': False, 'error': {'kind': 'job', 'message': '任务不存在或已过期'}}
        snapshot = {k: job[k] for k in ('id', 'batchId', 'state', 'phase', 'processed', 'total')}
        snapshot['errors'] = list(job['errors'])
    snapshot['ok'] = True
    return snapshot


def cancel(job_id):
    with _lock:
        job = _jobs.get(job_id)
        if not job:
            return {'ok': False, 'error': {'kind': 'job', 'message': '任务不存在或已过期'}}
        job['cancel'] = True
    return {'ok': True, 'state': job['state']}


def recover(batch_id):
    '''崩溃/中断后对账：临时名的退回原名，已到目标名的保留'''
    log = _load_log(batch_id)
    rolled = 0
    kept = 0
    errors = []
    for entry in log['entries']:
        if entry['stage'] != 'tmp':
            continue
        try:
            if os.path.lexists(entry['tmp']) and not os.path.lexists(entry['src']):
                os.rename(entry['tmp'], entry['src'])
                entry['stage'] = 'src'
                rolled += 1
            elif os.path.lexists(entry['dst']):
                entry['stage'] = 'dst'
                kept += 1
            else:
                errors.append({'kind': 'recovery', 'message': '找不到临时文件也没到目标，需人工确认',
                               'path': entry['tmp']})
        except OSError as ex:
            errors.append({'kind': 'recovery', 'message': str(ex), 'path': entry['tmp']})
        _write_log(log)

    log['state'] = 'recovered' if not errors else 'failed'
    _write_log(log)
    return {'ok': not errors, 'rolled': rolled, 'kept': kept, 'errors': errors, 'batchId': batch_id}


def undo(batch_id):
    '''撤销：只处理已完成且文件身份仍匹配的成员，dst→临时名→原名'''
    log = _load_log(batch_id)
    if log.get('state') not in ('done', 'recovered'):
        return {'ok': False, 'error': {'kind': 'batch', 'message': f'批次状态 {log.get("state")} 不能撤销'}}

    done = [e for e in log['entries'] if e['stage'] == 'dst']
    if not done:
        return {'ok': False, 'error': {'kind': 'batch', 'message': '没有可撤销的成员'}}

    log['state'] = 'undoing'
    _write_log(log)
    errors = []
    rolled = 0

    # 第一拍：目标 → 撤销临时名，全部腾空
    for entry in done:
        entry['undoTmp'] = f'{entry["src"]}~undo~{log["id"]}'
        try:
            if not os.path.isfile(entry['dst']):
                raise RenameError('missing', '目标文件不见了', entry['dst'])
            if not _same_identity(entry['identity'], _identity(entry['dst'])):
                raise RenameError('changed', '文件在改名后被改动过，不自动撤销', entry['dst'])
            _move(entry['dst'], entry['undoTmp'])
        except (RenameError, OSError) as ex:
            errors.append({'kind': 'undo1', 'message': getattr(ex, 'message', str(ex)),
                           'path': entry['dst']})
        _write_log(log)

    # 第二拍：还原原名
    for entry in done:
        if not os.path.lexists(entry.get('undoTmp', '')):
            continue
        try:
            _move(entry['undoTmp'], entry['src'])
            entry['stage'] = 'src'
            rolled += 1
        except (RenameError, OSError) as ex:
            errors.append({'kind': 'undo2', 'message': getattr(ex, 'message', str(ex)),
                           'path': entry['src']})
            try:
                _move(entry['undoTmp'], entry['dst'])
                entry['stage'] = 'dst'
            except (RenameError, OSError):
                errors.append({'kind': 'undo2', 'message': '还原和回退都失败，保留临时名',
                               'path': entry['undoTmp']})
        _write_log(log)

    log['state'] = 'undo_done' if not errors else 'undo_failed'
    _write_log(log)
    return {'ok': not errors, 'rolled': rolled, 'errors': errors, 'batchId': batch_id}


def dispatch(action, payload):
    payload = payload or {}
    handlers = {
        'expand': expand,
        'plan': plan,
        'apply': lambda p: start_apply(p.get('planId')),
        'status': lambda p: status(p.get('jobId')),
        'cancel': lambda p: cancel(p.get('jobId')),
        'undo': lambda p: undo(p.get('batchId')),
        'recover': lambda p: recover(p.get('batchId')),
        'batches': lambda p: batches(),
    }
    handler = handlers.get(action)
    if not handler:
        return {'ok': False, 'error': {'kind': 'action', 'message': f'不支持的动作：{action}'}}
    try:
        return handler(payload)
    except RenameError as ex:
        return {'ok': False, 'error': ex.as_dict()}
