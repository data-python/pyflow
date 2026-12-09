#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''
FilePath: pyapp/utils/p73_script_runner.py
Description: 用户脚本的执行层：解释器探测 + 有界输出 + 超时/取消/回收

设计口径见 _todo/20261207-pyscript.md「待实施」三项：
1. 解释器必须能验证（探针跑 -c 打印版本），冻结态不许拿裸 "python" 字符串当回退；
2. 执行用 Popen + 两条读线程持续排空，输出按字节封顶，超出只丢内容不堵管道；
3. 任务有 id、可轮询、可取消，窗口退出时统一回收（子孙进程一起）。

这里只服务 ExecPython 单个页面：没有持久化任务表，也不做通用任务引擎。
'''

import atexit
import os
import shutil
import signal
import subprocess
import sys
import threading
import time
import uuid

# 单条流保留的上限（解码前按字节算）。超出的直接丢，只记丢弃量。
MAX_STREAM_BYTES = 64 * 1024
# 默认超时；页面可以传更小的值
DEFAULT_TIMEOUT_SEC = 180
# 取消时先 SIGTERM，等这么久还没死再 SIGKILL
KILL_GRACE_SEC = 2.0

_PROBE_CODE = 'import sys;print(sys.version.split()[0])'

_WINDOWS = os.name == 'nt'

_jobs = {}
_lock = threading.Lock()


# ---------------------------------------------------------------- 解释器

def probe_interpreter(path, timeout=5):
    '''真跑一次 -c，而不是只看 shutil.which 有没有结果'''
    if not path:
        return {'ok': False, 'path': '', 'version': '', 'error': '未指定解释器'}
    try:
        res = subprocess.run(
            [path, '-c', _PROBE_CODE],
            capture_output=True, timeout=timeout,
            creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0) if _WINDOWS else 0,
        )
    except (OSError, subprocess.SubprocessError) as ex:
        return {'ok': False, 'path': path, 'version': '', 'error': str(ex)}

    version = res.stdout.decode('utf-8', 'replace').strip()
    if res.returncode != 0 or not version:
        err = res.stderr.decode('utf-8', 'replace').strip().splitlines()
        return {
            'ok': False, 'path': path, 'version': '',
            'error': (err[-1] if err else f'退出码 {res.returncode}'),
        }
    return {'ok': True, 'path': path, 'version': version, 'error': ''}


def interpreter_candidates():
    '''冻结态可用的候选解释器（源码态直接用当前 pyenv，不走这里）'''
    found = []
    for name in ('python3', 'python', 'py'):
        path = shutil.which(name)
        if path and path not in found:
            found.append(path)
    return found


def resolve_interpreter(explicit=None):
    '''
    返回 {ok, path, version, source, error}。

    explicit 来自用户在界面上手动选的路径，优先级最高；否则源码态用自己的
    sys.executable，冻结态按 PATH 候选逐个探针——全失败就明确报错，
    绝不把 'python' 这种字符串当解释器塞给 Popen（那会变成"命令找不到"，
    在 Windows 上还可能命中 Store 别名）。
    '''
    if explicit:
        res = probe_interpreter(explicit)
        res['source'] = 'user'
        return res

    if not getattr(sys, 'frozen', False):
        res = probe_interpreter(sys.executable)
        res['source'] = 'venv'
        return res

    errors = []
    for path in interpreter_candidates():
        res = probe_interpreter(path)
        if res['ok']:
            res['source'] = 'path'
            return res
        errors.append(f'{path}: {res["error"]}')

    return {
        'ok': False, 'path': '', 'version': '',
        'source': 'path',
        'error': '未找到可用的 Python 解释器。请安装 Python，或在页面上手动指定解释器路径。'
                 + (('（' + '；'.join(errors) + '）') if errors else ''),
    }


# ---------------------------------------------------------------- 任务

class _Job:
    '''一次脚本执行。读写都在 _lock 里，避免 status 和读线程撞车。'''

    def __init__(self, script, argv, interpreter, version, timeout_sec):
        self.id = uuid.uuid4().hex[:12]
        self.script = script
        self.argv = list(argv)
        self.interpreter = interpreter
        self.version = version
        self.timeout_sec = timeout_sec
        self.started = time.monotonic()
        self.proc = None
        self.state = 'starting'          # starting/running/done/failed/canceled/timeout
        self.exit_code = None
        self.abort_reason = ''            # ''/canceled/timeout：决定了被我们杀掉后报什么状态
        self.out = bytearray()
        self.err = bytearray()
        self.dropped_out = 0
        self.dropped_err = 0
        self.error = ''

    def append(self, name, chunk):
        buf = self.out if name == 'out' else self.err
        room = MAX_STREAM_BYTES - len(buf)
        if room > 0:
            buf.extend(chunk[:room])
        if len(chunk) > max(room, 0):
            if name == 'out':
                self.dropped_out += len(chunk) - max(room, 0)
            else:
                self.dropped_err += len(chunk) - max(room, 0)

    def elapsed_ms(self):
        return int((time.monotonic() - self.started) * 1000)


def _start_reader(job, stream, name):
    def run():
        try:
            while True:
                chunk = stream.readline()
                if not chunk:
                    break
                with _lock:
                    job.append(name, chunk)
        finally:
            try:
                stream.close()
            except Exception:
                pass

    thread = threading.Thread(target=run, name=f'script-{name}-{job.id}', daemon=True)
    thread.start()
    return thread


def _kill_tree(proc, force=False):
    '''按进程组杀，Windows 走 taskkill /T；单独 terminate() 管不到子孙'''
    if proc.poll() is not None:
        return
    try:
        if _WINDOWS:
            cmd = ['taskkill', '/PID', str(proc.pid), '/T'] + (['/F'] if force else [])
            subprocess.run(cmd, capture_output=True,
                           creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        else:
            sig = signal.SIGKILL if force else signal.SIGTERM
            os.killpg(os.getpgid(proc.pid), sig)
    except (ProcessLookupError, PermissionError, OSError):
        pass


def _finish(job, state, code=None, error=''):
    with _lock:
        if job.state in ('done', 'failed', 'canceled', 'timeout'):
            return
        job.state = state
        job.exit_code = code
        if error:
            job.error = error


def start(script, argv=None, interpreter=None, timeout_sec=None):
    '''
    起一个任务，立即返回 {ok, jobId, interpreter, version} 或 {ok:false, error:{kind, message}}。
    真正的执行在子进程里，调用方（js_api 线程）不会被阻塞。
    '''
    if not script or not os.path.isfile(script):
        return {'ok': False, 'error': {'kind': 'script', 'message': f'脚本不存在：{script}'}}

    interp = resolve_interpreter(interpreter)
    if not interp['ok']:
        return {'ok': False, 'error': {'kind': 'interpreter', 'message': interp['error']}}

    timeout = DEFAULT_TIMEOUT_SEC if timeout_sec in (None, '') else float(timeout_sec)
    if timeout <= 0:
        timeout = DEFAULT_TIMEOUT_SEC

    job = _Job(script, [str(a) for a in (argv or []) if a is not None],
               interp['path'], interp['version'], timeout)

    cmd = [interp['path'], script, *job.argv]
    kwargs = {
        'cwd': os.path.dirname(os.path.abspath(script)) or None,
        'stdin': subprocess.DEVNULL,
        'stdout': subprocess.PIPE,
        'stderr': subprocess.PIPE,
    }
    if _WINDOWS:
        kwargs['creationflags'] = (getattr(subprocess, 'CREATE_NO_WINDOW', 0)
                                   | getattr(subprocess, 'CREATE_NEW_PROCESS_GROUP', 0))
    else:
        kwargs['start_new_session'] = True     # 独立进程组，取消时整组杀

    try:
        job.proc = subprocess.Popen(cmd, **kwargs)
    except OSError as ex:
        return {'ok': False, 'error': {'kind': 'interpreter', 'message': f'启动失败：{ex}'}}

    job.state = 'running'
    with _lock:
        _jobs[job.id] = job

    _start_reader(job, job.proc.stdout, 'out')
    _start_reader(job, job.proc.stderr, 'err')
    _ensure_watchdog()

    return {'ok': True, 'jobId': job.id, 'interpreter': interp['path'], 'version': interp['version']}


def status(job_id):
    job = _jobs.get(job_id)
    if job is None:
        return {'ok': False, 'error': {'kind': 'job', 'message': '任务不存在或已过期'}}

    code = job.proc.poll() if job.proc else None
    with _lock:
        if code is not None and job.state == 'running':
            job.exit_code = code
            if job.abort_reason:
                job.state = job.abort_reason
            else:
                job.state = 'done' if code == 0 else 'failed'
        payload = {
            'ok': True,
            'jobId': job.id,
            'state': job.state,
            'exitCode': job.exit_code,
            'stdout': job.out.decode('utf-8', 'replace'),
            'stderr': job.err.decode('utf-8', 'replace'),
            'stdoutDropped': job.dropped_out,
            'stderrDropped': job.dropped_err,
            'elapsedMs': job.elapsed_ms(),
            'interpreter': job.interpreter,
            'version': job.version,
            'error': job.error,
        }
    return payload


def cancel(job_id):
    job = _jobs.get(job_id)
    if job is None:
        return {'ok': False, 'error': {'kind': 'job', 'message': '任务不存在或已过期'}}
    if job.state != 'running':
        return {'ok': True, 'state': job.state}

    job.abort_reason = 'canceled'
    _kill_tree(job.proc)
    deadline = time.monotonic() + KILL_GRACE_SEC
    while time.monotonic() < deadline:
        if job.proc.poll() is not None:
            break
        time.sleep(0.05)
    if job.proc.poll() is None:
        _kill_tree(job.proc, force=True)

    _finish(job, 'canceled', job.proc.poll())
    return {'ok': True, 'state': 'canceled'}


def _ensure_watchdog():
    '''一个后台线程盯所有任务，到点自己杀；前端不轮询也能被超时兜住'''
    global _watchdog
    if _watchdog is not None and _watchdog.is_alive():
        return
    _watchdog = threading.Thread(target=_watch_loop, name='script-watchdog', daemon=True)
    _watchdog.start()


def _watch_loop():
    while True:
        time.sleep(0.5)
        now = time.monotonic()
        expired = []
        with _lock:
            for job in _jobs.values():
                if job.state == 'running' and now - job.started > job.timeout_sec:
                    expired.append(job)
        for job in expired:
            job.abort_reason = 'timeout'
            _kill_tree(job.proc)
            time.sleep(0.05)
            if job.proc.poll() is None:
                _kill_tree(job.proc, force=True)
            _finish(job, 'timeout', job.proc.poll(),
                    f'超过 {int(job.timeout_sec)} 秒被中止')


def reap_all():
    '''窗口退出时把还在跑的任务连同子孙一起收掉'''
    with _lock:
        running = [j for j in _jobs.values() if j.state == 'running']
    for job in running:
        job.abort_reason = 'canceled'
        _kill_tree(job.proc, force=True)
        _finish(job, 'canceled', job.proc.poll(), '窗口退出，任务被回收')


_watchdog = None

atexit.register(reap_all)
