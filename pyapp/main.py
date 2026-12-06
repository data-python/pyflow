#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''
FilePath: pyapp/main.py
Description: 生成客户端主程序（pywebview 6.x）
usage: 运行前，请确保本机已经搭建 Python3 开发环境，且已经安装 pywebview 模块。
'''

import os
import sys

import webview

from api import API
from config import Config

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
            '请先执行 npm install && npm run dev（开发），或 npm run build（打包）'
        )
    return index_html


def WebViewApp():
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
        debug=DEBUG,
        http_server=True,   # 本地静态资源走内置 http server，避免 file:// 限制
        localization={
            'global.quitConfirmation': '确定退出应用吗?',
            'cocoa.menu.quit': '确定退出应用吗?',
        },
    )   # 启动窗口


if __name__ == '__main__':
    WebViewApp()
