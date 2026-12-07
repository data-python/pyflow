# 用系统默认程序打开文件 / 目录
# 页面上的路径点一下就打开对应文件，不再依赖浏览器 <a target="_blank">（webview 里
# 打开本地 txt / pdf 只会白屏或走错后端）
import os
import subprocess
import sys
from pathlib import Path


def open_path(path):
    '''用系统默认程序打开文件或目录。

    返回 {'ok': bool, 'path': str, 'error': str|None}；
    路径不存在时直接返回失败，不创建、不兜底。
    '''
    raw = str(path or '').strip()
    if not raw:
        return {'ok': False, 'path': '', 'error': '路径为空'}

    target = Path(raw).expanduser()
    if not target.exists():
        return {'ok': False, 'path': str(target), 'error': '路径不存在'}

    try:
        if sys.platform == 'win32':
            os.startfile(str(target))  # noqa: S606  Windows 专用
        elif sys.platform == 'darwin':
            subprocess.Popen(['open', str(target)])
        else:
            subprocess.Popen(['xdg-open', str(target)])
    except OSError as ex:
        return {'ok': False, 'path': str(target), 'error': str(ex)}

    return {'ok': True, 'path': str(target), 'error': None}
