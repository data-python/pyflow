# 升级记录

## 未发布（2026-12-08）：重命名选择记忆与交互整理

- 默认模板调整为 `{seq:3}-{name}-{date:YYYYMMDD}`，Tag 顺序为 parent / seq / name / date，parent 默认不参与。
- 拖拽显示跟随指针的标签浮层、原位置淡化与插入标记，继续使用指针事件避免触发桌面原生拖放。
- 添加的文件夹及遍历、过滤条件使用 Python 标准库 sqlite3 存入 `~/.pyflow/rename.sqlite3`，进入页面时恢复；清空同时忘记目录，空目录也可清空。
- 按当前模板结构默认取消勾选已符合连接符、序号位数、有效日期格式的文件；name 宽松匹配，大小写、去空白、替换仍需满足。手动勾选或取消可覆盖自动判断，修改规则后防抖更新。
- 保留、排除、序号、大小写、去空白、替换收进默认折叠的高级选项，数字角标统计非默认配置项（替换按有内容的规则条数计）。
- 多目录文件可同时拖入，「打开文件夹」仅打开列表中首个勾选的待处理文件所在目录；跳过已符合规则或手动取消的文件。拖入过滤空路径并去重，展开失败提示且保留已有列表。
- 修复空替换行干扰自动匹配；补充跨目录处理与撤销、异常拖入、系统打开失败、路径边界、过期匹配、SQLite 损坏及无效配置等回归测试。

## 未发布（2026-12-08）：模板 Tag 内切换格式

- Tag 模式将序号、日期分别收敛为一个片段，右侧下拉选择序号补零位数或日期格式（取文件修改时间），保留拖拽顺序和参与状态。
- 下拉操作与 Tag 点击、指针排序隔离；已参与的片段切换格式后防抖更新预览，未参与的片段只保留格式设置。

## 未发布（2026-12-08）：批量重命名模板模式

- 命名模板默认使用 Tag 拖拽模式，六种片段各显示一次；拖拽调整顺序，点击高亮或取消高亮决定是否参与命名，也支持键盘操作。拦截拖拽结束或取消后的点击，避免误切换高亮。
- 右侧提供短横线、下划线、无连接符、空格四选一控制器，与 Tag 区通过垂直分割线隔开；修改后沿用 300 毫秒防抖自动预览。
- 单选切换输入框模式，支持原有手写模板和自定义占位符；混合连接符时四项均不选，重新选择统一重置片段间连接符，保留前后缀。两种模式各自保留编辑状态。

## 未发布（2026-12-08）：批量重命名勾选与打开文件夹

- 文件列表增加全选、半选及逐行复选框，新增文件默认勾选；预览和执行仅处理勾选项，切换勾选沿用 300 毫秒防抖。
- 「撤销本批」旁增加「打开文件夹」，用系统文件管理器打开首个勾选文件所在目录，悬停显示路径；未勾选时禁用。

## 未发布（2026-12-08）：批量重命名自动预览

- 添加文件或修改命名规则后，停止输入 300 毫秒自动更新预览，移除「生成预览」按钮；配置变化立即禁用旧计划，过期请求的返回不覆盖当前预览。
- 原名、新名支持换行，最多显示三行，超出显示省略号，悬停可查看完整内容；预览错误直接显示在页面内。

## 未发布（2026-12-07）：前端包管理统一 pnpm

