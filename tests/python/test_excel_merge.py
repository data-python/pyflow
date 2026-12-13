import datetime
import os
import time

import pytest
from openpyxl import Workbook, load_workbook

from samples import p17_excel_merge as excel_merge


def save_book(path, headers, rows, title='明细', sheets=None):
    '''rows 里的值原样写入；文本以 "=" 开头的按文本处理'''
    wb = Workbook()
    ws = wb.active
    ws.title = title
    for col, name in enumerate(headers, start=1):
        ws.cell(row=1, column=col).value = name
    for row_index, row in enumerate(rows, start=2):
        for col, value in enumerate(row, start=1):
            cell = ws.cell(row=row_index, column=col)
            if isinstance(value, str) and value.startswith('='):
                cell.value = value
                cell.data_type = 's'
            else:
                cell.value = value
    if sheets:
        for name, srows in sheets.items():
            extra = wb.create_sheet(name)
            for col, name2 in enumerate(headers, start=1):
                extra.cell(row=1, column=col).value = name2
            for row_index, row in enumerate(srows, start=2):
                for col, value in enumerate(row, start=1):
                    extra.cell(row=row_index, column=col).value = value
    wb.save(path)
    wb.close()
    return str(path)


@pytest.fixture
def three_files(tmp_path):
    a = save_book(tmp_path / 'a.xlsx', ['序号', '姓名', '金额'], [
        ['001', '张三', 1.5],
        ['002', '李四', 2],
    ])
    b = save_book(tmp_path / 'b.xlsx', ['序号', '姓名', '金额'], [
        ['003', '王五', 3],
        [None, None, None],          # 完整空行，跳过
        ['004', '赵六', 4],
    ])
    c = save_book(tmp_path / 'c.xlsx', ['序号', '姓名', '金额'], [
        ['005', '钱七', 5],
    ])
    return [a, b, c]


def plan_of(files, sheets=None):
    res = excel_merge.preview({'files': files, 'sheets': sheets or {}})
    assert res['ok'] is True, res
    return res


def wait_job(job_id, timeout=20):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        st = excel_merge.status(job_id)
        if st['state'] != 'running':
            return st
        time.sleep(0.05)
    raise AssertionError('汇总任务超时')


def test_merge_three_files_in_order(tmp_path, three_files):
    preview = plan_of(three_files)
    assert preview['totalRows'] == 5
    assert [f['rows'] for f in preview['files']] == [2, 2, 1]

    output = str(tmp_path / '汇总.xlsx')
    started = excel_merge.start({'planId': preview['planId'], 'output': output})
    assert started['ok'] is True, started
    st = wait_job(started['jobId'])
    assert st['state'] == 'done', st
    assert st['processedRows'] == 5

    wb = load_workbook(output)
    ws = wb.active
    headers = [ws.cell(row=1, column=c).value for c in range(1, ws.max_column + 1)]
    assert headers == ['序号', '姓名', '金额', '__来源文件', '__来源工作表', '__来源行号']
    assert ws.max_row == 6                                  # 表头 + 5 行
    assert [ws.cell(row=r, column=1).value for r in range(2, 7)] == ['001', '002', '003', '004', '005']
    assert ws.cell(row=2, column=4).value == three_files[0]  # 完整路径
    assert ws.cell(row=2, column=5).value == '明细'
    assert ws.cell(row=5, column=6).value == 4                # 004 在源表第 4 行，空行不占输出行
    wb.close()


def test_text_number_and_excel_text_are_preserved(tmp_path):
    path = save_book(tmp_path / 'one.xlsx', ['单号', '数值', '日期', '标记', '公式样文本'], [
        ['000123', 12.5, datetime.date(2026, 1, 2), True, '=1+1'],
    ])
    preview = plan_of([path])
    output = str(tmp_path / 'out.xlsx')
    st = wait_job(excel_merge.start({'planId': preview['planId'], 'output': output})['jobId'])
    assert st['state'] == 'done', st

    wb = load_workbook(output)
    ws = wb.active
    assert ws.cell(row=2, column=1).value == '000123'
    assert ws.cell(row=2, column=1).data_type == 's'
    assert ws.cell(row=2, column=2).value == 12.5
    assert ws.cell(row=2, column=3).value.date() == datetime.date(2026, 1, 2)
    assert ws.cell(row=2, column=4).value is True
    assert ws.cell(row=2, column=5).value == '=1+1'
    assert ws.cell(row=2, column=5).data_type == 's'         # 不能写成公式
    wb.close()


