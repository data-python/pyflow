#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''
FilePath: pyapp/samples/p17_md_image.py
Description: Markdown 远程图片本地化（场景私有，_todo/20261207-md.md）

口径（都是硬规则，宁可报错也不猜）：
- 只处理标准行内图片 `![alt](dest "title")`；引用式 / HTML img / Obsidian `![[ ]]` /
  data URL 只列为未支持项，不假装处理过；
- 代码块（``` / ~~~ / 缩进）和行内 code 里的 `![...]` 一律不算图片；
- 只下 http/https；相对路径保持不动；原 URL（含查询串）当下载键，报告只给去掉查询串的展示名；
- 图先以完整文件发布（临时文件 → 原子换名），再改 Markdown；失败的图保留原链接；
- 改源文件前核对扫描时的摘要，先备份到 <配置目录>/md_backup/<批次>/，再写同目录临时文件、
  fsync、原子替换；字节级拼接，BOM 和 CRLF 原样保留；
- 单图 20MiB、整批 200MiB、500 个文件、2000 张图；4 并发是上限，可协作取消。
'''

import hashlib
import os
import re
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor

import p00_home

MAX_IMAGE_BYTES = 20 * 1024 * 1024
MAX_BATCH_BYTES = 200 * 1024 * 1024
MAX_FILES = 500
MAX_IMAGES = 2000
MAX_WORKERS = 4
CONNECT_TIMEOUT = 5
READ_TIMEOUT = 20
KEEP_PLANS = 20
KEEP_LOGS = 400
IMAGE_SUFFIXES = ('.md', '.markdown')
ASSETS_NAME_RE = re.compile(r'^[A-Za-z0-9._-]{1,64}$')
FENCE_RE = re.compile(r'^ {0,3}(`{3,}|~{3,})')
LIST_ITEM_RE = re.compile(r'^ {0,3}(?:[-*+]|\d+[.)])\s')

_lock = threading.Lock()
_plans = {}
_jobs = {}


class MdError(Exception):
    '''带 kind 的业务错误：前端和报告都要能说清是哪一类'''

    def __init__(self, kind, message, path=''):
        super().__init__(message)
        self.kind = kind
        self.message = message
        self.path = path

    def as_dict(self):
        return {'kind': self.kind, 'message': self.message, 'path': self.path}


# ---------------------------------------------------------------- 编码与摘要

def _sha256_bytes(data):
    return hashlib.sha256(data).hexdigest()


def _decode(raw):
    '''只接 UTF-8（含 BOM）；其他编码返回 (None, 原因)，不静默转码'''
    if raw.startswith(b'\xff\xfe') or raw.startswith(b'\xfe\xff'):
        return None, 'utf-16'
    if raw.startswith(b'\xff\xfe\x00\x00') or raw.startswith(b'\x00\x00\xfe\xff'):
        return None, 'utf-32'
    bom = raw.startswith(b'\xef\xbb\xbf')
    try:
        return raw.decode('utf-8'), ('bom' if bom else 'utf-8')
    except UnicodeDecodeError:
        return None, 'not-utf8'


def _display_url(url, limit=90):
    '''报告里不泄漏签名查询串：只留 scheme://host/path，查询串折成 ?…'''
    base = url.split('#', 1)[0]
    base = base.split('?', 1)[0]
    if len(base) > limit:
        base = base[:limit] + '…'
    return base + ('?…' if '?' in url else '')


# ---------------------------------------------------------------- 行内图片识别

def _mask_code_spans(line):
    '''返回行内 code 的 (start, end) 区间：多反引号分隔的整段都不算图片'''
    spans = []
    index = 0
    length = len(line)
    while index < length:
        if line[index] == '\\':
            index += 2
            continue
        if line[index] != '`':
            index += 1
            continue
        run = index
        while run < length and line[run] == '`':
            run += 1
        ticks = line[index:run]
        close = line.find(ticks, run)
        if close < 0:
            index = run
            continue
        spans.append((index, close + len(ticks)))
        index = close + len(ticks)
    return spans


def _in_spans(pos, spans):
    return any(start <= pos < end for start, end in spans)


