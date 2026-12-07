# _todo 方案沉淀

本目录放"还没动手、但已经调研清楚"的方案，不是需求池。每个文件末尾都有可执行的第一批动作与验收方式。

| 文件 | 内容 | 结论 |
| --- | --- | --- |
| [ds.md](ds.md) | 仿 DeepSeek-Desktop，把 DeepSeek 做成应用里的一个页签 | iframe 走不通（站点 CSP 禁嵌套），只能"路由页入口 + 独立原生子窗口"，可做 |
| [pw.md](pw.md) | pywebview 官方 examples 搬运清单 | 66 个示例筛出 6 条 P0，最缺的是保存对话框、下载放行、多窗口 |
| [rf.md](rf.md) | reflex-desktop-app 的桥接方式对现有实现的参考价值 | 对"文件对话框"零参考（该仓库没有这段代码）；窗口桥有 3 点可抄，反射式调用不能抄 |
| [pn.md](pn.md) | Panel 看板：后台线程起 FastAPI+uvicorn，pywebview 承载 | 能跑通（ws 会话、端口反查、1s 冷启动均实测），代价是 +100MB 体积；页签 iframe 需配 `websocket_origin`，否则空白 |
| [qt.md](qt.md) | Linux 端 Qt 绑定从 PyQt5（GPLv3）换成 PySide6（LGPLv3） | 已落地并实测：+168MB（538→706MB）、glibc 门槛 2.17→2.34、需 libxcb-cursor0；剩 LGPL 合规物料与可选体积回收 |

调研时间 2026-12-07，环境：pywebview 6.2.1 + Python 3.14.10 + Windows/WebView2；Panel 部分在 Python 3.12.11 容器里实测（panel 1.11.2 / bokeh 3.10.2）。

## 三条已被否掉的路

1. **iframe 内嵌 chat.deepseek.com**：站点返回 `content-security-policy: frame-ancestors 'none'`（实测），浏览器层面直接拒载，不存在绕法。`MdCoolma.vue` 那种 iframe 只对允许嵌套的静态站有效。
2. **反射式窗口桥**（reflex 模板的 `getattr(self.window, method)`）：等于把 `evaluate_js` / `load_url` / `destroy` 全交给页面，而 `js_api` 会注入到窗口加载的**任意**页面（无 origin 校验）。主应用现在的显式方法 + 私有 `_window` 是对的，不要改回去。
3. **把主 `API` 挂到一个加载第三方站点的窗口**：同一个 `API` 里有 `readContent` / `writeFile` / `execCodeStr` / `execPyFile`，站点脚本能直接调。第三方窗口一律 `js_api=None`。
