#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''
FilePath: pyapp/utils/qt_download_utils.py
Description: Qt 侧的下载落盘接管（Qt6 API 兼容），只在 Linux + PySide6 下生效

背景（_todo/20261207-qt.md）：pywebview 6.2.1 的 Qt 后端 on_download_requested 里
still 调 `download.setPath(path)` —— 这是 Qt5 的 QWebEngineDownloadItem API。
Qt6 的 QWebEngineDownloadRequest 只认 `setDownloadDirectory(dir)` + `setDownloadFileName(name)`，
照原样调用会 AttributeError，下载直接没落盘。ALLOW_DOWNLOADS=True 只是放行信号，
不等于保存能用，所以这里在窗口建好之后接管 downloadRequested：

- 老的 pywebview 处理器先断开，换成我们自己的；
- 保存路径按 Qt6 优先、Qt5 兜底两套 API 分流，返回用了哪套，便于日志与回归；
- 用户取消保存框 → download.cancel()，不留半截文件；
- 目标已存在 → 弹一次覆盖确认，用户选「否」就取消，不静默覆盖。

这个模块不 import Qt；Qt 在函数里懒加载，纯逻辑（apply_target / suggest_name /
decide_conflict）可以直接单测。
'''

import os

SAVE_LABEL = '保存文件'


def suggest_name(download):
    '''建议文件名：Qt6 有 suggestedFileName()，老版本退回收到的 URL 末段'''
    name = ''
    getter = getattr(download, 'suggestedFileName', None)
    if callable(getter):
        try:
            name = getter() or ''
        except Exception:
            name = ''
    if not name:
        url = getattr(download, 'url', None)
        path = url().path() if callable(url) else ''
        name = os.path.basename(path) or 'download'
    return os.path.basename(name.replace('\\', '/')) or 'download'


def suffix(name):
    ext = os.path.splitext(name)[1]
    return ext.lstrip('.') or '*'


def apply_target(download, path):
    '''把保存路径写到下载请求上，返回用了哪套 API：qt6 / qt5 / none'''
    folder, name = os.path.split(path)
    set_dir = getattr(download, 'setDownloadDirectory', None)
    set_name = getattr(download, 'setDownloadFileName', None)
    if callable(set_dir) and callable(set_name):
        set_dir(folder or '.')
        set_name(name)
        return 'qt6'
    set_path = getattr(download, 'setPath', None)
    if callable(set_path):
        set_path(path)
        return 'qt5'
    return 'none'


def decide_conflict(exists, ask):
    '''目标已存在时问一次：ask() 返回 True 才继续。没有文件就不问'''
    if not exists:
        return True
    return bool(ask())


def _qt_modules():
    from qtpy import QtCore, QtWidgets  # 仓库 Linux 侧固定 qtpy + PySide6
    return QtCore, QtWidgets


def install(window, label=SAVE_LABEL):
    '''在 GUI 线程里调用：接管 downloadRequested。

    返回 {'ok', 'api', 'reason'}；ok=False 时保持 pywebview 原处理器不动，
    由调用方如实记录（不假装下载已修好）。
    '''
    native = getattr(window, 'native', None)
    profile = getattr(native, 'profile', None)
    if profile is None:
        return {'ok': False, 'api': 'none', 'reason': '没有 QWebEngineProfile（非 WebEngine 后端）'}
    signal = getattr(profile, 'downloadRequested', None)
    if signal is None:
        return {'ok': False, 'api': 'none', 'reason': 'profile 上没有 downloadRequested'}

    try:
        _qt, QtWidgets = _qt_modules()
    except Exception as ex:
        return {'ok': False, 'api': 'none', 'reason': f'Qt 绑定不可用：{ex}'}

    used = {'api': 'none'}

    def on_download(download):
        name = suggest_name(download)
        path, _selected = QtWidgets.QFileDialog.getSaveFileName(
            native, label, name, f'*.{suffix(name)}'
        )
        if not path:
            download.cancel()
            return
        if not decide_conflict(os.path.exists(path), lambda: QtWidgets.QMessageBox.question(
                native, label, f'{path} 已存在，覆盖吗？') == QtWidgets.QMessageBox.StandardButton.Yes):
            download.cancel()
            return
        used['api'] = apply_target(download, path)
        if used['api'] == 'none':
            download.cancel()
            return
        download.accept()

    import warnings
    try:
        with warnings.catch_warnings():
            # 没连过时 Qt 只发 RuntimeWarning，不抛异常；这里不算失败
            warnings.simplefilter('ignore', RuntimeWarning)
            signal.disconnect()
    except (RuntimeError, TypeError):
        pass
    signal.connect(on_download)
    # 这里只能按 Qt 版本给个预期；真正用哪套 API 由 on_download 里 apply_target 的结果定
    try:
        from qtpy import QtCore
        api = 'qt6' if QtCore.qVersion().startswith('6') else 'qt5'
    except Exception:
        api = 'unknown'
    return {'ok': True, 'api': api, 'reason': ''}