- 删掉 `package-lock.json`，入库 `pnpm-lock.yaml` + `pnpm-workspace.yaml`；`package.json` 补 `packageManager: pnpm@12.4.1`，`init`/`predev`/`prebuild`/`test:all` 里的 `npm run` 一并改掉。
- CI（`.github/workflows/build.yml`）换 `pnpm/action-setup` + `cache: pnpm` + `pnpm install --frozen-lockfile`，三端打包命令改成 `pnpm run build`。
- 迁移时踩到的真问题：`dompurify` 钉的 3.5.1 写在**顶层 npm `overrides`**，pnpm 根本不读这个字段，装出来 monaco 依赖的仍是 3.4.17。已迁到 `pnpm.overrides`；此前"补丁生效"是因为 `node_modules` 里留着 npm 时代的 3.5.1 残留副本，干净安装下会静默退回旧版。
- pnpm 12 默认拦依赖的构建脚本，`core-js` 的 `postinstall` 只是打印横幅，在 `pnpm-workspace.yaml` 里显式 `allowBuilds: core-js: false` 放行清单留痕。
- Playwright 的 `webServer.command`、`pyapp/main.py` 的报错提示、`scripts/prepare-vditor.mjs` 的提示、README / AGENTS / `_todo` 里的命令同步成 pnpm。

## 2.0.0（2026-12-06）

2022 年的依赖全线过期，Python 3.13 / Node 22 下直接跑不起来，这次做了整体升级并补回丢失的打包链。

### 前端

| 依赖 | 旧 | 新 |
| --- | --- | --- |
| vite | 2.8 | 8.4.1（rolldown） |
| @vitejs/plugin-vue | 2.2 | 6.1.1 |
| vue | 3.2 | 3.5.47 |
| vue-router | 4 | 5.6.1 |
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
- vue-router 升到 5.6.1（pinia 是可选 peer，本项目不需要），43 个路由全部复测通过。
- 删掉 `main.js` 里遗留的 `console.log(routes)`：pywebview 的 debug 模式会把 console 参数
  序列化成 Python 对象，路由表里的 loader 函数会一路递归到 `RecursionError`。

### Python

| 依赖 | 旧 | 新 |
| --- | --- | --- |
| pywebview | 3.6.3 | 6.2.1 |
| pyinstaller | 4.10 | 6.22.3 |
| PyPDF2 | 2.2.0 | pypdf 7.2.0 |
| requests | 2.24 | 2.34.2 |
| beautifulsoup4 | 4.9.2 | 4.15.0 |
| Pillow | 9.1.1 | 13.0.0（handright 用 --no-deps 安装） |
| gne | 0.3.0 | 0.4.3 |
| tinydb | 4.7.0 | 4.9.0 |
| paramiko | 2.11(注释) | 5.1.0 |
| cup | 3.2.27 | 移除 |

- `cup` 依赖 netifaces，Python 3.13 没有轮子且需要本地编译，项目里也没有任何 import，直接去掉。
- `handright` 8.2.0 的元数据还写着 `pillow<11`（2021 年后停止发版），代码只用
  `Image / ImageFont / ImageDraw`，Pillow 13 下实测正常，所以拆成
  `requirements-handright.txt` 用 `--no-deps` 单独装，把 Pillow 拉到 13.0.0。
- 去掉写死的清华 pypi 镜像：本机环境走不通时会直接「找不到包」，改用 pip 自身配置的源。
- pywebview 6：文件对话框常量换成 `webview.FileDialog.OPEN/FOLDER`；`http_server` 保留；主程序改为 `sys._MEIPASS` 定位 `web/`，不再依赖启动时的工作目录。
- PDF 大纲改用 `pypdf.PdfReader().outline`，并按层级输出 `#`/`##`，原 `PdfFileReader` 在 PyPDF2 3.x 已删除。
- 修 `api.py` 的 `elete_table` 拼写错误（删表必崩）、`writeFile`/`readContent` 不关文件、`execPyFile` 用 `os.system('python ...')` 拼字符串（路径带空格就废、打包后还会找不到解释器），改成 `subprocess` + venv 解释器。
- 修 `get_table_last` 返回第一个元素（应返回最后一个）。
- 修 `extract_urls_utils` 对 `href=None` 直接 `in` 判断抛 TypeError、`("https" or "http")` 恒真；`extract_news_utils` 同理，并补 UA 与编码处理。
- JSON→CSV 改成 `csv` 模块 + `utf-8-sig`，原来行尾多一个逗号、字段含逗号就错列，还硬编码 gbk。
- 手写体输出文件名清洗非法字符，目录不存在会自动创建。
- 部署脚本去掉 `os.chdir`（污染全局 cwd），连接失败直接抛错而不是留个 `None` transport，`__del__` 不再二次抛异常。
- tinydb 数据文件从 cwd 挪到 `~/.pyflow/pyflow_data.json`，打包后不会往只读目录写。
- `api.window` 改成 `api._window`：pywebview 6 会把 js_api 的**公开**属性递归反射成 JS 函数，
  `window` 会一路反射进 WinForms / WebView2 的 COM 对象，导致启动日志刷屏
  `maximum recursion depth exceeded` 和 `0x80010105`/`0x8001010d` 异常；改成下划线私有后 stderr 全空。

