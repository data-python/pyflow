# -*- mode: python ; coding: utf-8 -*-
# 单文件版（正式）：build\pyflow-<版本>.exe
import os
import re

SPEC_DIR = SPECPATH                                  # pyapp/spec
APP_DIR = os.path.dirname(SPEC_DIR)                  # pyapp
ROOT_DIR = os.path.dirname(APP_DIR)                  # 仓库根
FRONTEND_DIST = os.path.join(ROOT_DIR, 'dist')

with open(os.path.join(APP_DIR, 'config.py'), encoding='utf-8') as f:
    APP_VERSION = re.search(r'appVersion\s*=\s*["\'](.+?)["\']', f.read()).group(1)
APP_NAME = 'pyflow-' + APP_VERSION

a = Analysis(
    [os.path.join(APP_DIR, 'main.py')],
    pathex=[APP_DIR],
    binaries=[],
    datas=[(FRONTEND_DIST, 'web'), (os.path.join(ROOT_DIR, 'LICENSE'), 'LICENSES')],
    hiddenimports=[
        'webview.platforms.winforms',
        'webview.platforms.edgechromium',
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
    a.binaries,
    a.datas,
    [],
    name=APP_NAME,
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    upx_exclude=[],
    runtime_tmpdir=None,
    console=False,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)
