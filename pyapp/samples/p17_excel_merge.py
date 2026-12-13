#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''
FilePath: pyapp/p17_excel_merge.py
Description: 同表头 XLSX 纵向汇总（office.md 的 B1，场景私有，不做通用合并平台）

口径（都是硬规则，宁可报错也不静默改数据）：
- 只吃普通 .xlsx；每份文件只取用户选中的那一个 sheet，绝不暗中扫全工作簿；
- 第一行是单行、非空、无重复的文本表头，各表列名/列数/列顺序必须逐项精确一致；
  不 trim、不忽略大小写、不补缺列、不重排；
- 数据区里的公式格、错误格、合并单元格、隐藏行列一律整批拒绝，并定位到坐标；
- 完整空行跳过，但空行也计入扫描预算；
- 输出在原列后追加 __来源文件 / __来源工作表 / __来源行号，写新文件、不覆盖。

限额（验收边界，不是性能承诺）：50 个文件、50MiB、2 万数据行、100 列、ZIP 解压 200MiB。
'''

import hashlib
import os
import shutil
import threading
import time
import uuid
import zipfile

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font
from openpyxl.utils import get_column_letter

MAX_FILES = 50
MAX_TOTAL_BYTES = 50 * 1024 * 1024
MAX_DATA_ROWS = 20000
MAX_COLUMNS = 100
MAX_ZIP_BYTES = 200 * 1024 * 1024

SOURCE_COLUMNS = ('__来源文件', '__来源工作表', '__来源行号')

_lock = threading.Lock()
_plans = {}
_jobs = {}


class MergeError(Exception):
    '''带 kind 和位置的业务错误：前端要能说清是哪个文件哪个格'''

    def __init__(self, kind, message, path='', sheet='', coord=''):
        super().__init__(message)
        self.kind = kind
        self.message = message
        self.path = path
        self.sheet = sheet
        self.coord = coord

    def as_dict(self):
        return {'kind': self.kind, 'message': self.message,
                'path': self.path, 'sheet': self.sheet, 'coord': self.coord}


# ---------------------------------------------------------------- 文件身份

def _identity(path):
    '''大小 + mtime + 全文摘要：预览到执行之间源文件被改，整批作废'''
    st = os.stat(path)
    digest = hashlib.sha256()
    with open(path, 'rb') as fp:
        for chunk in iter(lambda: fp.read(1024 * 1024), b''):
            digest.update(chunk)
    return {'path': path, 'size': st.st_size, 'mtime': st.st_mtime_ns, 'sha256': digest.hexdigest()}


def _same_identity(a, b):
    return (a['size'] == b['size'] and a['mtime'] == b['mtime'] and a['sha256'] == b['sha256'])


def _zip_guard(path):
    try:
        with zipfile.ZipFile(path) as zf:
            members = zf.infolist()
            total = sum(item.file_size for item in members)
            names = zf.namelist()
    except (zipfile.BadZipFile, OSError) as ex:
        raise MergeError('format', f'不是有效的 xlsx（ZIP 读取失败）：{ex}', path=path)
    if total > MAX_ZIP_BYTES:
        raise MergeError('limit', f'ZIP 解压后 {total / 1048576:.1f}MiB，超过 {MAX_ZIP_BYTES // 1048576}MiB 上限', path=path)
    if 'xl/workbook.xml' not in names:
        raise MergeError('format', 'ZIP 里没有 xl/workbook.xml，不是 Excel 工作簿', path=path)
    return total


def _visible_sheets(wb):
    return [{'name': ws.title, 'state': ws.sheet_state} for ws in wb.worksheets]


def _pick_sheet(wb, wanted, path):
    if not wanted:
        for ws in wb.worksheets:
            if ws.sheet_state == 'visible':
                return ws
        raise MergeError('sheet', '工作簿里没有可见工作表', path=path)
    for ws in wb.worksheets:
        if ws.title == wanted:
            if ws.sheet_state != 'visible':
                raise MergeError('sheet', f'工作表「{wanted}」是隐藏的，先取消隐藏再汇总', path=path, sheet=wanted)
            return ws
    raise MergeError('sheet', f'找不到工作表「{wanted}」', path=path, sheet=wanted)


# ---------------------------------------------------------------- 分析

def _header_of(ws, path):
    if ws.max_row < 1 or ws.max_column < 1:
        raise MergeError('header', '工作表是空的，没有表头', path=path, sheet=ws.title)

    headers = []
    for col in range(1, ws.max_column + 1):
        cell = ws.cell(row=1, column=col)
        value = cell.value
        if not isinstance(value, str) or value == '':
            raise MergeError('header', f'表头第 {col} 列不是非空文本（实际 {value!r}）',
                             path=path, sheet=ws.title, coord=cell.coordinate)
        headers.append(value)

    duplicated = {name for name in headers if headers.count(name) > 1}
    if duplicated:
        raise MergeError('header', f'表头有重复列名：{"、".join(sorted(duplicated))}', path=path, sheet=ws.title)
    for name in headers:
        if name in SOURCE_COLUMNS:
            raise MergeError('header', f'源表已经占用了来源列名「{name}」，无法追加来源信息',
                             path=path, sheet=ws.title)
    return headers


def _check_hidden(ws, path):
    for index, dim in (ws.row_dimensions or {}).items():
        if getattr(dim, 'hidden', False) and 2 <= index <= ws.max_row:
            raise MergeError('hidden', f'第 {index} 行是隐藏行，汇总会漏数据', path=path, sheet=ws.title)
    for key, dim in (ws.column_dimensions or {}).items():
        if not getattr(dim, 'hidden', False):
            continue
        lo = dim.min or 0
        hi = dim.max or lo
        if lo and lo <= ws.max_column and hi >= 1:
            raise MergeError('hidden', f'第 {key} 列是隐藏列，汇总会漏数据', path=path, sheet=ws.title)


def _check_merged(ws, path):
    for area in ws.merged_cells.ranges:
        if area.max_row >= 2 and area.min_row <= ws.max_row:
            raise MergeError('merged', f'数据区有合并单元格 {area}', path=path, sheet=ws.title, coord=str(area))


def _analyze_file(path, wanted_sheet):
    '''读一份文件，返回表头、数据行数与每行的原始行号；有硬错误直接抛 MergeError'''
    if not os.path.isfile(path):
        raise MergeError('format', '文件不存在', path=path)
    if not path.lower().endswith('.xlsx'):
        raise MergeError('format', '只支持 .xlsx（.xls/.xlsm/.xlsb 请先在 Excel 里另存）', path=path)

    _zip_guard(path)
    try:
        wb = load_workbook(path, data_only=False)
    except Exception as ex:
        raise MergeError('format', f'打不开工作簿：{ex}', path=path)

    try:
        sheets = _visible_sheets(wb)
        ws = _pick_sheet(wb, wanted_sheet, path)

        if ws.max_column > MAX_COLUMNS:
            raise MergeError('limit', f'选中区域 {ws.max_column} 列，超过 {MAX_COLUMNS} 列上限',
                             path=path, sheet=ws.title)

        headers = _header_of(ws, path)
        _check_hidden(ws, path)
        _check_merged(ws, path)

        scanned = max(ws.max_row - 1, 0)
        if scanned > MAX_DATA_ROWS:
            raise MergeError('limit', f'选中区域 {scanned} 行（含空行），超过 {MAX_DATA_ROWS} 行上限',
                             path=path, sheet=ws.title)

        rows = []
        for row in range(2, ws.max_row + 1):
            values = []
            empty = True
            for col in range(1, len(headers) + 1):
                cell = ws.cell(row=row, column=col)
                if cell.data_type == 'f':
                    raise MergeError('formula', '数据区有公式，首批不执行也不重算', path=path,
                                     sheet=ws.title, coord=cell.coordinate)
                if cell.data_type == 'e':
                    raise MergeError('formula', '数据区有错误值单元格', path=path,
                                     sheet=ws.title, coord=cell.coordinate)
                value = cell.value
                if value is not None and value != '':
                    empty = False
                values.append({'value': value, 'number_format': cell.number_format,
                               'is_date': cell.is_date})
            if not empty:
                rows.append({'row': row, 'cells': values})
        identity = _identity(path)
        return {
            'path': path, 'sheet': ws.title, 'sheets': sheets,
            'headers': headers, 'rows': rows, 'scannedRows': scanned,
            'identity': identity, 'bytes': os.path.getsize(path),
        }
    finally:
        wb.close()


def _brief(file_info, problems):
    return {
        'path': file_info['path'], 'sheet': file_info['sheet'], 'sheets': file_info['sheets'],
        'columns': len(file_info['headers']), 'rows': len(file_info['rows']),
        'scannedRows': file_info['scannedRows'], 'bytes': file_info['bytes'],
        'problems': problems,
    }


def preview(payload):
    '''预检：给出每份文件的 sheet 列表、列数、行数和定位到坐标的问题'''
    files = [p for p in (payload.get('files') or []) if p]
    wanted = payload.get('sheets') or {}

    if not files:
        return {'ok': False, 'problems': [{'kind': 'input', 'message': '没有选择文件', 'path': ''}]}
    if len(files) > MAX_FILES:
        return {'ok': False, 'problems': [{'kind': 'limit', 'message': f'选了 {len(files)} 个文件，超过 {MAX_FILES} 个上限', 'path': ''}]}

    total_bytes = 0
    for path in files:
        if os.path.isfile(path):
            total_bytes += os.path.getsize(path)
    if total_bytes > MAX_TOTAL_BYTES:
        return {'ok': False, 'problems': [{'kind': 'limit', 'message': f'输入合计 {total_bytes / 1048576:.1f}MiB，超过 {MAX_TOTAL_BYTES // 1048576}MiB 上限', 'path': ''}]}

    problems = []
    analysed = []
    for path in files:
        try:
            info = _analyze_file(path, wanted.get(path, ''))
            analysed.append(info)
        except MergeError as ex:
            problems.append(ex.as_dict())
            analysed.append({'path': path, 'sheet': '', 'sheets': [], 'headers': [],
                             'rows': [], 'scannedRows': 0, 'bytes': 0, 'identity': None})

    if not problems and analysed:
        reference = analysed[0]['headers']
        for info in analysed[1:]:
            if info['headers'] != reference:
                problems.append({
                    'kind': 'header', 'path': info['path'], 'sheet': info['sheet'], 'coord': 'A1',
                    'message': '表头与第一个文件不一致：'
                               f'期望 {reference}，实际 {info["headers"]}',
                })

    if problems:
        return {'ok': False, 'problems': problems,
                'files': [_brief(i, [p for p in problems if p.get('path') == i['path']]) for i in analysed]}

    columns = analysed[0]['headers']
    plan_id = uuid.uuid4().hex[:12]
    plan = {
        'id': plan_id,
        'columns': columns,
        'files': analysed,
        'totalRows': sum(len(i['rows']) for i in analysed),
        'created': time.monotonic(),
    }
    with _lock:
        _plans[plan_id] = plan
        # 只留最近 10 个计划，防止反复预检把内存堆起来
        for key in sorted(_plans, key=lambda k: _plans[k]['created'])[:-10]:
            _plans.pop(key, None)

    return {
        'ok': True, 'planId': plan_id, 'columns': columns,
        'totalRows': plan['totalRows'],
        'files': [_brief(i, []) for i in analysed],
    }


# ---------------------------------------------------------------- 执行

def _force_text(cell, text):
    '''openpyxl 见到 "=" 开头会写成公式，这里强制成文本'''
    cell.value = text
    cell.data_type = 's'


def _write_value(cell, item):
    value = item['value']
    if value is None:
        return
    if isinstance(value, str):
        if value.startswith('='):
            _force_text(cell, value)
        else:
            cell.value = value
        return
    cell.value = value
    fmt = item.get('number_format')
    if fmt and fmt != 'General':
        cell.number_format = fmt


def _run_job(plan, output, job):
    tmp_path = f'{os.path.splitext(output)[0]}.part-{job["id"]}.xlsx'
    try:
        wb = Workbook()
        ws = wb.active
        ws.title = '汇总'

        header = list(plan['columns']) + list(SOURCE_COLUMNS)
        for col, name in enumerate(header, start=1):
            cell = ws.cell(row=1, column=col)
            cell.value = name
            cell.font = Font(bold=True)

        out_row = 1
        processed = 0
        for info in plan['files']:
            for row in info['rows']:
                with _lock:
                    if job['cancel']:
                        raise MergeError('cancel', '用户取消')
                out_row += 1
                for col, item in enumerate(row['cells'], start=1):
                    _write_value(ws.cell(row=out_row, column=col), item)
                ws.cell(row=out_row, column=len(plan['columns']) + 1).value = info['path']
                ws.cell(row=out_row, column=len(plan['columns']) + 2).value = info['sheet']
                ws.cell(row=out_row, column=len(plan['columns']) + 3).value = row['row']
                processed += 1
                with _lock:
                    job['processedRows'] = processed

        ws.freeze_panes = 'A2'
        for index in range(1, len(header) + 1):
            ws.column_dimensions[get_column_letter(index)].width = 18

        if os.path.exists(tmp_path):
            os.remove(tmp_path)
        wb.save(tmp_path)
        wb.close()

        _verify_output(tmp_path, header, processed)

        # 以"不覆盖"的方式发布：os.link 原子且遇目标已存在会失败
        try:
            os.link(tmp_path, output)
        except FileExistsError:
            raise MergeError('target', '输出文件在执行期间被其它程序创建了，没有覆盖')
        except OSError:
            # 少数文件系统不支持硬链接，退回到 O_EXCL 复制
            with open(tmp_path, 'rb') as src, open(output, 'xb') as dst:
                shutil.copyfileobj(src, dst)
        os.remove(tmp_path)

        with _lock:
            job['state'] = 'done'
            job['output'] = output

    except MergeError as ex:
        job['state'] = 'canceled' if ex.kind == 'cancel' else 'failed'
        job['error'] = '' if ex.kind == 'cancel' else ex.message
    except Exception as ex:                      # 磁盘满、权限等，保留现场给用户看
        job['state'] = 'failed'
        job['error'] = f'{type(ex).__name__}: {ex}'
    finally:
        for leftover in (tmp_path,):
            try:
                if os.path.exists(leftover):
                    os.remove(leftover)
            except OSError:
                pass


def _verify_output(path, header, expected_rows):
    '''写完重新打开核对：表头、行数、以及来源列确实落地'''
    wb = load_workbook(path, data_only=False)
    try:
        ws = wb.active
        actual_header = [ws.cell(row=1, column=c).value for c in range(1, len(header) + 1)]
        if actual_header != header:
            raise MergeError('write', f'写出的表头不对：{actual_header}')
        if ws.max_row - 1 != expected_rows:
            raise MergeError('write', f'写出 {ws.max_row - 1} 行，期望 {expected_rows} 行')
        sample = ws.cell(row=2, column=len(header))
        if expected_rows and sample.value is None:
            raise MergeError('write', '来源行号列没有写入')
    finally:
        wb.close()


def start(payload):
    plan_id = payload.get('planId')
    output = payload.get('output') or ''
    with _lock:
        plan = _plans.get(plan_id)
    if not plan:
        return {'ok': False, 'error': {'kind': 'plan', 'message': '计划不存在或已过期，请重新预检'}}

    if not output:
        return {'ok': False, 'error': {'kind': 'target', 'message': '没有指定输出文件'}}
    if not output.lower().endswith('.xlsx'):
        return {'ok': False, 'error': {'kind': 'target', 'message': '输出必须是 .xlsx'}}

    real_out = os.path.realpath(output)
    for info in plan['files']:
        if os.path.realpath(info['path']) == real_out:
            return {'ok': False, 'error': {'kind': 'target', 'message': '输出不能是任意一个输入文件'}}
    if os.path.exists(output):
        return {'ok': False, 'error': {'kind': 'target', 'message': f'输出文件已存在，请另取新名：{output}'}}
    if not os.path.isdir(os.path.dirname(real_out)):
        return {'ok': False, 'error': {'kind': 'target', 'message': '输出目录不存在'}}

    # 源文件在预检后被改过（大小/mtime/摘要任一变化）就整批作废
    for info in plan['files']:
        if not os.path.isfile(info['path']):
            return {'ok': False, 'error': {'kind': 'source', 'message': f'源文件不见了：{info["path"]}'}}
        if not _same_identity(info['identity'], _identity(info['path'])):
            return {'ok': False, 'error': {'kind': 'source',
                                           'message': f'源文件在预检后被修改：{info["path"]}，请重新预检'}}

    job_id = uuid.uuid4().hex[:12]
    job = {'id': job_id, 'state': 'running', 'processedRows': 0,
           'totalRows': plan['totalRows'], 'output': '', 'error': '', 'cancel': False}
    with _lock:
        _jobs[job_id] = job

    threading.Thread(target=_run_job, args=(plan, output, job),
                     name=f'excel-merge-{job_id}', daemon=True).start()
    return {'ok': True, 'jobId': job_id, 'totalRows': plan['totalRows']}


def inspect(payload):
    '''回读一个已存在的计划：弹窗和 MCP 都得先看清要合什么，再谈落盘。'''
    plan_id = payload.get('planId')
    with _lock:
        plan = _plans.get(plan_id)
    if not plan:
        return {'ok': False, 'error': {'kind': 'plan', 'message': '计划不存在或已过期，请重新预检'}}
    return {
        'ok': True,
        'planId': plan_id,
        'columns': plan['columns'],
        'totalRows': plan['totalRows'],
        'files': [{'path': info['path'], 'sheet': info['sheet'], 'rows': len(info['rows'])}
                  for info in plan['files']],
    }


def status(job_id):
    with _lock:
        job = _jobs.get(job_id)
        if not job:
            return {'ok': False, 'error': {'kind': 'job', 'message': '任务不存在或已过期'}}
        snapshot = {k: job[k] for k in ('id', 'state', 'processedRows', 'totalRows', 'output', 'error')}
    snapshot['ok'] = True
    return snapshot


def cancel(job_id):
    with _lock:
        job = _jobs.get(job_id)
        if not job:
            return {'ok': False, 'error': {'kind': 'job', 'message': '任务不存在或已过期'}}
        job['cancel'] = True
    return {'ok': True, 'state': job['state']}


def dispatch(action, payload):
    '''前端统一传对象；status/cancel 只吃 jobId，这里拆开，别把整包当 id 传下去'''
    payload = payload or {}
    handlers = {'preview': preview, 'inspect': inspect, 'start': start,
                'status': lambda p: status(p.get('jobId') if isinstance(p, dict) else p),
                'cancel': lambda p: cancel(p.get('jobId') if isinstance(p, dict) else p)}
    handler = handlers.get(action)
    if not handler:
        return {'ok': False, 'error': {'kind': 'action', 'message': f'不支持的动作：{action}'}}
    try:
        return handler(payload)
    except MergeError as ex:
        return {'ok': False, 'error': ex.as_dict()}
