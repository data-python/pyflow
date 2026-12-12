# 功能页编号

本表是编号的唯一台账。新增、改名、删页都先改这里，再动文件。

## 命名规则

编号不是自造的「功能组」，而是从 `luo0412/note` 的 `idx` 目录借来的 9×9 分类号：
`[大类-小类]` 的两个数字直接拼成两位序号。

- `[1-7]office-media-办公媒介` → `17`；`[8-6]movie-poster-电影剧作` → `86`
- 文件名为 `<两位序号>-原名.vue`；序号固定两位，N 和 M 都只取 1–9，不得出现 `101-` 这类三位前缀
- 同一个分类下可以有多个页面，它们共用同一个序号。**序号允许重复，不要求唯一**
- 路由自动剥掉数字前缀，URL 保持原名：`/Settings`、`/MybatisSqlFillPage` 不因改名失效
- Python 侧加固定 `p` 前缀：`p<两位序号>_原名.py`，例如 `p17_rename.py` 对应 `[1-7]`
- 完整 9×9 分类表、三步判定与每个页面的归属依据见 `.agents/skills/num/SKILL.md`
- `index.vue`、`404.vue`、`PluginHost.vue` 是框架入口，不参与编号；插件本身不放 pages 目录

## 新增页面

1. 先按 `.agents/skills/num/SKILL.md` 的三步判定，确认它服务哪个分类、落哪个 `[N-M]`
2. 在本表登记编号与文件名；**优先复用已有编号**，同分类下加页不必新开号
3. 按两位序号建 `.vue`，同步更新 `src/menu.js` 标题为 `[N-M]名称`
4. 有后端场景模块就按 `p<两位序号>_` 命名，并在 `pyapp/api.py` 用别名导入，调用点不跟着改
5. 同步改页面导入、路由/菜单测试、E2E 文案和文档里的旧路径
6. 跑 `pnpm test`、对应 Python 测试和 `pnpm run build`，再提交

## 台账

