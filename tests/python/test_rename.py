import os
import sys
import time
import sqlite3

import pytest

from samples import p91_rename as rename


@pytest.fixture(autouse=True)
def isolated_undo_dir(tmp_path_factory, monkeypatch):
    '''每个用例用自己的日志目录，不碰真实 ~/.pyflow，也不污染 tmp_path 里的文件清单'''
    undo = str(tmp_path_factory.mktemp('undo'))
    monkeypatch.setattr(rename, 'undo_dir', lambda: undo)


def touch(directory, name, content='x'):
    path = os.path.join(str(directory), name)
    with open(path, 'w', encoding='utf-8') as fp:
        fp.write(content)
    return path


def test_folder_selection_sqlite_roundtrip(tmp_path, monkeypatch):
    database = tmp_path / 'data' / 'rename.sqlite3'
    monkeypatch.setattr(rename, 'selection_db', lambda: str(database))
    assert rename.selection()['folders'] == []
    folder = str(tmp_path / '照片')
    saved = rename.selection({'folders': [folder, folder + os.sep], 'recursive': True, 'include': '*.jpg', 'exclude': '*.tmp'})
    assert saved == rename.selection()
    assert saved['folders'] == [folder]
    with sqlite3.connect(database) as db:
        assert db.execute('SELECT count(*) FROM rename_selection').fetchone()[0] == 1
    assert not rename.selection({'folders': 'invalid'})['ok']
    assert rename.selection()['folders'] == [folder]
    assert rename.selection({'folders': []})['folders'] == []
    assert rename.selection()['folders'] == []


@pytest.mark.parametrize('payload', [[], 'invalid', 42, {'folders': None}, {'folders': [None]}, {'folders': [' ']}])
def test_folder_selection_invalid_input_preserves_saved_state(tmp_path, monkeypatch, payload):
    monkeypatch.setattr(rename, 'selection_db', lambda: str(tmp_path / 'rename.sqlite3'))
    saved = rename.selection({'folders': [str(tmp_path / 'first'), str(tmp_path / 'second')], 'recursive': True})
    assert rename.selection(payload)['ok'] is False
    assert rename.selection() == saved


def test_folder_selection_corrupt_database_is_reported_without_overwrite(tmp_path, monkeypatch):
    database = tmp_path / 'rename.sqlite3'
    database.write_bytes(b'not a sqlite database')
    monkeypatch.setattr(rename, 'selection_db', lambda: str(database))
    assert rename.selection()['ok'] is False
    assert rename.selection({'folders': []})['ok'] is False
    assert database.read_bytes() == b'not a sqlite database'


def test_folder_selection_connection_error_is_reported(tmp_path, monkeypatch):
    monkeypatch.setattr(rename, 'selection_db', lambda: str(tmp_path / 'rename.sqlite3'))
    def denied(*args, **kwargs):
        raise sqlite3.OperationalError('database is locked')
    monkeypatch.setattr(rename.sqlite3, 'connect', denied)
    assert 'database is locked' in rename.selection()['error']


@pytest.mark.parametrize('template,name,expected', [
    ('{seq:3}-{name}-{date:YYYYMMDD}', '002-任意名称-20261208.txt', True),
    ('{seq:3}-{name}-{date:YYYYMMDD}', '002-名称-含-横线-20261208.txt', True),
    ('{seq:3}-{name}-{date:YYYYMMDD}', '02-名称-20261208.txt', False),
    ('{seq:3}-{name}-{date:YYYYMMDD}', '002_名称_20261208.txt', False),
    ('{seq:3}-{name}-{date:YYYYMMDD}', '002-名称-20260230.txt', False),
    ('{seq:3}-{name}-{date:YYYYMMDD}', '002-名称-20261308.txt', False),
    ('{date:YYYY-MM-DD}_{name}', '2026-12-08_任意.jpg', True),
    ('{seq:3}{name}', '001名称.txt', True),
    ('{seq} {name}', '5 名称.txt', True),
    ('{parent}-{name}', '照片-名称.txt', True),
    ('{parent}-{name}', '别处-名称.txt', False),
    ('{name}', '任意名称.txt', True),
    ('{seq:bad}-{name}', '001-名称.txt', False),
    ('{unknown}', 'name.txt', False),
    ('{seq:3}-{name}-{date}', '0001-名称-20240229.txt', True),
    ('{seq:3}-{name}-{date}', '001-名称-20230229.txt', False),
    ('{seq:3}-{name}-{date}', '001--20261208.txt', False),
    ('{seq:3}-{name}', '１２３-名称.txt', False),
    ('{seq:0}-{name}', '001-名称.txt', False),
    ('{seq:257}-{name}', '001-名称.txt', False),
    ('[{seq:3}]({name})', '[001](名称).txt', True),
    ('[{seq:3}]({name})', '001名称.txt', False),
    ('{date:YYYYMMDD-HHmmss}-{name}', '20261208-235959-名称.txt', True),
    ('{date:YYYYMMDD-HHmmss}-{name}', '20261208-240000-名称.txt', False),
    ('', '名称.txt', False),
])
def test_template_matching_structure(tmp_path, template, name, expected):
    path = str(tmp_path / '照片' / name)
    assert bool(rename.matching({'paths': [path], 'template': template})['matchedPaths']) is expected


