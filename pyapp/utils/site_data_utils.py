#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''
FilePath: pyapp/utils/site_data_utils.py
Description: 站点数据（cookie / localStorage / IndexedDB / 缓存）的清理

分两拍的原因：localStorage、IndexedDB 与缓存都落在后端自己的 profile 目录里，
运行期被 WebView2 / Qt WebEngine 打开着，删不净，所以要留一条待清标记，
下次启动、窗口还没建起来时再删一次。

另一条硬约束：pywebview 6.2.1 的各后端对 window.clear_cookies() 的处理不一样——

- WinForms：`self.Invoke(...)` marshal 到 UI 线程，工作线程调用安全；
- GTK：`glib.idle_add(...)` 扔回主循环，安全；
- Qt：**直接调** `profile.cookieStore().deleteAllCookies()`，没有 marshal。
  js_api 回调跑在工作线程（webview/util.py::js_bridge_call 里另起线程），
  从工作线程碰 QWebEngineProfile 会把进程 SIGTRAP 掉（本机实测，见 _todo/20261207-qt.md）。
  所以 Qt 上不调 clear_cookies，只走「重启前删目录」，cookie 也随目录一起清。
- cocoa：同样直接调 WKWebsiteDataStore，线程归属未实测，先按「可调」处理，
  真机出问题就把它也挪进 CRASHY_COOKIE_BACKENDS。

目录统一由 main.py 的 webview.start(storage_path=...) 指到 <配置目录>/webview：
Windows 是 WebView2 的 user data folder，Linux 是 QWebEngineProfile 的持久化目录，
两头实测都认这个参数（Qt 的 _profile_storage_path 在 start 里才定，不是 import 时）。
不传时 Windows 落 %APPDATA%\\pywebview、Linux 落 ~/.pywebview，都是所有 pywebview
应用共用的目录，删起来会误伤别的程序。

见 _todo/20261207-pw.md 第 4 条。
'''

import os
import shutil
import sys

import p00_home

# 这些后端不能跨线程清 cookie，只做「重启前删目录」
CRASHY_COOKIE_BACKENDS = ('qt',)

def pending_flag():
    return p00_home.path('.site-data-pending')


def default_storage_dir():
    return p00_home.path('webview')


def active_backend():
    '''当前实际加载的 pywebview 后端名，如 qt / winforms / gtk / cocoa'''
    names = [name.rsplit('.', 1)[-1] for name in sys.modules
             if name.startswith('webview.platforms.')]
    return names[0] if names else 'unknown'


def storage_dir():
    '''站点数据目录。显式读环境变量，方便测试与将来换路径'''
    return os.environ.get('PYFLOW_STORAGE_DIR') or default_storage_dir()


def _remove(path):
    '''尽力删除目录；被占用时返回 False，不抛'''
    if not os.path.isdir(path):
        return True
    shutil.rmtree(path, ignore_errors=True)
    return not os.path.exists(path)


def _mark_pending(flag_path):
    os.makedirs(os.path.dirname(flag_path), exist_ok=True)
    with open(flag_path, 'w', encoding='utf-8') as handle:
        handle.write('pending\n')


def clear_site_data(window, target=None, flag=None, backend=None):
    '''清站点数据，返回给前端的结构化结果。

    cookies: cleared=当场清掉；restart=重启后生效（目录已标记，下次启动前删）
    storage: purged=目录已删净；pending=被占用，下次启动前补删；empty=没有独立目录
    '''
    backend = backend or active_backend()
    target = target or storage_dir()
    flag = flag or pending_flag()

    cookies = 'restart'
    if backend not in CRASHY_COOKIE_BACKENDS:
        window.clear_cookies()
        cookies = 'cleared'

    if not os.path.isdir(target):
        # macOS 的站点数据在系统 WKWebsiteDataStore 里，没有可删的目录；
        # 顺手清掉上次残留的标记，免得下次启动白删一趟
        if os.path.exists(flag):
            os.remove(flag)
        return {'cookies': cookies, 'storage': 'empty'}

    if _remove(target):
        if os.path.exists(flag):
            os.remove(flag)
        # 目录删净，cookie 也跟着没了，不必再等重启
        return {'cookies': 'cleared', 'storage': 'purged'}

    _mark_pending(flag)
    return {'cookies': cookies, 'storage': 'pending'}


def purge_pending(target=None, flag=None):
    '''启动时清掉上次没删成的目录，返回是否做过清理'''
    flag = flag or pending_flag()
    if not os.path.exists(flag):
        return False
    if not _remove(target or storage_dir()):
        return False
    os.remove(flag)
    return True
