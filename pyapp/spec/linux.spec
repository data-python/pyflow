# -*- mode: python ; coding: utf-8 -*-
# Linux 文件夹版：build/pyflow-<版本>/ 整个目录一起分发
# Linux 下没有单文件 + 系统 WebView 的组合（pywebview 用 Qt 后端，自带 QtWebEngine），
# 所以只有 onedir 一种产物，体积比 Windows 版大得多，属预期。
import os
import re

SPEC_DIR = SPECPATH
APP_DIR = os.path.dirname(SPEC_DIR)
ROOT_DIR = os.path.dirname(APP_DIR)
FRONTEND_DIST = os.path.join(ROOT_DIR, 'dist')

with open(os.path.join(APP_DIR, 'config.py'), encoding='utf-8') as f:
    APP_VERSION = re.search(r'appVersion\s*=\s*["\'](.+?)["\']', f.read()).group(1)
APP_NAME = 'pyflow-' + APP_VERSION

a = Analysis(
    [os.path.join(APP_DIR, 'main.py')],
    pathex=[APP_DIR],
    binaries=[],
    datas=[(FRONTEND_DIST, 'web')],
    # pywebview 在 Linux 走 Qt 后端：gtk 需要系统 PyGObject，CI 上装不干净，
    # Qt 一组 wheel 能直接 pip 装进 venv，所以这里只声明 qt。
    hiddenimports=[
        'webview.platforms.qt',
        'qtpy',
        'PyQt5.QtWebEngineWidgets',
        'PyQt5.QtWebEngineCore',
        'PyQt5.QtWebChannel',
        'PyQt5.QtNetwork',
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
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=True,
    disable_windowed_traceback=False,
    argv_emulation=False,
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
    upx_exclude=[],
    name=APP_NAME,
)
