# -*- coding: utf-8 -*-
'''MCP 侧 Excel 汇总工具：预检、两阶段确认、防篡改、复用拒绝、通用确认页。'''

import sys
from pathlib import Path

import pytest
from openpyxl import Workbook, load_workbook

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'pyapp'))

import p30_mcp as mcp  # noqa: E402


def save_book(path, headers, rows, title='明细'):
    wb = Workbook()
    ws = wb.active
    ws.title = title
    for col, name in enumerate(headers, start=1):
        ws.cell(row=1, column=col).value = name
    for row_index, row in enumerate(rows, start=2):
        for col, value in enumerate(row, start=1):
            ws.cell(row=row_index, column=col).value = value
    wb.save(path)
    wb.close()
    return str(path)


@pytest.fixture()
def tool():
    instance = mcp.CapabilityTool()
    yield instance
    instance.close()


@pytest.fixture()
def books(tmp_path):
    a = save_book(tmp_path / 'a.xlsx', ['序号', '姓名'], [['001', '张三'], ['002', '李四']])
    b = save_book(tmp_path / 'b.xlsx', ['序号', '姓名'], [['003', '王五']])
    return [a, b], str(tmp_path / '汇总.xlsx')


def _approve(tool, confirm_id):
    record = tool.store.inspect(confirm_id)
    assert record['ok']
    return tool.store.decide(confirm_id, record['record']['token'], 'approve')


def test_preview_rejects_empty_files(tool):
    result = tool.dispatch('excelmerge_preview', {'files': []})
    assert result['ok'] is False
    assert result['code'] == 'INVALID_INPUT'


def test_preview_lists_plan(tool, books):
    files, _ = books
    result = tool.dispatch('excelmerge_preview', {'files': files})
    assert result['ok'] is True
    assert result['planId']
    assert result['columns'] == ['序号', '姓名']
    assert result['totalRows'] == 3
    assert [Path(item['path']).name for item in result['files']] == ['a.xlsx', 'b.xlsx']
    assert result['filesOmitted'] == 0


def test_preview_reports_problems(tool, tmp_path):
    bad = save_book(tmp_path / 'bad.xlsx', ['序号', '姓名', '金额'], [['1', '甲', 'x']])
    good = save_book(tmp_path / 'good.xlsx', ['序号', '姓名'], [['1', '乙']])
    result = tool.dispatch('excelmerge_preview', {'files': [good, bad]})
    assert result['ok'] is False
    assert result['problems']


def test_merge_needs_output_and_xlsx(tool, books):
    files, output = books
    plan = tool.dispatch('excelmerge_preview', {'files': files})
    missing = tool.dispatch('excelmerge_merge_confirm', {'planId': plan['planId']})
    assert missing['code'] == 'INVALID_INPUT'
    wrong = tool.dispatch('excelmerge_merge_confirm', {'planId': plan['planId'], 'output': output[:-1] + 'csv'})
    assert wrong['code'] == 'INVALID_OUTPUT'


def test_merge_unknown_plan_is_expired(tool, books):
    _, output = books
    result = tool.dispatch('excelmerge_merge_confirm', {'planId': 'nope', 'output': output})
    assert result['code'] == 'PLAN_EXPIRED'


def test_merge_two_phase_writes_file(tool, books):
    files, output = books
    plan = tool.dispatch('excelmerge_preview', {'files': files})
    first = tool.dispatch('excelmerge_merge_confirm', {
        'planId': plan['planId'], 'output': output, 'purpose': '月报汇总',
    })
    assert first['ok'] is False
    assert first['code'] == 'NEED_CONFIRM'
    assert first['confirmId'] and first['confirmUrl'].startswith('http://127.0.0.1:')
    assert Path(output).exists() is False

    # 没批准不能写
    pending = tool.dispatch('excelmerge_merge_confirm', {
        'planId': plan['planId'], 'output': output, 'confirmId': first['confirmId'],
    })
    assert pending['code'] == 'CONFIRM_PENDING'
    assert Path(output).exists() is False

    assert _approve(tool, first['confirmId'])['ok']
    done = tool.dispatch('excelmerge_merge_confirm', {
        'planId': plan['planId'], 'output': output, 'confirmId': first['confirmId'],
    })
    assert done['ok'] is True
    assert done['rows'] == 3
    wb = load_workbook(output)
    try:
        assert wb.active.max_row == 4
    finally:
        wb.close()

    # 一次性
    again = tool.dispatch('excelmerge_merge_confirm', {
        'planId': plan['planId'], 'output': output[:-5] + '2.xlsx', 'confirmId': first['confirmId'],
    })
    assert again['code'] in ('CONFIRM_USED', 'CONFIRM_MISMATCH')


def test_merge_confirm_id_blocks_forged_output(tool, books, tmp_path):
    files, output = books
    plan = tool.dispatch('excelmerge_preview', {'files': files})
    first = tool.dispatch('excelmerge_merge_confirm', {'planId': plan['planId'], 'output': output})
    assert _approve(tool, first['confirmId'])['ok']
    forged = str(tmp_path / '偷换.xlsx')
    result = tool.dispatch('excelmerge_merge_confirm', {
        'planId': plan['planId'], 'output': forged, 'confirmId': first['confirmId'],
    })
    assert result['code'] == 'CONFIRM_MISMATCH'
    assert Path(forged).exists() is False


def test_generic_confirm_page_shows_title_lines(tool, books):
    files, output = books
    plan = tool.dispatch('excelmerge_preview', {'files': files})
    first = tool.dispatch('excelmerge_merge_confirm', {
        'planId': plan['planId'], 'output': output, 'purpose': '月报汇总',
    })
    record = tool.store.inspect(first['confirmId'])['record']
    html = mcp.render_confirm_page(record)
    assert '确认汇总 Excel' in html
    assert '月报汇总' in html
    assert Path(output).name in html
    # 通用页不渲染 SQL 段落
    assert 'SELECT' not in html
