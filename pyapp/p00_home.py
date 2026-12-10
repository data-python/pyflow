#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''
FilePath: pyapp/p00_home.py
Description: 配置根目录的唯一出口

口径：
- 默认 ~/.pyflow；启动前用 PYFLOW_HOME 指到别处；
- set_home() 供运行中切换，优先于环境变量，传空串复位；
- 落盘路径（AI key、连接表、页签、重命名批次、站点数据）一律经这里，
  不许再写死 ~/.pyflow——MCP 侧 profiles.js 认同一个变量，写死就会两边读不同的库。
'''

import os
import threading

ENV = 'PYFLOW_HOME'
_LOCK = threading.RLock()
_override = ''


def default_home():
    return os.path.join(os.path.expanduser('~'), '.pyflow')


def home():
    with _LOCK:
        if _override:
            return _override
    return os.path.expanduser(os.environ.get(ENV) or '') or default_home()


def path(*parts):
    return os.path.join(home(), *[str(part) for part in parts])


def set_home(value):
    global _override
    with _LOCK:
        _override = os.path.expanduser(value) if value else ''


def reset():
    set_home('')


def ensure(*parts):
    target = path(*parts) if parts else home()
    os.makedirs(target, exist_ok=True)
    return target


def source():
    '''当前根目录从哪来：runtime（本进程 set_home）> env（PYFLOW_HOME）> default。'''
    with _LOCK:
        if _override:
            return 'runtime'
    return 'env' if os.environ.get(ENV) else 'default'


def describe(reset_override=False):
    '''给前端看的快照；reset_override=True 先撤掉运行时覆盖，回到 env/默认。'''
    if reset_override:
        set_home('')

    current = home()
    probe = current if os.path.isdir(current) else os.path.dirname(current) or '.'
    return {
        'ok': True,
        'path': current,
        'source': source(),
        'defaultPath': default_home(),
        'envPath': os.path.expanduser(os.environ.get(ENV) or ''),
        'writable': os.access(probe, os.W_OK),
    }


def switch(value):
    '''切换运行时根目录：必须是绝对路径，能建就建，建不了就报错不落。'''
    raw = str(value or '').strip()
    if not raw:
        return {'ok': False, 'code': 'INVALID_PATH', 'message': '路径不能为空'}
    expanded = os.path.expanduser(raw)
    if not os.path.isabs(expanded):
        return {'ok': False, 'code': 'INVALID_PATH', 'message': '必须是绝对路径'}
    target = os.path.abspath(expanded)
    try:
        os.makedirs(target, exist_ok=True)
    except OSError as error:
        return {'ok': False, 'code': 'INVALID_PATH', 'message': f'目录建不了：{error.strerror or error}'}
    if not os.access(target, os.W_OK):
        return {'ok': False, 'code': 'INVALID_PATH', 'message': '目录不可写'}
    set_home(target)
    return describe()


def from_argv(argv):
    '''认 --home=PATH / --home PATH：启动前就定好根目录，赶在会落盘的模块 import 之前。'''
    for index, arg in enumerate(argv or []):
        if arg.startswith('--home='):
            set_home(arg.split('=', 1)[1])
            return home()
        if arg == '--home' and index + 1 < len(argv):
            set_home(argv[index + 1])
            return home()
    return ''
