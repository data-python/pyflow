#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''
FilePath: pyapp/core/api_core.py
Description: 地基方法 —— 删掉 samples 之后这些还必须能调

判断标准：不依赖任何业务模块。目录、配置、契约、脚本执行、文件对话框、
桌面能力、存储原语都在这。插件能调的 fs.* 也落在这里。
'''

import copy
import getpass
import os
import subprocess
import sys
from decimal import Decimal

import webview

import ai_chat
import p00_home
from core.api_base import ApiBase, python_executable
from core import capabilities
from core import flow as flow_contract
from core import flow_store
from utils import p52_script_runner as script_runner
from utils.open_path_utils import open_path
from utils.p15_image_upload_utils import (default_dir, list_images, open_dir,
                                          preview_data_url, save_base64_images,
                                          save_local_images)
from utils.site_data_utils import active_backend, clear_site_data, storage_dir
from utils.tinydb_utils import (delete_table, get_table, get_table_by_condition,
                                get_table_first, get_table_last, insert_table,
                                insert_table_multiple, list_table,
                                remove_table, remove_table_batch,
                                remove_table_by_condition, update_table_by_condition,
                                upsert_table, upsert_table_by_condition)


class ApiCore(ApiBase):
    def getOwner(self):
        return getpass.getuser()
    def getSum(self, a, b):
        return str(Decimal(str(a)) + Decimal(str(b)))
    def readContent(self, filePath):
        with open(filePath, encoding='utf-8') as file_object:
            return file_object.read()
    def execCodeStr(self, code):
        exec(code)
        return '代码执行成功'
    def execPyFile(self, pyFilePath, *argv):
        '''旧接口，保留布尔约定给已有调用方；新页面走 scriptStart 那一组'''
        argv = [str(arg) for arg in argv if arg is not None]
        cmd = [python_executable(), pyFilePath, *argv]
        print(cmd)

        try:
            code = subprocess.call(cmd)
        except OSError as ex:
            print(f'执行失败: {ex}')
            return False
        return code == 0
    def aiStatus(self):
        return ai_chat.status()
    def aiConfigStatus(self):
        return ai_chat.status()
    def aiConfigSave(self, payload=None):
        return ai_chat.save_settings(payload or {})
    def aiConfigClear(self):
        return ai_chat.clear_settings()
    def aiChat(self, payload=None):
        return ai_chat.chat(payload or {})
    def homeInfo(self):
        return p00_home.describe()
    def homeSet(self, path=None):
        return p00_home.switch(path)
    def homeReset(self):
        return p00_home.describe(reset_override=True)
    def listCapabilities(self):
        return capabilities.list_capabilities()
    def capabilityMeta(self):
        '''契约自报家门：版本、能力与工具清单、prompt 体积、上限。'''
        return capabilities.contract_meta()
    def contractLimits(self):
        '''当前生效的契约上限，以及哪些能调、能调到多少。'''
        return {
            'ok': True,
            'limits': capabilities.effective_limits(),
            'ranges': {name: list(rng) for name, rng in capabilities.LIMIT_RANGES.items()},
        }
    def contractLimitSet(self, name, value):
        '''改一个可调上限并落盘；只允许 LIMIT_RANGES 里列出的。'''
        return capabilities.set_limit(name, value)
    def flowOps(self):
        '''节点库：把契约里每个 action 的入参、出参摊平，给前端建表单用。

        outputs 在契约里是扁平 dict（字段名 -> {type, description}），
        与 parameters.properties 不同构，前端要分开遍历。
        整体深拷贝，调用方改返回值不会污染契约。
        '''
        ops = []
        for cap in capabilities.CAPABILITIES:
            step_titles = {s.get('id'): s.get('name') for s in cap.get('steps') or []}
            for action in cap.get('actions') or []:
                step = action.get('step')
                ops.append({
                    'name': action.get('name'),
                    'capability': cap.get('id'),
                    'capabilityTitle': cap.get('title'),
                    'step': step,
                    'stepTitle': step_titles.get(step) or step,
                    'requiresUi': bool(action.get('requiresUi')),
                    'channels': list(action.get('channels') or []),
                    'description': action.get('description') or '',
                    'parameters': copy.deepcopy(action.get('parameters') or {}),
                    'outputs': copy.deepcopy(action.get('outputs') or {}),
                })
        return {'ok': True, 'ops': ops}
    def flowCheck(self, flow):
        '''只做静态校验与分层，不执行任何节点。'''
        problems = flow_contract.validate_flow(flow)
        layers = [] if problems else flow_contract.topo_layers(flow)
        return {'ok': not problems, 'problems': problems, 'layers': layers}
    def flowRun(self, flow, inputs=None):
        '''跑一条 flow：dispatch 复用 MCP 端的 CapabilityTool，两边执行语义完全一致。'''
        from p30_mcp import CapabilityTool
        return flow_contract.run_flow(flow, inputs or {}, CapabilityTool().dispatch)
    def flowList(self):
        '''已保存的 flow 元数据列表，按更新时间倒序。'''
        return flow_store.list_flows()
    def flowGet(self, flowId):
        '''按 id 取完整 flow。'''
        return flow_store.get_flow(flowId)
    def flowSave(self, flow, force=False):
        '''保存 flow；force=false 时先校验，不合法不写库。'''
        return flow_store.save_flow(flow, force)
    def flowDelete(self, flowId):
        '''删掉一条 flow。'''
        return flow_store.delete_flow(flowId)
    def scriptInterpreters(self):
        '''页面下拉用：当前环境能否执行脚本，以及冻结态可选的候选'''
        current = script_runner.resolve_interpreter()
        candidates = script_runner.interpreter_candidates() if getattr(sys, 'frozen', False) else []
        probed = [script_runner.probe_interpreter(path) for path in candidates]
        return {'ok': True, 'current': current, 'candidates': probed}
    def chooseScriptInterpreter(self):
        '''手动指定一个解释器文件，当场探针验证，不合格直接返回错误'''
        res = self._window.create_file_dialog(
            webview.FileDialog.OPEN,
            file_types=('Python (python*.exe;python3;python)', 'All files (*.*)'),
        )
        if not res:
            return {'ok': False, 'error': ''}
        path = res[0] if isinstance(res, (list, tuple)) else res
        return script_runner.probe_interpreter(path)
    def scriptStart(self, pyFilePath, argv=None, interpreter=None, timeoutSec=None):
        return script_runner.start(pyFilePath, argv or [], interpreter, timeoutSec)
    def scriptStatus(self, jobId):
        return script_runner.status(jobId)
    def scriptCancel(self, jobId):
        return script_runner.cancel(jobId)
    def makeDir(self, dir):
        os.makedirs(dir, exist_ok=True)
        return dir
    def writeFile(self, filePath, content):
        with open(filePath, mode='w', encoding='utf-8') as file:
            return file.write(content)
    def openFiles(self):
        return self._window.create_file_dialog(webview.FileDialog.OPEN, allow_multiple=True)
    def openPicFile(self):
        file_types = ('Image Files (*.png;*.jpg)', 'All files (*.*)')
        return self._window.create_file_dialog(webview.FileDialog.OPEN, file_types=file_types)
    def openJsonFile(self):
        file_types = ('Json Files (*.json)', 'All files (*.*)')
        return self._window.create_file_dialog(webview.FileDialog.OPEN, file_types=file_types)
    def openPdfFile(self):
        file_types = ('Pdf files (*.pdf)', 'All files (*.*)')
        return self._window.create_file_dialog(webview.FileDialog.OPEN, file_types=file_types)
    def openPyFile(self):
        file_types = ('Python files (*.py)', 'All files (*.*)')
        return self._window.create_file_dialog(webview.FileDialog.OPEN, file_types=file_types)
    def openFontFile(self):
        file_types = ('font files (*.ttf)', 'All files (*.*)')
        return self._window.create_file_dialog(webview.FileDialog.OPEN, file_types=file_types)
    def openFolder(self):
        return self._window.create_file_dialog(webview.FileDialog.FOLDER)
    def openFolders(self):
        '''多选文件夹，统一返回路径数组（取消给空数组）。

        各后端并不是都支持多选：WinForms 走 OpenFolderDialog 的 Multiselect + FileNames，
        cocoa 走 allowsMultipleSelection，GTK 走 set_select_multiple；**Qt 是
        QFileDialog.getExistingDirectory，天生单选**，传了 allow_multiple 也只回一个。
        前端按"长度 ≥ 1"处理即可，别假设一次能选多个。
        '''
        res = self._window.create_file_dialog(webview.FileDialog.FOLDER, allow_multiple=True)
        if not res:
            return []
        if isinstance(res, str):
            return [res]
        return [path for path in res if path]
    def saveFile(self, defaultName='', fileTypes=None):
        '''弹保存对话框，返回用户选的绝对路径；用户取消返回 None。

        pywebview 6 的 create_file_dialog 对所有后端统一返回「序列 | None」
        （WinForms / Qt / GTK 都给单元素元组，cocoa 也是），这里压成字符串，
        前端不用管后端差异。fileTypes 形如 ['CSV (*.csv)', 'All files (*.*)']。
        '''
        types = tuple(fileTypes) if fileTypes else ()
        res = self._window.create_file_dialog(
            webview.FileDialog.SAVE,
            save_filename=str(defaultName or ''),
            file_types=types,
        )
        if not res:
            return None
        return res[0] if isinstance(res, (list, tuple)) else str(res)
    def clearSiteData(self):
        '''清登录态 / localStorage / 缓存。

        返回 {'cookies': 'cleared'|'restart', 'storage': 'purged'|'pending'|'empty'}；
        Qt / macOS 后端的 clear_cookies 不是线程安全的，那两档只能靠删目录、重启生效。
        '''
        return clear_site_data(self._window)
    def getDesktopCaps(self):
        '''桌面壳的当前能力，给页面自检用（后端是谁、下载开关、站点数据落在哪）'''
        return {
            'backend': active_backend(),
            'platform': sys.platform,
            'allowDownloads': bool(webview.settings['ALLOW_DOWNLOADS']),
            'storageDir': storage_dir(),
            'storageExists': os.path.isdir(storage_dir()),
        }
    def getUploadDir(self):
        '''默认落盘目录，顺便把目录建出来'''
        return str(default_dir())
    def supportsNativeDrop(self):
        '''原生拖拽（pywebviewFullPath）是否已绑定成功'''
        return bool(getattr(self, '_native_drop', False))
    def chooseUploadDir(self, currentDir=None):
        res = self._window.create_file_dialog(webview.FileDialog.FOLDER, directory=currentDir or '')
        return res[0] if res else None
    def saveDroppedImages(self, dirPath, items):
        return save_base64_images(dirPath, items)
    def saveLocalImages(self, dirPath, paths):
        return save_local_images(dirPath, paths)
    def openPicFiles(self):
        file_types = ('Image Files (*.png;*.jpg;*.jpeg;*.gif;*.webp;*.bmp)', 'All files (*.*)')
        return self._window.create_file_dialog(webview.FileDialog.OPEN, allow_multiple=True,
                                               file_types=file_types)
    def listUploadImages(self, dirPath):
        return list_images(dirPath)
    def previewImage(self, path):
        '''点缩略图看大图：file:// 在 WebView 里被拦，只能回大尺寸 data URL'''
        return preview_data_url(path)
    def openUploadDir(self, dirPath):
        return open_dir(dirPath)
    def openPath(self, path):
        '''用系统默认程序打开文件或目录（页面上点路径用）'''
        return open_path(path)
    def listTable(self, table_name):
        return list_table(table_name)
    def getTable(self, table_name):
        return get_table(table_name)
    def getTableFirst(self, table_name):
        return get_table_first(table_name)
    def getTableLast(self, table_name):
        return get_table_last(table_name)
    def getTableByCondition(self, table_name, key, value):
        return get_table_by_condition(table_name, key, value)
    def insertTable(self, table_name, data):
        return insert_table(table_name, data)
    def insertTableMul(self, table_name, array):
        return insert_table_multiple(table_name, array)
    def updateTableByCondition(self, table_name, data, key, value):
        return update_table_by_condition(table_name, data, key, value)
    def upsertTable(self, table_name, data, id):
        return upsert_table(table_name, data, id)
    def upsertTableByCondition(self, table_name, data, key, value):
        return upsert_table_by_condition(table_name, data, key, value)
    def deleteTable(self, table_name):
        return delete_table(table_name)
    def removeTable(self, table_name, id):
        return remove_table(table_name, id)
    def removeTableByCondition(self, table_name, key, value):
        return remove_table_by_condition(table_name, key, value)
    def removeTableBatch(self, table_name, ids):
        return remove_table_batch(table_name, ids)
