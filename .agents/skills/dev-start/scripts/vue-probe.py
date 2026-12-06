#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
真界面探测：用真实 pywebview + 真实 dist + 真实 js_api，把页面状态打印出来。

无头 puppeteer 只能验证前端契约（假 api），打包/桥接层的问题它看不见；这个脚本补的就是那一段：
把 dist 起在本地端口，用 webview 打开，evaluate_js 读 DOM 和 api 返回值。

用法（仓库根执行）：
    .\\pyenv\\Scripts\\python .agents\\skills\\dev-start\\scripts\\vue-probe.py --route /#/ImageDrop

可选参数：--port 4180   --dist dist   --wait 6
默认会打印卡片标题、行数、缩略图数、api 直调结果；改 PROBE_JS 就能探其它页。
"""
import argparse
import http.server
import sys
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]  # .agents/skills/dev-start/scripts -> 仓库根
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / 'pyapp'))

import webview  # noqa: E402

from pyapp.api import API  # noqa: E402

PROBE_JS = """
JSON.stringify({
  title: document.title,
  cards: [...document.querySelectorAll('.arco-card-header-title')].map(e => e.textContent.trim()),
  rows: document.querySelectorAll('.item').length,
  thumbs: document.querySelectorAll('img.thumb').length,
  empty: document.querySelector('.empty')?.textContent?.trim() || null
})
"""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--route', default='/#/ImageDrop')
    ap.add_argument('--port', type=int, default=4180)
    ap.add_argument('--dist', default='dist')
    ap.add_argument('--wait', type=float, default=6)
    args = ap.parse_args()

    dist = (ROOT / args.dist).resolve()
    if not (dist / 'index.html').is_file():
        raise SystemExit(f'没有构建产物：{dist}\\index.html，先跑 npm run build')

    class Handler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *a, **kw):
            super().__init__(*a, directory=str(dist), **kw)

        def log_message(self, *a):
            pass

    srv = http.server.ThreadingHTTPServer(('127.0.0.1', args.port), Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()

    api = API()
    window = webview.create_window('vue-probe', f'http://127.0.0.1:{args.port}{args.route}', js_api=api)
    api._window = window

    def probe():
        time.sleep(args.wait)
        try:
            print('state:', window.evaluate_js(PROBE_JS))
            print('api  :', window.evaluate_js('typeof window.pywebview?.api?.listUploadImages'))
        finally:
            window.destroy()

    webview.start(probe)


if __name__ == '__main__':
    main()
