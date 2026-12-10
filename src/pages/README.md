# 功能页编号

本表是编号的唯一台账。新增、改名、删页都先改这里，再动文件。

## 命名规则

- 文件名为 `<两位序号>-原名.vue`，序号就是菜单 `[组-页]` 的组号与页号直接拼接：`[3-1]` 对应 `31-BlindWatermark.vue`。
- 序号固定两位，组号和页号都只取 1-9；不得出现 `101-` 这类三位前缀。
- 一个功能下可以有多个页面或脚本，它们共用同一个序号。**序号允许重复，不要求唯一**。
- 路由自动剥掉数字前缀，URL 保持原名：`/Settings`、`/MybatisSqlFillPage` 不因改名失效。
- Python 侧加固定 `p` 前缀：`p<两位序号>_原名.py`，例如 `p22_mysql_exec.py` 对应 `[2-2]`。
- 共享模块按主使用页编号；纯基础模块保持原名。编号一旦定下不改，新增优先共用现有功能号或取本组下一个空号，删页留空号，不复用。
- `index.vue`、`404.vue`、`PluginHost.vue` 是框架入口，不参与编号。插件宿主页装的是远程插件，插件本身不放 pages 目录。

## 新增页面

1. 在本表登记组号、页号和文件名；优先共用现有功能号，组内没有空号再拆组。
2. 按两位序号建 `.vue`，同步更新 `src/menu.js` 标题为 `[组-页]名称`。
3. 有后端场景模块就按 `p<两位序号>_` 命名，并在 `pyapp/api.py` 用别名导入，调用点不跟着改。
4. 同步改页面导入、路由/菜单测试、E2E 文案和文档里的旧路径。
5. 跑 `pnpm test`、对应 Python 测试和 `pnpm run build`，再提交。

| 组 | 编号 | 页面 | 对应后端 |
| --- | --- | --- | --- |
| 1 系统设置 | 1-1 | `11-Settings.vue` | `p11_ai_settings.py` |
| 1 系统设置 | 1-2 | `12-SysInfo.vue` | - |
| 1 系统设置 | 1-3 | `13-DeskApi.vue` | - |
| 1 系统设置 | 1-4 | `14-AliyunOss.vue` | - |
| 1 系统设置 | 1-5 | `15-DeployFe.vue` | `p15_deploy_fe_project_utils.py` |
| 1 系统设置 | 1-6 | `16-RPACmd.vue` | - |
| 2 SQL 查询 | 2-1 | `21-CsvQuery.vue` | - |
| 2 SQL 查询 | 2-2 | `22-MybatisSqlFillPage.vue` | `p22_mysql_exec.py`、`p22_sqlfill_store.py` |
| 2 SQL 查询 | 2-3 | `23-BeetlSqlFillPage.vue` | `p22_mysql_exec.py`、`p22_sqlfill_store.py` |
| 3 信息安全 | 3-1 | `31-BlindWatermark.vue` | - |
| 3 信息安全 | 3-2 | `32-GithubMonitor.vue` | - |
| 4 语言翻译 | 4-1 | `41-TranslDeep.vue` | - |
| 4 语言翻译 | 4-2 | `42-NlpJieba.vue` | - |
| 4 语言翻译 | 4-3 | `43-TextFilter.vue` | - |
| 5 新闻资讯 | 5-1 | `51-TopHub.vue` | - |
| 5 新闻资讯 | 5-2 | `52-RSSFeed.vue` | - |
| 5 新闻资讯 | 5-3 | `53-DataIndex.vue` | - |
| 5 新闻资讯 | 5-4 | `54-ExtractUrl.vue` | `p54_extract_urls_utils.py` |
| 5 新闻资讯 | 5-5 | `55-ExtractNews.vue` | `p55_extract_news_utils.py` |
| 5 新闻资讯 | 5-6 | `56-ArchiveBox.vue` | - |
| 5 新闻资讯 | 5-7 | `57-SpiderWeibo.vue` | - |
| 5 新闻资讯 | 5-8 | `58-DownloadBilibili.vue` | - |
| 6 设计素材 | 6-1 | `61-IconPick.vue` | - |
| 6 设计素材 | 6-2 | `62-ImageDrop.vue` | `p62_image_upload_utils.py` |
| 6 设计素材 | 6-3 | `63-PicTiler.vue` | - |
| 6 设计素材 | 6-4 | `64-HandWrite.vue` | `p61_handright_utils.py` |
| 6 设计素材 | 6-5 | `65-PicMin.vue` | - |
| 6 设计素材 | 6-6 | `66-RemoveBg.vue` | `p66_remove_bg_utils.py` |
| 6 设计素材 | 6-7 | `67-VideoEdit.vue` | - |
| 6 设计素材 | 6-8 | `68-PosterGithub.vue` | - |
| 6 设计素材 | 6-9 | `69-CityTraffic.vue` | - |
| 7 代码执行器 | 7-1 | `71-MdEditor.vue` | - |
| 7 代码执行器 | 7-2 | `72-JSONEditor.vue` | - |
| 7 代码执行器 | 7-3 | `73-ExecPython.vue` | `p73_script_runner.py` |
| 7 代码执行器 | 7-4 | `74-MathExpr.vue` | - |
| 8 效率工具 | 8-1 | `81-QrCode.vue` | - |
| 8 效率工具 | 8-2 | `82-GameNav.vue` | - |
| 8 效率工具 | 8-3 | `83-EstatePrice.vue` | - |
| 8 效率工具 | 8-4 | `84-LocalLife.vue` | - |
| 8 效率工具 | 8-5 | `85-CoinNav.vue` | - |
| 8 效率工具 | 8-6 | `86-QuanTrade.vue` | - |
| 8 效率工具 | 8-7 | `87-MusicNoice.vue` | - |
| 8 效率工具 | 8-8 | `88-PlaylistSync.vue` | - |
| 9 办公文档 | 9-1 | `91-BatchFileRenamePage.vue` | `p91_rename.py` |
| 9 办公文档 | 9-2 | `92-ExcelSheetMergePage.vue` | `p92_excel_merge.py` |
| 9 办公文档 | 9-3 | `93-PdfOutline.vue` | `p93_pdf_outline_utils.py` |
| 9 办公文档 | 9-4 | `94-MdCoolma.vue` | - |
| 9 办公文档 | 9-5 | `95-JSON2CSV.vue` | `p95_convert_json_to_csv_utils.py` |

Python 文件名不能以数字开头，否则普通 `import` 失效，所以统一加 `p`：`p<两位序号>_原名.py`。同一序号可以对应多个脚本，例如 `p22_sqlfill_store.py` 同时服务 2-2 和 2-3。

分层之后，功能页对应的脚本放在 `pyapp/samples/`，地基（契约、MCP、首页目录）放在 `pyapp/core/`。表里写的文件名一律指 `samples/` 下的那一个；`core/` 只放删掉示例之后还得活着的东西。

当前未编号的只有 `index.vue` 和 `404.vue`。
