# 方案：Panel 数据看板做桌面壳（后台线程起本地服务）

问题：能不能在后台线程起一个本地服务（FastAPI 起），用 `webview.create_window` 承载，把 Panel 的数据看板 / 交互组件变成桌面壳？

**能，而且 Panel 官方就是这条路**（`How-to → Convert to Desktop → Create Desktop Apps with pywebview`），但官方示例只够跑 demo，直接搬进 pyflow 会踩端口竞态、启动白屏、无控制台构建日志断三个坑。本文分"实测事实 / 两种承载形态 / 代码骨架 / 打包 / 选型判据"。

实测环境：2026-12-07，Python 3.12.11（容器），panel 1.11.2 / bokeh 3.10.2 / fastapi 0.165.2 / uvicorn 0.55.0 / websockets 17.4。**没有**在 Windows GUI 上跑窗口，涉及窗口的部分按 pywebview 6.2.1 的源码与 API 推断，已标注。

## 一、实测结论

| 项目 | 结果 |
| --- | --- |
| FastAPI 挂 Panel（`add_applications`） | 页面 200，7876 字节；bokeh 静态资源 200（bokeh.min.js 1.4MB） |
| 自有接口同端口共存 | `/api/ping` 200，与 Panel 互不影响 |
| `/liveness` | 200 |
| websocket 会话 | 用页面里的 token 建连成功，首帧 `{"msgid": ...`，能持续收帧 |
| 后台线程起 uvicorn | 可以；uvicorn 的 `capture_signals` 在非主线程直接返回（源码注释：信号只能主线程收），所以退出只能靠 `server.should_exit` |
| 端口 | `port=0` 由内核分配，从 `server.servers[0].sockets[0].getsockname()` 反查成功，无需先探测空闲端口 |
| 冷启动 | 进程起来到首个 200 约 **1.04s**（import panel 898ms）；容器里，Windows 上预计 1.5–3s |
| 退出 | `should_exit=True` 后 155ms 干净收尾 |
| 内存 | 空载 RSS 108MB |
| 体积 | venv 251MB；panel 73MB（其中 `panel/dist` 62MB）、bokeh 33MB（`bokeh/server/static` 25MB）、numpy 33MB |
| Python 3.14 | 依赖可解析（panel / bokeh 都要求 `>=3.12`），pyflow 现有解释器满足 |

## 二、官方那条路与它的三个坑

官方示例的核心是：先 `socket.bind(('', 0))` 探一个空闲端口 → `threading.Thread(target=lambda: pn.serve(fn, port=port, show=False, autoreload=False), daemon=True)` → `webview.create_window(url=f'http://localhost:{port}')` → `webview.start()`。

照搬的问题：

1. **端口竞态**：探完端口到真正 bind 之间，别的进程可能占掉。改用 uvicorn `port=0`，启动后反查真实端口（本文已验证），彻底没有窗口期。
2. **启动白屏**：`webview.start()` 立刻打开窗口时服务还没 ready，WebView2 会先显示 `ERR_CONNECTION_REFUSED`。要以 `server.started` 为信号，先给窗口一个本地占位页，ready 后再 `load_url`。
3. **没有退出清理**：窗口关了，daemon 线程被进程带走；但反过来"应用退出时服务仍在跑"会让 `~/.pyflow` 目录锁、日志句柄残留。要在窗口 `closed` 事件里 `should_exit=True` + `join(timeout)`。

另外官方没说、但 pyflow 必须处理的一条：`windows.spec` 是 `console=False`。无控制台构建里 `sys.stderr` 为 `None`，uvicorn 默认 logging 配置写 `ext://sys.stderr` 会报 `--- Logging error ---`，甚至把启动异常吞掉。要 `uvicorn.Config(..., log_config=None)` 并自己挂 `RotatingFileHandler` 到 `~/.pyflow/logs/panel.log`。

## 三、两种承载形态（这是要拍板的地方）

### A. 独立原生窗口（推荐先做）

`create_window('数据看板', f'http://127.0.0.1:{port}/app')`，和 [ds.md](ds.md) 的 DeepSeek 窗口同一套生命周期。

- 同源，Panel 的 websocket 默认放行，零配置。
- 缺点：不是"页签"，是另一个窗口（和 DeepSeek 页签方案一致，用户已经接受这种形态）。