def _parse_dest(line, start):
    '''从 `](` 之后解析目的地与标题，返回 (dest, dest_start, dest_end, end) 或 None'''
    index = start
    length = len(line)
    while index < length and line[index] in ' \t':
        index += 1
    if index >= length:
        return None

    dest_start = index
    if line[index] == '<':
        close = line.find('>', index + 1)
        if close < 0:
            return None
        dest = line[index + 1:close]
        dest_start, dest_end = index + 1, close
        index = close + 1
    else:
        depth = 0
        while index < length:
            char = line[index]
            if char == '\\':
                index += 2
                continue
            if char == '(':
                depth += 1
            elif char == ')':
                if depth == 0:
                    break
                depth -= 1
            elif char in ' \t':
                break
            index += 1
        dest_end = index
        dest = line[dest_start:dest_end]
        if not dest:
            return None

    while index < length and line[index] in ' \t':
        index += 1
    if index < length and line[index] in '"\'':
        quote = line[index]
        close = index + 1
        while close < length:
            if line[close] == '\\':
                close += 2
                continue
            if line[close] == quote:
                break
            close += 1
        if close >= length:
            return None
        index = close + 1
        while index < length and line[index] in ' \t':
            index += 1
    if index >= length or line[index] != ')':
        return None
    return dest, dest_start, dest_end, index + 1


def _scan_line(line):
    '''返回该行的 (图片列表, 未支持形式列表)；两者都只带行内位置'''
    images = []
    unsupported = []
    spans = _mask_code_spans(line)
    index = 0
    length = len(line)

    while index < length:
        if line[index] == '\\':
            index += 2
            continue
        # Obsidian 嵌入 ![[a.png]] —— 先认出来，别当成标准图片
        if line.startswith('![[', index):
            close = line.find(']]', index)
            if close < 0:
                break
            unsupported.append({'form': 'wiki', 'text': line[index:close + 2]})
            index = close + 2
            continue
        if not line.startswith('![', index) or _in_spans(index, spans):
            index += 1
            continue

        alt_start = index + 2
        close = alt_start
        while close < length:
            if line[close] == '\\':
                close += 2
                continue
            if line[close] == ']':
                break
            close += 1
        if close >= length:
            unsupported.append({'form': 'multiline', 'text': line[index:index + 40]})
            break

        alt = line[alt_start:close]
        cursor = close + 1
        while cursor < length and line[cursor] in ' \t':
            cursor += 1
        if cursor >= length:
            # 只有 ![alt]，没有目的地 → 引用式（或残缺），不按多行处理
            unsupported.append({'form': 'reference', 'text': line[index:index + 40]})
            break
        if line[cursor] != '(':
            # ![alt][id] / ![alt] 都是引用式，未支持
            unsupported.append({'form': 'reference', 'text': line[index:cursor + 1]})
            index = cursor + 1
            continue

        parsed = _parse_dest(line, cursor + 1)
        if not parsed:
            unsupported.append({'form': 'multiline', 'text': line[index:index + 40]})
            index = cursor + 1
            continue
        dest, dest_start, dest_end, end = parsed
        images.append({'alt': alt, 'dest': dest, 'start': dest_start, 'end': dest_end,
                       'syntax': line[index:end]})
        index = end
    return images, unsupported


def _scan_text(text):
    '''按行扫，跳过 fenced / 缩进代码块；行内 code 交给 _scan_line'''
    images = []
    unsupported = []
    fence = ''
    fence_len = 0
    prev_blank = True
    in_list = False

    offset = 0
    for line_no, raw_line in enumerate(text.split('\n'), start=1):
        line = raw_line.rstrip('\r')
        # 行内位置要换成全文位置，否则多行笔记里每一行都从 0 开始算
        base = offset
        offset += len(raw_line) + 1
        match = FENCE_RE.match(line)
        if fence:
            if match and match.group(1)[0] == fence and len(match.group(1)) >= fence_len:
                fence = ''
                fence_len = 0
            prev_blank = line.strip() == ''
            continue
        if match:
            fence = match.group(1)[0]
            fence_len = len(match.group(1))
            prev_blank = False
            continue

        stripped = line.lstrip(' ')
        indent = len(line) - len(stripped)
        if stripped.strip() and indent >= 4 and prev_blank and not in_list:
            # 缩进代码块：整段都不是正文（列表里缩进的是列表内容，不算代码）
            prev_blank = False
            continue

        for item in _scan_html(line):
            unsupported.append({**item, 'line': line_no})

        line_images, line_unsupported = _scan_line(line)
        for item in line_images:
            images.append({**item, 'line': line_no,
                           'start': item['start'] + base, 'end': item['end'] + base})
        for item in line_unsupported:
            unsupported.append({**item, 'line': line_no})

        if line.strip():
            in_list = bool(LIST_ITEM_RE.match(line))
        prev_blank = line.strip() == ''
    return images, unsupported