def test_sheet_choice_is_honoured(tmp_path):
    path = save_book(tmp_path / 'multi.xlsx', ['列'], [['封面数据']],
                     sheets={'第二页': [['选中的数据']]})
    assert excel_merge.preview({'files': [path]})['ok'] is True

    preview = plan_of([path], {path: '第二页'})
    output = str(tmp_path / 'o.xlsx')
    st = wait_job(excel_merge.start({'planId': preview['planId'], 'output': output})['jobId'])
    assert st['state'] == 'done', st

    ws = load_workbook(output).active
    assert ws.cell(row=2, column=1).value == '选中的数据'
    assert ws.cell(row=2, column=3).value == '第二页'


def test_header_mismatch_and_order_rejected(tmp_path):
    a = save_book(tmp_path / 'a.xlsx', ['序号', '姓名'], [['1', '甲']])
    b = save_book(tmp_path / 'b.xlsx', ['姓名', '序号'], [['乙', '2']])
    res = excel_merge.preview({'files': [a, b]})
    assert res['ok'] is False
    assert res['problems'][0]['kind'] == 'header'
    assert res['problems'][0]['path'] == b


def test_duplicate_header_rejected(tmp_path):
    path = save_book(tmp_path / 'a.xlsx', ['序号', '序号'], [['1', '2']])
    res = excel_merge.preview({'files': [path]})
    assert res['ok'] is False
    assert res['problems'][0]['kind'] == 'header'


def test_source_column_collision_rejected(tmp_path):
    path = save_book(tmp_path / 'a.xlsx', ['序号', '__来源文件'], [['1', 'x']])
    res = excel_merge.preview({'files': [path]})
    assert res['ok'] is False
    assert '__来源文件' in res['problems'][0]['message']


def test_formula_cell_rejected_with_coord(tmp_path):
    path = save_book(tmp_path / 'a.xlsx', ['序号', '金额'], [['1', 2]])
    wb = load_workbook(path)
    wb.active['B2'] = '=SUM(B1:B1)'
    wb.save(path)
    res = excel_merge.preview({'files': [path]})
    assert res['ok'] is False
    assert res['problems'][0]['kind'] == 'formula'
    assert res['problems'][0]['coord'] == 'B2'


def test_error_cell_rejected(tmp_path):
    path = save_book(tmp_path / 'a.xlsx', ['序号'], [['1']])
    wb = load_workbook(path)
    wb.active['A2'] = '#VALUE!'
    wb.save(path)
    res = excel_merge.preview({'files': [path]})
    assert res['ok'] is False
    assert res['problems'][0]['kind'] == 'formula'


def test_merged_cells_in_data_rejected(tmp_path):
    path = save_book(tmp_path / 'a.xlsx', ['A', 'B'], [['1', '2'], ['3', '4']])
    wb = load_workbook(path)
    wb.active.merge_cells('A2:B2')
    wb.save(path)
    res = excel_merge.preview({'files': [path]})
    assert res['ok'] is False
    assert res['problems'][0]['kind'] == 'merged'


def test_hidden_row_and_column_rejected(tmp_path):
    path = save_book(tmp_path / 'a.xlsx', ['A', 'B'], [['1', '2'], ['3', '4']])
    wb = load_workbook(path)
    wb.active.row_dimensions[3].hidden = True
    wb.save(path)
    res = excel_merge.preview({'files': [path]})
    assert res['ok'] is False
    assert res['problems'][0]['kind'] == 'hidden'

    path2 = save_book(tmp_path / 'b.xlsx', ['A', 'B'], [['1', '2']])
    wb = load_workbook(path2)
    wb.active.column_dimensions['B'].hidden = True
    wb.save(path2)
    res2 = excel_merge.preview({'files': [path2]})
    assert res2['ok'] is False
    assert res2['problems'][0]['kind'] == 'hidden'