### B. 真页签：iframe 嵌进 Vue 内容区

实测 Panel 页面**没有** `X-Frame-Options`，也没有 CSP（响应头只有 `server/content-type/cache-control`），所以浏览器层面允许嵌套。**但 websocket 会被拒**：

| 场景 | 结果 |
| --- | --- |
| 页面与 ws 同源（`127.0.0.1:<panel端口>`） | 连接成功 |
| iframe 的壳源 `http://localhost:42001` 去连 ws | **403**，页面能渲染但面板永远空白 |
| `websocket_origin=["localhost:42001"]`（host:port，**不带 scheme**） | 成功 |
| `websocket_origin=["http://localhost:42001"]`（带 scheme） | 仍然 403 |
| `BOKEH_ALLOW_WS_ORIGIN=localhost:42001` | 成功 |

结论：iframe 方案可行，但必须把壳的 `host:port` 加进 Panel 的 `websocket_origin`，且格式是 `localhost:42001` 这种**裸 host:port**。而 pyflow 现在 `http_server=True` 没固定端口，壳端口是运行期才知道的 → 必须在 webview 起来后读 `window.get_current_url()` 的 netloc，再建 Panel 应用（或干脆给 `webview.start(http_port=...)` 固定一个）。这层时序耦合是 iframe 方案的主要成本。

### C. 不要用 `pn.serve(threaded=True, port=0)`

实测返回 `StoppableThread`，`port` 属性在随机端口下取不到（拿到 `None`），起服务还白等 4 秒。要可控端口就用 uvicorn 那套。

## 四、代码骨架

```python
# pyapp/panel_srv.py
import threading, time, uvicorn
from fastapi import FastAPI
from panel.io.fastapi import add_applications

_state = {"server": None, "thread": None, "port": None, "url": None}

def build(applications, title, shell_origin=None):
    api = FastAPI()                       # 自己的 /api/* 也能挂这里
    kwargs = {"title": title, "liveness": True}
    if shell_origin:                      # 只有 iframe 形态才需要
        kwargs["websocket_origin"] = [shell_origin]   # "localhost:42001"
    add_applications(applications, app=api, **kwargs)
    return api

def start(api, host="127.0.0.1"):
    if _state["server"]:
        return _state["url"]
    cfg = uvicorn.Config(api, host=host, port=0, log_level="warning", log_config=None)
    srv = uvicorn.Server(cfg)
    th = threading.Thread(target=srv.run, name="panel-srv", daemon=True)
    th.start()
    while not srv.started:
        if not th.is_alive():
            raise RuntimeError("Panel 服务启动失败，见 ~/.pyflow/logs/panel.log")
        time.sleep(0.02)
    port = srv.servers[0].sockets[0].getsockname()[1]
    _state.update(server=srv, thread=th, port=port, url=f"http://{host}:{port}")
    return _state["url"]

def stop(timeout=5):
    srv, th = _state.get("server"), _state.get("thread")
    if srv:
        srv.should_exit = True
    if th and th.is_alive():
        th.join(timeout)
```

窗口侧（在 `js_api` 线程里调用，非主线程才会立即建窗，见 [ds.md](ds.md)）：

```python
w = webview.create_window("数据看板", html=SPLASH, width=1100, height=780, text_select=True)
url = start(api)                    # 1s 左右
w.load_url(url + "/app")            # ready 之后再跳
w.events.closed += lambda: stop()   # 关窗即收尾
```

要点：

- `add_application` 是**装饰器**，传字典要用 `add_applications({"/app": fn}, ...)`。我第一次按名字直觉调用 `add_application(...)`，页面直接 404——这个坑值得写进注释。
- Panel ≥1.10 的 FastAPI 集成是 ASGI middleware，接管它自己的路径，剩下的交给 FastAPI，所以 `/api/*` 和 Panel 可以同端口共存，不用第二个端口。
- `panel[fastapi]` 从 1.10 起不再拉 `bokeh-fastapi`，装这一个 extra 就有 uvicorn/websockets。
- 面板里的 `pn.widgets.FileInput` 走 HTTP 上传，拿到的是字节流不是真实路径；要"拖入即拿绝对路径"仍得靠 pywebview 的 `DOMEventHandler`，而那只在**自有页面**里可靠。这条能力不要指望在 Panel 里复刻。