def test_matching_honors_name_preprocessing(tmp_path):
    paths = [str(tmp_path / name) for name in ['001-ABC.txt', '001-abc.txt', '001- abc .txt']]
    assert rename.matching({'paths': paths, 'template': '{seq:3}-{name}', 'case': 'lower', 'trim': True})['matchedPaths'] == [paths[1]]
    assert rename.matching({'paths': paths[:2], 'template': '{seq:3}-{name}', 'replacements': [{'from': 'ABC', 'to': 'abc'}]})['matchedPaths'] == [paths[1]]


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


def test_multiple_directories_expand_match_apply_and_undo(tmp_path):
    first, second = tmp_path / 'first', tmp_path / 'second'
    first.mkdir()
    second.mkdir()
    complete = touch(first, '001-done.txt', 'already complete')
    source_b = touch(second, 'b.txt', 'B')
    source_a = touch(first, 'a.txt', 'A')
    missing = str(tmp_path / 'missing.txt')
    expanded = rename.expand({'files': [source_b, complete, source_a, source_b, missing, str(first)]})
    assert [item['path'] for item in expanded['files']] == [complete, source_a, source_b]
    assert len(expanded['skipped']) == 2
    paths = [item['path'] for item in expanded['files']]
    matched = rename.matching({'paths': paths, 'template': '{seq:3}-{name}'})['matchedPaths']
    assert matched == [complete]
    pending = [path for path in paths if path not in matched]
    assert os.path.dirname(pending[0]) == str(first)
    planned = make_plan(pending, template='{seq:3}-{name}')
    assert planned['ok'] is True
    assert [entry['target'] for entry in planned['entries']] == [str(first / '001-a.txt'), str(second / '002-b.txt')]
    finished = wait_job(rename.dispatch('apply', {'planId': planned['planId']})['jobId'])
    assert finished['state'] == 'done'
    assert (first / '001-a.txt').read_text() == 'A'
    assert (second / '002-b.txt').read_text() == 'B'
    assert open(complete).read() == 'already complete'
    assert rename.dispatch('undo', {'batchId': finished['batchId']})['ok'] is True
    assert os.path.exists(source_a) and os.path.exists(source_b)


def test_same_basename_in_separate_directories_is_not_a_conflict(tmp_path):
    paths = []
    for folder in ['first', 'second']:
        directory = tmp_path / folder
        directory.mkdir()
        paths.append(touch(directory, 'same.txt', folder))
    planned = make_plan(paths, template='renamed')
    assert planned['ok'] is True
    assert len({entry['target'] for entry in planned['entries']}) == 2


def test_parent_matching_uses_each_files_own_directory(tmp_path):
    paths = [str(tmp_path / 'first' / 'first-report.txt'), str(tmp_path / 'second' / 'first-report.txt'),
             str(tmp_path / 'second' / 'second-report.txt')]
    assert rename.matching({'paths': paths, 'template': '{parent}-{name}'})['matchedPaths'] == [paths[0], paths[2]]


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


# ------------------------------------------------------------------ 补充边界

def test_expand_skips_symlink(tmp_path):
    real = touch(tmp_path, 'real.txt')
    create_test_symlink(real, os.path.join(str(tmp_path), 'link.txt'))
    files = rename.expand({'folders': [str(tmp_path)]})['files']
    assert [f['name'] for f in files] == ['real.txt']
    assert any('符号链接' in item['reason'] for item in rename.expand({'folders': [str(tmp_path)]})['skipped'])