def test_column_and_row_limits(tmp_path):
    wide = save_book(tmp_path / 'wide.xlsx', [f'列{i}' for i in range(101)], [[''] * 101])
    res = excel_merge.preview({'files': [wide]})
    assert res['ok'] is False
    assert res['problems'][0]['kind'] == 'limit'

    tall_path = save_book(tmp_path / 'tall.xlsx', ['A'], [['1']])
    wb = load_workbook(tall_path)
    wb.active.cell(row=20002, column=1).value = '尾'
    wb.save(tall_path)
    res2 = excel_merge.preview({'files': [tall_path]})
    assert res2['ok'] is False
    assert res2['problems'][0]['kind'] == 'limit'


def test_file_count_and_format_limits(tmp_path):
    paths = []
    for i in range(51):
        paths.append(save_book(tmp_path / f'{i}.xlsx', ['A'], [['1']]))
    res = excel_merge.preview({'files': paths})
    assert res['ok'] is False
    assert '上限' in res['problems'][0]['message']

    xls = tmp_path / 'old.xls'
    xls.write_bytes(b'not a zip')
    assert excel_merge.preview({'files': [str(xls)]})['problems'][0]['kind'] == 'format'

    fake = tmp_path / 'fake.xlsx'
    fake.write_text('hello')
    assert excel_merge.preview({'files': [str(fake)]})['problems'][0]['kind'] == 'format'


def test_output_must_be_new_and_not_input(tmp_path, three_files):
    preview = plan_of(three_files)
    existing = str(tmp_path / '已存在.xlsx')
    save_book(existing, ['A'], [['1']])
    res = excel_merge.start({'planId': preview['planId'], 'output': existing})
    assert res['ok'] is False and res['error']['kind'] == 'target'

    res2 = excel_merge.start({'planId': preview['planId'], 'output': three_files[0]})
    assert res2['ok'] is False and res2['error']['kind'] == 'target'


def test_source_changed_after_preview_blocks_start(tmp_path, three_files):
    preview = plan_of(three_files)
    time.sleep(0.01)
    with open(three_files[1], 'ab') as fp:
        fp.write(b'x')
    res = excel_merge.start({'planId': preview['planId'], 'output': str(tmp_path / 'o.xlsx')})
    assert res['ok'] is False
    assert res['error']['kind'] == 'source'
    assert not os.path.exists(str(tmp_path / 'o.xlsx'))


def test_cancel_keeps_no_half_output(tmp_path, three_files, monkeypatch):
    preview = plan_of(three_files)

    original = excel_merge._write_value

    def slow(cell, item):
        time.sleep(0.02)
        return original(cell, item)

    monkeypatch.setattr(excel_merge, '_write_value', slow)

    output = str(tmp_path / '取消.xlsx')
    started = excel_merge.start({'planId': preview['planId'], 'output': output})
    assert started['ok'] is True
    time.sleep(0.05)
    excel_merge.cancel(started['jobId'])
    st = wait_job(started['jobId'])
    assert st['state'] == 'canceled'
    assert not os.path.exists(output)
    assert not [name for name in os.listdir(tmp_path) if '.part-' in name]


def test_dispatch_status_and_cancel_take_job_id(tmp_path, three_files):
    '''前端传 {jobId} 对象，dispatch 要拆成字符串，别整包当 id'''
    preview = plan_of(three_files)
    started = excel_merge.dispatch('start', {'planId': preview['planId'],
                                             'output': str(tmp_path / 'd.xlsx')})
    assert started['ok'] is True

    st = excel_merge.dispatch('status', {'jobId': started['jobId']})
    assert st['ok'] is True and st['state'] in ('running', 'done', 'failed')

    excel_merge.dispatch('cancel', {'jobId': started['jobId']})
    final = wait_job(started['jobId'])
    assert final['state'] in ('done', 'canceled')


def test_unknown_action_and_job(tmp_path, three_files):
    assert excel_merge.dispatch('nope', {})['ok'] is False
    assert excel_merge.status('missing')['ok'] is False
    assert excel_merge.cancel('missing')['ok'] is False
    res = excel_merge.start({'planId': 'missing', 'output': str(tmp_path / 'x.xlsx')})
    assert res['ok'] is False and res['error']['kind'] == 'plan'


def test_api_thin_forward(tmp_path, three_files):
    import api

    instance = api.API()
    res = instance.excelMerge('preview', {'files': three_files})
    assert res['ok'] is True
    assert res['totalRows'] == 5