def _scan_html(line):
    '''HTML <img src> 只登记为未支持，不解析'''
    found = []
    for match in re.finditer(r'<img\b[^>]*>', line, flags=re.IGNORECASE):
        found.append({'form': 'html', 'text': match.group(0)[:60]})
    return found


# ---------------------------------------------------------------- 扫描

def _walk(dir_path, recursive):
    '''不跟随符号链接；非递归只看这一层'''
    entries = []
    if recursive:
        for root, dirs, files in os.walk(dir_path, followlinks=False):
            dirs[:] = [item for item in dirs if not os.path.islink(os.path.join(root, item))]
            for name in files:
                if name.lower().endswith(IMAGE_SUFFIXES):
                    entries.append(os.path.join(root, name))
    else:
        for name in sorted(os.listdir(dir_path)):
            full = os.path.join(dir_path, name)
            if os.path.isfile(full) and not os.path.islink(full) and name.lower().endswith(IMAGE_SUFFIXES):
                entries.append(full)
    return sorted(entries)


def _classify(dest):
    lowered = dest.strip().lower()
    if lowered.startswith('data:'):
        return 'data-url'
    if lowered.startswith('http://') or lowered.startswith('https://'):
        return 'remote'
    if re.match(r'^[a-z][a-z0-9+.-]*:', lowered):
        return 'scheme'
    return 'local'


def scan(payload):
    payload = payload or {}
    dir_path = payload.get('dir') or ''
    recursive = bool(payload.get('recursive'))
    assets = (payload.get('assets') or 'assets').strip().strip('/\\')

    if not dir_path:
        raise MdError('dir', '没有选择笔记目录')
    if not os.path.isdir(dir_path):
        raise MdError('dir', f'目录不存在：{dir_path}', dir_path)
    if not ASSETS_NAME_RE.match(assets):
        raise MdError('assets', 'assets 目录名只能是字母、数字、点、下划线、横线', dir_path)

    files = _walk(dir_path, recursive)
    if len(files) > MAX_FILES:
        raise MdError('limit', f'{len(files)} 个 Markdown 文件，超过 {MAX_FILES} 上限', dir_path)

    plan_id = uuid.uuid4().hex[:12]
    batch_id = uuid.uuid4().hex[:12]
    entries = []
    remote_index = {}
    total_images = 0
    for path in files:
        try:
            with open(path, 'rb') as fp:
                raw = fp.read()
        except OSError as ex:
            entries.append({'path': path, 'rel': os.path.relpath(path, dir_path),
                            'state': 'skipped', 'reason': f'读不了：{ex}', 'images': [], 'unsupported': []})
            continue

        text, encoding = _decode(raw)
        if text is None:
            entries.append({'path': path, 'rel': os.path.relpath(path, dir_path),
                            'state': 'skipped', 'reason': f'不是可处理的 UTF-8（{encoding}）',
                            'images': [], 'unsupported': []})
            continue

        images, unsupported = _scan_text(text)
        items = []
        for item in images:
            kind = _classify(item['dest'])
            if kind == 'remote':
                total_images += 1
                remote_index.setdefault(item['dest'], []).append((path, item['line']))
                items.append({'url': item['dest'], 'display': _display_url(item['dest']),
                              'alt': item['alt'], 'line': item['line'], 'state': 'pending'})
            else:
                items.append({'url': item['dest'], 'display': item['dest'], 'alt': item['alt'],
                              'line': item['line'], 'state': 'skipped',
                              'reason': {'local': '相对路径不动', 'data-url': 'data URL 不处理',
                                         'scheme': '非 http(s) 协议不处理'}[kind]})

        entries.append({
            'path': path,
            'rel': os.path.relpath(path, dir_path),
            'state': 'ready',
            'reason': '',
            'encoding': encoding,
            'bytes': len(raw),
            'digest': _sha256_bytes(raw),
            'images': items,
            'unsupported': unsupported,
        })

    if total_images > MAX_IMAGES:
        raise MdError('limit', f'{total_images} 张远程图，超过 {MAX_IMAGES} 上限', dir_path)

    plan = {'id': plan_id, 'batch': batch_id, 'dir': dir_path, 'recursive': recursive,
            'assets': assets, 'files': entries, 'totalImages': total_images,
            'uniqueImages': len(remote_index), 'created': _now()}
    with _lock:
        _plans[plan_id] = plan
        while len(_plans) > KEEP_PLANS:
            _plans.pop(next(iter(_plans)))

    return {
        'ok': True,
        'planId': plan_id,
        'batchId': batch_id,
        'dir': dir_path,
        'assetsDir': os.path.join(dir_path, assets),
        'totalFiles': len(entries),
        'totalImages': total_images,
        'uniqueImages': len(remote_index),
        'files': [{
            'path': item['path'], 'rel': item['rel'], 'state': item['state'],
            'reason': item['reason'], 'images': item['images'], 'unsupported': item['unsupported'],
        } for item in entries],
    }


