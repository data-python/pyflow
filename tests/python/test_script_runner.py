import sys
import time
import uuid
from pathlib import Path

import pytest

from utils import p52_script_runner as script_runner


def wait_done(job_id, timeout=20):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        st = script_runner.status(job_id)
        if st['state'] != 'running':
            return st
        time.sleep(0.05)
    raise AssertionError(f'任务未在 {timeout}s 内结束：{script_runner.status(job_id)}')


@pytest.fixture
def make_script(tmp_path):
    def _make(body, name='job.py'):
        path = tmp_path / name
        path.write_text(body, encoding='utf-8')
        return str(path)

    return _make


def test_interpreters_reports_version():
    res = script_runner.resolve_interpreter()
    assert res['ok'] is True
    assert Path(res['path']).exists()
    assert res['version'] == sys.version.split()[0]


def test_interpreters_missing_path_reports_error():
    res = script_runner.resolve_interpreter('/definitely/not/python')
    assert res['ok'] is False
    assert '解释器' in res['error'] or 'No such file' in res['error']


def test_run_success_captures_stdout_and_argv(make_script):
    script = make_script(
        'import sys\nprint("argv=" + "|".join(sys.argv[1:]))\n'
    )
    res = script_runner.start(script, ['a b', '中文', ''])
    assert res['ok'] is True

    st = wait_done(res['jobId'])
    assert st['state'] == 'done'
    assert st['exitCode'] == 0
    # 带空格和中文的参数必须原样到一个 argv，不能被 shell 拆开
    assert st['stdout'].strip() == 'argv=a b|中文|'


def test_run_captures_stderr_and_nonzero(make_script):
    script = make_script('import sys\nprint("out")\nprint("bad", file=sys.stderr)\nsys.exit(3)\n')
    st = wait_done(script_runner.start(script)['jobId'])
    assert st['state'] == 'failed'
    assert st['exitCode'] == 3
    assert 'out' in st['stdout']
    assert 'bad' in st['stderr']


def test_run_syntax_error_reports_traceback(make_script):
    script = make_script('def broken(:\n    pass\n')
    st = wait_done(script_runner.start(script)['jobId'])
    assert st['state'] == 'failed'
    assert 'SyntaxError' in st['stderr']


def test_run_missing_package_reports_traceback(make_script):
    script = make_script('import definitely_not_installed_pkg_xyz\n')
    st = wait_done(script_runner.start(script)['jobId'])
    assert st['state'] == 'failed'
    assert 'ModuleNotFoundError' in st['stderr']


def test_run_chinese_path_with_space(tmp_path):
    folder = tmp_path / '中文 目录'
    folder.mkdir()
    script = folder / '脚本 文件.py'
    script.write_text('print("ok")\n', encoding='utf-8')

    st = wait_done(script_runner.start(str(script))['jobId'])
    assert st['state'] == 'done'
    assert st['stdout'].strip() == 'ok'


def test_output_is_bounded_and_reports_dropped(make_script):
    # 打 200KB，超过 64KB 上限后只保留前段并记录丢弃量
    script = make_script('for _ in range(2000):\n    print("x" * 100)\n')
    st = wait_done(script_runner.start(script)['jobId'])
    assert st['state'] == 'done'
    assert len(st['stdout'].encode()) <= script_runner.MAX_STREAM_BYTES
    assert st['stdoutDropped'] > 0


def test_timeout_kills_long_job(make_script):
    script = make_script('import time\nwhile True:\n    time.sleep(0.2)\n')
    st = wait_done(script_runner.start(script, timeout_sec=1)['jobId'], timeout=15)
    assert st['state'] == 'timeout'
    assert st['elapsedMs'] < 8000


def test_cancel_running_job(make_script):
    script = make_script('import time\nprint("started", flush=True)\nwhile True:\n    time.sleep(0.2)\n')
    res = script_runner.start(script)
    time.sleep(0.3)
    assert script_runner.status(res['jobId'])['state'] == 'running'

    assert script_runner.cancel(res['jobId'])['state'] == 'canceled'
    st = script_runner.status(res['jobId'])
    assert st['state'] == 'canceled'
    assert st['exitCode'] is not None


def test_cancel_is_idempotent_after_finish(make_script):
    script = make_script('print("done")\n')
    res = script_runner.start(script)
    wait_done(res['jobId'])
    assert script_runner.cancel(res['jobId'])['state'] == 'done'


def test_missing_script_rejected(tmp_path):
    res = script_runner.start(str(tmp_path / 'nope.py'))
    assert res['ok'] is False
    assert res['error']['kind'] == 'script'


def test_unknown_job_status():
    assert script_runner.status(uuid.uuid4().hex)['ok'] is False
    assert script_runner.cancel('not-a-job')['ok'] is False


def test_bad_explicit_interpreter_rejected(make_script):
    script = make_script('print(1)\n')
    res = script_runner.start(script, interpreter='/definitely/not/python')
    assert res['ok'] is False
    assert res['error']['kind'] == 'interpreter'


def test_reap_all_kills_running(make_script):
    script = make_script('import time\nwhile True:\n    time.sleep(0.2)\n')
    res = script_runner.start(script)
    time.sleep(0.3)
    script_runner.reap_all()
    st = script_runner.status(res['jobId'])
    assert st['state'] == 'canceled'
