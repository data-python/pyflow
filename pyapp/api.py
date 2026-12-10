#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''
FilePath: pyapp/api.py
Description: 本地API，供前端JS调用
usage: 调用 window.pywebview.api.<methodname>(<parameters>) 从 Javascript 执行
'''

import getpass
import os
import shutil
import subprocess
import sys
from decimal import Decimal

import webview

from utils.p95_convert_json_to_csv_utils import convert_json_to_csv
from utils.p15_deploy_fe_project_utils import deploy_fe_project
from utils.p55_extract_news_utils import extract_html, extract_news
from utils.p54_extract_urls_utils import extract_url
from utils.p61_handright_utils import get_handwrite
from utils.p62_image_upload_utils import (default_dir, list_images, open_dir,
                                         preview_data_url, save_base64_images,
                                         save_local_images)
from utils.open_path_utils import open_path
from utils.p93_pdf_outline_utils import gen_pdf_outlines, read_pdf_outlines
from utils.p66_remove_bg_utils import remove_bg
import ai_chat
from core import capabilities
import p00_home
from core.registry import Missing

# 示例引擎：整包删掉 samples 后桌面壳仍要能启动，所以用 Missing 顶替。
# 调用点不用改 —— 它们本来就按 `ok: False` 处理失败，Missing 返回的正是这个形状。
try:
    from samples import p92_excel_merge as excel_merge
    from samples import p22_mysql_exec as mysql_exec
    from samples import p91_rename as rename
    from samples import p22_sqlfill_store as sqlfill_store
except ImportError:
    excel_merge = Missing('samples.p92_excel_merge')
    mysql_exec = Missing('samples.p22_mysql_exec')
    rename = Missing('samples.p91_rename')
    sqlfill_store = Missing('samples.p22_sqlfill_store')
from utils import p73_script_runner as script_runner
from utils.site_data_utils import active_backend, clear_site_data, storage_dir
from utils.tinydb_utils import *


def python_executable():
    '''执行用户脚本用的解释器：开发态用自己的 venv，打包态退回系统 python'''
    if not getattr(sys, 'frozen', False):
        return sys.executable
    return shutil.which('python') or shutil.which('python3') or 'python'


class API:

    # pywebview 会把 js_api 的公开属性递归反射成 JS 可调用函数，
    # window 必须放私有属性（下划线开头会被跳过），否则会一路反射到
    # WinForms / WebView2 的 COM 对象，日志刷屏 + RecursionError
    _window = None
    # main.py 绑定原生 drop 事件成功后置 True（下划线开头，不会被反射）
    _native_drop = False

    def getOwner(self):
        return getpass.getuser()

    def getSum(self, a, b):
        return str(Decimal(str(a)) + Decimal(str(b)))

    def readContent(self, filePath):
        with open(filePath, encoding='utf-8') as file_object:
            return file_object.read()

    # 执行字符串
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

    # ---- Excel：同表头纵向汇总（场景私有，见 _todo/20261207-office.md 的 B1）----

    def excelMerge(self, action, payload=None):
        '''action: preview / start / status / cancel，规则与校验全在 Python'''
        return excel_merge.dispatch(action, payload or {})

    # ---- 批量重命名（场景私有，见 _todo/20261207-rn.md）----

    def renameExpand(self, payload=None):
        return rename.expand(payload or {})

    def renameSelection(self, payload=None):
        return rename.selection(payload)

    def renameMatch(self, payload=None):
        return rename.matching(payload or {})

    def renamePlan(self, payload=None):
        return rename.plan(payload or {})

    def renameApply(self, payload=None):
        return rename.dispatch('apply', payload or {})

    def renameStatus(self, payload=None):
        return rename.dispatch('status', payload or {})

    def renameCancel(self, payload=None):
        return rename.dispatch('cancel', payload or {})

    def renameUndo(self, payload=None):
        return rename.dispatch('undo', payload or {})

    def renameRecover(self, payload=None):
        return rename.dispatch('recover', payload or {})

    def renameBatches(self, payload=None):
        return rename.dispatch('batches', payload or {})


    # ---- SQL 挖空填充页签（场景私有，见 _todo/20261207-sqlfill.md）----

    def sqlfillTabs(self, mode):
        return sqlfill_store.list_tabs(mode)

    def sqlfillTabGet(self, mode, tabId):
        return sqlfill_store.get_tab(mode, tabId)

    def sqlfillTabCreate(self, mode, title=None, payload=None):
        return sqlfill_store.create_tab(mode, title, payload)

    def sqlfillTabSave(self, mode, tabId, payload=None, title=None):
        return sqlfill_store.save_tab(mode, tabId, payload, title)

    def sqlfillTabRename(self, mode, tabId, title):
        return sqlfill_store.rename_tab(mode, tabId, title)

    def sqlfillTabDelete(self, mode, tabId):
        return sqlfill_store.delete_tab(mode, tabId)

    def sqlfillTabActive(self, mode, tabId):
        return sqlfill_store.set_active(mode, tabId)

    # ---- SQL 填充页执行链路：MySQL 连接配置 + 单语句执行（见 _todo/20261207-sqlfill.md）----

    def mysqlProfiles(self):
        return mysql_exec.list_profiles()

    def mysqlProfileSave(self, payload=None):
        return mysql_exec.save_profile(payload or {})

    def mysqlProfileDelete(self, profileId):
        return mysql_exec.delete_profile(profileId)

    def mysqlTest(self, payload=None):
        return mysql_exec.test(payload or {})

    def mysqlExec(self, payload=None):
        return mysql_exec.execute(payload or {})

    # ---- DeepSeek 对话（key 只在本机加密配置 / Python 进程里）----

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

    # ---- 配置根目录（AI key / 连接表 / 页签 / 重命名日志都跟着走）----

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

    # ---- 用户脚本：可观测执行（解释器探针 / 输出 / 超时取消）----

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

    # ---- 保存对话框 / 站点数据 ----
    # 这两条来自 pywebview 官方 examples 的第一批搬运，见 _todo/20261207-pw.md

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



    # ---- 图片拖拽上传演示 ----
    # 注意：拖拽本身是 WebView2/Chromium 的 HTML5 能力，pywebview 不参与；
    # 这里只负责把前端读成 base64 的文件落到本地目录，没有远端接口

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

    def genPdfOutlines(self, pdfPath):
        return gen_pdf_outlines(pdfPath)

    def pdfOutlines(self, pdfPath):
        '''只读书签，返回 Markdown 风格大纲文本（AI 能力用，不落盘）'''
        return read_pdf_outlines(pdfPath)

    def removeBg(self, picPath, apiKey):
        return remove_bg(picPath, apiKey)

    def json2csv(self, jsonPath):
        return convert_json_to_csv(jsonPath)

    def extractUrl(self, url):
        return extract_url(url)

    def deployFe(self, project_path, remote_path, hostname, username, password, buildCmd, distPath):
        return deploy_fe_project(project_path, remote_path, hostname, username, password, buildCmd, distPath)

    def handwrite(self, text, fontPath, outPath):
        return get_handwrite(text, fontPath, outPath)

    def extractNews(self, url):
        return extract_news(url)

    def extractHTML(self, html):
        return extract_html(html)

    # 查询全部
    def listTable(self, table_name):
        return list_table(table_name)

    # 获取第一个元素
    def getTable(self, table_name):
        return get_table(table_name)

    # 获取第一个元素
    def getTableFirst(self, table_name):
        return get_table_first(table_name)

    # 获取最后一个元素
    def getTableLast(self, table_name):
        return get_table_last(table_name)

    # 按键值查询
    def getTableByCondition(self, table_name, key, value):
        return get_table_by_condition(table_name, key, value)

    # 插入一条数据
    def insertTable(self, table_name, data):
        return insert_table(table_name, data)

    # 插入多条数据
    def insertTableMul(self, table_name, array):
        return insert_table_multiple(table_name, array)

    # 按键值更新
    def updateTableByCondition(self, table_name, data, key, value):
        return update_table_by_condition(table_name, data, key, value)

    # 按ID插入或更新
    def upsertTable(self, table_name, data, id):
        return upsert_table(table_name, data, id)

    # 按键值插入或更新
    def upsertTableByCondition(self, table_name, data, key, value):
        return upsert_table_by_condition(table_name, data, key, value)

    # 删除表格
    def deleteTable(self, table_name):
        return delete_table(table_name)

    # 按ID删除
    def removeTable(self, table_name, id):
        return remove_table(table_name, id)

    # 按照键值删除
    def removeTableByCondition(self, table_name, key, value):
        return remove_table_by_condition(table_name, key, value)

    # 按IDs批量删除
    def removeTableBatch(self, table_name, ids):
        return remove_table_batch(table_name, ids)