def test_plan_rejects_symlink(tmp_path):
    real = touch(tmp_path, 'real.txt')
    create_test_symlink(real, os.path.join(str(tmp_path), 'link.txt'))
    res = make_plan([os.path.join(str(tmp_path), 'link.txt')], template='x')
    assert res['ok'] is False
    assert '符号链接' in res['errors'][0]['message']


def create_test_symlink(source, target):
    try:
        os.symlink(source, target)
    except OSError as error:
        if getattr(error, 'winerror', None) == 1314:
            pytest.skip('当前 Windows 用户没有创建符号链接的权限')
        raise


def test_seq_no_gap_when_some_paths_rejected(tmp_path):
    a = touch(tmp_path, 'a.txt')
    b = touch(tmp_path, 'b.txt')
    missing = os.path.join(str(tmp_path), 'gone.txt')
    res = make_plan([a, missing, b], template='n-{seq:2}', seqStart=1)
    assert res['ok'] is False
    # 计划本身被拒，但预览条目里的序号不因缺失文件跳号
    targets = [e['targetName'] for e in res.get('entries', [])]
    assert targets == ['n-01.txt', 'n-02.txt']

    res2 = make_plan([a, b], template='n-{seq:2}', seqStart=1)
    assert [e['targetName'] for e in res2['entries']] == ['n-01.txt', 'n-02.txt']


def test_seq_start_step(tmp_path):
    paths = [touch(tmp_path, f'f{i}.txt') for i in range(3)]
    res = make_plan(paths, template='s{seq}', seqStart=10, seqStep=5)
    assert [e['targetName'] for e in res['entries']] == ['s10.txt', 's15.txt', 's20.txt']


def test_date_placeholder_uses_mtime(tmp_path):
    a = touch(tmp_path, 'a.txt')
    stamp = time.mktime((2021, 3, 4, 5, 6, 7, 0, 0, -1))
    os.utime(a, (stamp, stamp))
    res = make_plan([a], template='{date:YYYY-MM-DD}', trim=False)
    assert res['entries'][0]['targetName'] == '2021-03-04.txt'
    res2 = make_plan([a], template='d-{date}')
    assert res2['entries'][0]['targetName'] == 'd-20210304.txt'


def test_case_only_rename_allowed_on_insensitive_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(rename, '_dir_case_insensitive', lambda directory, sample: True)
    a = touch(tmp_path, 'report.txt', 'R')
    res = make_plan([a], template='REPORT')
    assert res['ok'] is True, res
    st = wait_job(rename.dispatch('apply', {'planId': res['planId']})['jobId'])
    assert st['state'] == 'done'
    assert os.listdir(tmp_path) == ['REPORT.txt']
    assert open(os.path.join(tmp_path, 'REPORT.txt')).read() == 'R'


def test_unicode_normalisation_conflict(tmp_path):
    touch(tmp_path, 'e\u0301.txt')          # NFD 的 é
    src = touch(tmp_path, 'src.txt')
    res = make_plan([src], template='\u00e9')   # NFC 的 é
    assert res['ok'] is False
    assert any(item['kind'] == 'conflict' for item in res['errors'])


def test_windows_reserved_and_illegal_names(tmp_path, monkeypatch):
    monkeypatch.setattr(rename, '_is_windows', lambda: True)
    a = touch(tmp_path, 'a.txt')
    # 保留名 CON 无论扩展名都拒
    assert make_plan([a], template='CON')['ok'] is False
    assert make_plan([a], template='COM1')['ok'] is False
    assert make_plan([a], template='a:b')['ok'] is False
    assert make_plan([a], template='a?b')['ok'] is False
    # 首尾空白在渲染前就 strip 掉，Windows 的"不能以空格结尾"因此天然碰不到
    assert make_plan([a], template='tail ')['ok'] is True


def test_windows_path_length_limit(tmp_path, monkeypatch):
    monkeypatch.setattr(rename, '_is_windows', lambda: True)
    a = touch(tmp_path, 'a.txt')
    res = make_plan([a], template='n' * 300)
    assert res['ok'] is False
    assert '260' in res['errors'][0]['message']


