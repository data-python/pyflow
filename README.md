# README

方向与分期：[PLAN.md](PLAN.md)（可复用工具底座的方案稿，尚未实施）

文档站：https://data-python.github.io/docs-pyflow/ （源码在 `docs-pyflow/`，构建产物发到 `data-python/docs-pyflow` 的 `gh-pages` 分支）

协作与开发约定（提交规范、依赖口径、技能索引）见 [AGENTS.md](AGENTS.md)。

![](public/images/main.png)

![](public/images/deploy.png)

![](public/images/oss.png)

---

# 技术选型 @stack

- pywebview + pyinstaller（Python 3.14.7 已验证，最低 3.11）
  - https://pywebview.flowrl.com/guide/
  - Windows 走 EdgeChromium（WebView2），CEF 兼容模式已移除

```
pywebview -- JavaScript的界面+Python的脚本, 同时薅两个生态的羊毛
```

- vue3 + vite + arco-design-vue
  - https://arco.design/vue/docs/start

```
arco -- 设计风格沉稳中又带着些许风骚
```

- tinydb
  - https://tinydb.readthedocs.io/en/latest/usage.html

```
tinydb -- 本地json数据的增删改查(但它不抗揍)

=== 数据文件位置
~/.pyflow/pyflow_data.json
```

# 本地启动 @run

```bash
pnpm run init       # pnpm install + 建 pyenv 虚拟环境 + 装 Python 依赖
pnpm run dev        # 启动前端（固定 3000 端口）
pnpm run start      # 另开一个终端启动桌面端，开发模式自动连 localhost:3000
```

`pnpm run init` 走的顺序：`pnpm install` → `node scripts/init-python.mjs`（建 pyenv + 装依赖）。

前端包管理只认 pnpm：锁文件是 `pnpm-lock.yaml`，版本钉在 `package.json` 的 `packageManager` 字段，CI 用
`pnpm install --frozen-lockfile`。不要再生成 `package-lock.json`。

`scripts/init-python.mjs` 会按 `PYFLOW_PYTHON` → `py -3.14` → `python3.14` → `py -3.13` → `python` 的顺序找
第一个 ≥ 3.11 的解释器，有 uv 时优先用它管好的 3.14。想指定解释器：

```bash
uv python install 3.14                     # 或者自己装一个 3.14
set PYFLOW_PYTHON=C:\path\to\python.exe    # macOS: export PYFLOW_PYTHON=...
pnpm run init
```

依赖分两步装：`pyapp/requirements.txt`，再按 `pyapp/requirements-handright.txt` 用 `--no-deps` 补装 handright
（它的元数据还钉着 `pillow<11`，正常装会把 Pillow 拖回 10.x）。个别包装不上时，直接
`.\pyenv\Scripts\pip install <包名>` 补装后再把它补进 `requirements.txt`。

开发模式靠 `--dev` 参数（不是 `-X dev`，那个会顺带打开 faulthandler，把 WinForms 里被吞掉的 COM 异常刷到 stderr）。
需要 devtools 时：`set PYFLOW_DEBUG=1` 再 `pnpm run start`。

# AI 助手 @ai

抽屉里的 DeepSeek 对话由本机 Python 后端代理，API key 在 `[1-1]应用设置` 页填写：

- key 经 AES-256-GCM 加密后写入 `~/.pyflow/settings.sqlite3`，没点“清除”前重启仍生效；
- 主密钥单独存放，Windows 用 DPAPI 绑定当前用户，macOS/Linux 为 `0600` 文件；
- 前端只拿到是否已配置、地址和模型，不回显 key，也不写 localStorage；
- 环境变量 `DEEPSEEK_API_KEY` / `PYFLOW_DEEPSEEK_KEY` 仍可作为兜底。

# 页面编号 @pages

功能页文件名统一带两位序号前缀，例如 `[3-1]` 对应 `31-BlindWatermark.vue`；同一功能下的多个页面共用同一序号，允许重复。完整对照表见 [src/pages/README.md](src/pages/README.md)。路由会自动剥掉前缀，URL 不变；新增页面要先登记编号再命名。

# SQL 能力 MCP @mcp

能力契约可以在不启动桌面的情况下通过 MCP 调用，供 AI 对话框、其他 agent 或脚本复用：

```bash
pyflow-mcp-20261210.exe              # 装好的包：MCP 专用 console 入口（主程序是 windowed，没有 stdout）
pyenv/bin/python pyapp/p30_mcp.py    # 源码树：同一个服务
```

服务是 Python 写的（`pyapp/p30_mcp.py`），执行、改名、密钥都直接 import 后台引擎，跟桌面端同一份代码，不在 MCP 侧另写一套。唯一例外是动态 SQL 解析：引擎在 `src/pages/sqlDynamic.js`，前端实时渲染绑着它，所以走 `mcp/bridge/sqlfill.mjs` 子进程复用同一份。

