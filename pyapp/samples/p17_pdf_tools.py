#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''
FilePath: pyapp/samples/p17_pdf_tools.py
Description: PDF 合并 / 按范围拆分 / 旋转（场景私有，只用已有 pypdf）

口径（_todo/20261207-pdf.md）：
- 只做 merge / split / rotate 三个动作，不加压缩、修复、加密、OCR、格式互转；
- 输入总计 ≤ 50 MiB、总页数 ≤ 1000；加密 PDF、坏文件、越界页范围一律可读报错；
- 输出必须是新文件：不覆盖原件、不覆盖任何输入、目标已存在直接拒绝；
- 先写同目录临时文件，关闭后重新打开核对页数与旋转角，通过才原子发布；
- 取消只保证「当前文件/当前页做完就停」，pypdf 的单次写盘打断不了，界面照实说明。
'''

import os
import re
import threading
import uuid

from pypdf import PdfReader, PdfWriter

MAX_TOTAL_BYTES = 50 * 1024 * 1024
MAX_PAGES = 1000
KEEP_JOBS = 20

_lock = threading.Lock()
_jobs = {}
RANGE_RE = re.compile(r'^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$')


class PdfError(Exception):
    '''带 kind 的业务错误：前端要能说清是文件、页范围还是目标的问题'''

    def __init__(self, kind, message, path=''):
        super().__init__(message)
        self.kind = kind
        self.message = message
        self.path = path

    def as_dict(self):
        return {'kind': self.kind, 'message': self.message, 'path': self.path}


# ---------------------------------------------------------------- 输入

def _reader(path):
    if not os.path.isfile(path):
        raise PdfError('missing', f'文件不存在：{path}', path)
    try:
        reader = PdfReader(path)
    except Exception as ex:
        raise PdfError('format', f'读不了这个 PDF：{ex}', path)
    if reader.is_encrypted:
        raise PdfError('encrypted', '加密 PDF 不支持，请先自己解密', path)
    return reader


def _guard_sizes(paths):
    total = 0
    for path in paths:
        if not os.path.isfile(path):
            raise PdfError('missing', f'文件不存在：{path}', path)
        total += os.path.getsize(path)
    if total > MAX_TOTAL_BYTES:
        raise PdfError('limit', f'输入合计 {total / 1048576:.1f}MiB，超过 {MAX_TOTAL_BYTES // 1048576}MiB 上限')


def _check_output(output, inputs):
    if not output:
        raise PdfError('target', '没有指定输出文件')
    if not output.lower().endswith('.pdf'):
        raise PdfError('target', '输出必须是 .pdf', output)
    real_out = os.path.realpath(output)
    for path in inputs:
        if os.path.realpath(path) == real_out:
            raise PdfError('target', '输出不能是任何一份输入文件', output)
    if os.path.exists(output):
        raise PdfError('target', f'输出已存在，换个新名字：{output}', output)
    folder = os.path.dirname(real_out)
    if not os.path.isdir(folder):
        raise PdfError('target', '输出目录不存在', output)


def parse_ranges(text, total):
    '''1-based 页范围；支持 1-3,5,8- ；返回页序号列表（可重复，按原文顺序）'''
    raw = (text or '').strip()
    if not raw:
        raise PdfError('range', '没有填页范围')
    pages = []
    for part in raw.replace('，', ',').split(','):
        token = part.strip()
        if not token:
            raise PdfError('range', f'页范围里有多余的逗号：{raw}')
        match = RANGE_RE.match(token)
        if not match:
            raise PdfError('range', f'看不懂这段页范围：{token}')
        start = int(match.group(1))
        end = int(match.group(2)) if match.group(2) else start
        if start < 1 or end < 1:
            raise PdfError('range', f'页码从 1 开始，不接受 {token}')
        if start > end:
            raise PdfError('range', f'{token} 的起止反了')
        if end > total:
            raise PdfError('range', f'{token} 超出总页数 {total}')
        pages.extend(range(start - 1, end))
    if not pages:
        raise PdfError('range', '没有解析出任何页')
    if len(pages) > MAX_PAGES:
        raise PdfError('limit', f'一次最多 {MAX_PAGES} 页')
    return pages


# ---------------------------------------------------------------- 写盘

def _publish(temp_path, output):
    '''不覆盖发布：硬链接遇目标已存在会失败，再退到 O_EXCL 复制'''
    try:
        os.link(temp_path, output)
    except FileExistsError:
        raise PdfError('target', '输出在执行期间被别的程序创建了，没有覆盖', output)
    except OSError:
        import shutil
        with open(temp_path, 'rb') as src, open(output, 'xb') as dst:
            shutil.copyfileobj(src, dst)
    os.remove(temp_path)


def _verify(path, expected_pages, expected_rotations=None):
    reader = _reader(path)
    if len(reader.pages) != expected_pages:
        raise PdfError('write', f'写出 {len(reader.pages)} 页，期望 {expected_pages} 页', path)
    if expected_rotations is not None:
        for index, angle in enumerate(expected_rotations):
            actual = int(reader.pages[index].get('/Rotate', 0) or 0) % 360
            if actual != angle % 360:
                raise PdfError('write', f'第 {index + 1} 页旋转是 {actual}，期望 {angle % 360}', path)
    return reader


def _run_job(op, params, job):
    temp_path = ''
    try:
        output = params['output']
        writer = PdfWriter()
        rotations = []

        if op == 'merge':
            for index, path in enumerate(params['files']):
                with _lock:
                    if job['cancel']:
                        raise PdfError('cancel', f'已在第 {index + 1} 份文件前取消')
                reader = _reader(path)
                for page in reader.pages:
                    writer.add_page(page)
                    rotations.append(0)
                    with _lock:
                        job['pagesDone'] = len(rotations)

        elif op == 'split':
            reader = _reader(params['file'])
            pages = params['pages']
            for position, index in enumerate(pages):
                with _lock:
                    if job['cancel']:
                        raise PdfError('cancel', '当前页后取消')
                writer.add_page(reader.pages[index])
                rotations.append(0)
                with _lock:
                    job['pagesDone'] = position + 1

        elif op == 'rotate':
            # 旋转不抽页：没选中的页原样保留，只是不转 —— 少页比多转更糟
            reader = _reader(params['file'])
            angle = params['angle']
            selected = set(params['pages'] or range(len(reader.pages)))
            for position, index in enumerate(range(len(reader.pages))):
                with _lock:
                    if job['cancel']:
                        raise PdfError('cancel', '当前页后取消')
                page = reader.pages[index]
                applied = angle if index in selected else 0
                if applied:
                    page.rotate(applied)
                writer.add_page(page)
                rotations.append(applied)
                with _lock:
                    job['pagesDone'] = position + 1

        else:
            raise PdfError('action', f'不支持的操作：{op}')

        temp_path = f'{os.path.splitext(output)[0]}.part-{job["id"]}.pdf'
        with open(temp_path, 'wb') as handle:
            writer.write(handle)
            handle.flush()
            os.fsync(handle.fileno())
        writer.close()

        _verify(temp_path, len(rotations), rotations if op == 'rotate' else None)
        with _lock:
            if job['cancel']:
                raise PdfError('cancel', '写完了但用户已取消，不发布')
        _publish(temp_path, output)
        temp_path = ''

        with _lock:
            job['state'] = 'done'
            job['output'] = output
    except PdfError as ex:
        with _lock:
            job['state'] = 'canceled' if ex.kind == 'cancel' else 'failed'
            job['error'] = '' if ex.kind == 'cancel' else ex.message
    except Exception as ex:                     # 磁盘满、权限之类，把现场留给用户
        with _lock:
            job['state'] = 'failed'
            job['error'] = f'{type(ex).__name__}: {ex}'
    finally:
        if temp_path and os.path.exists(temp_path):
            try:
                os.remove(temp_path)
            except OSError:
                pass
        with _lock:
            job['cancelable'] = False


# ---------------------------------------------------------------- 对外动作

def merge(payload):
    files = payload.get('files') or []
    if not isinstance(files, list) or len(files) < 2:
        raise PdfError('input', '合并至少要两份 PDF')
    _guard_sizes(files)
    _check_output(payload.get('output'), files)

    readers = [_reader(path) for path in files]
    total_pages = sum(len(reader.pages) for reader in readers)
    if total_pages > MAX_PAGES:
        raise PdfError('limit', f'合计 {total_pages} 页，超过 {MAX_PAGES} 页上限')
    pages = [{'file': path, 'pages': len(reader.pages)} for path, reader in zip(files, readers)]
    return _start('merge', {'files': files, 'output': payload['output']}, total_pages, pages)


def split(payload):
    path = payload.get('file') or ''
    reader = _reader(path)
    _guard_sizes([path])
    pages = parse_ranges(payload.get('ranges'), len(reader.pages))
    _check_output(payload.get('output'), [path])
    return _start('split', {'file': path, 'pages': pages, 'output': payload['output']},
                  len(pages), [{'file': path, 'pages': len(reader.pages)}])


def rotate(payload):
    path = payload.get('file') or ''
    reader = _reader(path)
    _guard_sizes([path])
    angle = payload.get('angle')
    if not isinstance(angle, int) or angle % 90 != 0 or angle == 0 or not -360 <= angle <= 360:
        raise PdfError('angle', '旋转角只能是 90 的整数倍（-360～360，且不为 0）')
    ranges = (payload.get('ranges') or '').strip()
    pages = parse_ranges(ranges, len(reader.pages)) if ranges else []
    if len(pages) > MAX_PAGES:
        raise PdfError('limit', f'一次最多 {MAX_PAGES} 页')
    _check_output(payload.get('output'), [path])
    targets = len(reader.pages)
    return _start('rotate', {'file': path, 'pages': pages, 'angle': angle, 'output': payload['output']},
                  targets, [{'file': path, 'pages': len(reader.pages), 'angle': angle}])


def _start(op, params, total_pages, detail):
    job_id = uuid.uuid4().hex[:12]
    job = {'id': job_id, 'op': op, 'state': 'running', 'pagesTotal': total_pages,
           'pagesDone': 0, 'output': '', 'error': '', 'cancel': False, 'cancelable': True,
           'detail': detail}
    with _lock:
        _jobs[job_id] = job
        while len(_jobs) > KEEP_JOBS:
            _jobs.pop(next(iter(_jobs)))
    threading.Thread(target=_run_job, args=(op, params, job),
                     name=f'pdf-{op}-{job_id}', daemon=True).start()
    return {'ok': True, 'jobId': job_id, 'pagesTotal': total_pages, 'detail': detail}


def progress(job_id):
    with _lock:
        job = _jobs.get(job_id)
        if not job:
            raise PdfError('job', '任务不存在或已过期')
        snapshot = {key: job[key] for key in ('id', 'op', 'state', 'pagesTotal', 'pagesDone',
                                              'output', 'error', 'cancelable', 'detail')}
    snapshot['ok'] = True
    return snapshot


def cancel(job_id):
    with _lock:
        job = _jobs.get(job_id)
        if not job:
            raise PdfError('job', '任务不存在或已过期')
        job['cancel'] = True
        note = '当前页/当前文件做完就停' if job['cancelable'] else '任务已收尾，取消不生效'
    return {'ok': True, 'state': job['state'], 'note': note}


def estimate(payload):
    '''选中文件后先报页数与总大小，页面据此显示，不做任何写盘'''
    paths = payload.get('files') or ([payload['file']] if payload.get('file') else [])
    if not isinstance(paths, list) or not paths:
        raise PdfError('input', '没有选择文件')
    _guard_sizes(paths)
    files = []
    total = 0
    for path in paths:
        reader = _reader(path)
        count = len(reader.pages)
        total += count
        files.append({'path': path, 'pages': count, 'bytes': os.path.getsize(path)})
    if total > MAX_PAGES:
        raise PdfError('limit', f'合计 {total} 页，超过 {MAX_PAGES} 页上限')
    return {'ok': True, 'files': files, 'totalPages': total}


def dispatch(action, payload=None):
    payload = payload or {}
    handlers = {
        'estimate': estimate,
        'merge': merge,
        'split': split,
        'rotate': rotate,
        'progress': lambda p: progress(p.get('jobId')),
        'cancel': lambda p: cancel(p.get('jobId')),
    }
    handler = handlers.get(action)
    if not handler:
        return {'ok': False, 'error': {'kind': 'action', 'message': f'不支持的动作：{action}'}}
    try:
        return handler(payload)
    except PdfError as ex:
        return {'ok': False, 'error': ex.as_dict()}
    except Exception as ex:
        return {'ok': False, 'error': {'kind': 'internal', 'message': f'{type(ex).__name__}: {ex}'}}
