# PDF 书签（大纲）提取
# PyPDF2 已废弃（且 3.x 移除了 PdfFileReader），改用 pypdf
from pypdf import PdfReader

# 每个书签的索引格式
# {'/Title': '书签名', '/Page': '指向的目标页数', '/Type': '类型'}


def _walk(outline, level, lines):
    for item in outline:
        if isinstance(item, list):
            # 嵌套列表代表下一级书签
            _walk(item, level + 1, lines)
            continue

        title = getattr(item, 'title', None)
        # 普通字符串也有 .title 方法，必须确认拿到的是真的书签名
        if not isinstance(title, str):
            title = item.get('/Title') if hasattr(item, 'get') else None
        if not title:
            continue

        lines.append('#' * (level + 1) + ' ' + str(title))


def read_pdf_outlines(pdf_path):
    '''只读书签，返回 Markdown 风格的大纲文本；没有书签时返回空串。'''
    reader = PdfReader(pdf_path)
    lines = []
    _walk(reader.outline, 0, lines)
    return '\n\n'.join(lines)


def gen_pdf_outlines(pdf_path):
    directory_str = read_pdf_outlines(pdf_path)

    out_path = pdf_path + '.txt'
    with open(out_path, 'w', encoding='utf-8') as f:
        f.write(directory_str)

    return out_path