执行类工具两阶段确认：先返回本地确认页地址，用户在浏览器批准后带 `confirmId` 再调才真正执行。通道规则、客户端配置见 [mcp/README.md](mcp/README.md)。

# 测试 @test

```bash
pnpm run test            # Vitest 单测（菜单、路由生成、App 外壳、SideItem）
pnpm run test:watch      # 单测 watch 模式
pnpm run test:cov        # 单测 + 覆盖率，报告在 coverage/index.html
pnpm run test:e2e        # Playwright 端到端（自动拉起 dev server）
pnpm run test:e2e:install # 首次跑 e2e 前装 chromium
pnpm run test:py:deps    # 首次跑 pytest 前把开发依赖装进 pyenv
pnpm run test:py         # pytest（pyapp/utils）
pnpm run test:all        # 单测 + Python + 端到端
```

用例位置：

| 目录 | 框架 | 覆盖内容 |
| --- | --- | --- |
| `tests/unit` | Vitest + @testing-library/vue（jsdom） | 纯函数、组件渲染、交互 |
| `tests/e2e` | Playwright（chromium，对应 WebView2） | 首页加载、菜单跳转、暗色模式、404 |
| `tests/python` | pytest | `pyapp/utils` 下的工具函数 |

约定：

- `pyapp/test/` 里是历史上手工跑的小脚本，不是自动化用例，pytest 只收 `tests/python`。
- 端到端用例里的 `window.pywebview` 是浏览器里不存在的，统一在 `tests/e2e` 的 `beforeEach` 里打桩。
- dev server 只监听 `localhost`（在 Windows 上解析到 `::1`），Playwright 的 `baseURL` 因此写 `http://localhost:3000`，不要改成 `127.0.0.1`。
- 新增工具函数 / 组件时同步补对应用例；只跑单测可用 `pnpm exec vitest run tests/unit/menu.test.js` 缩小范围。

# 软件打包 @build

```bash
pnpm run build             # 单文件 exe -> build/pyflow-<版本>.exe
pnpm run build:folder      # 文件夹版 -> build/pyflow-<版本>/
pnpm run pre               # 预览版（带控制台，方便看报错）
pnpm run pre:folder        # 预览版文件夹版
```

打包脚本先 `vite build`，再由 pyinstaller 按 `pyapp/spec/*.spec` 把 `dist` 打进去（运行时映射为 `web/`）。

## 发版

发版前先把 `pyapp/config.py` 的 `appVersion` 改成当天日期 `YYYYMMDD`；同一天第二个及以后发版依次加 `-1`、`-2`，tag 与版本号一致。推 `v*` tag 触发 `.github/workflows/build.yml`，三端构建通过后，分发件发到单独仓库 https://github.com/data-python/pyflow-releases （本仓库自己不再发 Release；跨仓库发布靠 secret `RELEASE_TOKEN`，它需要有目标仓库写权限的 PAT）。

# 运行环境 @env

打包版需要机器装有 [EdgeWebView2Runtime](https://developer.microsoft.com/en-us/microsoft-edge/webview2/)（Win10/11 一般自带）。

Linux 打包版（Qt 后端）：

- 绑定用 **PySide6（LGPLv3）**，不用 PyQt5（GPLv3）——后者会把整包传染成 GPL，闭源分发不合规。
- 要求 **glibc ≥ 2.34**（Ubuntu 22.04+ / Debian 12+ / RHEL 9+）；PySide6 轮子是 manylinux_2_34，比 PyQt5 时代的 2.17 门槛高。
- 构建机需要 `libxcb-cursor0`（Qt6 的 xcb 插件硬依赖），装好后 PyInstaller 会自动收进 `_internal/`，用户机器不用另装；`pyapp/spec/linux.spec` 在缺失时直接报错退出。

CEF 兼容模式已移除：pywebview 4 起不再支持 CEF，cefpython3 也没有新版 Python 的轮子，`mainCEF.py`、`hook-cefpython3.py` 与相关脚本一并删除。

---

# 许可 @license

pyflow 以 **MIT** 许可发布（见根目录 `LICENSE`）：可以 fork、修改、再分发，保留版权与许可声明即可。

二进制产物内的第三方组件（Qt / PySide6 的 LGPL-3.0、paramiko 的 LGPL-2.1、PyInstaller bootloader 的 GPL 特例等）不受此限制。整个安装包按“MIT（pyflow 自身代码）+ 第三方许可（Qt / PySide6 等）”分发，不是单纯的 MIT。Fork 或分发产物前先读 [FORK.md](FORK.md)：第三方声明、许可证全文和 Qt 库替换要求都汇总在那里；完整明细见 `pyapp/licenses/THIRD-PARTY.md`。

---

# 参考 @ref

- https://github.com/pangao1990/vue-pywebview-pyinstaller
