'''PDF 合并 / 拆分 / 旋转：顺序、页内容、旋转角、拒绝项与取消。'''

import os
import time

import pytest
from pypdf import PdfReader, PdfWriter

import p00_home
from samples import p17_pdf_tools as pt


def make_pdf(path, sizes):
    '''用不同的页面尺寸当「内容指纹」：不引 reportlab 也能断言页确实换了位置'''
    writer = PdfWriter()
    for width, height in sizes:
        writer.add_blank_page(width=width, height=height)
    with open(path, 'wb') as handle:
        writer.write(handle)
    return str(path)


def pages_of(path):
    reader = PdfReader(path)
    return [(int(page.mediabox.width), int(page.mediabox.height)) for page in reader.pages]


def wait(job_id, timeout=10.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        snapshot = pt.progress(job_id)
        if snapshot['state'] != 'running':
            return snapshot
        time.sleep(0.02)
    raise AssertionError('任务没有按时结束')


@pytest.fixture()
def files(tmp_path):
    return {
        'a': make_pdf(tmp_path / 'a.pdf', [(200, 300), (210, 310)]),
        'b': make_pdf(tmp_path / 'b.pdf', [(400, 500)]),
        'c': make_pdf(tmp_path / 'c.pdf', [(600, 700), (610, 710), (620, 720)]),
    }


def test_estimate_reports_pages_without_writing(files, tmp_path):
    res = pt.dispatch('estimate', {'files': [files['a'], files['c']]})
    assert res['ok'] is True
    assert res['totalPages'] == 5
    assert [item['pages'] for item in res['files']] == [2, 3]
    assert not list(tmp_path.glob('*.part*.pdf'))


def test_merge_keeps_preview_order(files, tmp_path):
    output = str(tmp_path / 'merge.pdf')
    started = pt.dispatch('merge', {'files': [files['c'], files['a'], files['b']], 'output': output})
    assert started['ok'] is True
    snapshot = wait(started['jobId'])
    assert snapshot['state'] == 'done'
    assert pages_of(output) == [(600, 700), (610, 710), (620, 720), (200, 300), (210, 310), (400, 500)]


def test_split_writes_only_requested_pages(files, tmp_path):
    output = str(tmp_path / 'split.pdf')
    started = pt.dispatch('split', {'file': files['c'], 'ranges': '3,1', 'output': output})
    snapshot = wait(started['jobId'])
    assert snapshot['state'] == 'done'
    assert pages_of(output) == [(620, 720), (600, 700)]


def test_split_allows_duplicate_pages_but_checks_range(files, tmp_path):
    output = str(tmp_path / 'dup.pdf')
    started = pt.dispatch('split', {'file': files['a'], 'ranges': '1,1', 'output': output})
    wait(started['jobId'])
    assert pages_of(output) == [(200, 300), (200, 300)]

    bad = pt.dispatch('split', {'file': files['a'], 'ranges': '1-9', 'output': str(tmp_path / 'x.pdf')})
    assert bad['ok'] is False
    assert bad['error']['kind'] == 'range'


@pytest.mark.parametrize('text', ['', 'abc', '0', '3-1', '1,,', ',1', '1,'])
def test_parse_ranges_rejects_garbage(text):
    with pytest.raises(pt.PdfError) as info:
        pt.parse_ranges(text, 3)
    assert info.value.kind == 'range'


def test_parse_ranges_expands_and_keeps_order():
    assert pt.parse_ranges('1-2, 1', 3) == [0, 1, 0]
    assert pt.parse_ranges('1-3', 3) == [0, 1, 2]


def test_rotate_sets_angle_on_every_page(files, tmp_path):
    output = str(tmp_path / 'rot.pdf')
    started = pt.dispatch('rotate', {'file': files['a'], 'angle': 90, 'output': output})
    snapshot = wait(started['jobId'])
    assert snapshot['state'] == 'done'
    angles = [int(page.get('/Rotate', 0) or 0) % 360 for page in PdfReader(output).pages]
    assert angles == [90, 90]


def test_rotate_selected_pages_keeps_other_pages(files, tmp_path):
    '''只转第 2 页：第 1 页必须还在，且角度不动（少页比多转更糟）'''
    output = str(tmp_path / 'rot2.pdf')
    started = pt.dispatch('rotate', {'file': files['a'], 'angle': 270, 'ranges': '2', 'output': output})
    snapshot = wait(started['jobId'])
    assert snapshot['state'] == 'done'
    assert pages_of(output) == [(200, 300), (210, 310)]
    angles = [int(page.get('/Rotate', 0) or 0) % 360 for page in PdfReader(output).pages]
    assert angles == [0, 270]


@pytest.mark.parametrize('angle', [0, 45, 100, 450, -90.0, '90'])
def test_rotate_rejects_non_right_angles(files, tmp_path, angle):
    res = pt.dispatch('rotate', {'file': files['a'], 'angle': angle, 'output': str(tmp_path / 'r.pdf')})
    assert res['ok'] is False
    assert res['error']['kind'] == 'angle'


def test_refuses_encrypted_pdf(tmp_path):
    writer = PdfWriter()
    writer.add_blank_page(width=100, height=100)
    path = str(tmp_path / 'locked.pdf')
    with open(path, 'wb') as handle:
        writer.write(handle)
    writer.encrypt('secret')
    with open(path, 'wb') as handle:
        writer.write(handle)

    res = pt.dispatch('split', {'file': path, 'ranges': '1', 'output': str(tmp_path / 'o.pdf')})
    assert res['ok'] is False
    assert res['error']['kind'] == 'encrypted'


def test_refuses_broken_pdf(tmp_path):
    path = tmp_path / 'broken.pdf'
    path.write_bytes(b'%PDF-1.4 not really')
    res = pt.dispatch('estimate', {'files': [str(path)]})
    assert res['ok'] is False
    assert res['error']['kind'] == 'format'


def test_refuses_output_same_as_input(files):
    res = pt.dispatch('rotate', {'file': files['a'], 'angle': 90, 'output': files['a']})
    assert res['ok'] is False
    assert res['error']['kind'] == 'target'


def test_refuses_existing_output_and_keeps_it(files, tmp_path):
    existing = tmp_path / 'keep.pdf'
    existing.write_bytes(b'old bytes')
    res = pt.dispatch('merge', {'files': [files['a'], files['b']], 'output': str(existing)})
    assert res['ok'] is False
    assert existing.read_bytes() == b'old bytes'


def test_refuses_oversized_input(files, tmp_path, monkeypatch):
    monkeypatch.setattr(pt, 'MAX_TOTAL_BYTES', 100)
    res = pt.dispatch('merge', {'files': [files['a'], files['b']], 'output': str(tmp_path / 'm.pdf')})
    assert res['ok'] is False
    assert res['error']['kind'] == 'limit'


def test_refuses_too_many_pages(files, tmp_path, monkeypatch):
    monkeypatch.setattr(pt, 'MAX_PAGES', 2)
    res = pt.dispatch('estimate', {'files': [files['c']]})
    assert res['ok'] is False
    assert res['error']['kind'] == 'limit'


def test_merge_needs_two_files(files, tmp_path):
    res = pt.dispatch('merge', {'files': [files['a']], 'output': str(tmp_path / 'm.pdf')})
    assert res['ok'] is False
    assert res['error']['kind'] == 'input'


def test_cancel_before_finish_leaves_no_output(files, tmp_path):
    output = tmp_path / 'canceled.pdf'
    started = pt.dispatch('rotate', {'file': files['c'], 'angle': 90, 'output': str(output)})
    res = pt.dispatch('cancel', {'jobId': started['jobId']})
    assert res['ok'] is True
    assert '当前页' in res['note']
    snapshot = wait(started['jobId'])
    assert snapshot['state'] in ('canceled', 'done')
    if snapshot['state'] == 'canceled':
        assert not output.exists()
        assert not list(tmp_path.glob('*.part*.pdf'))


def test_unknown_action():
    assert pt.dispatch('shred', {})['ok'] is False
