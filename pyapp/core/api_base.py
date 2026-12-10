#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''
FilePath: pyapp/core/api_base.py
Description: API 的公共基类

`window` 必须放私有属性（下划线开头会被跳过），否则 pywebview 会一路反射到
WinForms / WebView2 的 COM 对象，日志刷屏 + RecursionError。
'''

import shutil
import sys


class ApiBase:
    '''窗口与原生拖拽的持有者。core 和 sample 两侧都继承它，共用同一份状态。'''

    _window = None
    # main.py 绑定原生 drop 事件成功后置 True（下划线开头，不会被反射）
    _native_drop = False


def python_executable():
    '''执行用户脚本用的解释器：开发态用自己的 venv，打包态退回系统 python'''
    if not getattr(sys, 'frozen', False):
        return sys.executable
    return shutil.which('python') or shutil.which('python3') or 'python'
