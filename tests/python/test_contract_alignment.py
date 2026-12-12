#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''契约对齐：outputs 声明的字段，真实返回里必须真的有。

和 test_capabilities_contract 的分工：
- 那个查「声明写得合不合规」（格式、信封字段、描述缺失）
- 这个查「声明和实现对不对得上」：我手写 outputs 时有没有漏字段、编字段

只断言「声明 ⊆ 实际」，不反向要求实际字段全部声明——
像 `next`（给模型看的提示）、`sqlPreview`（确认页展示用）这类字段
不进 outputs 是故意的，它们不参与 flow 连线。
'''

import pytest
from openpyxl import Workbook
from pypdf import PdfWriter

from core import capabilities
from p30_mcp import CapabilityTool


def declared(action_name):
    for cap in capabilities.list_capabilities():
        for action in cap['actions']:
            if action['name'] == action_name:
                return action['outputs']
    raise KeyError(f'没有这个 action：{action_name}')


def assert_declared_present(action_name, result):
    fields = declared(action_name)
    missing = sorted(set(fields) - set(result))
    assert not missing, (
        f'{action_name} 声明了 {missing}，实际返回没有；实际字段：{sorted(result)}'
    )


@pytest.fixture
def tool():
    return CapabilityTool()


def test_sqlfill_scan(tool):
    result = tool.sqlfill_scan({'mode': 'mybatis', 'sql': 'select * from t where id = #{id}'})
    assert result['ok'] is True, result
    assert_declared_present('sqlfill_scan', result)


def test_sqlfill_scan_static_template(tool):
    '''静态模板 dynamic 必须是 False，别把 #{x} 当成动态标签。'''
    result = tool.sqlfill_scan({'mode': 'mybatis', 'sql': 'select 1'})
    assert result['ok'] is True, result
    assert result['dynamic'] is False
    assert_declared_present('sqlfill_scan', result)


def test_sqlfill_render(tool):
    result = tool.sqlfill_render({
        'mode': 'mybatis',
        'sql': 'select * from t where id = #{id}',
        'values': {'id': {'type': 'number', 'value': 1}},
    })
    assert result['ok'] is True, result
    assert result['sql'] == 'select * from t where id = 1'
    assert_declared_present('sqlfill_render', result)


def test_sqlfill_defaults(tool):
    '''骨架要能直接喂 render：values 的 key 就是模板参数名，值统一空串。'''
    result = tool.sqlfill_defaults({
        'mode': 'mybatis',
        'sql': 'select * from t where id = #{id} and name = #{name}',
    })
    assert result['ok'] is True, result
    assert result['count'] == 2
    assert set(result['values']) == {'id', 'name'}
    assert all(item['value'] == '' for item in result['values'].values())
    assert_declared_present('sqlfill_defaults', result)


def test_sqlfill_defaults_feeds_render_directly(tool):
    '''不手工转换：defaults 的 values 原样给 render，能出 SQL（空串值）。'''
    sql = 'select * from t where id = #{id}'
    skeleton = tool.sqlfill_defaults({'mode': 'mybatis', 'sql': sql})
    rendered = tool.sqlfill_render({'mode': 'mybatis', 'sql': sql, 'values': skeleton['values']})
    assert rendered['ok'] is True, rendered
    assert rendered['sql'] == "select * from t where id = ''"


def test_sqlfill_profiles_empty(tool):
    result = tool.sqlfill_profiles({})
    assert result['ok'] is True, result
    assert result['count'] == 0
    assert_declared_present('sqlfill_profiles', result)


def test_json2csv_convert(tool):
    result = tool.json2csv_convert({'json': '[{"a":1,"b":2},{"a":3,"b":4}]'})
    assert result['ok'] is True, result
    assert result['rowCount'] == 2
    assert_declared_present('json2csv_convert', result)


def test_rename_plan(tool, tmp_path):
    for name in ('a.txt', 'b.txt'):
        (tmp_path / name).write_text('x', encoding='utf-8')
    result = tool.rename_plan({
        'paths': [str(tmp_path / 'a.txt'), str(tmp_path / 'b.txt')],
        'template': 'x-{seq}',
    })
    assert result['ok'] is True, result
    assert result['count'] == 2
    assert_declared_present('rename_plan', result)


def test_pdfoutline_read(tool, tmp_path):
    pdf_path = tmp_path / 'book.pdf'
    writer = PdfWriter()
    writer.add_blank_page(width=200, height=200)
    writer.add_outline_item(title='第一章', page_number=0)
    with open(pdf_path, 'wb') as f:
        writer.write(f)
    result = tool.pdfoutline_read({'pdfPath': str(pdf_path)})
    assert result['ok'] is True, result
    assert result['count'] == 1
    assert_declared_present('pdfoutline_read', result)


def save_book(path, headers, rows):
    wb = Workbook()
    ws = wb.active
    for col, name in enumerate(headers, start=1):
        ws.cell(row=1, column=col).value = name
    for row_index, row in enumerate(rows, start=2):
        for col, value in enumerate(row, start=1):
            ws.cell(row=row_index, column=col).value = value
    wb.save(path)
    wb.close()


def test_excelmerge_preview(tool, tmp_path):
    for name in ('a.xlsx', 'b.xlsx'):
        save_book(tmp_path / name, ['列1', '列2'], [[1, 'x'], [2, 'y']])
    result = tool.excelmerge_preview({
        'files': [str(tmp_path / 'a.xlsx'), str(tmp_path / 'b.xlsx')],
    })
    assert result['ok'] is True, result
    assert result['planId']
    assert_declared_present('excelmerge_preview', result)


def test_sqlfill_exec_confirm_need_confirm(tool):
    '''未批准分支只承诺 confirmId / confirmUrl / target，执行结果字段此时没有是正常的。'''
    result = tool.sqlfill_exec_confirm({
        'connection': {'host': '127.0.0.1', 'user': 'root'},
        'sql': 'select 1',
    })
    assert result['ok'] is False
    assert result['code'] == 'NEED_CONFIRM', result
    for field in ('confirmId', 'confirmUrl', 'target'):
        assert field in result, f'NEED_CONFIRM 分支缺少 {field}：{sorted(result)}'


def test_every_action_declares_outputs():
    '''新增能力时最容易漏的就是 outputs，这里兜底。'''
    for cap in capabilities.list_capabilities():
        for action in cap['actions']:
            assert action.get('outputs'), f'{action["name"]} 没有 outputs'
