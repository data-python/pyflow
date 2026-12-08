import os
import sys
import time

import pytest

import rename


@pytest.fixture(autouse=True)
def isolated_undo_dir(tmp_path_factory, monkeypatch):
    '''每个用例用自己的日志目录，不碰真实 ~/.pyflow，也不污染 tmp_path 里的文件清单'''
    monkeypatch.setattr(rename, 'UNDO_DIR', str(tmp_path_factory.mktemp('undo')))


def touch(directory, name, content='x'):
    path = os.path.join(str(directory), name)
    with open(path, 'w', encoding='utf-8') as fp:
        fp.write(content)
    return path


def make_plan(paths, **rules):
    payload = {'paths': paths, 'template': rules.pop('template', '{name}'), **rules}
    return rename.plan(payload)


def wait_job(job_id, timeout=20):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        st = rename.status(job_id)
        if st['state'] != 'running':
            return st
        time.sleep(0.05)
    raise AssertionError(f'任务未结束：{rename.status(job_id)}')


def test_expand_recursive_and_filter(tmp_path):
    (tmp_path / 'sub').mkdir()
    touch(tmp_path, 'IMG_10.jpg')
    touch(tmp_path, 'IMG_2.jpg')
    touch(tmp_path, 'note.txt')
    touch(tmp_path / 'sub', 'IMG_3.jpg')

    flat = rename.expand({'folders': [str(tmp_path)]})
    assert [os.path.basename(f['path']) for f in flat['files']] == ['IMG_2.jpg', 'IMG_10.jpg', 'note.txt']

    deep = rename.expand({'folders': [str(tmp_path)], 'recursive': True, 'include': '*.jpg'})
    names = [os.path.basename(f['path']) for f in deep['files']]
    # 自然排序：2 在 3 在 10 前面
    assert names == ['IMG_2.jpg', 'IMG_3.jpg', 'IMG_10.jpg']


def test_expand_dedupes_same_file(tmp_path):
    path = touch(tmp_path, 'a.txt')
    res = rename.expand({'files': [path, path], 'folders': [str(tmp_path)]})
    assert len(res['files']) == 1


def test_plan_seq_padding_and_rename(tmp_path):
    paths = [touch(tmp_path, '照片1.jpg'), touch(tmp_path, '照片2.jpg')]
    res = make_plan(paths, template='旅行-{seq:3}', seqStart=1)
    assert res['ok'] is True, res
    assert [e['targetName'] for e in res['entries']] == ['旅行-001.jpg', '旅行-002.jpg']

    st = wait_job(rename.dispatch('apply', {'planId': res['planId']})['jobId'])
    assert st['state'] == 'done'
    assert sorted(os.listdir(tmp_path)) == ['旅行-001.jpg', '旅行-002.jpg']


def test_plan_placeholders_and_preprocess(tmp_path):
    d = tmp_path / '卷宗'
    d.mkdir()
    src = touch(d, '  报告 a.docx')
    res = make_plan([src], template='{parent}_{name}_{date}', trim=True, case='upper',
                    replacements=[{'from': '报告', 'to': 'REPORT'}])
    assert res['ok'] is True, res
    name = res['entries'][0]['targetName']
    assert name.startswith('卷宗_REPORT A_')
    assert name.endswith('.docx')


def test_unknown_placeholder_and_empty_name_rejected(tmp_path):
    src = touch(tmp_path, 'a.txt')
    bad = make_plan([src], template='{hash}')
    assert bad['ok'] is False
    assert bad['errors'][0]['kind'] == 'template'

    empty = make_plan([src], template=' ')
    assert empty['ok'] is False


def test_batch_multi_to_one_rejected(tmp_path):
    a = touch(tmp_path, 'a.txt')
    b = touch(tmp_path, 'b.txt')
    res = make_plan([a, b], template='same')
    assert res['ok'] is False
    assert any(item['kind'] == 'conflict' for item in res['errors'])


def test_external_target_rejected(tmp_path):
    src = touch(tmp_path, 'a.txt')
    touch(tmp_path, 'b.txt')
    res = make_plan([src], template='b')
    assert res['ok'] is False
    assert '目标已存在' in res['errors'][0]['message']