def _now():
    from datetime import datetime
    return datetime.now().strftime('%Y-%m-%d %H:%M:%S')


# ---------------------------------------------------------------- 下载

def _open_stream(url, headers):
    '''单独一层，用例里替换成假响应；真实走 requests 流式读取'''
    import requests
    return requests.get(url, headers=headers, stream=True, allow_redirects=True,
                        timeout=(CONNECT_TIMEOUT, READ_TIMEOUT))


_MAGIC = (
    (b'\x89PNG\r\n\x1a\n', 'png'),
    (b'\xff\xd8\xff', 'jpg'),
    (b'GIF87a', 'gif'),
    (b'GIF89a', 'gif'),
    (b'BM', 'bmp'),
    (b'\x00\x00\x01\x00', 'ico'),
)
_MIME_EXT = {
    'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/gif': 'gif',
    'image/webp': 'webp', 'image/bmp': 'bmp', 'image/x-icon': 'ico', 'image/vnd.microsoft.icon': 'ico',
    'image/svg+xml': 'svg', 'image/avif': 'avif',
}


def _sniff(head):
    for magic, ext in _MAGIC:
        if head.startswith(magic):
            return ext
    if head[:4] == b'RIFF' and head[8:12] == b'WEBP':
        return 'webp'
    if head[4:8] == b'ftyp' and head[8:12] in (b'avif', b'avis'):
        return 'avif'
    if head.lstrip()[:4] == b'<svg' or head.lstrip()[:5] == b'<?xml':
        return 'svg'
    return ''


def _download(url, temp_dir, headers, cancel_flag):
    '''下载到临时文件并算完整 SHA256；返回 {ok, ext, sha256, size} 或 {ok:False, reason, detail}'''
    os.makedirs(temp_dir, exist_ok=True)
    tmp_path = os.path.join(temp_dir, f'.dl-{uuid.uuid4().hex[:10]}.part')
    response = None
    digest = hashlib.sha256()
    size = 0
    head = b''
    keep = False
    try:
        response = _open_stream(url, headers)
        status = getattr(response, 'status_code', 0)
        if status != 200:
            return {'ok': False, 'reason': 'http', 'detail': f'HTTP {status}'}
        content_type = (response.headers.get('Content-Type') or '').split(';')[0].strip().lower()
        if content_type and not content_type.startswith('image/'):
            return {'ok': False, 'reason': 'mime', 'detail': f'Content-Type 不是图片：{content_type}'}

        with open(tmp_path, 'wb') as fp:
            for chunk in response.iter_content(64 * 1024):
                if not chunk:
                    continue
                if cancel_flag():
                    return {'ok': False, 'reason': 'cancel', 'detail': '用户取消'}
                if not head:
                    head = chunk[:32]
                size += len(chunk)
                if size > MAX_IMAGE_BYTES:
                    return {'ok': False, 'reason': 'size',
                            'detail': f'超过 {MAX_IMAGE_BYTES // 1048576}MiB 上限'}
                digest.update(chunk)
                fp.write(chunk)
            fp.flush()
            os.fsync(fp.fileno())

        if size == 0:
            return {'ok': False, 'reason': 'empty', 'detail': '响应是空文件'}
        ext = _sniff(head)
        if not ext:
            return {'ok': False, 'reason': 'content', 'detail': '内容不是可识别的图片（可能是登录页/HTML）'}
        if content_type and _MIME_EXT.get(content_type) and _MIME_EXT[content_type] != ext:
            return {'ok': False, 'reason': 'mime',
                    'detail': f'声明 {content_type}，实际是 {ext}'}
        keep = True
        return {'ok': True, 'ext': ext, 'sha256': digest.hexdigest(), 'size': size, 'temp': tmp_path}
    except Exception as ex:
        return {'ok': False, 'reason': 'network', 'detail': f'{type(ex).__name__}: {ex}'}
    finally:
        if response is not None:
            try:
                response.close()
            except Exception:
                pass
        # 失败/取消留下的半截临时文件当场清掉，别在 assets 里留垃圾
        if not keep and os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass


