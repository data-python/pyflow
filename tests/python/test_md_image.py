import hashlib
import io
import os
import time

import pytest

import p00_home
from samples import p17_md_image as md


PNG = b'\x89PNG\r\n\x1a\n' + b'\x00' * 32
JPG = b'\xff\xd8\xff\xe0' + b'\x00' * 32
HTML = b'<!DOCTYPE html><html><body>login</body></html>'


class FakeResponse:
    def __init__(self, body, status=200, content_type='image/png'):
        self.status_code = status
        self.headers = {'Content-Type': content_type}
        self._body = body
        self.closed = False

    def iter_content(self, size=8192):
        stream = io.BytesIO(self._body)
        while True:
            chunk = stream.read(size)
            if not chunk:
                return
            yield chunk

    def close(self):
        self.closed = True


def install(monkeypatch, routes):
    '''routes: url -> FakeResponse 或 callable'''
    calls = []

    def fake(url, headers):
        calls.append({'url': url, 'headers': dict(headers)})
        item = routes[url]
        return item() if callable(item) else item

    monkeypatch.setattr(md, '_open_stream', fake)
    return calls


def write(path, text, encoding='utf-8', newline=''):
    data = text.encode(encoding)
    if newline:
        data = data.replace(b'\n', newline.encode('ascii'))
    with open(path, 'wb') as fp:
        fp.write(data)
    return data


def run_job(plan_id, timeout=5.0):
    started = md.start({'planId': plan_id})
    job_id = started['jobId']
    deadline = time.time() + timeout
    while time.time() < deadline:
        snapshot = md.progress(job_id)
        if snapshot['state'] != 'running':
            return snapshot
        time.sleep(0.02)
    raise AssertionError('任务没有在预期时间内结束')


# ---------------------------------------------------------------- 识别

def test_scan_finds_inline_images_with_title_and_angle_dest(tmp_path, monkeypatch):
    note = tmp_path / 'a.md'
    write(note, '前\n![图](https://cdn.example.com/a.png "标题")\n![b](<https://cdn.example.com/b.png>)\n')
    result = md.dispatch('scan', {'dir': str(tmp_path)})
    assert result['ok'] is True
    images = result['files'][0]['images']
    assert [item['url'] for item in images] == [
        'https://cdn.example.com/a.png', 'https://cdn.example.com/b.png']
    assert images[0]['alt'] == '图'
    assert images[1]['line'] == 3


def test_scan_skips_code_blocks_and_inline_code(tmp_path):
    body = '\n'.join([
        '```',
        '![x](https://a/1.png)',
        '```',
        '',
        '~~~markdown',
        '![y](https://a/2.png)',
        '~~~',
        '',
        '文本 `![z](https://a/3.png)` 保持',
        '',
        '    ![w](https://a/4.png)',
        '',
        '真的 ![ok](https://a/5.png)',
    ])
    write(tmp_path / 'a.md', body)
    result = md.dispatch('scan', {'dir': str(tmp_path)})
    urls = [item['url'] for item in result['files'][0]['images']]
    assert urls == ['https://a/5.png']


def test_scan_reports_unsupported_forms_and_local_paths(tmp_path):
    body = '\n'.join([
        '![ref][1]',
        '![short]',
        '![[wiki.png]]',
        '<img src="https://a/x.png">',
        '![local](assets/a.png)',
        '![data](data:image/png;base64,AAAA)',
    ])
    write(tmp_path / 'a.md', body)
    entry = md.dispatch('scan', {'dir': str(tmp_path)})['files'][0]
    forms = sorted({item['form'] for item in entry['unsupported']})
    assert forms == ['html', 'reference', 'wiki']
    skipped = [item['reason'] for item in entry['images']]
    assert '相对路径不动' in skipped
    assert 'data URL 不处理' in skipped


