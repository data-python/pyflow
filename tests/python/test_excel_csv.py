import csv
import datetime
import os
import time
import zipfile

import pytest
from openpyxl import Workbook

from samples import p17_excel_csv as excel_csv


def save_book(path, sheets):
    '''sheets: {名称: {'rows': [[值...], ...], 'hiddenCols': [1], 'hiddenRows': [2]}}'''
    wb = Workbook()
    wb.remove(wb.active)
    for name, spec in sheets.items():
        ws = wb.create_sheet(name)
        for row_index, row in enumerate(spec.get('rows', []), start=1):
            for col_index, value in enumerate(row, start=1):
                cell = ws.cell(row=row_index, column=col_index)
                cell.value = value
                if isinstance(value, str) and value.startswith('='):
                    cell.data_type = 's'
        for index in spec.get('hiddenRows', []):
            ws.row_dimensions[index].hidden = True
        for index in spec.get('hiddenCols', []):
            ws.column_dimensions[ws.cell(row=1, column=index).column_letter].hidden = True
        for rng in spec.get('merges', []):
            ws.merge_cells(rng)
        ws.sheet_state = spec.get('state', 'visible')
    wb.save(path)
    wb.close()
    return str(path)


def wait(job_id, timeout=20):
    deadline = time.time() + timeout
    while time.time() < deadline:
        snap = excel_csv.status(job_id)
        if snap['state'] != 'running':
            return snap
        time.sleep(0.05)
    raise AssertionError('任务没有在预期时间内结束')


def start_job(plan_id, output_dir, picks, **extra):
    payload = {'planId': plan_id, 'outputDir': str(output_dir), 'picks': picks}
    payload.update(extra)
    started = excel_csv.start(payload)
    assert started['ok'], started
    return wait(started['jobId'])


def read_csv(path, encoding='utf-8-sig'):
    with open(path, 'r', encoding=encoding, newline='') as fp:
        return list(csv.reader(fp))


@pytest.fixture
def book(tmp_path):
    return save_book(tmp_path / '月报.xlsx', {
        '明细': {'rows': [
            ['序号', '姓名', '金额', '日期', '是否'],
            ['001', '张三', 1.5, datetime.datetime(2024, 1, 5), True],
            ['002', '李四', 2, datetime.datetime(2024, 2, 6, 13, 4, 5), False],
            [],
            ['003', '王五', 0, None, None],
        ]},
        '汇总': {'rows': [['合计', 3.5]]},
    })


def test_preview_lists_sheets_and_defaults_to_visible(book):
    result = excel_csv.preview({'paths': [book]})
    assert result['ok'], result
    names = [sheet['name'] for sheet in result['files'][0]['sheets']]
    assert names == ['明细', '汇总']
    assert result['defaults'] == [{'path': book, 'sheet': '明细'}, {'path': book, 'sheet': '汇总'}]
    assert result['totalSheets'] == 2


def test_hidden_sheet_不默认选中但仍在清单里(tmp_path):
    path = save_book(tmp_path / 'a.xlsx', {
        '可见': {'rows': [['a'], ['1']]},
        '隐藏': {'rows': [['b'], ['2']], 'state': 'hidden'},
    })
    result = excel_csv.preview({'paths': [path]})
    sheet = {item['name']: item for item in result['files'][0]['sheets']}
    assert sheet['隐藏']['visible'] is False
    assert result['defaults'] == [{'path': path, 'sheet': '可见'}]


def test_单文件多表各出一个_csv_类型与空行都对(tmp_path, book):
    out = tmp_path / 'out'
    out.mkdir()
    plan = excel_csv.preview({'paths': [book]})
    snap = start_job(plan['planId'], out, plan['defaults'])
    assert snap['state'] == 'done', snap
    assert snap['processedSheets'] == 2

    detail = out / '月报__明细.csv'
    rows = read_csv(detail)
    # 空行跳过：表头 + 3 条数据
    assert len(rows) == 4
    assert rows[0][:2] == ['序号', '姓名']
    assert rows[1] == ['001', '张三', '1.5', '2024-01-05', 'TRUE']
    assert rows[2] == ['002', '李四', '2', '2024-02-06 13:04:05', 'FALSE']
    # 前导零保留、零与 False 不被当成空
    assert rows[3][0] == '003'
    assert rows[3][2] == '0'

    summary = read_csv(out / '月报__汇总.csv')
    assert summary == [['合计', '3.5']]