def _publish(temp_path, assets_dir, sha256, ext):
    '''内容寻址发布：完整哈希当文件名，已存在就核对哈希，绝不覆盖'''
    target = os.path.join(assets_dir, f'{sha256}.{ext}')
    if os.path.exists(target):
        try:
            with open(target, 'rb') as fp:
                existing = hashlib.sha256(fp.read()).hexdigest()
        except OSError as ex:
            return None, f'已有同名文件读不了：{ex}'
        if existing != sha256:
            return None, '目标同名文件内容不同，没有覆盖'
        os.remove(temp_path)
        return target, ''
    os.replace(temp_path, target)
    return target, ''


# ---------------------------------------------------------------- 备份与改写

def _backup_dir(batch_id):
    return p00_home.path('md_backup', batch_id)


def _write_atomic(path, data):
    '''同目录临时文件 + fsync + 原子替换'''
    folder = os.path.dirname(path)
    temp = os.path.join(folder, f'.{os.path.basename(path)}.mdimg-{uuid.uuid4().hex[:8]}')
    with open(temp, 'wb') as fp:
        fp.write(data)
        fp.flush()
        os.fsync(fp.fileno())
    os.replace(temp, path)


def _char_to_byte(text, char_index):
    return len(text[:char_index].encode('utf-8'))


def _rewrite_one(entry, mapping, batch_id, job):
    '''返回 {rel, state, reason, changed}；mapping: url → 目标文件名'''
    with open(entry['path'], 'rb') as fp:
        raw = fp.read()
    if _sha256_bytes(raw) != entry['digest']:
        return {'rel': entry['rel'], 'state': 'changed', 'reason': '扫描后文件被改过，跳过不写', 'changed': 0}

    text, _ = _decode(raw)
    if text is None:
        return {'rel': entry['rel'], 'state': 'changed', 'reason': '编码变了，跳过', 'changed': 0}

    images, _unsupported = _scan_text(text)
    splices = []
    for item in images:
        target = mapping.get(item['dest'])
        if not target:
            continue
        rel = os.path.relpath(target, os.path.dirname(entry['path'])).replace(os.sep, '/')
        splices.append((_char_to_byte(text, item['start']), _char_to_byte(text, item['end']),
                        rel.encode('utf-8')))
    if not splices:
        return {'rel': entry['rel'], 'state': 'unchanged', 'reason': '没有可改的图', 'changed': 0}

    new_raw = raw
    for start, end, payload in sorted(splices, reverse=True):
        new_raw = new_raw[:start] + payload + new_raw[end:]

    backup_root = _backup_dir(batch_id)
    backup_path = os.path.join(backup_root, entry['rel'].replace('\\', '/'))
    os.makedirs(os.path.dirname(backup_path), exist_ok=True)
    if os.path.exists(backup_path):
        return {'rel': entry['rel'], 'state': 'skip', 'reason': '备份已存在，不覆盖', 'changed': 0}
    with open(backup_path, 'wb') as fp:
        fp.write(raw)
        fp.flush()
        os.fsync(fp.fileno())

    with _lock:
        if job['cancel']:
            return {'rel': entry['rel'], 'state': 'canceled', 'reason': '用户取消', 'changed': 0}

    _write_atomic(entry['path'], new_raw)
    _append_manifest(batch_id, {
        'rel': entry['rel'], 'path': entry['path'], 'backup': backup_path,
        'before': _sha256_bytes(raw), 'after': _sha256_bytes(new_raw), 'at': _now(),
    })
    return {'rel': entry['rel'], 'state': 'written', 'reason': '', 'changed': len(splices)}


