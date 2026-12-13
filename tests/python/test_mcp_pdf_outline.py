# -*- coding: utf-8 -*-
'''MCP 侧 PDF 书签工具：只读、路径校验、无书签与截断。'''

import sys
from pathlib import Path

import pytest
from pypdf import PdfWriter

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'pyapp'))

import p30_mcp as mcp  # noqa: E402


@pytest.fixture()
def tool():
    instance = mcp.CapabilityTool()
    yield instance
    instance.close()


def make_pdf(path, titles):
    writer = PdfWriter()
    writer.add_blank_page(width=200, height=200)
    for index, title in enumerate(titles):
        writer.add_outline_item(title=title, page_number=0)
    with open(path, 'wb') as handle:
        writer.write(handle)
    return str(path)


def test_requires_absolute_pdf(tool, tmp_path):
    assert tool.dispatch('pdfoutline_read', {})['code'] == 'INVALID_INPUT'
    relative = tool.dispatch('pdfoutline_read', {'pdfPath': 'a.pdf'})
    assert relative['code'] == 'INVALID_INPUT'
    wrong_ext = tool.dispatch('pdfoutline_read', {'pdfPath': str(tmp_path / 'a.txt')})
    assert wrong_ext['code'] == 'INVALID_INPUT'


def test_missing_file(tool, tmp_path):
    result = tool.dispatch('pdfoutline_read', {'pdfPath': str(tmp_path / 'nope.pdf')})
    assert result['code'] == 'FILE_NOT_FOUND'


def test_returns_markdown_outline(tool, tmp_path):
    path = make_pdf(tmp_path / 'book.pdf', ['第一章', '第二章'])
    result = tool.dispatch('pdfoutline_read', {'pdfPath': path})
    assert result['ok'] is True
    assert result['count'] == 2
    assert result['outline'].split('\n') == ['# 第一章', '# 第二章']
    assert result['omitted'] == 0


def test_pdf_without_outline_is_empty_not_invented(tool, tmp_path):
    writer = PdfWriter()
    writer.add_blank_page(width=200, height=200)
    path = tmp_path / 'plain.pdf'
    with open(path, 'wb') as handle:
        writer.write(handle)
    result = tool.dispatch('pdfoutline_read', {'pdfPath': str(path)})
    assert result['ok'] is True
    assert result['count'] == 0
    assert result['outline'] == ''


def test_truncates_long_outline(tool, tmp_path):
    path = make_pdf(tmp_path / 'long.pdf', [f'第{i}章' for i in range(260)])
    result = tool.dispatch('pdfoutline_read', {'pdfPath': path})
    assert result['ok'] is True
    assert result['count'] == 260
    assert result['omitted'] >= 60
    assert len(result['outline'].split('\n')) <= mcp.MAX_OUTLINE_LINES
    assert len(result['outline']) <= mcp.SUMMARY_CHARS
