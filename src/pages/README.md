# 功能页编号

本表是编号的唯一台账。新增、改名、删页都先改这里，再动文件。

## 命名规则

- 文件名为 `<组号><页号>-原名.vue`，菜单里 `[3-1]` 对应 `31-BlindWatermark.vue`。
- 组号取 `src/menu.js` 一级分类编号，页号取组内顺序；组号 10 起前缀为三位，例如 `101-PicMin.vue`。
- 路由自动剥掉数字前缀，URL 保持原名：`/Settings`、`/MybatisSqlFillPage` 不因改名失效。
- Python 侧加固定 `p` 前缀：`p<组><页>_原名.py`，例如 `p22_mysql_exec.py` 对应 `[2-2]`。
- 共享模块按主使用页编号；纯基础模块保持原名。编号只增不改，删页留空号，不复用。
- `index.vue`、`404.vue` 是框架入口，不参与编号。

## 新增页面

1. 在本表登记组号、页号和文件名；组内取下一个空号。
2. 按编号建 `.vue`，同步更新 `src/menu.js` 标题为 `[组-页]名称`。
3. 有后端场景模块就按 `p<编号>_` 命名，并在 `pyapp/api.py` 用别名导入，调用点不跟着改。
4. 同步改页面导入、路由/菜单测试、E2E 文案和文档里的旧路径。
5. 跑 `pnpm test`、对应 Python 测试和 `pnpm run build`，再提交。

| 组 | 编号 | 页面 | 对应后端 |
| --- | --- | --- | --- |
| 1 系统设置 | 1-1 | `11-Settings.vue` | `p11_ai_settings.py` |
| 1 系统设置 | 1-2 | `12-SysInfo.vue` | - |
| 1 系统设置 | 1-3 | `13-DeskApi.vue` | - |
| 2 SQL 查询 | 2-1 | `21-CsvQuery.vue` | - |
| 2 SQL 查询 | 2-2 | `22-MybatisSqlFillPage.vue` | `p22_mysql_exec.py`、`p22_sqlfill_store.py` |
| 2 SQL 查询 | 2-3 | `23-BeetlSqlFillPage.vue` | `p22_mysql_exec.py`、`p22_sqlfill_store.py` |
| 3 信息安全 | 3-1 | `31-BlindWatermark.vue` | - |
| 3 信息安全 | 3-2 | `32-GithubMonitor.vue` | - |
| 4 语言翻译 | 4-1 | `41-TranslDeep.vue` | - |
| 5 新闻资讯 | 5-1 | `51-TopHub.vue` | - |
| 5 新闻资讯 | 5-2 | `52-RSSFeed.vue` | - |
| 5 新闻资讯 | 5-3 | `53-DataIndex.vue` | - |
| 6 设计素材 | 6-1 | `61-IconPick.vue` | - |
| 6 设计素材 | 6-2 | `62-ImageDrop.vue` | `p62_image_upload_utils.py` |
| 6 设计素材 | 6-3 | `63-PicTiler.vue` | - |
| 6 设计素材 | 6-4 | `64-HandWrite.vue` | `p61_handright_utils.py` |
| 7 代码执行器 | 7-1 | `71-MdEditor.vue` | - |
| 7 代码执行器 | 7-2 | `72-JSONEditor.vue` | - |
| 7 代码执行器 | 7-3 | `73-ExecPython.vue` | `p73_script_runner.py` |
| 8 效率工具 | 8-1 | `81-QrCode.vue` | - |
| 9 办公文档 | 9-1 | `91-BatchFileRenamePage.vue` | `p91_rename.py` |
| 9 办公文档 | 9-2 | `92-ExcelSheetMergePage.vue` | `p92_excel_merge.py` |
| 9 办公文档 | 9-3 | `93-PdfOutline.vue` | `p93_pdf_outline_utils.py` |
| 9 办公文档 | 9-4 | `94-MdCoolma.vue` | - |
| 10 多媒体 | 10-1 | `101-PicMin.vue` | - |
| 10 多媒体 | 10-2 | `102-RemoveBg.vue` | `p102_remove_bg_utils.py` |
| 10 多媒体 | 10-3 | `103-VideoEdit.vue` | - |
| 11 格式转换 | 11-1 | `111-JSON2CSV.vue` | `p111_convert_json_to_csv_utils.py` |
| 12 云服务与自动化 | 12-1 | `121-AliyunOss.vue` | - |
| 12 云服务与自动化 | 12-2 | `122-DeployFe.vue` | `p122_deploy_fe_project_utils.py` |
| 12 云服务与自动化 | 12-3 | `123-RPACmd.vue` | - |
| 13 数据可视化 | 13-1 | `131-PosterGithub.vue` | - |
| 13 数据可视化 | 13-2 | `132-CityTraffic.vue` | - |
| 14 数学运算 | 14-1 | `141-MathExpr.vue` | - |
| 15 网络爬虫 | 15-1 | `151-ExtractUrl.vue` | `p151_extract_urls_utils.py` |
| 15 网络爬虫 | 15-2 | `152-ExtractNews.vue` | `p152_extract_news_utils.py` |
| 15 网络爬虫 | 15-3 | `153-ArchiveBox.vue` | - |
| 15 网络爬虫 | 15-4 | `154-SpiderWeibo.vue` | - |
| 15 网络爬虫 | 15-5 | `155-DownloadBilibili.vue` | - |
| 16 智能助手 | 16-1 | `161-NlpJieba.vue` | - |
| 16 智能助手 | 16-2 | `162-TextFilter.vue` | - |
| 17 小游戏 | 17-1 | `171-GameNav.vue` | - |
| 18 房产与本地生活 | 18-1 | `181-EstatePrice.vue` | - |
| 18 房产与本地生活 | 18-2 | `182-LocalLife.vue` | - |
| 19 经济金融 | 19-1 | `191-CoinNav.vue` | - |
| 19 经济金融 | 19-2 | `192-QuanTrade.vue` | - |
| 20 音乐 | 20-1 | `201-MusicNoice.vue` | - |
| 20 音乐 | 20-2 | `202-PlaylistSync.vue` | - |

Python 文件名不能以数字开头，否则普通 `import` 失效，所以统一加 `p`：`p<编号>_原名.py`。例如 `p22_mysql_exec.py` 对应编号 2-2。共享模块按主页面编号，`p22_sqlfill_store.py` 同时服务 MyBatis 和 BeetlSQL 两页。

当前未编号的只有 `index.vue` 和 `404.vue`。