def test_scan_handles_escaped_parens_and_deduplicates_urls(tmp_path):
    body = '![a](https://a/x_(1).png)\n![b](https://a/x_(1).png)\n'
    write(tmp_path / 'a.md', body)
    result = md.dispatch('scan', {'dir': str(tmp_path)})
    assert [item['url'] for item in result['files'][0]['images']] == [
        'https://a/x_(1).png', 'https://a/x_(1).png']
    assert result['uniqueImages'] == 1


def test_scan_rejects_non_utf8_and_marks_it(tmp_path):
    path = tmp_path / 'gbk.md'
    with open(path, 'wb') as fp:
        fp.write('中文 ![a](https://a/x.png)'.encode('gbk'))
    entry = md.dispatch('scan', {'dir': str(tmp_path)})['files'][0]
    assert entry['state'] == 'skipped'
    assert 'UTF-8' in entry['reason']


def test_scan_keeps_bom_and_crlf_bytes(tmp_path, monkeypatch):
    write(tmp_path / 'a.md', '行\r\n![a](https://a/x.png)\r\n', encoding='utf-8-sig', newline='\r\n')
    install(monkeypatch, {'https://a/x.png': FakeResponse(PNG)})
    plan = md.dispatch('scan', {'dir': str(tmp_path)})
    run_job(plan['planId'])
    raw = (tmp_path / 'a.md').read_bytes()
    assert raw.startswith(b'\xef\xbb\xbf')
    assert b'\r\n' in raw
    assert b'assets/' in raw


def test_scan_validates_dir_and_assets_name(tmp_path):
    assert md.dispatch('scan', {})['error']['kind'] == 'dir'
    assert md.dispatch('scan', {'dir': str(tmp_path / 'nope')})['error']['kind'] == 'dir'
    assert md.dispatch('scan', {'dir': str(tmp_path), 'assets': '../x'})['error']['kind'] == 'assets'


def test_scan_is_not_recursive_by_default(tmp_path):
    write(tmp_path / 'a.md', '![a](https://a/x.png)')
    (tmp_path / 'sub').mkdir()
    write(tmp_path / 'sub' / 'b.md', '![b](https://a/y.png)')
    shallow = md.dispatch('scan', {'dir': str(tmp_path)})
    deep = md.dispatch('scan', {'dir': str(tmp_path), 'recursive': True})
    assert shallow['totalFiles'] == 1
    assert deep['totalFiles'] == 2


# ---------------------------------------------------------------- 下载与发布

def test_download_writes_content_addressed_file_and_rewrites(tmp_path, monkeypatch):
    note = tmp_path / 'a.md'
    write(note, '![a](https://a/x.png?sign=secret)\n')
    install(monkeypatch, {'https://a/x.png?sign=secret': FakeResponse(PNG)})
    plan = md.dispatch('scan', {'dir': str(tmp_path)})
    snapshot = run_job(plan['planId'])

    digest = hashlib.sha256(PNG).hexdigest()
    assert (tmp_path / 'assets' / f'{digest}.png').read_bytes() == PNG
    assert note.read_text(encoding='utf-8') == f'![a](assets/{digest}.png)\n'
    assert snapshot['state'] == 'done'
    assert snapshot['log'][0]['url'] == 'https://a/x.png?…'


def test_failed_download_keeps_original_link(tmp_path, monkeypatch):
    note = tmp_path / 'a.md'
    write(note, '![a](https://a/404.png)\n![b](https://a/login.png)\n')
    install(monkeypatch, {
        'https://a/404.png': FakeResponse(b'', status=404),
        'https://a/login.png': FakeResponse(HTML, content_type='text/html'),
    })
    plan = md.dispatch('scan', {'dir': str(tmp_path)})
    snapshot = run_job(plan['planId'])
    assert note.read_text(encoding='utf-8') == '![a](https://a/404.png)\n![b](https://a/login.png)\n'
    reasons = sorted(item['reason'] for item in snapshot['log'])
    assert reasons == ['http', 'mime']


