# 方案：reflex-desktop-app 的桥接方式值不值得抄

对象：[sandyowlet/reflex-desktop-app](https://github.com/sandyowlet/reflex-desktop-app)，`app/exec/run_pywebview.py` 共 112 行。

## 先纠正一处前提

这个仓库里**没有原生文件对话框的实现**。整个 `app/exec/` 只有三件事：起后端（granian）、起前端（granian + StaticFiles）、起 pywebview 窗口；`run_pywebview.py` 里没有任何 `create_file_dialog`，也没有 `webview.FileDialog`。

它所谓"桥接"是一个通用反射接口：

```python
def callWindowMethod(self, method, params=None):
    method_func = getattr(self.window, method)      # 任意方法名
    return method_func(**(params or {}))
```

外加 `getWindowAttribute` / `setWindowAttribute` 两个对称封装，返回统一 `{success, result, error}`。

## 对现有实现有参考意义的部分（3 条）

| 借鉴点 | 现状 | 建议 |
| --- | --- | --- |
| 统一返回结构 `{success, result, error}` | `api.py` 里混用：`openFiles` 返回列表或 `None`，`execPyFile` 返回 `bool`，出错直接抛 | 新加的方法（`saveFile`、`dsOpen` 等）统一成 `{ok, data, error}`；老方法不动，避免一次性改前端几十处 |
| 窗口属性 get/set 对称封装 | 每个窗口能力都要单独加方法 | 内部维护**白名单字典** `{'title': window.set_title, ...}`，页面传 key 而不是方法名；能力清单固定可审计 |
| `window.events.closed += stop_event.set` | 子窗口关闭后状态靠各处自己清 | 子窗口用 `closed` 事件统一回收 `_uid`、落盘尺寸、置灰按钮 |

## 明确不能抄的（1 条）

`getattr(self.window, method)` 无白名单：等于把 `evaluate_js`、`load_url`、`destroy` 全部交给页面。
配合"`js_api` 会注入到该窗口加载的任意页面"这一事实（pywebview 无 origin 校验），一旦窗口载入第三方站点，
对方脚本可以直接 `pywebview.api.callWindowMethod('evaluate_js', {script: '...'})` 拿到本机执行能力。

pyflow 现在的 `api.py` 显式方法 + `_window` 私有属性是更稳的模型，保持；要抄只抄"返回结构"和"白名单字典"。

## 其余部分的价值判断

- **进程编排**（`run_backend.py` / `run_frontend.py` + `cleanup_process` + `granian.exe` 打进包）：
  pyflow 是 `http_server=True` 的内置静态服务，没有后端进程，现在不需要。将来若要接 AI 代理
  （FastAPI 反代 + 本地端口），这套"子进程 + 退出清理 + 冻结态定位可执行文件"的写法可以直接拿来。
- **打包**（`build.spec` 的 `collect_data_files`、`binaries` 放 granian、`hidden_imports` 一长串 `reflex.components.*`）：
  那些 hidden imports 是 Reflex 自己的组件树，没有通用价值；pyflow 六份 spec 已覆盖。
- **配置**（`.env.prod` + `rxconfig.py`）：用环境变量传端口是好习惯，对应 [ds.md](ds.md) 里的
  `PYFLOW_HTTP_PORT`。

## 结论

对"文件对话框"零参考——pyflow 已有 OPEN/FOLDER 六七个封装，真正缺的是 `SAVE`（见 [pw.md](pw.md) 第 1 条，
来源是 pywebview 官方 `examples/save_file_dialog.py`）。对"窗口 API 桥接"只有结构性参考：
**抄返回结构与白名单封装，不抄反射调用**。整体优先级低于 pywebview 官方示例。
