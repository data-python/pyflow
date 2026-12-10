# -*- mode: python ; coding: utf-8 -*-
# macOS 打包：build/pyflow-<版本>.app（仅在 macOS 上可用）
import os
import re

SPEC_DIR = SPECPATH
APP_DIR = os.path.dirname(SPEC_DIR)
ROOT_DIR = os.path.dirname(APP_DIR)
FRONTEND_DIST = os.path.join(ROOT_DIR, 'dist')

with open(os.path.join(APP_DIR, 'config.py'), encoding='utf-8') as f:
    APP_VERSION = re.search(r'appVersion\s*=\s*["\'](.+?)["\']', f.read()).group(1)
APP_NAME = 'pyflow-' + APP_VERSION

# 动态 SQL 解析引擎是 ESM（src/pages/sqlDynamic.js），只在前端实时渲染里跑，
# MCP 侧（--mcp）起 node 子进程复用同一份。目录层级必须原样保留：
# mcp/bridge/sqlfill.mjs 里写的是 '../../src/core/sqlfill.js'。
BRIDGE_DATAS = [
    (os.path.join(ROOT_DIR, 'mcp', 'bridge'), 'mcp/bridge'),
    (os.path.join(ROOT_DIR, 'src', 'core', 'sqlfill.js'), 'src/core'),
    (os.path.join(ROOT_DIR, 'src', 'pages', 'sqlFill.js'), 'src/pages'),
    (os.path.join(ROOT_DIR, 'src', 'pages', 'sqlDynamic.js'), 'src/pages'),
]

a = Analysis(
    [os.path.join(APP_DIR, 'main.py')],
    pathex=[APP_DIR],
    binaries=[],
    datas=[(FRONTEND_DIST, 'web'), (os.path.join(ROOT_DIR, 'LICENSE'), 'LICENSES')] + BRIDGE_DATAS,
    hiddenimports=[
        'webview.platforms.cocoa',
        'core.api_base',
        'core.api_core',
        'samples.api_sample',
    ],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=['tkinter', 'matplotlib', 'numpy', 'pandas'],
    noarchive=False,
)

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name=APP_NAME,
    debug=False,
    strip=False,
    upx=False,
    console=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    name=APP_NAME,
)

app = BUNDLE(
    coll,
    name=APP_NAME + '.app',
    icon=None,
    bundle_identifier='com.luo0412.pyflow',
)