def test_network_error_is_reported_as_network(tmp_path, monkeypatch):
    note = tmp_path / 'a.md'
    write(note, '![a](https://a/timeout.png)\n')

    def boom():
        raise TimeoutError('read timed out')

    install(monkeypatch, {'https://a/timeout.png': boom})
    plan = md.dispatch('scan', {'dir': str(tmp_path)})
    snapshot = run_job(plan['planId'])
    assert snapshot['log'][0]['reason'] == 'network'
    assert 'TimeoutError' in snapshot['log'][0]['detail']
    assert note.read_text(encoding='utf-8') == '![a](https://a/timeout.png)\n'


def test_html_body_with_image_mime_is_rejected(tmp_path, monkeypatch):
    note = tmp_path / 'a.md'
    write(note, '![a](https://a/fake.png)\n')
    install(monkeypatch, {'https://a/fake.png': FakeResponse(HTML, content_type='image/png')})
    plan = md.dispatch('scan', {'dir': str(tmp_path)})
    snapshot = run_job(plan['planId'])
    assert snapshot['log'][0]['reason'] == 'content'
    assert 'https://a/fake.png' in note.read_text(encoding='utf-8')


def test_oversized_image_is_rejected(tmp_path, monkeypatch):
    note = tmp_path / 'a.md'
    write(note, '![a](https://a/big.png)\n')
    monkeypatch.setattr(md, 'MAX_IMAGE_BYTES', 64)
    install(monkeypatch, {'https://a/big.png': FakeResponse(PNG + b'\x00' * 200)})
    plan = md.dispatch('scan', {'dir': str(tmp_path)})
    snapshot = run_job(plan['planId'])
    assert snapshot['log'][0]['reason'] == 'size'
    assert not (tmp_path / 'assets').exists() or not any((tmp_path / 'assets').iterdir())


def test_existing_hash_named_file_is_reused_but_conflicts_are_not_overwritten(tmp_path, monkeypatch):
    digest = hashlib.sha256(PNG).hexdigest()
    assets = tmp_path / 'assets'
    assets.mkdir()
    (assets / f'{digest}.png').write_bytes(PNG)
    write(tmp_path / 'a.md', '![a](https://a/x.png)\n')
    install(monkeypatch, {'https://a/x.png': FakeResponse(PNG)})
    plan = md.dispatch('scan', {'dir': str(tmp_path)})
    snapshot = run_job(plan['planId'])
    assert snapshot['state'] == 'done'
    assert (assets / f'{digest}.png').read_bytes() == PNG
    assert (tmp_path / 'a.md').read_text(encoding='utf-8') == f'![a](assets/{digest}.png)\n'

    # 同名但内容不同：不覆盖、保留原链接
    other = b'\x89PNG\r\n\x1a\n' + b'\x01' * 32
    (assets / f'{hashlib.sha256(other).hexdigest()}.png').write_bytes(b'broken')
    write(tmp_path / 'b.md', '![b](https://a/y.png)\n')
    install(monkeypatch, {'https://a/y.png': FakeResponse(other)})
    plan2 = md.dispatch('scan', {'dir': str(tmp_path)})
    snapshot2 = run_job(plan2['planId'])
    assert snapshot2['log'][-1]['reason'] == 'conflict'
    assert 'https://a/y.png' in (tmp_path / 'b.md').read_text(encoding='utf-8')


def test_edited_file_is_not_overwritten(tmp_path, monkeypatch):
    note = tmp_path / 'a.md'
    write(note, '![a](https://a/x.png)\n')
    install(monkeypatch, {'https://a/x.png': FakeResponse(PNG)})
    plan = md.dispatch('scan', {'dir': str(tmp_path)})
    write(note, '![a](https://a/x.png)\n手动加了一行\n')
    snapshot = run_job(plan['planId'])
    assert snapshot['reports'][0]['state'] == 'changed'
    assert '手动加了一行' in note.read_text(encoding='utf-8')