def test_plan_consumed_after_apply(tmp_path):
    a = touch(tmp_path, 'a.txt')
    res = make_plan([a], template='b')
    first = rename.dispatch('apply', {'planId': res['planId']})
    assert first['ok'] is True
    wait_job(first['jobId'])
    second = rename.dispatch('apply', {'planId': res['planId']})
    assert second['ok'] is False
    assert second['error']['kind'] == 'plan'


def test_no_change_plan_is_empty_not_a_job(tmp_path):
    a = touch(tmp_path, 'a.txt')
    res = make_plan([a], template='{name}')
    out = rename.dispatch('apply', {'planId': res['planId']})
    assert out['ok'] is True
    assert out['empty'] is True
    assert out['total'] == 0
    assert out['jobId'] == ''


def test_undo_twice_rejected(tmp_path):
    a = touch(tmp_path, 'a.txt')
    res = make_plan([a], template='b')
    st = wait_job(rename.dispatch('apply', {'planId': res['planId']})['jobId'])
    assert rename.dispatch('undo', {'batchId': st['batchId']})['ok'] is True
    second = rename.dispatch('undo', {'batchId': st['batchId']})
    assert second['ok'] is False
    assert '不能撤销' in second['error']['message']


def test_undo_refuses_file_modified_after_rename(tmp_path):
    a = touch(tmp_path, 'a.txt', 'A')
    res = make_plan([a], template='b')
    st = wait_job(rename.dispatch('apply', {'planId': res['planId']})['jobId'])
    target = os.path.join(str(tmp_path), 'b.txt')
    with open(target, 'a', encoding='utf-8') as fp:
        fp.write('extra')

    out = rename.dispatch('undo', {'batchId': st['batchId']})
    assert out['ok'] is False
    assert any(item['kind'] == 'undo1' and '改动' in item['message'] for item in out['errors'])
    # 被动过的文件保持目标名，不硬搬
    assert os.path.exists(target)
    assert not os.path.exists(a)


def test_undo_without_entries_reports_reason(tmp_path):
    out = rename.dispatch('undo', {'batchId': 'nope'})
    assert out['ok'] is False
    assert out['error']['kind'] == 'batch'


def test_recover_missing_temp_reports_manual(tmp_path):
    log = {'id': 'x1', 'createdAt': '2026-01-01T00:00:00', 'state': 'failed',
           'entries': [{'src': os.path.join(str(tmp_path), 'a.txt'),
                        'tmp': os.path.join(str(tmp_path), 'a.txt~rename~x'),
                        'dst': os.path.join(str(tmp_path), 'b.txt'), 'stage': 'tmp',
                        'identity': [0, 0, 0, 0], 'insensitive': False}]}
    rename._write_log(log)
    out = rename.dispatch('recover', {'batchId': 'x1'})
    assert out['ok'] is False
    assert '人工确认' in out['errors'][0]['message']


def test_batches_flags_recovery(tmp_path):
    log = {'id': 'x2', 'createdAt': '2026-01-01T00:00:00', 'state': 'failed',
           'entries': [{'src': 's', 'tmp': 't', 'dst': 'd', 'stage': 'tmp'}]}
    rename._write_log(log)
    listing = rename.dispatch('batches', {})
    item = next(b for b in listing['batches'] if b['id'] == 'x2')
    assert item['needsRecovery'] is True


def test_prune_keeps_logs_with_pending_tmp(tmp_path, monkeypatch):
    monkeypatch.setattr(rename, 'LOG_KEEP', 1)
    pending = {'id': 'keep', 'createdAt': '2020-01-01T00:00:00', 'state': 'failed',
               'entries': [{'src': 's', 'tmp': 't', 'dst': 'd', 'stage': 'tmp'}]}
    rename._write_log(pending)
    for index in range(3):
        rename._write_log({'id': f'old{index}', 'createdAt': '2026-01-01T00:00:00',
                           'state': 'done', 'entries': []})
    rename._prune_logs()
    assert os.path.exists(rename._log_path('keep'))
    assert len([n for n in os.listdir(rename.undo_dir()) if n.endswith('.json')]) <= 2


def test_dispatch_unknown_action():
    out = rename.dispatch('explode', {})
    assert out['ok'] is False
    assert out['error']['kind'] == 'action'


def test_status_and_cancel_bad_job():
    assert rename.dispatch('status', {'jobId': 'nope'})['ok'] is False
    assert rename.dispatch('cancel', {'jobId': 'nope'})['ok'] is False