def test_cycle_swap_via_two_phase(tmp_path):
    a = touch(tmp_path, 'a.txt', 'A')
    b = touch(tmp_path, 'b.txt', 'B')
    # a→b, b→a：目录里两个目标都是本批文件，靠两阶段解开
    res = rename.plan({'paths': [a, b], 'template': '{name}', 'replacements': [
        {'from': 'a', 'to': '__tmp'}, {'from': 'b', 'to': 'a'}, {'from': '__tmp', 'to': 'b'},
    ]})
    assert res['ok'] is True, res
    st = wait_job(rename.dispatch('apply', {'planId': res['planId']})['jobId'])
    assert st['state'] == 'done', st

    assert open(os.path.join(tmp_path, 'a.txt')).read() == 'B'
    assert open(os.path.join(tmp_path, 'b.txt')).read() == 'A'


def test_chain_a_to_b_to_c(tmp_path):
    a = touch(tmp_path, 'a.txt', 'A')
    b = touch(tmp_path, 'b.txt', 'B')
    c = touch(tmp_path, 'c.txt', 'C')
    res = rename.plan({'paths': [a, b, c], 'template': '{seq}', 'seqStart': 1})
    assert res['ok'] is True, res
    st = wait_job(rename.dispatch('apply', {'planId': res['planId']})['jobId'])
    assert st['state'] == 'done'
    assert sorted(os.listdir(tmp_path)) == ['1.txt', '2.txt', '3.txt']


def test_undo_restores_names_and_content(tmp_path):
    a = touch(tmp_path, 'a.txt', 'A')
    b = touch(tmp_path, 'b.txt', 'B')
    res = make_plan([a, b], template='新-{seq:2}')
    st = wait_job(rename.dispatch('apply', {'planId': res['planId']})['jobId'])
    assert st['state'] == 'done'

    undo = rename.dispatch('undo', {'batchId': st['batchId']})
    assert undo['ok'] is True, undo
    assert sorted(os.listdir(tmp_path)) == ['a.txt', 'b.txt']
    assert open(a, encoding='utf-8').read() == 'A'
    assert open(b, encoding='utf-8').read() == 'B'


def test_undo_after_swap(tmp_path):
    a = touch(tmp_path, 'a.txt', 'A')
    b = touch(tmp_path, 'b.txt', 'B')
    res = rename.plan({'paths': [a, b], 'template': '{name}', 'replacements': [
        {'from': 'a', 'to': '__tmp'}, {'from': 'b', 'to': 'a'}, {'from': '__tmp', 'to': 'b'},
    ]})
    st = wait_job(rename.dispatch('apply', {'planId': res['planId']})['jobId'])
    assert st['state'] == 'done'
    undo = rename.dispatch('undo', {'batchId': st['batchId']})
    assert undo['ok'] is True, undo
    assert open(a, encoding='utf-8').read() == 'A'
    assert open(b, encoding='utf-8').read() == 'B'


def test_source_changed_after_plan_blocks_apply(tmp_path):
    a = touch(tmp_path, 'a.txt')
    res = make_plan([a], template='new')
    time.sleep(0.01)
    with open(a, 'w', encoding='utf-8') as fp:
        fp.write('changed-and-longer')

    out = rename.dispatch('apply', {'planId': res['planId']})
    assert out['ok'] is False
    assert out['error']['kind'] == 'source'
    assert os.path.exists(a)


def test_plan_expired_rejected(tmp_path):
    out = rename.dispatch('apply', {'planId': 'missing'})
    assert out['ok'] is False
    assert out['error']['kind'] == 'plan'