## 五、打包

- 数据文件：`--collect-data panel --collect-data bokeh`（或 spec 里 `collect_data_files`）。光 `panel` 就有 62MB 静态资源，靠 hidden-import 解决不了。
- hidden imports：官方指南写的是 `--hidden-import=panel --hidden-import=bokeh`；实际还要看 `build/<name>/warn-<name>.txt` 补 `panel.io.fastapi`、`uvicorn.*`。
- 体积：现有 spec 产物 + 100MB 量级。**用 folder 版**（`windows-folder.spec`），onefile 每次启动要解压 60MB 资源，冷启动会从 1s 涨到数秒。
- `console=False` 下按第二节处理 uvicorn 日志，否则打包后"没反应也没日志"。
- 不建议为了省体积去 exclude `numpy`：Panel 的 `pn.pane` 数值组件与 DataFrame 面板会用到。

## 六、值不值得：和替代方案对比

| 方案 | 起服务方式 | 挂进 FastAPI | 适合 pyflow 的点 | 主要代价 |
| --- | --- | --- | --- | --- |
| **Panel** | uvicorn 线程 / `pn.serve` | 官方 `add_applications`（ASGI） | HoloViz 生态（hvPlot/DataShader/Bokeh），Python 端数据处理强 | +100MB 体积、~1s 冷启动、108MB 常驻 |
| NiceGUI | 自带 uvicorn | 本身就是 FastAPI | **自带 pywebview native 模式**，自动挑端口、窗口事件、真实拖拽路径 | UI 栈换成 Quasar，等于另起一个前端 |
| Gradio | 自带 | `mount_gradio_app` 官方支持 | ML demo 快 | 页面是 Gradio 自己的，做仪表盘偏弱 |
| Streamlit | 独立 server | 没有官方挂载 | 写起来最快 | 只能子进程 + iframe；重跑模型和桌面壳不搭 |
| Dash | Flask/WSGI | 需适配层 | 图表生态成熟 | 多一套 WSGI 栈 |
| Reflex | 后端 + Next 前端两个进程 | 自带 | 全栈 Python | 进程与打包复杂度最高（见 [rf.md](rf.md)） |

**判据**：只有当这个页签真的要跑 HoloViz 那套（hvPlot 联动、DataShader 百万点、Bokeh 交互工具）时，Panel 的 100MB 才值；如果只是"几个 ECharts 图 + 筛选器"，继续用现有 Vue + ECharts，没必要为它引一个 Python 数据栈。

## 七、分批落地

| 批次 | 内容 | 验收 |
| --- | --- | --- |
| 1 | 独立窗口 + uvicorn 线程 + 一个 demo 看板（`pn.widgets` + `pn.indicators`） | 点菜单出窗口，1.5s 内出内容；关窗后进程内无残留线程；再点能重开 |
| 2 | 白屏治理：占位页 + ready 后 `load_url`，失败回落到错误页 | 断网/端口异常时给中文提示而不是 ERR 页 |
| 3 | 打包：`windows-folder.spec` 加 `collect_data_files`，日志落 `~/.pyflow/logs/panel.log` | 双击 exe 出窗口；日志文件有启动记录；冷启动 < 5s |
| 4 | （可选）真页签 iframe + `websocket_origin=壳 host:port` | 切换菜单回来面板不重连、不空白 |
| 5 | （可选）Panel 里的"调用本地能力"按钮 → 走 FastAPI 的 `/api/*`，不碰 js_api | 页面无 js_api 也能保存文件 |

## 八、别做的事

- 别把 `0.0.0.0` 绑上去：本地服务只绑 `127.0.0.1`，否则同网段任何人都能打开你的看板。
- 别在 Panel 页面里挂 pywebview 的 `js_api`（面板是自有服务，同源能挂，但等于把 `api.py` 的全部方法开放给页面脚本，收益不值）。
- 别用 `--reload`/`autoreload`：Windows 上 uvicorn reload 依赖主线程信号与 watchfiles，桌面壳里只会添乱。
- 别在 `webview.start()` 之后再从主线程 `create_window`：会阻塞；一律从 api 线程建窗。
