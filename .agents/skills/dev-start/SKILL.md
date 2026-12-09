---
name: dev-start
description: 在 Windows/macOS 上启动 pyflow 的开发环境（vite 3000 + pywebview 窗口），重建 pyenv 解释器，并排查启动失败、stderr 刷屏、页面空白和热更新异常。
---

# pyflow 开发环境启动

前端是 vite 起的 SPA（固定 3000 端口），桌面窗口是 pywebview 套 EdgeChromium 指向它。**两个进程，两个终端**；只有 `npm run start` 没有 dev server 会白屏，只有 `npm run dev` 则没有窗口。

## 首次准备

```powershell
npm run init     # npm install + node scripts/init-python.mjs
```

`init-python.mjs` 负责挑解释器并建 `pyenv/`，顺序是 `PYFLOW_PYTHON` → `uv python find 3.14` → `py -3.14` → `python3.14` → `py -3.13` → `python`/`python3`，取第一个 ≥ 3.11 的。依赖分两步装：`pyapp/requirements.txt`，再用 `--no-deps` 装 `pyapp/requirements-handright.txt`。

- 想换解释器：`$env:PYFLOW_PYTHON = 'C:\path\to\python.exe'; npm run init`。
- 解释器前置：Node `^20.19.0 || >=22.12.0`（vite 8 的 engines），Python ≥ 3.11。
- `pyenv` 若指向 uv 管理的 3.14（`%APPDATA%\uv\python\...`），**执行 `uv python uninstall 3.14` 会让 pyenv 直接失效**，重跑 `npm run init` 即可恢复，不要去修 venv 里的 `pyvenv.cfg`。

## 启动

终端 A：

```powershell
npm run dev          # predev 自动跑 prepare:vditor；vite 固定 3000，strictPort
```

终端 B：

```powershell
npm run start        # .\pyenv\Scripts\python .\pyapp\main.py --dev
```

- `--dev` 只表示"连 `http://localhost:3000/`"，不是调试开关。等价写法：`PYFLOW_DEV=1`。
- **不要用 `python -X dev` 当开发模式开关**：它会顺带打开 faulthandler，把 WinForms 里被正常吞掉的 COM first-chance 异常（`0x8001010d` / `RPC_E_CANTCALLOUT_ININPUTSYNCCALL`）全刷到 stderr，看起来像崩了。
- 需要 devtools：`$env:PYFLOW_DEBUG = '1'; npm run start`。pywebview 的 `debug=True` 会挂 devtools，WinForms 后端下本身就会产生上面那类 COM 异常，别和真故障混淆。
- 换前端端口时要同时设 `PYFLOW_DEV_URL`，否则窗口还去连 3000。

## 验收

同一轮启动内同时满足才算成功：

1. Vite 打印 `Local: http://localhost:3000/`，且 `Invoke-WebRequest http://localhost:3000/ -UseBasicParsing` 返回 200。
2. 出窗口，标题是 `config.py` 里的 `appName`，页面能正常渲染（不是纯白）。
3. **启动进程的 stderr 为空**。有输出就先按下面的表定位，不要带着报错继续改代码。

```powershell
Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue |
  Select-Object LocalAddress, LocalPort, OwningProcess
```

重启前只停掉核对过命令行的本次进程，**不要按名字全杀 python / node**（本机常有别的项目在跑）。

## 故障对照表

| 现象 | 处理 |
| --- | --- |
| `Port 3000 is already in use` | 查上面那条命令，停掉占用者；不要随手改端口，改端口要同步 `PYFLOW_DEV_URL` |
| 窗口白屏、dev server 正常 | 打开 devtools 看资源 404；多半是 vditor 资源没同步（`npm run prepare:vditor`）或 monaco worker 路径不对 |
| `[pywebview] Error while processing window.native.AccessibilityObject...` + `maximum recursion depth exceeded` | js_api 对象上有**公开属性**指向了 window 或别的 COM 对象。pywebview 会把 `js_api` 的公开属性递归反射成 JS 可调用函数。把属性改成下划线开头（`api._window`）；同理别把 window / WinForms 对象挂到 `API` 实例上 |
| `PYFLOW_DEBUG=1` 后递归报错 | 前端有 `console.log(<含函数的对象>)`（如路由表）。pywebview 会序列化 console 参数，函数/loader 一路递归。删掉该日志 |
| `未找到前端构建产物: ...\dist\index.html` | 非 `--dev` 模式下才找 `dist`。开发时忘了 `--dev`，或忘了先 `npm run build` |
| 页面空白但只有一个 iframe 页空 | `MdCoolma` 是外链 iframe，离线/无网时为空，属预期 |
| `ModuleNotFoundError: webview` | pyenv 里没装依赖，跑 `npm run init`；别用系统 python 直接跑 `main.py` |
| 页面里 `window.pywebview.api` 是 `undefined`、数据不加载 | 在 `onMounted` 里直接调了 api。它是在页面加载后注入的，要等 `pywebviewready` 或轮询，参考 `src/pages/62-ImageDrop.vue` 的 `waitApi` |
| 拖拽拿不到 `pywebviewFullPath` | 必须由 Python 侧 `bind_native_drop` 给 `document` 绑 `drop`（`_dnd_state['num_listeners'] > 0` 后端才会收集路径）；前端自己读 `dataTransfer.files` 只有 blob |
| 打包版里拖拽/接口正常、开发版不行 | 开发版连的是 vite server，页面刷新会丢掉 Python 绑定的 DOM 监听；重跑 `bind_native_drop` 或在生产模式复验 |
| `pip check` 报 handright 与 pillow 冲突 | 已知例外，`--no-deps` 装的，功能已验证；不要为消这条提示把 Pillow 降到 10.x |

## 页面级冒烟（不启动 pywebview）

后端接口全部拒绝自动化，但页面状态可以脱离 pywebview 验证：`scripts/page-smoke.mjs` 用 puppeteer-core 接本机 Edge，`evaluateOnNewDocument` 伪造 `window.pywebview.api`，覆盖「无 api 禁用态 / 原生回调 / 未选目录拒绝」三种情形并截图。

```powershell
npx vite preview --port 4173 &
cd <临时目录>; npm i puppeteer-core; node E:\pyflow\.agents\skills\dev-start\scripts\page-smoke.mjs
```

注意两点：伪 api 必须在页面脚本之前注入（`evaluateOnNewDocument`），布尔值要通过参数传给注入函数（闭包变量会被序列化丢掉）；合成的 `drop` 事件无法替代真实拖拽（WebView2 的 `postMessageWithAdditionalObjects` 会拒绝非真实 File），只能验证到 JS 契约这一层。

需要连**真实桥接**一起验时用 `scripts/vue-probe.py`：它把 `dist` 起在 4180，用 pywebview 开真窗口、挂真 `API`，读回 DOM 状态和 api 返回值。比 puppeteer 更接近打包态，适合查"接口能通但页面没渲染"这类问题。

```powershell
.\pyenv\Scripts\python .agents\skills\dev-start\scripts\vue-probe.py --route /#/ImageDrop
```

## 数据与副作用

- tinydb 数据在 `~/.pyflow/pyflow_data.json`，首次运行自动建目录。清数据去那里，不要在仓库里找 `pyflow_data.json`（`.gitignore` 忽略的是旧路径残留）。
- 开发态写文件和打包态写的是同一份用户目录数据，验证破坏性工具前先备份该文件。
