from pathlib import Path

from pypdf import PdfWriter

from utils.p93_pdf_outline_utils import _walk, gen_pdf_outlines


class FakeOutlineItem:
    def __init__(self, title):
        self.title = title


def test_walk_flattens_nested_outline():
    outline = [
        FakeOutlineItem('第一章'),
        ['', {'/Title': '第二章'}, [{'/Title': '2.1 小节'}]],
        {'/Title': ''},
    ]
    lines = []

    _walk(outline, 0, lines)

    assert lines == ['# 第一章', '## 第二章', '### 2.1 小节']


def test_gen_pdf_outlines_writes_markdown(tmp_path):
    pdf_path = tmp_path / 'book.pdf'
    writer = PdfWriter()
    writer.add_blank_page(width=200, height=200)
    writer.add_blank_page(width=200, height=200)
    writer.add_outline_item(title='第一章', page_number=0)
    parent = writer.add_outline_item(title='第二章', page_number=1)
    writer.add_outline_item(title='1.1 小节', page_number=1, parent=parent)
    with open(pdf_path, 'wb') as f:
        writer.write(f)

    out = gen_pdf_outlines(str(pdf_path))

    assert Path(out).read_text(encoding='utf-8').split('\n\n') == [
        '# 第一章',
        '# 第二章',
        '## 1.1 小节',
    ]