def _append_manifest(batch_id, record):
    import json
    root = _backup_dir(batch_id)
    os.makedirs(root, exist_ok=True)
    path = os.path.join(root, 'manifest.json')
    data = []
    if os.path.exists(path):
        try:
            with open(path, 'r', encoding='utf-8') as fp:
                data = json.load(fp)
        except (OSError, ValueError):
            data = []
    data.append(record)
    temp = f'{path}.part'
    with open(temp, 'w', encoding='utf-8') as fp:
        json.dump(data, fp, ensure_ascii=False, indent=2)
        fp.flush()
        os.fsync(fp.fileno())
    os.replace(temp, path)


def _read_manifest(batch_id):
    import json
    path = os.path.join(_backup_dir(batch_id), 'manifest.json')
    if not os.path.exists(path):
        return []
    try:
        with open(path, 'r', encoding='utf-8') as fp:
            return json.load(fp)
    except (OSError, ValueError):
        return []


# ---------------------------------------------------------------- 任务

def _run_job(plan, job, options):
    # Referer 默认不发；只有用户明确给了完整来源页地址才带，不按域名猜
    referer = options.get('referer') or ''
    headers = {'User-Agent': 'pyflow-markdown-images/1'}
    if isinstance(referer, str) and referer.startswith('http'):
        headers['Referer'] = referer

    assets_dir = os.path.join(plan['dir'], plan['assets'])
    os.makedirs(assets_dir, exist_ok=True)

    urls = []
    for entry in plan['files']:
        for item in entry['images']:
            if item['state'] == 'pending' and item['url'] not in urls:
                urls.append(item['url'])

    results = {}
    total_bytes = 0

    def work(url):
        nonlocal total_bytes
        if total_bytes > MAX_BATCH_BYTES:
            return {'ok': False, 'reason': 'limit', 'detail': '整批字节数超过上限'}
        outcome = _download(url, assets_dir, headers, lambda: job['cancel'])
        if outcome['ok']:
            total_bytes += outcome['size']
            target, error = _publish(outcome['temp'], assets_dir, outcome['sha256'], outcome['ext'])
            if not target:
                return {'ok': False, 'reason': 'conflict', 'detail': error, 'temp': ''}
            return {'ok': True, 'name': os.path.basename(target), 'size': outcome['size']}
        temp = outcome.get('temp')
        if temp and os.path.exists(temp):
            try:
                os.remove(temp)
            except OSError:
                pass
        return outcome

    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
        futures = {}
        for url in urls:
            with _lock:
                if job['cancel']:
                    break
            futures[url] = pool.submit(work, url)
        for url, future in futures.items():
            try:
                results[url] = future.result()
            except Exception as ex:
                results[url] = {'ok': False, 'reason': 'internal',
                                'detail': f'{type(ex).__name__}: {ex}'}
            with _lock:
                job['doneImages'] += 1
                item = results[url]
                job['log'].append({
                    'url': _display_url(url),
                    'status': 'ok' if item.get('ok') else 'failed',
                    'reason': item.get('reason', ''),
                    'detail': item.get('detail', ''),
                })
                del job['log'][:-KEEP_LOGS]

    if job['cancel']:
        with _lock:
            job['state'] = 'canceled'
        return

    mapping = {url: os.path.join(assets_dir, item['name'])
               for url, item in results.items() if item.get('ok')}
    reports = []
    for entry in plan['files']:
        if not any(item['state'] == 'pending' and item['url'] in mapping for item in entry['images']):
            continue
        try:
            report = _rewrite_one(entry, mapping, plan['batch'], job)
        except Exception as ex:
            report = {'rel': entry['rel'], 'state': 'failed',
                      'reason': f'{type(ex).__name__}: {ex}', 'changed': 0}
        reports.append(report)
        with _lock:
            job['filesWritten'] += 1 if report['state'] == 'written' else 0

    with _lock:
        job['reports'] = reports
        job['state'] = 'done'
        job['batchId'] = plan['batch']
        job['assetsDir'] = assets_dir


