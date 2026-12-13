#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''
FilePath: pyapp/core/registry.py
Description: 能力注册表与"缺失模块"占位

两个用途：

1. samples 整包删掉时，core 仍然要能启动。直接 `import samples.xxx` 会在
   import 阶段抛 ImportError，整个进程起不来；用一个 Missing 对象顶替，
   调用它返回 NOT_INSTALLED，上层按普通失败处理，壳照常打开。

2. 以后插件要往壳里注册能力，也从这里走。插件不准直接碰 Python，
   只能通过桌面端暴露的契约调 —— 注册表就是那份契约的实现侧。

依赖方向：core 不认识任何 samples 模块，只认识"某个名字有没有实现"。
'''

MISSING_CODE = 'NOT_INSTALLED'


class Missing:
    '''缺失模块的替身：任何属性访问都返回一个"未安装"的失败结果。

    刻意做成返回 dict 而不是抛异常：桌面端和 MCP 的调用点普遍按
    `if not result.get('ok')` 处理，返回失败结果比炸栈更符合现有约定。
    '''

    def __init__(self, name):
        self._name = name

    def __getattr__(self, attr):
        # 下划线开头的是 Python 内部协议（__iter__、__deepcopy__ 等），
        # 返回函数会让 copy/pickle 这类逻辑走进奇怪的分支，直接抛更安全
        if attr.startswith('_'):
            raise AttributeError(attr)

        def stub(*args, **kwargs):
            return {
                'ok': False,
                'code': MISSING_CODE,
                'message': f'{self._name} 不在这份构建里（samples 未打包）',
            }

        return stub

    def __bool__(self):
        # 让 `if mysqlexec:` 这种判断能看出模块是缺的
        return False

    def __repr__(self):
        return f'<Missing {self._name}>'


# ---------------------------------------------------------------- 注册表

_HANDLERS = {}


def register(name, handler):
    '''注册一个能力实现。同名重复注册视为错误，避免两个模块悄悄互相覆盖。'''
    if name in _HANDLERS and _HANDLERS[name] is not handler:
        raise ValueError(f'能力 {name} 已经注册过，不允许覆盖')
    _HANDLERS[name] = handler
    return handler


def get(name):
    return _HANDLERS.get(name)


def names():
    return sorted(_HANDLERS)


def has(name):
    return name in _HANDLERS