def test_second_run_is_offline_for_localized_images(tmp_path, monkeypatch):
    note = tmp_path / 'a.md'
    write(note, '![a](https://a/x.png)\n')
    calls = install(monkeypatch, {'https://a/x.png': FakeResponse(PNG)})
    plan = md.dispatch('scan', {'dir': str(tmp_path)})
    run_job(plan['planId'])
    assert len(calls) == 1
    again = md.dispatch('scan', {'dir': str(tmp_path)})
    assert again['totalImages'] == 0


def test_backup_exists_and_restore_puts_original_back(tmp_path, monkeypatch):
    note = tmp_path / 'a.md'
    original = write(note, '![a](https://a/x.png)\n')
    install(monkeypatch, {'https://a/x.png': FakeResponse(PNG)})
    plan = md.dispatch('scan', {'dir': str(tmp_path)})
    snapshot = run_job(plan['planId'])
    batch = snapshot['batchId']
    assert md.batches()['batches'][0]['batchId'] == batch
    backup = p00_home.path('md_backup', batch, 'a.md')
    assert open(backup, 'rb').read() == original

    result = md.dispatch('restore', {'batchId': batch})
    assert result['results'][0]['state'] == 'restored'
    assert note.read_bytes() == original


def test_restore_does_not_clobber_edited_file(tmp_path, monkeypatch):
    note = tmp_path / 'a.md'
    write(note, '![a](https://a/x.png)\n')
    install(monkeypatch, {'https://a/x.png': FakeResponse(PNG)})
    plan = md.dispatch('scan', {'dir': str(tmp_path)})
    batch = run_job(plan['planId'])['batchId']

    with open(note, 'ab') as fp:
        fp.write(b'\nnew line\n')
    result = md.dispatch('restore', {'batchId': batch})
    assert result['results'][0]['state'] == 'edited'
    assert b'new line' in note.read_bytes()


def test_restore_rejects_bad_batch_id(tmp_path):
    assert md.dispatch('restore', {'batchId': '../etc'})['error']['kind'] == 'batch'


def test_cancel_stops_without_touching_files(tmp_path, monkeypatch):
    note = tmp_path / 'a.md'
    original = write(note, '![a](https://a/slow.png)\n')

    def slow(url, headers):
        response = FakeResponse(PNG)

        def chunks(size=8192):
            for _ in range(50):
                time.sleep(0.01)
                yield PNG

        response.iter_content = chunks
        return response

    install(monkeypatch, {'https://a/slow.png': slow})
    plan = md.dispatch('scan', {'dir': str(tmp_path)})
    started = md.start({'planId': plan['planId']})
    md.cancel(started['jobId'])
    deadline = time.time() + 5
    while time.time() < deadline:
        snapshot = md.progress(started['jobId'])
        if snapshot['state'] != 'running':
            break
        time.sleep(0.02)
    assert snapshot['state'] == 'canceled'
    assert note.read_bytes() == original


def test_fifty_images_all_published_and_linked_locally(tmp_path, monkeypatch):
    lines = [f'![i{index}](https://a/{index}.png)' for index in range(50)]
    note = tmp_path / 'a.md'
    write(note, '\n'.join(lines) + '\n')
    routes = {f'https://a/{index}.png': FakeResponse(PNG + bytes([index % 256]))
              for index in range(50)}
    install(monkeypatch, routes)
    plan = md.dispatch('scan', {'dir': str(tmp_path)})
    assert plan['uniqueImages'] == 50
    snapshot = run_job(plan['planId'], timeout=20)
    assert snapshot['state'] == 'done'
    text = note.read_text(encoding='utf-8')
    assert 'http' not in text
    assert text.count('assets/') == 50
    published = sorted((tmp_path / 'assets').iterdir())
    assert len(published) == 50
    for path in published:
        assert path.stat().st_size == len(PNG) + 1


def test_dispatch_rejects_unknown_action():
    assert md.dispatch('nope', {})['ok'] is False