### 打包链
- `pyapp/spec` 原来被 `.gitignore` 忽略，仓库里根本没有 spec，`npm run init` 里还调用了不存在的 `getSpec.py` —— 打包入口是彻底断的。
- 重新写 `windows.spec` / `windows-pre.spec` / `windows-folder.spec` / `windows-folder-pre.spec` 与 macOS 两个 spec，并入库；`init` 不再调用 `getSpec.py`。
- pyinstaller 6 下 `.spec` 传参不能再带 `--windowed`，脚本里的 `-w` 去掉，窗口/控制台由 spec 的 `console` 控制。
- 输出统一到 `build/`（`--distpath build --workpath build/.tmp`），不再和前端 `dist` 打架。
- 新增 `scripts/init-python.mjs` 替代写死的 `python -m venv`：按 `PYFLOW_PYTHON` → `py -3.14` →
  `python3.14` → `py -3.13` → `python` 挑第一个 ≥3.11 的解释器（有 uv 时优先），顺手完成两步依赖安装。
- 开发模式开关从 `python -X dev` 改成 `main.py --dev`：`-X dev` 会打开 faulthandler，把 WinForms 里
  被正常吞掉的 COM first-chance 异常（`0x8001010d`）刷满 stderr；devtools 改由 `PYFLOW_DEBUG=1` 单独控制。

### 版本口径

2026-12-06 核对，**所有依赖都是当前最新稳定版**（`npm view <pkg> version` / `pip index versions <pkg>` 逐个比对）：

- 前端 12 个包全部对齐 latest：vite 8.4.1、@vitejs/plugin-vue 6.1.1、vue 3.5.47、vue-router 5.6.1、
  arco 2.59.0、monaco 0.58.0、vditor 4.0.1、nanoid 6.0.2、ali-oss 6.23.0、moment 2.31.0、shx 0.4.0、run-script-os 1.1.6
- Python 侧全部对齐 latest：pywebview 6.2.1、pyinstaller 6.22.3、pypdf 7.2.0、paramiko 5.1.0、
  Pillow 13.0.0、beautifulsoup4 4.15.0、requests 2.34.2、tinydb 4.9.0、gne 0.4.3、tinyaes 1.1.2、handright 8.2.0（最新版就是 8.2.0）
- Python 解释器跟着升到 **3.14.7**（`uv python install 3.14`），pyapp 里没有需要兜底的弃用语法：
  `import api` 在 `-W error::DeprecationWarning` 下干净通过，PDF 大纲 / JSON→CSV / 手写体三个工具函数
  在 3.14 + Pillow 13 下都跑通了；pywebview 6.2.1（pythonnet 3.2.1 有 cp314 轮子）、pyinstaller 6.22.3
  也都支持，所以这一轮没有引入任何兼容垫片库，真正卡住的只有 handright 那条过期 `pillow<11`，用 `--no-deps` 绕过。

### 版本锁定与安全（2026-12-06 追加）

