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

a = Analysis(
    [os.path.join(APP_DIR, 'main.py')],
    pathex=[APP_DIR],
    binaries=[],
    datas=[(FRONTEND_DIST, 'web'), (os.path.join(ROOT_DIR, 'LICENSE'), 'LICENSES')],
    hiddenimports=['webview.platforms.cocoa'],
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
