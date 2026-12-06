# 升级记录

## 2.0.0（2026-12-06）

2022 年的依赖全线过期，Python 3.13 / Node 22 下直接跑不起来，这次做了整体升级并补回丢失的打包链。

### 前端

| 依赖 | 旧 | 新 |
| --- | --- | --- |
| vite | 2.8 | 8.4.1（rolldown） |
| @vitejs/plugin-vue | 2.2 | 6.1.1 |
| vue | 3.2 | 3.5.47 |
| vue-router | 4 | 4.6.5 |
| @arco-design/web-vue | 2.30 | 2.59.0 |
| monaco-editor | 0.33 | 0.58.0 |
| vditor | 3.8.15 | 4.0.1 |
| nanoid | 4 | 6.0.2 |
| ali-oss | 6.17 | 6.23.0 |

- monaco 0.53 起包结构调整，worker 路径由 `monaco-editor/esm/vs/...` 改为 `monaco-editor/editor/...`，两个编辑器组件同步改了导入，并补上 `MonacoEnvironment`。
- vite 8 用 rolldown，`build.rollupOptions.manualChunks` 那套 worker 分包写法删掉，改成 `?worker` 由 vite 自己出 chunk。
- vditor 4 默认从 unpkg 拉 lute / i18n / 图标，桌面端离线会白屏；新增 `scripts/prepare-vditor.mjs`（`predev`/`prebuild` 自动执行）把资源同步到 `public/vditor`，组件里指定 `cdn: './vditor'`。
- vite 固定 3000 端口、`base: './'`，dev server 与打包后的本地静态服务都能直接加载。
- 修 `JSONEditor.vue` 对 `../components/JSONEditor.vue` 的大小写错引（Windows 能跑、Linux/CI 会挂）。
- `index.html` favicon 从 404 的 `/favicon.ico` 改成实际存在的 `./logo.ico`。

### Python

| 依赖 | 旧 | 新 |
| --- | --- | --- |
| pywebview | 3.6.3 | 6.2.1 |
| pyinstaller | 4.10 | 6.22.3 |
| PyPDF2 | 2.2.0 | pypdf 7.2.0 |
| requests | 2.24 | 2.34.2 |
| beautifulsoup4 | 4.9.2 | 4.15.0 |
| Pillow | 9.1.1 | 10.4.0（handright 8.2 上限） |
| gne | 0.3.0 | 0.4.3 |
| tinydb | 4.7.0 | 4.9.0 |
| paramiko | 2.11(注释) | 5.1.0 |
| cup | 3.2.27 | 移除 |

- `cup` 依赖 netifaces，Python 3.13 没有轮子且需要本地编译，项目里也没有任何 import，直接去掉。
- pywebview 6：文件对话框常量换成 `webview.FileDialog.OPEN/FOLDER`；`http_server` 保留；主程序改为 `sys._MEIPASS` 定位 `web/`，不再依赖启动时的工作目录。
- PDF 大纲改用 `pypdf.PdfReader().outline`，并按层级输出 `#`/`##`，原 `PdfFileReader` 在 PyPDF2 3.x 已删除。
- 修 `api.py` 的 `elete_table` 拼写错误（删表必崩）、`writeFile`/`readContent` 不关文件、`execPyFile` 用 `os.system('python ...')` 拼字符串（路径带空格就废、打包后还会找不到解释器），改成 `subprocess` + venv 解释器。
- 修 `get_table_last` 返回第一个元素（应返回最后一个）。
- 修 `extract_urls_utils` 对 `href=None` 直接 `in` 判断抛 TypeError、`("https" or "http")` 恒真；`extract_news_utils` 同理，并补 UA 与编码处理。
- JSON→CSV 改成 `csv` 模块 + `utf-8-sig`，原来行尾多一个逗号、字段含逗号就错列，还硬编码 gbk。
- 手写体输出文件名清洗非法字符，目录不存在会自动创建。
- 部署脚本去掉 `os.chdir`（污染全局 cwd），连接失败直接抛错而不是留个 `None` transport，`__del__` 不再二次抛异常。
- tinydb 数据文件从 cwd 挪到 `~/.pyflow/pyflow_data.json`，打包后不会往只读目录写。

### 打包链

- `pyapp/spec` 原来被 `.gitignore` 忽略，仓库里根本没有 spec，`npm run init` 里还调用了不存在的 `getSpec.py` —— 打包入口是彻底断的。
- 重新写 `windows.spec` / `windows-pre.spec` / `windows-folder.spec` / `windows-folder-pre.spec` 与 macOS 两个 spec，并入库；`init` 不再调用 `getSpec.py`。
- pyinstaller 6 下 `.spec` 传参不能再带 `--windowed`，脚本里的 `-w` 去掉，窗口/控制台由 spec 的 `console` 控制。
- 输出统一到 `build/`（`--distpath build --workpath build/.tmp`），不再和前端 `dist` 打架。

### 验证

- `npm run dev` + `npm run start`：窗口正常打开，pywebview 注入成功。
- puppeteer + 本机 Edge 逐页跑 43 个路由：除 `MdCoolma`（外链 iframe，headless 不加载外网站点）外无报错。
- `npm run build` 出单文件 exe，启动后内置 http server 正常返回 `index.html`、`assets/*.js`、`vditor/dist/*`。
- `npm run build:folder` 出文件夹版，`_internal/web/index.html` 就位。