- 前端依赖从 `^x.y.z` 改成**精确版本**：版本号就是上面那份"最新稳定版"清单，升级时手工改字面量再重装验证，不再让 `npm install` 自动漂移；Python 侧本来就是 `==`。
- `npm audit`（国内镜像不实现该接口，需 `--registry=https://registry.npmjs.org`）报出 monaco 0.58.0 依赖的
  **DOMPurify 3.4.17** 有两条公告（GHSA-qm7q-q8h9-jg8q 等，`SAFE_FOR_TEMPLATES` 绕过，high）。
  audit 给的修法是降级 monaco 到 0.53.0（破坏性），不能接受。
- 实际根因是 monaco **vendor 了一份 DOMPurify 副本**（`esm/vs/base/browser/dompurify/dompurify.js`），
  只加 `overrides` 能让 audit 归零但打进包的还是旧副本。因此：
  - `overrides.dompurify = 3.5.1` 让依赖树用安全版；
  - 新增 `scripts/patch-dompurify.mjs` 挂在 `postinstall`，把 monaco 那份 vendored 副本整文件替换为
    `node_modules/dompurify/dist/purify.es.mjs`（两者导出形态一致，已校验 `export { purify_default as default }`）。
- 复验：`npm audit` 0 vulnerabilities；产物里 `3.4.17` 已消失、`3.5.1` 出现在 monaco 的 chunk 中；
  JSON 编辑器页面在无头 Edge 里正常渲染，`npm run build` 出 40.7MB exe 并启动通过。

### 图片拖拽上传演示（2026-12-06 追加）

- 结论修正：**pywebview 5.0 起原生支持拖拽取真实路径**，实现在 `webview/util.py` 的 `pywebviewEventHandler`
  与 `platforms/edgechromium.py`：WebView2 拖入文件时通过 `postMessageWithAdditionalObjects('FilesDropped')`
  把 `CoreWebView2File` 交给 Python 存进 `_dnd_state['paths']`，再按文件名回填到
  `event['dataTransfer']['files'][n]['pywebviewFullPath']`。**只有注册过 drop DOM 监听**（`num_listeners > 0`）
  后端才会收集路径，前端 JS 里直接读 `dataTransfer.files` 仍然只有 blob。
- 新增 `pyapp/main.py::bind_native_drop`：`webview.start` 后等 `loaded`，把 `document` 的 `dragover`/`drop`
  绑成 `DOMEventHandler(prevent_default=True)`，drop 时把 `{name, path}` 用 `evaluate_js` 回调给前端
  `window.__pyflowNativeDrop`；绑定成功置 `api._native_drop = True`（下划线属性，不会被 js_api 反射）。
- 新增页面 `src/pages/ImageDrop.vue`（菜单 [1-5] 设计素材 → 图片拖拽上传）：
  - 保存目录必须**先选**才能用，未选时拖拽区禁用（禁止高亮、drop 直接拒绝、按钮 disabled）；
    目录用 `FileDialog.FOLDER` 选，记在 tinydb 的 `ImageDrop` 表，下次自动恢复；默认位置 `~/Pictures/pyflow-uploads`。
  - 原生路径模式直接用真实路径 `shutil` 复制；不支持原生的环境（浏览器调试/其它后端）退回 `dataTransfer.files`
    → base64 → Python 落盘。
  - 落盘做 Pillow 验真、非法字符清洗、重名加 `-1/-2`、50MB 上限，并返回 96px JPEG 缩略图 data URL
    （页面里不能直接 `<img src="file://...">`）。
- 踩坑：前端在 `onMounted` 里直接调 `window.pywebview.api` 会拿到 undefined —— api 是页面加载后注入的，
  必须等 `pywebviewready` 或轮询；`supportsNativeDrop` 第一版误用类属性判断，永远返回 False，已改为实例属性。
- 验证：前端契约用 puppeteer 跑了禁用态/原生回调/未选目录守卫三组，全绿；生产模式启动打印
  `[drop] 原生拖拽已绑定`、stderr 为空；exe 重新构建并启动验收通过。
  **限制**：真实 Explorer 拖拽无法自动化（合成 `File` 会被 WebView2 的
  `postMessageWithAdditionalObjects` 拒绝），这一环需要人工拖一次确认。
