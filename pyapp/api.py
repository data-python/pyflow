#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''
FilePath: pyapp/api.py
Description: pywebview 的 js_api 装配入口

只做一件事：把两层拼成一个对象交给 pywebview。

- core/api_core.py：地基。目录、配置、契约、脚本执行、文件对话框、存储原语。
- samples/api_sample.py：示例。48 个功能页各自的入口。

samples 导入失败时退化成纯地基：壳照常启动，前端调示例方法会拿不到函数。
这正是"删掉示例还能用"的验收条件 —— 不是在 import 阶段崩掉。
'''

from core.api_core import ApiCore

try:
    from samples.api_sample import ApiSample
except ImportError:
    class ApiSample:
        '''这份构建没带 samples，示例方法一个都不存在。'''


class API(ApiCore, ApiSample):
    '''pywebview 会把公开属性递归反射成 JS 可调用函数，所以别在这里加公开成员。'''
