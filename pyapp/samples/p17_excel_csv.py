#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''
FilePath: pyapp/samples/p17_excel_csv.py
Description: Excel 批量转 CSV（office 场景，场景私有，不做通用导出平台）

口径（硬规则，宁可报错也不静默改数据）：
- 只吃普通 .xlsx；导哪些 sheet 由用户勾选，绝不暗中扫全工作簿；
- 取文件里保存的计算结果（data_only），不重算公式；公式格没有缓存值就报错并定位，
  不导出空串让用户以为那格本来没数；
- 日期与时间统一 ISO（2024-01-05 / 2024-01-05 13:04:05），不还原 Excel 显示格式；
- 数字不引入尾数：整数型 float 输出 3，其余用 15 位有效数字；
- 文本原样，只有超过 1 MiB 的单元格才截断并报错（CSV 里没有"截断"的合法表达）；
- 完整空行跳过；隐藏行列照样导出，但预览把隐藏行/列数摆出来，不暗中包含也不暗中丢；
- 默认给 Excel 公式注入做防护（文本以 = + - @ 开头时前置单引号），预览给计数，可关；
- 输出只新建、不覆盖；同名目标自动加 -2 / -3，并在预览里显示最终文件名。

限额（验收边界，不是性能承诺）：50 个文件、单文件 50MiB / 合计 200MiB、单表 20 万行、
200 列、ZIP 解压合计 500MiB。
'''

import csv
import hashlib
import os
import re
import shutil
import threading
import time
import uuid
import zipfile
from datetime import date, datetime, time as dtime

from openpyxl import load_workbook
from openpyxl.utils import get_column_letter

MAX_FILES = 50
MAX_FILE_BYTES = 50 * 1024 * 1024
MAX_TOTAL_BYTES = 200 * 1024 * 1024
MAX_ROWS = 200000
MAX_COLUMNS = 200
MAX_ZIP_BYTES = 500 * 1024 * 1024
MAX_CELL_CHARS = 1024 * 1024

FORMULA_PREFIXES = ('=', '+', '-', '@')
BAD_NAME_CHARS = re.compile(r'[\\/:*?"<>|\r\n\t]')

_lock = threading.Lock()
_plans = {}
_jobs = {}


class CsvError(Exception):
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


# ---------------------------------------------------------------- 文件

def _identity(path):
    st = os.stat(path)
    digest = hashlib.sha256()
    with open(path, 'rb') as fp:
        for chunk in iter(lambda: fp.read(1024 * 1024), b''):
            digest.update(chunk)
    return {'path': path, 'size': st.st_size, 'mtime': st.st_mtime_ns, 'sha256': digest.hexdigest()}


def _same_identity(a, b):
    return a['size'] == b['size'] and a['mtime'] == b['mtime'] and a['sha256'] == b['sha256']


def _zip_guard(path):
    try:
        with zipfile.ZipFile(path) as zf:
            total = sum(item.file_size for item in zf.infolist())
    except zipfile.BadZipFile:
        raise CsvError('format', '不是有效的 xlsx（ZIP 结构损坏）', path=path)
    if total > MAX_ZIP_BYTES:
        raise CsvError('limit', f'解压后超过 {MAX_ZIP_BYTES // 1024 // 1024} MiB，拒绝处理', path=path)


def _open(path, data_only):
    try:
        return load_workbook(path, data_only=data_only, read_only=False)
    except PermissionError:
        raise CsvError('locked', '文件被占用或没有读权限（先关掉 Excel 再试）', path=path)
    except Exception as ex:
        raise CsvError('format', f'打不开这个工作簿：{type(ex).__name__}: {ex}', path=path)


def _formula_cells(ws):
    '''公式坐标集合：用来判断缓存值缺失，而不是把空值当没数'''
    found = set()
    for row in ws.iter_rows():
        for cell in row:
            if isinstance(cell.value, str) and cell.value.startswith('='):
                found.add(cell.coordinate)
    return found


def _sheet_meta(ws, formulas):
    ''':return 行数、列数、隐藏行/列、合并区域、缺缓存的公式坐标'''
    max_row = ws.max_row or 0
    max_col = ws.max_column or 0
    hidden_rows = 0
    for index in range(1, max_row + 1):
        dim = ws.row_dimensions.get(index)
        if dim is not None and dim.hidden:
            hidden_rows += 1
    hidden_cols = 0
    for index in range(1, max_col + 1):
        dim = ws.column_dimensions.get(get_column_letter(index))
        if dim is not None and dim.hidden:
            hidden_cols += 1
    merges = len(ws.merged_cells.ranges)
    missing = []
    for coord in formulas:
        cell = ws[coord]
        if cell.value is None:
            missing.append(coord)
    return {
        'rows': max_row,
        'cols': max_col,
        'hiddenRows': hidden_rows,
        'hiddenCols': hidden_cols,
        'merges': merges,
        'formulaMissing': sorted(missing),
    }


def _cell_text(cell, path, sheet, escape_formula):
    value = cell.value
    if value is None:
        return '', False
    if isinstance(value, bool):
        return ('TRUE' if value else 'FALSE'), False
    if isinstance(value, (datetime, date)):
        text = value.strftime('%Y-%m-%d %H:%M:%S') if isinstance(value, datetime) and (value.hour or value.minute or value.second) \
            else value.strftime('%Y-%m-%d')
        return text, False
    if isinstance(value, dtime):
        return value.strftime('%H:%M:%S'), False
    if isinstance(value, float):
        if value != value or value in (float('inf'), float('-inf')):
            raise CsvError('value', '单元格是 NaN / Infinity，CSV 里没有一致写法', path=path,
                           sheet=sheet, coord=cell.coordinate)
        if value.is_integer():
            return str(int(value)), False
        return format(value, '.15g'), False
    if isinstance(value, int):
        return str(value), False
    text = str(value)
    if len(text) > MAX_CELL_CHARS:
        raise CsvError('value', f'单元格超过 {MAX_CELL_CHARS // 1024} KiB，拒绝截断导出', path=path,
                       sheet=sheet, coord=cell.coordinate)
    guarded = escape_formula and text.startswith(FORMULA_PREFIXES)
    return ("'" + text) if guarded else text, guarded


def _safe_sheet_name(name):
    cleaned = BAD_NAME_CHARS.sub('_', name).strip(' .')
    return cleaned or 'sheet'


def _target_name(path, sheet, taken):
    '''同名自动加 -2 / -3：不覆盖，也不静默覆盖别人的文件'''
    stem = os.path.splitext(os.path.basename(path))[0]
    base = f'{stem}__{_safe_sheet_name(sheet)}'
    candidate = f'{base}.csv'
    index = 2
    while candidate.lower() in taken:
        candidate = f'{base}-{index}.csv'
        index += 1
    taken.add(candidate.lower())
    return candidate


# ---------------------------------------------------------------- 预览

def _scan_file(path):
    if not os.path.isfile(path):
        raise CsvError('source', '文件不存在', path=path)
    if not path.lower().endswith('.xlsx'):
        raise CsvError('format', '只支持 .xlsx；.xls/.xlsm/.xlsb 请先在 Excel 里另存为 xlsx', path=path)
    size = os.path.getsize(path)
    if size > MAX_FILE_BYTES:
        raise CsvError('limit', f'单个文件超过 {MAX_FILE_BYTES // 1024 // 1024} MiB', path=path)
    _zip_guard(path)

    wb_formula = _open(path, data_only=False)
    wb_values = _open(path, data_only=True)
    try:
        sheets = []
        for ws in wb_formula.worksheets:
            formulas = _formula_cells(ws)
            meta = _sheet_meta(wb_values[ws.title], formulas)
            if meta['rows'] > MAX_ROWS:
                raise CsvError('limit', f'超过 {MAX_ROWS} 行', path=path, sheet=ws.title)
            if meta['cols'] > MAX_COLUMNS:
                raise CsvError('limit', f'超过 {MAX_COLUMNS} 列', path=path, sheet=ws.title)
            if meta['formulaMissing']:
                first = meta['formulaMissing'][0]
                raise CsvError('formula', f'公式格没有缓存值（{first} 等 {len(meta["formulaMissing"])} 处）：'
                                           '先用 Excel 打开保存一次，本工具不重算公式',
                               path=path, sheet=ws.title, coord=first)
            sheets.append({
                'name': ws.title,
                'visible': ws.sheet_state == 'visible',
                'rows': meta['rows'],
                'cols': meta['cols'],
                'hiddenRows': meta['hiddenRows'],
                'hiddenCols': meta['hiddenCols'],
                'merges': meta['merges'],
            })
        if not sheets:
            raise CsvError('format', '工作簿里没有工作表', path=path)
        return {'path': path, 'size': size, 'sheets': sheets, 'identity': _identity(path)}
    finally:
        wb_formula.close()
        wb_values.close()


def preview(payload):
    paths = payload.get('paths') or []
    if not paths:
        return {'ok': False, 'error': {'kind': 'input', 'message': '先选择要转换的 xlsx 文件'}}
    if len(paths) > MAX_FILES:
        return {'ok': False, 'error': {'kind': 'limit', 'message': f'一次最多 {MAX_FILES} 个文件'}}
    total = sum(os.path.getsize(p) for p in paths if os.path.isfile(p))
    if total > MAX_TOTAL_BYTES:
        return {'ok': False, 'error': {'kind': 'limit',
                                       'message': f'合计超过 {MAX_TOTAL_BYTES // 1024 // 1024} MiB'}}

    files = []
    for path in paths:
        try:
            files.append(_scan_file(path))
        except CsvError as ex:
            return {'ok': False, 'error': ex.as_dict()}

    plan_id = uuid.uuid4().hex[:12]
    picked = [{'path': item['path'], 'sheet': sheet['name']}
              for item in files for sheet in item['sheets'] if sheet['visible']]
    with _lock:
        _plans[plan_id] = {'id': plan_id, 'files': files, 'created': time.time()}
    return {
        'ok': True,
        'planId': plan_id,
        'files': [{'path': item['path'], 'size': item['size'], 'sheets': item['sheets']} for item in files],
        'defaults': picked,
        'totalSheets': len(picked),
    }


# ---------------------------------------------------------------- 执行

def _resolve_picks(plan, picks):
    index = {(item['path'], sheet['name']): sheet
             for item in plan['files'] for sheet in item['sheets']}
    out = []
    seen = set()
    for pick in picks or []:
        key = (pick.get('path'), pick.get('sheet'))
        if key not in index:
            raise CsvError('plan', f'计划里没有这个工作表：{key[0]} / {key[1]}')
        if key in seen:
            continue
        seen.add(key)
        out.append({'path': key[0], 'sheet': key[1]})
    return out


def _write_csv_file(tmp, path, ws, job, escape_formula, encoding):
    '''流式写盘：20 万行 × 200 列不攒进内存'''
    max_row = ws.max_row or 0
    max_col = ws.max_column or 0
    written = 0
    guarded = 0
    with open(tmp, 'w', encoding=encoding, newline='') as fp:
        writer = csv.writer(fp, lineterminator='\r\n')
        for row_index in range(1, max_row + 1):
            with _lock:
                if job['cancel']:
                    raise CsvError('cancel', '用户取消')
            cells = []
            empty = True
            for col in range(1, max_col + 1):
                text, was_guarded = _cell_text(ws.cell(row=row_index, column=col), path, ws.title, escape_formula)
                if was_guarded:
                    guarded += 1
                if text:
                    empty = False
                cells.append(text)
            if empty:
                continue
            writer.writerow(cells)
            written += 1
            with _lock:
                job['processedRows'] += 1
    return written, guarded


def _publish(tmp_path, target):
    try:
        os.link(tmp_path, target)
    except FileExistsError:
        raise CsvError('target', f'目标文件在执行期间被占用了，没有覆盖：{target}')
    except OSError:
        with open(tmp_path, 'rb') as src, open(target, 'xb') as dst:
            shutil.copyfileobj(src, dst)
    os.remove(tmp_path)


def _verify_csv(path, expected_rows):
    with open(path, 'r', encoding='utf-8-sig', newline='') as fp:
        reader = csv.reader(fp)
        rows = sum(1 for _ in reader)
    if rows != expected_rows:
        raise CsvError('write', f'写出 {rows} 行，期望 {expected_rows} 行：{path}')


def _run_job(plan, picks, output_dir, bom, escape_formula, job):
    encoding = 'utf-8-sig' if bom else 'utf-8'
    taken = set()
    for name in os.listdir(output_dir):
        taken.add(name.lower())
        base = os.path.splitext(name)[0]
        taken.add(base.lower())

    try:
        for pick in picks:
            with _lock:
                if job['cancel']:
                    raise CsvError('cancel', '用户取消')
            path, sheet_name = pick['path'], pick['sheet']
            # 每个 sheet 重新打开：批量里任何一份坏掉都不影响已经发出去的
            wb_formula = _open(path, data_only=False)
            wb_values = _open(path, data_only=True)
            try:
                if sheet_name not in wb_values.sheetnames:
                    raise CsvError('source', '工作表在预览后不见了', path=path, sheet=sheet_name)
                ws = wb_values[sheet_name]
                target_name = _target_name(path, sheet_name, taken)
                target = os.path.join(output_dir, target_name)
                tmp = os.path.join(output_dir, f'.{target_name}.part-{job["id"]}')
                written_rows, guarded = _write_csv_file(tmp, path, ws, job, escape_formula, encoding)
                _verify_csv(tmp, written_rows)
                _publish(tmp, target)

                with _lock:
                    job['outputs'].append({
                        'path': target,
                        'rows': written_rows,
                        'guarded': guarded,
                        'source': path,
                        'sheet': sheet_name,
                    })
                    job['processedSheets'] += 1
            finally:
                wb_formula.close()
                wb_values.close()

        with _lock:
            job['state'] = 'done'
    except CsvError as ex:
        with _lock:
            job['state'] = 'canceled' if ex.kind == 'cancel' else 'failed'
            if ex.kind != 'cancel':
                job['error'] = ex.as_dict()
    except Exception as ex:
        with _lock:
            job['state'] = 'failed'
            job['error'] = {'kind': 'internal', 'message': f'{type(ex).__name__}: {ex}'}
    finally:
        for name in os.listdir(output_dir):
            if name.startswith('.') and f'.part-{job["id"]}' in name:
                try:
                    os.remove(os.path.join(output_dir, name))
                except OSError:
                    pass


def start(payload):
    plan_id = payload.get('planId')
    with _lock:
        plan = _plans.get(plan_id)
    if not plan:
        return {'ok': False, 'error': {'kind': 'plan', 'message': '计划不存在或已过期，请重新预检'}}

    output_dir = payload.get('outputDir') or ''
    if not output_dir or not os.path.isdir(output_dir):
        return {'ok': False, 'error': {'kind': 'target', 'message': '先选一个输出目录'}}
    if not os.access(output_dir, os.W_OK):
        return {'ok': False, 'error': {'kind': 'target', 'message': '输出目录不可写'}}

    try:
        picks = _resolve_picks(plan, payload.get('picks'))
    except CsvError as ex:
        return {'ok': False, 'error': ex.as_dict()}
    if not picks:
        return {'ok': False, 'error': {'kind': 'input', 'message': '一个工作表都没选'}}

    for item in plan['files']:
        if not os.path.isfile(item['path']):
            return {'ok': False, 'error': {'kind': 'source', 'message': f'源文件不见了：{item["path"]}'}}
        if not _same_identity(item['identity'], _identity(item['path'])):
            return {'ok': False, 'error': {'kind': 'source',
                                           'message': f'源文件在预检后被修改：{item["path"]}，请重新预检'}}

    job_id = uuid.uuid4().hex[:12]
    job = {'id': job_id, 'state': 'running', 'processedSheets': 0, 'totalSheets': len(picks),
           'processedRows': 0, 'outputs': [], 'error': None, 'cancel': False}
    with _lock:
        _jobs[job_id] = job

    threading.Thread(
        target=_run_job,
        args=(plan, picks, output_dir, payload.get('bom', True), payload.get('escapeFormula', True), job),
        name=f'excel-csv-{job_id}', daemon=True,
    ).start()
    return {'ok': True, 'jobId': job_id, 'totalSheets': len(picks)}


def status(job_id):
    with _lock:
        job = _jobs.get(job_id)
        if not job:
            return {'ok': False, 'error': {'kind': 'job', 'message': '任务不存在或已过期'}}
        snapshot = {
            'ok': True, 'id': job['id'], 'state': job['state'],
            'processedSheets': job['processedSheets'], 'totalSheets': job['totalSheets'],
            'processedRows': job['processedRows'], 'outputs': list(job['outputs']), 'error': job['error'],
        }
    return snapshot


def cancel(job_id):
    with _lock:
        job = _jobs.get(job_id)
        if not job:
            return {'ok': False, 'error': {'kind': 'job', 'message': '任务不存在或已过期'}}
        job['cancel'] = True
    return {'ok': True, 'state': job['state']}


def dispatch(action, payload):
    payload = payload or {}
    handlers = {
        'preview': preview,
        'start': start,
        'status': lambda p: status(p.get('jobId') if isinstance(p, dict) else p),
        'cancel': lambda p: cancel(p.get('jobId') if isinstance(p, dict) else p),
    }
    handler = handlers.get(action)
    if not handler:
        return {'ok': False, 'error': {'kind': 'action', 'message': f'不支持的动作：{action}'}}
    try:
        return handler(payload)
    except CsvError as ex:
        return {'ok': False, 'error': ex.as_dict()}