def test_默认写_bom_关掉则无(tmp_path, book):
    plan = excel_csv.preview({'paths': [book]})
    with_bom = tmp_path / 'bom'
    with_bom.mkdir()
    start_job(plan['planId'], with_bom, [{'path': book, 'sheet': '汇总'}])
    assert (with_bom / '月报__汇总.csv').read_bytes().startswith(b'\xef\xbb\xbf')

    without = tmp_path / 'plain'
    without.mkdir()
    start_job(plan['planId'], without, [{'path': book, 'sheet': '汇总'}], bom=False)
    raw = (without / '月报__汇总.csv').read_bytes()
    assert not raw.startswith(b'\xef\xbb\xbf')
    assert raw.decode('utf-8').startswith('合计')


def test_同名目标自动加序号且不覆盖已有文件(tmp_path, book):
    out = tmp_path / 'out'
    out.mkdir()
    existing = out / '月报__汇总.csv'
    existing.write_text('别人的文件\n', encoding='utf-8')

    plan = excel_csv.preview({'paths': [book]})
    snap = start_job(plan['planId'], out, [{'path': book, 'sheet': '汇总'}])
    assert snap['state'] == 'done'
    assert existing.read_text(encoding='utf-8') == '别人的文件\n'
    assert read_csv(out / '月报__汇总-2.csv') == [['合计', '3.5']]


def test_公式取缓存值_缺缓存直接报错并定位(tmp_path):
    # 这里要真的写成公式：save_book 会把 = 开头的串当文本，测不到缺缓存这条
    path = tmp_path / '公式.xlsx'
    wb = Workbook()
    ws = wb.active
    ws.title = '表'
    ws['A1'] = 'a'
    ws['B1'] = 'b'
    ws['A2'] = 1
    ws['B2'] = '=A2*2'
    wb.save(path)
    wb.close()
    result = excel_csv.preview({'paths': [str(path)]})
    assert result['ok'] is False
    assert result['error']['kind'] == 'formula'
    assert result['error']['coord'] == 'B2'
    assert 'Excel' in result['error']['message']


def test_公式有缓存值时导出计算结果(tmp_path):
    path = tmp_path / 'cached.xlsx'
    wb = Workbook()
    ws = wb.active
    ws.title = '表'
    ws['A1'] = '原值'
    ws['B1'] = '翻倍'
    ws['A2'] = 21
    ws['B2'] = '=A2*2'
    wb.save(path)
    wb.close()
    # openpyxl 不写缓存值：手工补一个 cached 值，模拟 Excel 保存过的文件
    import re
    import shutil
    import zipfile
    tmp = tmp_path / 'fix'
    tmp.mkdir()
    with zipfile.ZipFile(path) as zf:
        zf.extractall(tmp)
    sheet_file = tmp / 'xl' / 'worksheets' / 'sheet1.xml'
    xml = sheet_file.read_text(encoding='utf-8')
    xml = re.sub(r'(<c r="B2"[^>]*>)(<f>[^<]*</f>)(<v\s*/>)?', r'\1\2<v>42</v>', xml)
    sheet_file.write_text(xml, encoding='utf-8')
    patched = tmp_path / 'cached2.xlsx'
    with zipfile.ZipFile(patched, 'w', zipfile.ZIP_DEFLATED) as zf:
        for root, _, files in os.walk(tmp):
            for name in files:
                full = os.path.join(root, name)
                zf.write(full, os.path.relpath(full, tmp))

    out = tmp_path / 'out'
    out.mkdir()
    plan = excel_csv.preview({'paths': [str(patched)]})
    assert plan['ok'], plan
    snap = start_job(plan['planId'], out, plan['defaults'])
    assert snap['state'] == 'done', snap
    rows = read_csv(out / 'cached2__表.csv')
    assert rows == [['原值', '翻倍'], ['21', '42']]


def test_公式注入默认防护_可关(tmp_path):
    path = save_book(tmp_path / '注入.xlsx', {'表': {'rows': [
        ['文本', '数字'],
        ['=1+1', -3],
        ['+86 138', 4],
        ['@user', 5],
    ]}})
    plan = excel_csv.preview({'paths': [path]})

    guarded = tmp_path / 'guarded'
    guarded.mkdir()
    snap = start_job(plan['planId'], guarded, plan['defaults'])
    assert snap['state'] == 'done'
    rows = read_csv(guarded / '注入__表.csv')
    assert rows[1][0] == "'=1+1"
    assert rows[2][0] == "'+86 138"
    assert rows[3][0] == "'@user"
    assert rows[1][1] == '-3'          # 负数不是文本，不加引号
    assert snap['outputs'][0]['guarded'] == 3

    raw_dir = tmp_path / 'raw'
    raw_dir.mkdir()
    start_job(plan['planId'], raw_dir, plan['defaults'], escapeFormula=False)
    rows = read_csv(raw_dir / '注入__表.csv')
    assert rows[1][0] == '=1+1'