def test_hidden_and_dotted_files_kept(tmp_path):
    touch(tmp_path, '.hidden.txt')
    res = rename.expand({'folders': [str(tmp_path)]})
    assert [f['name'] for f in res['files']] == ['.hidden.txt']
    planed = make_plan([os.path.join(str(tmp_path), '.hidden.txt')], template='vis-{seq}')
    assert planed['entries'][0]['targetName'] == 'vis-1.txt'


def test_bad_seq_width_and_empty_replacement(tmp_path):
    a = touch(tmp_path, 'a.txt')
    res = make_plan([a], template='x-{seq:0}')
    assert res['ok'] is False
    assert '宽度' in res['errors'][0]['message']

    res2 = make_plan([a], template='{name}', replacements=[{'from': '', 'to': 'x'}])
    assert res2['ok'] is False
    assert '查找' in res2['errors'][0]['message']


def test_expand_reports_bad_inputs(tmp_path):
    touch(tmp_path, 'b.txt')
    res = rename.expand({
        'files': [str(tmp_path), os.path.join(str(tmp_path), 'ghost.txt')],
        'folders': [str(tmp_path / 'no-such-dir')],
    })
    reasons = sorted(item['reason'] for item in res['skipped'])
    assert '不是普通文件' in reasons
    assert '文件夹不存在' in reasons
    assert res['files'] == []

    filtered = rename.expand({'folders': [str(tmp_path)], 'exclude': '*.txt'})
    assert filtered['files'] == []
    assert all(item['reason'] == '被过滤规则排除' for item in filtered['skipped'])


def test_plan_reports_missing_and_directory(tmp_path):
    (tmp_path / 'dir').mkdir()
    res = rename.plan({
        'paths': [os.path.join(str(tmp_path), 'ghost.txt'), str(tmp_path / 'dir')],
        'template': 'x',
    })
    assert res['ok'] is False
    assert len(res['errors']) == 2
    assert all(item['kind'] == 'format' for item in res['errors'])


def test_corrupted_log_rejected(tmp_path):
    os.makedirs(rename.undo_dir(), exist_ok=True)
    with open(rename._log_path('broken'), 'w', encoding='utf-8') as fp:
        fp.write('{not json')
    out = rename.dispatch('undo', {'batchId': 'broken'})
    assert out['ok'] is False
    assert '损坏' in out['error']['message']


def test_prune_keeps_active_states(tmp_path, monkeypatch):
    monkeypatch.setattr(rename, 'LOG_KEEP', 1)
    for state in ('planned', 'applying', 'undoing'):
        rename._write_log({'id': state, 'createdAt': '2020-01-01T00:00:00', 'state': state,
                           'entries': []})
    rename._write_log({'id': 'fresh', 'createdAt': '2026-01-01T00:00:00', 'state': 'done', 'entries': []})
    rename._prune_logs()
    for state in ('planned', 'applying', 'undoing'):
        assert os.path.exists(rename._log_path(state))


def test_slash_in_template_rejected(tmp_path):
    a = touch(tmp_path, 'a.txt')
    res = make_plan([a], template='sub/a')
    assert res['ok'] is False
    assert '路径分隔符' in res['errors'][0]['message']


def test_move_never_overwrites(tmp_path):
    a = touch(tmp_path, 'a.txt')
    b = touch(tmp_path, 'b.txt')
    with pytest.raises(rename.RenameError) as exc:
        rename._move(a, b)
    assert exc.value.kind == 'conflict'
    assert open(b).read() == 'x'


def test_apply_unknown_plan():
    out = rename.dispatch('apply', {'planId': 'nope'})
    assert out['ok'] is False
    assert out['error']['kind'] == 'plan'


def test_recover_keeps_members_already_at_dst(tmp_path):
    src = os.path.join(str(tmp_path), 'a.txt')
    dst = os.path.join(str(tmp_path), 'b.txt')
    touch(tmp_path, 'b.txt')
    log = {'id': 'x3', 'createdAt': '2026-01-01T00:00:00', 'state': 'failed',
           'entries': [{'src': src, 'tmp': src + '~rename~x3', 'dst': dst,
                        'stage': 'tmp', 'identity': [0, 0, 0, 0], 'insensitive': False}]}
    rename._write_log(log)
    out = rename.dispatch('recover', {'batchId': 'x3'})
    assert out['ok'] is True
    assert out['kept'] == 1
    assert os.path.exists(dst)