def start(payload):
    payload = payload or {}
    plan_id = payload.get('planId')
    with _lock:
        plan = _plans.get(plan_id)
    if not plan:
        raise MdError('plan', '扫描结果不存在或已过期，请重新扫描')
    if not plan['totalImages']:
        raise MdError('plan', '这次扫描没有远程图片要处理')

    job_id = uuid.uuid4().hex[:12]
    job = {
        'id': job_id, 'state': 'running', 'totalImages': plan['uniqueImages'],
        'doneImages': 0, 'filesWritten': 0, 'filesTotal': len(plan['files']),
        'batchId': plan['batch'], 'assetsDir': '', 'error': '', 'cancel': False,
        'log': [], 'reports': [],
    }
    with _lock:
        _jobs[job_id] = job
    threading.Thread(target=_run_job, args=(plan, job, payload),
                     name=f'md-image-{job_id}', daemon=True).start()
    return {'ok': True, 'jobId': job_id, 'totalImages': plan['uniqueImages'],
            'batchId': plan['batch']}


def progress(job_id):
    with _lock:
        job = _jobs.get(job_id)
        if not job:
            raise MdError('job', '任务不存在或已过期')
        snapshot = {key: job[key] for key in ('id', 'state', 'totalImages', 'doneImages',
                                              'filesWritten', 'filesTotal', 'batchId',
                                              'assetsDir', 'error')}
        snapshot['log'] = list(job['log'])[-50:]
        snapshot['reports'] = list(job['reports'])
    snapshot['ok'] = True
    return snapshot


def cancel(job_id):
    with _lock:
        job = _jobs.get(job_id)
        if not job:
            raise MdError('job', '任务不存在或已过期')
        job['cancel'] = True
        return {'ok': True, 'state': job['state']}


# ---------------------------------------------------------------- 批次与恢复

def batches():
    root = p00_home.path('md_backup')
    items = []
    if os.path.isdir(root):
        for name in sorted(os.listdir(root), reverse=True):
            folder = os.path.join(root, name)
            if not os.path.isdir(folder):
                continue
            records = _read_manifest(name)
            items.append({'batchId': name, 'files': len(records),
                          'at': records[0]['at'] if records else ''})
    return {'ok': True, 'batches': items[:50]}


def restore(payload):
    payload = payload or {}
    batch_id = payload.get('batchId') or ''
    if not batch_id:
        known = batches()['batches']
        if not known:
            raise MdError('batch', '没有可恢复的批次')
        batch_id = known[0]['batchId']
    if not ASSETS_NAME_RE.match(batch_id):
        raise MdError('batch', '批次标识不合法')

    results = []
    for record in _read_manifest(batch_id):
        path = record['path']
        if not os.path.exists(path):
            results.append({'rel': record['rel'], 'state': 'missing', 'reason': '源文件不在了'})
            continue
        with open(path, 'rb') as fp:
            current = _sha256_bytes(fp.read())
        if current != record['after']:
            results.append({'rel': record['rel'], 'state': 'edited',
                            'reason': '文件已被再编辑，不覆盖'})
            continue
        with open(record['backup'], 'rb') as fp:
            data = fp.read()
        if _sha256_bytes(data) != record['before']:
            results.append({'rel': record['rel'], 'state': 'corrupt',
                            'reason': '备份内容校验不过'})
            continue
        _write_atomic(path, data)
        results.append({'rel': record['rel'], 'state': 'restored', 'reason': ''})
    return {'ok': True, 'batchId': batch_id, 'results': results}


# ---------------------------------------------------------------- 统一入口

def dispatch(action, payload=None):
    payload = payload or {}
    handlers = {
        'scan': scan,
        'start': start,
        'progress': lambda p: progress(p.get('jobId')),
        'cancel': lambda p: cancel(p.get('jobId')),
        'batches': lambda p: batches(),
        'restore': restore,
    }
    handler = handlers.get(action)
    if not handler:
        return {'ok': False, 'error': {'kind': 'action', 'message': f'不支持的动作：{action}'}}
    try:
        return handler(payload)
    except MdError as ex:
        return {'ok': False, 'error': ex.as_dict()}
    except Exception as ex:
        return {'ok': False, 'error': {'kind': 'internal', 'message': f'{type(ex).__name__}: {ex}'}}