def test_合并单元格只在左上角有值_预览给计数(tmp_path):
    path = save_book(tmp_path / 'merge.xlsx', {'表': {'rows': [
        ['a', 'b', 'c'],
        ['x', None, None],
    ], 'merges': ['A2:C2']}})
    plan = excel_csv.preview({'paths': [path]})
    assert plan['files'][0]['sheets'][0]['merges'] == 1
    out = tmp_path / 'out'
    out.mkdir()
    start_job(plan['planId'], out, plan['defaults'])
    assert read_csv(out / 'merge__表.csv') == [['a', 'b', 'c'], ['x', '', '']]


def test_隐藏行列照样导出但预览报数(tmp_path):
    path = save_book(tmp_path / 'hidden.xlsx', {'表': {'rows': [
        ['a', 'b'], ['1', '2'], ['3', '4'],
    ], 'hiddenRows': [2], 'hiddenCols': [2]}})
    plan = excel_csv.preview({'paths': [path]})
    sheet = plan['files'][0]['sheets'][0]
    assert sheet['hiddenRows'] == 1
    assert sheet['hiddenCols'] == 1
    out = tmp_path / 'out'
    out.mkdir()
    start_job(plan['planId'], out, plan['defaults'])
    assert read_csv(out / 'hidden__表.csv') == [['a', 'b'], ['1', '2'], ['3', '4']]


def test_拒绝非_xlsx_坏_zip_与超列数(tmp_path):
    txt = tmp_path / 'a.csv'
    txt.write_text('x', encoding='utf-8')
    bad = excel_csv.preview({'paths': [str(txt)]})
    assert bad['error']['kind'] == 'format'

    broken = tmp_path / 'broken.xlsx'
    broken.write_bytes(b'not a zip')
    bad = excel_csv.preview({'paths': [str(broken)]})
    assert bad['error']['kind'] == 'format'
    assert 'ZIP' in bad['error']['message'] or 'xlsx' in bad['error']['message']

    wide = save_book(tmp_path / 'wide.xlsx', {'表': {'rows': [list(range(1, 202))]}})
    bad = excel_csv.preview({'paths': [wide]})
    assert bad['error']['kind'] == 'limit'
    assert '200' in bad['error']['message']


def test_预览后改源文件_整批作废(tmp_path, book):
    out = tmp_path / 'out'
    out.mkdir()
    plan = excel_csv.preview({'paths': [book]})
    time.sleep(0.01)
    with open(book, 'ab') as fp:
        fp.write(b'\0')
    started = excel_csv.start({'planId': plan['planId'], 'outputDir': str(out), 'picks': plan['defaults']})
    assert started['ok'] is False
    assert started['error']['kind'] == 'source'
    assert list(out.iterdir()) == []


def test_计划过期与未知动作(tmp_path):
    assert excel_csv.dispatch('start', {'planId': 'nope', 'outputDir': str(tmp_path)})['ok'] is False
    assert excel_csv.dispatch('preview', {'paths': []})['ok'] is False
    assert excel_csv.dispatch('teleport', {})['error']['kind'] == 'action'
    assert excel_csv.status('missing')['ok'] is False
    assert excel_csv.cancel('missing')['ok'] is False


def test_取消后不留半成品(tmp_path):
    rows = [['序号', '值']] + [[index, index * 2] for index in range(1, 20001)]
    path = save_book(tmp_path / 'big.xlsx', {'表': {'rows': rows}})
    out = tmp_path / 'out'
    out.mkdir()
    plan = excel_csv.preview({'paths': [path]})
    started = excel_csv.start({'planId': plan['planId'], 'outputDir': str(out), 'picks': plan['defaults']})
    assert started['ok']
    excel_csv.cancel(started['jobId'])
    snap = wait(started['jobId'], timeout=30)
    assert snap['state'] == 'canceled', snap
    names = [item.name for item in out.iterdir()]
    assert all(not name.startswith('.') and '.part-' not in name for name in names)


def test_多文件同名不同目录_目标不互相覆盖(tmp_path):
    first = tmp_path / 'a'
    second = tmp_path / 'b'
    first.mkdir()
    second.mkdir()
    a = save_book(first / '同名.xlsx', {'表': {'rows': [['来自 a'], ['1']]}})
    b = save_book(second / '同名.xlsx', {'表': {'rows': [['来自 b'], ['2']]}})
    out = tmp_path / 'out'
    out.mkdir()
    plan = excel_csv.preview({'paths': [a, b]})
    snap = start_job(plan['planId'], out, plan['defaults'])
    assert snap['state'] == 'done'
    assert read_csv(out / '同名__表.csv')[0] == ['来自 a']
    assert read_csv(out / '同名__表-2.csv')[0] == ['来自 b']
