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

# Qt6 的 xcb 平台插件硬依赖 libxcb-cursor.so.0（Qt 5.5+ 起），PyInstaller 只会收构建机上
# 真实存在的 .so。这里显式拦一道：构建机没装 libxcb-cursor0 就直接失败，
# 否则打出来的包在用户机器上 "Could not load the Qt platform plugin xcb"，很难排查。
_XCB_CURSOR_DIRS = ('/usr/lib/x86_64-linux-gnu', '/lib/x86_64-linux-gnu', '/usr/lib64', '/usr/lib')
if not any(os.path.exists(os.path.join(d, 'libxcb-cursor.so.0')) for d in _XCB_CURSOR_DIRS):
    raise SystemExit(
        '缺少 libxcb-cursor.so.0：Qt6 运行时必需。\n'
        '  Ubuntu/Debian: sudo apt-get install -y libxcb-cursor0\n'
        '  RHEL/Fedora  : sudo dnf install -y xcb-util-cursor'
    )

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
    # 绑定固定 PySide6（LGPLv3）：PyQt5 是 GPLv3，打进二进制会传染整包。
    hiddenimports=[
        'webview.platforms.qt',
        'qtpy',
        'PySide6.QtWebEngineWidgets',
        'PySide6.QtWebEngineCore',
        'PySide6.QtWebChannel',
        'PySide6.QtNetwork',
    ],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    # PyQt5/PyQt6/PySide2 必须显式排除：pywebview 的 qt 后端里留着 from PyQt5.QtNetwork
    # 的 QtWebKit 兜底分支，PyInstaller 见到 import 就会去收 PyQt5 并触发 hook-PyQt5，
    # 与 PySide6 同时命中会直接中断构建（"multiple Qt bindings packages"）。
    excludes=['tkinter', 'matplotlib', 'numpy', 'pandas', 'PyQt5', 'PyQt6', 'PySide2'],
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
