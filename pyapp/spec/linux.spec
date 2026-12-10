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
# LGPLv3 要求随分发物附许可全文与"可替换 Qt 库"的说明，见 pyapp/licenses/THIRD-PARTY.md
LICENSES_DIR = os.path.join(APP_DIR, 'licenses')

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
    datas=[(FRONTEND_DIST, 'web'), (LICENSES_DIR, 'LICENSES'), (os.path.join(ROOT_DIR, 'LICENSE'), 'LICENSES')] + BRIDGE_DATAS,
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
        # api.py 在 try/except 里装配 examples 层，静态分析未必跟得进去
        'core.api_base',
        'core.api_core',
        'samples.api_sample',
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

# ─── 回收 hook-PySide6 顺带收进来的无用 Qt 组件 ───
# pywebview 只用到 QtWidgets + QtWebEngine（Chromium 自己渲染），Qt3D / Charts / Graphs /
# Multimedia / Location / WebView 这整族在包内既没有 .abi3.so 模块，也不被 WebEngineCore
# 的 ldd 依赖链引用（逐条 ldd 核过），属于 hook 收 Qt 目录时的连带产物。
# 删前留了对照组：删完必须跑冒烟 + 截图，确认首页正常渲染（见 .agents/skills/pack 的 Linux 章节）。
_DROP_LIB_PREFIXES = (
    'libQt63D', 'libQt6Quick3D', 'libQt6Charts', 'libQt6Graphs', 'libQt6DataVisualization',
    'libQt6Multimedia', 'libQt6Location', 'libQt6WebView', 'libQt6ShaderTools',
    'libQt6LabsStyleKit', 'libQt6QuickTest', 'libQt6QuickParticles',
)
_DROP_QML_DIRS = (
    '/qml/Qt3D/', '/qml/QtCharts/', '/qml/QtGraphs/', '/qml/QtGraphs2D/',
    '/qml/QtDataVisualization/', '/qml/QtMultimedia/', '/qml/QtLocation/',
    '/qml/QtWebView/', '/qml/QtQuick3D/', '/qml/QtTest/',
)

def _prune(toc, drop):
    kept = [e for e in toc if not drop(e[0])]
    return kept, len(toc) - len(kept)

a.binaries, n1 = _prune(a.binaries, lambda dest: os.path.basename(dest).startswith(_DROP_LIB_PREFIXES))
a.datas, n2 = _prune(a.datas, lambda dest: (
    dest.endswith('qtwebengine_devtools_resources.pak') or any(d in dest for d in _DROP_QML_DIRS)
))
print(f'[linux.spec] 裁剪无用 Qt 组件：binaries -{n1} 项，datas -{n2} 项')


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
