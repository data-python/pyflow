#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''
FilePath: pyapp/utils/qt_gui_invoker.py
Description: 把调用搬回 Qt GUI 线程再执行

为什么需要（_todo/20261207-qt.md）：pywebview 的 js_api 回调跑在工作线程
（webview/util.py::js_bridge_call 里另起线程）。Qt 的 clear_cookies 直接碰
QWebEngineProfile.cookieStore()，没有 Invoke / idle_add 那层 marshal，从工作线程调
会把进程 SIGTRAP 掉（历史实测）。绕法是「Qt 只删目录、重启生效」，但那只是把
cookie 清理推迟到下次启动。

QObject 的 Signal 默认是 AutoConnection：接收者在 GUI 线程、发送者在工作线程时，
Qt 自动排成 queued 投递，回调就在 GUI 线程的事件循环里跑。于是：

    invoker = install()          # GUI 线程，webview.start 之后
    ok = invoker.call(fn, 5.0)   # 任意线程；返回是否真的在 GUI 线程跑完

call 会等事件循环处理完再返回，超时或抛异常都返回 False —— 调用方据此如实降级，
不能因为「已经排队」就宣称清理成功。

不 import Qt 的作用：utils 在纯 Python 测试里也能 import，装的是假 invoker。
'''

import threading

_state = {'invoker': None}


class GuiInvoker:
    '''QObject 的极薄包装；Qt 在构造时懒加载'''

    def __init__(self):
        from qtpy import QtCore
        self._signal = None
        invoker = self

        class _Bridge(QtCore.QObject):
            call = QtCore.Signal(object)

            def __init__(self):
                super().__init__()
                self.call.connect(self._run)

            def _run(self, job):
                invoker._run(job)

        self._bridge = _Bridge()

    def _run(self, job):
        try:
            job['result'] = job['fn']()
        except Exception as ex:      # GUI 线程里抛出去会让 Qt 直接退出，这里兜住
            job['error'] = ex
        finally:
            job['done'].set()

    def call(self, fn, timeout=5.0):
        job = {'fn': fn, 'done': threading.Event(), 'result': None, 'error': None}
        self._bridge.call.emit(job)
        if not job['done'].wait(timeout):
            return False
        if job['error'] is not None:
            raise job['error']
        return True


def install():
    '''在 GUI 线程里调用一次；失败返回 None，调用方按「没有 GUI 调度」处理'''
    try:
        invoker = GuiInvoker()
    except Exception:
        return None
    _state['invoker'] = invoker
    _state['thread'] = threading.get_ident()
    return invoker


def current():
    return _state['invoker']


def call(fn, timeout=5.0):
    invoker = _state['invoker']
    if invoker is None:
        return False
    return invoker.call(fn, timeout)


def reset():
    '''测试用：清掉已装的 invoker'''
    _state['invoker'] = None
