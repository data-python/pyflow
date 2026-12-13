#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''
FilePath: pyapp/main.py
Description: 生成桌面端主程序（pywebview 6.x）
usage: 运行前，请确保本机已经搭建 Python3 开发环境，且已经安装 pywebview 模块。
'''

import json
import os
import sys
import time

import p00_home

# 必须在 import api 之前：tinydb 这类模块一导入就会按当前根目录建文件
p00_home.from_argv(sys.argv)

# MCP 服务走 stdio，不能拉 GUI：必须在 import webview / api 之前分流，
# 否则客户端刚连上就先弹一个窗口，stdout 也会被 GUI 日志污染。
if '--mcp' in sys.argv:
    try:
        import p30_mcp
    except ImportError:
        # Windows 主包为省体积排掉了 mcp 依赖（见 spec/windows.spec 的 excludes），
        # MCP 走 pyflow-mcp-<版本>.exe。windowed 下 stderr 是 None，不能直接 print。
        if sys.stderr:
            sys.stderr.write('这个构建不含 MCP 入口，请用 pyflow-mcp-<版本>.exe\n')
        sys.exit(2)
    p30_mcp.main()
    sys.exit(0)

import webview
from webview.dom import DOMEventHandler

from api import API
from config import Config
from utils import qt_gui_invoker, qt_download_utils
from utils.site_data_utils import purge_pending, set_gui_call, storage_dir

# 页面/站点触发的下载默认被 pywebview 直接取消（ALLOW_DOWNLOADS 默认 False）。
# 三个后端开这个开关后都是弹一次保存对话框再落盘：WebView2 走 SaveFileDialog，
# Qt / GTK 走 QFileDialog / GtkFileChooser，macOS 走 NSSavePanel。
# 必须在 webview.start 之前赋值，后端初始化时就读取。
webview.settings['ALLOW_DOWNLOADS'] = True

# 开发环境前端地址（vite dev server，见 vite.config.js 的 server.port）
DEV_SERVER_URL = os.environ.get('PYFLOW_DEV_URL', 'http://localhost:3000/')

# 是否开发模式：python pyapp/main.py --dev（也兼容旧的 python -X dev）
# 不用 -X dev 当开关，是因为它会顺手打开 faulthandler，把 WinForms 里
# 那些被吞掉的 COM first-chance 异常（0x8001010d）全打到 stderr 上
DEV_MODE = '--dev' in sys.argv or os.environ.get('PYFLOW_DEV') == '1' or bool(sys.flags.dev_mode)

# pywebview 的 debug 会挂 devtools，WinForms 后端下会抛 0x8001010d（COM 跨线程调用），
# 所以默认关掉，需要看 devtools 时用 PYFLOW_DEBUG=1 打开
DEBUG = os.environ.get('PYFLOW_DEBUG') == '1'

# 前端静态资源目录
if getattr(sys, 'frozen', False):
    # 打包后：dist 被 spec 放到 _MEIPASS/web
    BASE_DIR = getattr(sys, '_MEIPASS', os.path.dirname(os.path.abspath(sys.executable)))
    WEB_DIR = os.path.join(BASE_DIR, 'web')
else:
    # 源码运行：仓库根目录 /dist
    BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    WEB_DIR = os.path.join(BASE_DIR, 'dist')


def resolve_url():
    if DEV_MODE:
        return DEV_SERVER_URL

    index_html = os.path.join(WEB_DIR, 'index.html')
    if not os.path.exists(index_html):
        raise SystemExit(
            f'未找到前端构建产物: {index_html}\n'
            '请先执行 pnpm install && pnpm run dev（开发），或 pnpm run build（打包）'
        )
    return index_html


def bind_native_drop(window, api):
    '''把 document 的 drop 事件绑到 Python，才能拿到 pywebviewFullPath。

    前端 JS 的 File 对象只有 blob；WebView2 会把 CoreWebView2File 的真实路径
    通过 postMessageWithAdditionalObjects 交给 Python，再按文件名回填到
    event['dataTransfer']['files'][n]['pywebviewFullPath']。
    只有注册过 drop 监听后（_dnd_state['num_listeners'] > 0）后端才会收集路径。
    '''

    def on_dragover(event):
        pass  # prevent_default 已经在 JS 层生效，这里只需要让监听存在

    def on_drop(event):
        items = (event.get('dataTransfer') or {}).get('files') or []
        files = []
        for item in items:
            path = item.get('pywebviewFullPath')
            if os.environ.get('PYFLOW_DEBUG_DROP') == '1':
                print(f"[drop] item name={item.get('name')!r} path={path!r}")
            if path:
                files.append({'name': item.get('name') or os.path.basename(path), 'path': path})
        if not files and not items:
            return
        # files 为空但有 items，说明路径没回填（多半是拖了文件夹），交给前端提示
        payload = json.dumps(files, ensure_ascii=False)
        # 回调在子线程里，evaluate_js 会 marshal 回 UI 线程
        window.evaluate_js(f'window.__pyflowNativeDrop && window.__pyflowNativeDrop({payload})')

    window.dom.document.events.dragover += DOMEventHandler(on_dragover, prevent_default=True)
    window.dom.document.events.drop += DOMEventHandler(on_drop, prevent_default=True,
                                                       stop_propagation=True)
    api._native_drop = True
    print('[drop] 原生拖拽已绑定（pywebviewFullPath）')


_qt_ready = {'invoker': False}


def setup_qt(window):
    '''只能在 GUI 线程调：QWebEngineProfile 与 QObject 都不能在回调线程里创建。

    pywebview 的 `webview.start(func=...)` 是在另一个线程里跑 func 的，
    所以在 on_started 里直接 install 会拿不到 profile；挂到 loaded 事件上才安全。
    '''
    if sys.platform.startswith('linux'):
        try:
            result = qt_download_utils.install(window)
            if result['ok']:
                print(f"[qt] 下载接管已装（{result['api']} API）")
            else:
                print(f"[qt] 下载接管未装：{result['reason']}")
        except Exception as ex:
            print(f'[qt] 下载接管失败，保持 pywebview 原处理器：{ex}')

        if not _qt_ready['invoker']:
            try:
                if qt_gui_invoker.install() is not None:
                    set_gui_call(qt_gui_invoker.call)
                    _qt_ready['invoker'] = True
                    print('[qt] cookie 清理已接入 GUI 线程调度')
                else:
                    print('[qt] GUI 线程调度装不上，cookie 仍按「重启生效」处理')
            except Exception as ex:
                print(f'[qt] GUI 线程调度装不上：{ex}')


def on_started(window, api):
    state = {'closed': False}
    window.events.closed += lambda: state.__setitem__('closed', True)

    def bind(*_):
        if state['closed']:
            return
        setup_qt(window)
        try:
            bind_native_drop(window, api)
        except Exception as ex:  # 绑定失败就退回前端的 base64 方案，不影响启动
            if not state['closed']:
                print(f'[drop] 原生拖拽绑定失败，退回 base64: {ex}')

    # 每次页面加载后都重绑：刷新 / HMR / 路由整页跳转会重建 JS 上下文，旧监听随之消失
    window.events.loaded += bind
    time.sleep(4)
    if not getattr(api, '_native_drop', False):
        bind()  # 首次 loaded 早于订阅时的兜底


def WebViewApp():
    # 上次「清除站点数据」没删成的 profile 目录，趁窗口还没建起来再删一次
    if purge_pending():
        print(f'[site-data] 已清理残留目录 {storage_dir()}')

    api = API()      # 本地接口
    cfg = Config()   # 配置文件

    window = webview.create_window(
        title=cfg.appName,
        url=resolve_url(),
        js_api=api,
        confirm_close=True,
        min_size=(800, 400),
        text_select=True,
    )   # 创建窗口
    api._window = window

    webview.start(
        func=on_started,
        args=(window, api),
        debug=DEBUG,
        http_server=True,   # 本地静态资源走内置 http server，避免 file:// 限制
        # 站点数据（cookie / localStorage / 缓存）默认放 <配置目录>/webview（见 p00_home）：
        # 不传时 Windows 落 %APPDATA%\pywebview、Linux 落 ~/.pywebview，都是公用的，
        # 「清除站点数据」一删就会误伤别的 pywebview 应用。macOS 不认这个参数，
        # 但它的 clear_cookies 会清全部站点数据类型。
        storage_path=storage_dir(),
        localization={
            'global.quitConfirmation': '确定退出应用吗?',
            'cocoa.menu.quit': '确定退出应用吗?',
        },
    )   # 启动窗口


if __name__ == '__main__':
    WebViewApp()
