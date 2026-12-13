#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''
FilePath: pyapp/samples/api_sample.py
Description: 示例方法 —— 各功能页的入口，整包可以删掉

这里的方法都对应一个具体页面。壳在装配 API 时会尝试导入本模块，
导入失败就当这层不存在：不是崩溃，是"这份构建没带示例"。
'''

from utils.p45_deploy_fe_project_utils import deploy_fe_project
from utils.p54_extract_urls_utils import extract_url
from utils.p54_extract_news_utils import extract_html, extract_news
from utils.p15_handright_utils import get_handwrite
from utils.p15_remove_bg_utils import remove_bg
from utils.p17_pdf_outline_utils import gen_pdf_outlines, read_pdf_outlines
from utils.p17_convert_json_to_csv_utils import convert_json_to_csv

from core.api_base import ApiBase

from samples import p33_mysql_exec as mysql_exec
from samples import p33_sqlfill_store as sqlfill_store
from samples import p17_rename as rename
from samples import p17_excel_merge as excel_merge
from samples import p17_excel_csv as excel_csv
from samples import p17_md_image as md_image
from samples import p17_pdf_tools as pdf_tools
from samples import p33_http_debug as http_debug
import p12_ui_state as ui_state


class ApiSample(ApiBase):
    def uiStateGet(self, key):
        '''读界面状态（favorites / chat）；没存过回 value=null，由前端补默认值'''
        return ui_state.get(key)
    def uiStateSet(self, key, payload=None):
        '''整条覆盖写界面状态；数据落在 <配置目录>/ui_state.sqlite3'''
        return ui_state.put(key, payload)
    def uiStateClear(self, key):
        return ui_state.clear(key)
    def httpRequestStart(self, payload=None):
        '''action: 发一次请求（headers/body/verify/follow 全在 payload），只回 jobId'''
        return http_debug.dispatch('start', payload or {})
    def httpRequestState(self, jobId):
        return http_debug.state(jobId)
    def httpRequestCancel(self, jobId):
        return http_debug.cancel(jobId)
    def pdfOp(self, action, payload=None):
        '''action: estimate / merge / split / rotate / progress / cancel，写盘与校验全在 Python'''
        return pdf_tools.dispatch(action, payload or {})
    def mdImage(self, action, payload=None):
        '''action: scan / start / progress / cancel / batches / restore，识别与改写全在 Python'''
        return md_image.dispatch(action, payload or {})
    def excelCsv(self, action, payload=None):
        '''action: preview / start / status / cancel，取哪个 sheet、怎么写 CSV 全在 Python'''
        return excel_csv.dispatch(action, payload or {})
    def excelMerge(self, action, payload=None):
        '''action: preview / start / status / cancel，规则与校验全在 Python'''
        return excel_merge.dispatch(action, payload or {})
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