def test_stage2_failure_rolls_back_and_keeps_others(tmp_path, monkeypatch):
    a = touch(tmp_path, 'a.txt')
    b = touch(tmp_path, 'b.txt')
    res = make_plan([a, b], template='ok-{seq}')

    # 让第二个文件的第二拍失败（模拟目标被外部程序抢占）
    original = rename._move
    calls = {'n': 0}

    def flaky(src, dst):
        if '~rename~' in src:
            calls['n'] += 1
            if calls['n'] == 2:
                raise rename.RenameError('conflict', '目标被占用', dst)
        return original(src, dst)

    monkeypatch.setattr(rename, '_move', flaky)
    st = wait_job(rename.dispatch('apply', {'planId': res['planId']})['jobId'])
    assert st['state'] == 'failed'
    names = sorted(os.listdir(tmp_path))
    # 一个成功、一个退回原名，没有残留临时名
    assert any(name.startswith('ok-') for name in names)
    assert 'b.txt' in names
    assert not any('~rename~' in name for name in names)


def test_stage1_failure_isolated(tmp_path, monkeypatch):
    a = touch(tmp_path, 'a.txt')
    b = touch(tmp_path, 'b.txt')
    res = make_plan([a, b], template='x-{seq}')

    original = rename._move
    calls = {'n': 0}

    def flaky(src, dst):
        if '~rename~' in dst:
            calls['n'] += 1
            if calls['n'] == 1:
                raise PermissionError('占用中')
        return original(src, dst)

    monkeypatch.setattr(rename, '_move', flaky)
    st = wait_job(rename.dispatch('apply', {'planId': res['planId']})['jobId'])
    # 一个失败一个成功，失败的保持原名
    names = sorted(os.listdir(tmp_path))
    assert 'a.txt' in names
    assert any(name.startswith('x-') for name in names)


def test_cancel_before_stage2_rolls_back(tmp_path, monkeypatch):
    paths = [touch(tmp_path, f'{i}.txt') for i in range(6)]
    res = make_plan(paths, template='c-{seq}')

    original = rename._move
    state = {'n': 0}

    def slow(src, dst):
        result = original(src, dst)
        if '~rename~' in dst:
            state['n'] += 1
            time.sleep(0.05)
            if state['n'] == 2:
                rename.cancel(job['id'])
        return result

    job = {}
    monkeypatch.setattr(rename, '_move', slow)
    started = rename.dispatch('apply', {'planId': res['planId']})
    with rename._lock:
        job = rename._jobs[started['jobId']]
    st = wait_job(started['jobId'])
    assert st['state'] in ('canceled', 'done')
    assert not any('~rename~' in name for name in os.listdir(tmp_path))


def test_recover_rolls_temp_names_back(tmp_path):
    a = touch(tmp_path, 'a.txt', 'A')
    res = make_plan([a], template='b')
    batch_id = 'manualbatch'
    log = {
        'id': batch_id, 'createdAt': '2026-01-01T00:00:00', 'state': 'applying',
        'entries': [{'src': a, 'tmp': a + '~rename~x', 'dst': os.path.join(tmp_path, 'b.txt'),
                     'stage': 'tmp', 'identity': rename._identity(a), 'insensitive': False}],
    }
    os.rename(a, log['entries'][0]['tmp'])
    rename._write_log(log)

    out = rename.dispatch('recover', {'batchId': batch_id})
    assert out['ok'] is True
    assert os.path.exists(a)
    assert not os.path.exists(log['entries'][0]['tmp'])


def test_batches_lists_recovery(tmp_path):
    a = touch(tmp_path, 'a.txt')
    res = make_plan([a], template='z')
    st = wait_job(rename.dispatch('apply', {'planId': res['planId']})['jobId'])
    listing = rename.dispatch('batches', {})
    assert listing['ok'] is True
    assert any(item['id'] == st['batchId'] for item in listing['batches'])


def test_hundred_files_preview_matches_result(tmp_path):
    paths = [touch(tmp_path, f'file_{i}.log') for i in range(100)]
    res = make_plan(paths, template='log-{seq:3}', seqStart=1)
    assert res['ok'] is True
    assert len(res['entries']) == 100

    st = wait_job(rename.dispatch('apply', {'planId': res['planId']})['jobId'])
    assert st['state'] == 'done'
    names = set(os.listdir(tmp_path))
    assert names == {f'log-{i:03d}.log' for i in range(1, 101)}
