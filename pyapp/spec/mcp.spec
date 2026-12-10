# -*- mode: python ; coding: utf-8 -*-
# MCP 专用入口：build/pyflow-mcp-<版本>[.exe]
#
# 为什么单独打一份：正式包是 windowed（console=False），Windows 上等于
# /SUBSYSTEM:WINDOWS，没有可用的 stdout 句柄，MCP 客户端接上 stdio 也读不到
# JSON-RPC。所以 MCP 必须有自己这个 console 入口，不能靠 pyflow.exe --mcp。
#
# 不带 GUI：excludes 掉 webview / Qt，产物比主程序小一个量级。
import os
import re
import sys

SPEC_DIR = SPECPATH                                  # pyapp/spec
APP_DIR = os.path.dirname(SPEC_DIR)                  # pyapp
ROOT_DIR = os.path.dirname(APP_DIR)                  # 仓库根

with open(os.path.join(APP_DIR, 'config.py'), encoding='utf-8') as f:
    APP_VERSION = re.search(r'appVersion\s*=\s*["\'](.+?)["\']', f.read()).group(1)

APP_NAME = 'pyflow-mcp-' + APP_VERSION + ('.exe' if sys.platform == 'win32' else '')

# 动态 SQL 解析引擎是 ESM（src/pages/sqlDynamic.js），只在前端实时渲染里跑，
# MCP 侧起 node 子进程复用同一份。目录层级必须原样保留：
# mcp/bridge/sqlfill.mjs 里写的是 '../../src/core/sqlfill.js'。
BRIDGE_DATAS = [
    (os.path.join(ROOT_DIR, 'mcp', 'bridge'), 'mcp/bridge'),
    (os.path.join(ROOT_DIR, 'src', 'core', 'sqlfill.js'), 'src/core'),
    (os.path.join(ROOT_DIR, 'src', 'pages', 'sqlFill.js'), 'src/pages'),
    (os.path.join(ROOT_DIR, 'src', 'pages', 'sqlDynamic.js'), 'src/pages'),
]

a = Analysis(
    [os.path.join(APP_DIR, 'p30_mcp.py')],
    pathex=[APP_DIR],
    binaries=[],
    datas=[(os.path.join(ROOT_DIR, 'LICENSE'), 'LICENSES')] + BRIDGE_DATAS,
    hiddenimports=[
        # 引擎按需 import 的模块，静态分析看不到，显式钉住
        'pymysql',
        'cryptography',
        'p11_ai_settings',
        'core',
        'core.capabilities',
        'core.registry',
        'samples',
        'samples.p22_mysql_exec',
        'samples.p91_rename',
        'samples.p92_excel_merge',
        # handwrite 是可选依赖，且是函数内延迟 import，静态分析看不到：
        # 不钉住的话打包出来的 MCP 端一调就 MISSING_DEPS。
        'handright',
        'utils.p61_handright_utils',
    ],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    # MCP 不碰界面、不画图、不算数：把 GUI 与科学计算栈全排掉。
    # 业务侧的 tinydb / paramiko / openpyxl 不排：p11_ai_settings 与 p91_rename
    # 是间接依赖，排错了是运行期 ImportError，省下的体积不值这个风险。
    excludes=[
        'tkinter', 'matplotlib', 'numpy', 'pandas',
        'webview', 'PySide6', 'PyQt5', 'PyQt6', 'qtpy',
        # PIL 不再排除：handwrite 要画图。代价是 MCP 产物多一份 Pillow，
        # 换来 handwrite_render_confirm 在打包版里真能用，而不是恒报 MISSING_DEPS。
        'removebg',
    ],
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
    console=True,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)