| 分类 | 编号 | 页面 | 对应后端 |
| --- | --- | --- | --- |
| 0-4 软件工程 | 0-4 | `04-FlowPage.vue` | - |
| 0-6 数据存储 | 0-6 | `06-CsvQuery.vue` | - |
| 0-9 信息安全 | 0-9 | `09-BlindWatermark.vue` | - |
| 1-1 技能谱图 | 1-1 | `11-TopHub.vue` | - |
| 1-1 技能谱图 | 1-1 | `11-RSSFeed.vue` | - |
| 1-1 技能谱图 | 1-1 | `11-DataIndex.vue` | - |
| 1-2 语言翻译 | 1-2 | `12-TranslDeep.vue` | - |
| 1-5 产品设计 | 1-5 | `15-IconPick.vue` | - |
| 1-5 产品设计 | 1-5 | `15-ImageDrop.vue` | `p15_image_upload_utils.py` |
| 1-5 产品设计 | 1-5 | `15-PicTiler.vue` | - |
| 1-5 产品设计 | 1-5 | `15-HandWrite.vue` | `p15_handright_utils.py` |
| 1-5 产品设计 | 1-5 | `15-PicMin.vue` | - |
| 1-5 产品设计 | 1-5 | `15-RemoveBg.vue` | `p15_remove_bg_utils.py` |
| 1-5 产品设计 | 1-5 | `15-PosterGithub.vue` | - |
| 1-6 软件套装 | 1-6 | `16-Settings.vue` | `p16_ai_settings.py` |
| 1-6 软件套装 | 1-6 | `16-JSONEditor.vue` | - |
| 1-6 软件套装 | 1-6 | `16-MathExpr.vue` | - |
| 1-6 软件套装 | 1-6 | `16-JsonTypeGeneratePage.vue` | - |
| 1-7 办公媒介 | 1-7 | `17-BatchFileRenamePage.vue` | `p17_rename.py` |
| 1-7 办公媒介 | 1-7 | `17-ExcelSheetMergePage.vue` | `p17_excel_merge.py` |
| 1-7 办公媒介 | 1-7 | `17-ExcelToCsvPage.vue` | `p17_excel_csv.py` |
| 1-7 办公媒介 | 1-7 | `17-PdfOutline.vue` | `p17_pdf_outline_utils.py` |
| 1-7 办公媒介 | 1-7 | `17-PdfPageOperatePage.vue` | `p17_pdf_tools.py` |
| 1-7 办公媒介 | 1-7 | `17-MdEditor.vue` | - |
| 1-7 办公媒介 | 1-7 | `17-MdCoolma.vue` | - |
| 1-7 办公媒介 | 1-7 | `17-MarkdownImageLocalizePage.vue` | `p17_md_image.py` |
| 1-7 办公媒介 | 1-7 | `17-JSON2CSV.vue` | `p17_convert_json_to_csv_utils.py` |
| 1-7 办公媒介 | 1-7 | `17-QrCode.vue` | - |
| 1-7 办公媒介 | 1-7 | `17-TextFilter.vue` | - |
| 1-7 办公媒介 | 1-7 | `17-VideoEdit.vue` | - |
| 3-3 Web开发 | 3-3 | `33-MybatisSqlFillPage.vue` | `p33_mysql_exec.py`、`p33_sqlfill_store.py` |
| 3-3 Web开发 | 3-3 | `33-BeetlSqlFillPage.vue` | `p33_mysql_exec.py`、`p33_sqlfill_store.py` |
| 3-3 Web开发 | 3-3 | `33-HttpRequestDebugPage.vue` | `p33_http_debug.py` |
| 3-6 云原生 | 3-6 | `36-AliyunOss.vue` | - |
| 4-5 工程化 | 4-5 | `45-DeployFe.vue` | `p45_deploy_fe_project_utils.py` |
| 4-5 工程化 | 4-5 | `45-GithubMonitor.vue` | - |
| 5-2 工具框架 | 5-2 | `52-ExecPython.vue` | `p52_script_runner.py` |
| 5-4 数据分析 | 5-4 | `54-ExtractUrl.vue` | `p54_extract_urls_utils.py` |
| 5-4 数据分析 | 5-4 | `54-ExtractNews.vue` | `p54_extract_news_utils.py` |
| 5-4 数据分析 | 5-4 | `54-ArchiveBox.vue` | - |
| 5-4 数据分析 | 5-4 | `54-SpiderWeibo.vue` | - |
| 5-4 数据分析 | 5-4 | `54-DownloadBilibili.vue` | - |
| 5-6 人工智能 | 5-6 | `56-NlpJieba.vue` | - |
| 5-8 嵌入式设备 | 5-8 | `58-RPACmd.vue` | - |
| 6-2 个人终端 | 6-2 | `62-SysInfo.vue` | - |
| 6-2 个人终端 | 6-2 | `62-DeskApi.vue` | - |
| 6-5 虚拟资产 | 6-5 | `65-GameNav.vue` | - |
| 7-9 人生规划 | 7-9 | `79-CoinNav.vue` | - |
| 7-9 人生规划 | 7-9 | `79-QuanTrade.vue` | - |
| 8-1 生活方式 | 8-1 | `81-EstatePrice.vue` | - |
| 8-1 生活方式 | 8-1 | `81-LocalLife.vue` | - |
| 8-4 音乐诗歌 | 8-4 | `84-MusicNoice.vue` | - |
| 8-4 音乐诗歌 | 8-4 | `84-PlaylistSync.vue` | - |
| 8-9 旅游摄影 | 8-9 | `89-CityTraffic.vue` | - |

Python 文件名不能以数字开头，否则普通 `import` 失效，所以统一加 `p`。
同一序号可以对应多个脚本，例如 `p33_sqlfill_store.py` 同时服务 3-3 下的两个页面。

分层之后，功能页对应的脚本放在 `pyapp/samples/`，地基（契约、MCP、首页目录）放在 `pyapp/core/`。
表里写的文件名一律指 `samples/` 下的那一个；`core/` 只放删掉示例之后还得活着的东西。

当前未编号的只有 `index.vue`、`404.vue` 和 `PluginHost.vue`。