- 人工测试反馈修正：拖入 mp4 时页面四条全红，报的是 Pillow 原始异常
  `cannot identify image file <_io.BytesIO object at 0x...>`。改为**先按扩展名挡一道**
  （只收 png/jpg/jpeg/gif/webp/bmp，统一提示"不是图片文件"），Pillow 的
  `UnidentifiedImageError` / `OSError` 转成中文短句，文件夹提示"这是一个文件夹，请拖具体图片文件"；
  前端在全部失败时不再报"已保存 0 张"，直接弹出第一条失败原因。
- "目录里已有"列表改造：`list_images` 顺带生成缩略图（前 20 张、单张 ≤50MB，读失败跳过），
  列表不再是一排 `IMG` 占位；卡片右上角显示当前目录，避免"存到哪、看的是哪"对不上。
  上传成功后先刷新列表再写 tinydb——原顺序下 `upsertTable` 一旦抛错，`refreshExisting` 会被跳过，
  界面就停在空列表；两处 `rememberDir` 都改成失败只 warn。

### 测试框架（2026-12-06 追加）

- 前端补齐测试栈（精确版本）：`vitest 5.1.2` + `@vitest/coverage-v8`、`@testing-library/vue 8.1.0`、
  `@testing-library/jest-dom 8.0.0`、`@testing-library/user-event 14.6.14`、`@vue/test-utils 2.6.0`、
  `jsdom 31.0.1`、`@playwright/test 1.65.2`。
- `vitest.config.js` 复用 `vite.config.js`，`tests/setup.js` 补 jsdom 缺的 `matchMedia` /
  `ResizeObserver` / `IntersectionObserver`；用例在 `tests/unit`（菜单表、路由生成、App 外壳、SideItem）。
- 把 `main.js` 里的路由生成抽成 `src/router.js::buildRoutes` 以便脱开 vite 单测；顺手修根路由 name 为空串
  （`/index` 切完是 `/`，`replace('/','')` 得到 `''`），现在固定为 `index`。
- `playwright.config.js` 用 `localhost:3000` 而不是 `127.0.0.1`：vite 8 的 dev server 监听 `::1`，
  写 IPv4 会一直等到 webServer 超时。`tests/e2e` 覆盖首页、菜单跳转、系统信息页、暗色模式、404。
- Python 侧新增 `pyapp/requirements-dev.txt`（pytest 9.2.0 / pytest-cov 7.1.0 / pytest-mock 3.17.0）、
  根目录 `pytest.ini`（`testpaths = tests/python`），`tests/python` 覆盖 JSON→CSV、URL 提取、
  PDF 大纲、手写体文件名清洗、tinydb CRUD。
- 顺带修 `pdf_outline_utils._walk` 对普通字符串取 `getattr(item, 'title')` 拿到 `str.title` 方法的坑，
  现在只接受 `isinstance(title, str)` 的书签名。
- 验证：`vitest run` 14 passed、`pytest` 24 passed、`playwright test` 5 passed；`test:cov` 覆盖率报告正常产出。

### 验证

- `npm run dev` + `npm run start`：窗口正常打开，pywebview 注入成功，stderr 无输出。
- `npm run init:windows` 从零建 venv 干净装完（Pillow 13 + handright --no-deps），`pip check` 仅剩 handright 的过期元数据提示。
- puppeteer + 本机 Edge 逐页跑 43 个路由：除 `MdCoolma`（外链 iframe，headless 不加载外网站点）外无报错。
- `npm run build` 出单文件 exe，启动后内置 http server 正常返回 `index.html`、`assets/*.js`、`vditor/dist/*`。
- `npm run build:folder` 出文件夹版，`_internal/web/index.html` 就位。
- PDF 大纲 / JSON→CSV / 手写体三个工具函数单独跑过（含字段带逗号的转义、Pillow 13 下的 handwrite）。
