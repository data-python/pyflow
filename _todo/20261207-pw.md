# 方案：pywebview 官方 examples 搬运清单

上游 [r0x0r/pywebview](https://github.com/r0x0r/pywebview) 的 `examples/` 共 66 个 `.py`（2026-12-07 取 master）。这里只挑和 pyflow 现有栈（Windows/WebView2、Vue3 前端、单一 `API` 类）能对上的，按"缺口 → 搬运 → 验收"列，不逐条平铺。

搬运前先跑一遍原示例：上游 master 与本地 6.2.1 有出入，例如 `examples/settings.py` 用的
`ALLOWED_ORIGINS` 在 6.2.1 的 `webview.settings` 里**不存在**（实测打印只有 `ALLOW_DOWNLOADS`、
`ALLOW_FILE_URLS`、`DRAG_REGION_*`、`DEFAULT_HTTP_PORT`、`OPEN_EXTERNAL_LINKS_IN_BROWSER`、
`OPEN_DEVTOOLS_IN_DEBUG`、`REMOTE_DEBUGGING_PORT`、`IGNORE_SSL_ERRORS`、`SHOW_DEFAULT_MENUS`、
`WEBVIEW2_RUNTIME_PATH`）。照抄示例不校对版本，会踩空。

## P0：现有功能真缺的

| # | 上游文件 | 缺口 | 落地方式 | 验收 |
| --- | --- | --- | --- | --- |
| 1 | `save_file_dialog.py` | 全仓只有 `OPEN` / `FOLDER`，**没有保存对话框**；PDF 大纲、CSV、截图只能回写固定目录 | `api.py` 加 `saveFile(defaultName, fileTypes)`，内部 `create_file_dialog(webview.FileDialog.SAVE, save_filename=..., directory=...)` | 保存对话框能改文件名、取消返回 `None` 不报错 |
| 2 | `downloads.py` | 站点/页面触发下载默认被吞（`ALLOW_DOWNLOADS` 默认 False） | `main.py` 启动前 `webview.settings['ALLOW_DOWNLOADS'] = True` | 子窗口里点导出能落盘；主窗口行为不变 |
| 3 | `multiple_windows.py` | 只有主窗口，任何"预览 / 日志 / 聊天"都得挤进当前页 | `pyapp/chat.py` 的子窗口模式（见 [ds.md](ds.md)），后续日志窗复用 | 关闭子窗口主窗口不退出；进程退出时子窗口一并关 |
| 4 | `cookies.py` | 无法查看/清空站点数据，"退出登录"只能靠用户手动 | `api.py` 加 `clearSiteData()`：`window.clear_cookies()` + 清 `~/.pyflow/webview` 下对应目录 | 清完重开需要重新登录 |
| 5 | `window_state.py` | 子窗口每次开在固定尺寸/位置 | 开窗读、关窗写 tinydb 表 `ds_win` | 拖动改尺寸后关闭重开还原 |
| 6 | `links.py` / `settings.py` | 外链行为没写进约定，全靠默认值 | 不改代码，补一条到 `AGENTS.md`：外链统一 `target=_blank`，`OPEN_EXTERNAL_LINKS_IN_BROWSER` 保持 True | 点站点内第三方链接弹系统浏览器 |

## P1：有明确场景再搬

| # | 上游文件 | 用在哪 | 注意 |
| --- | --- | --- | --- |
| 7 | `dom_events.py` | 全局快捷键、输入防抖（`DOMEventHandler(debounce=100)`） | 只绑本地页面；第三方站点 DOM 结构随时变，别依赖 |
| 8 | `drag_drop.py` | 现在的 `bind_native_drop` 只绑了 `dragover`/`drop`，补 `dragenter`/`dragstart` 做整窗高亮 | `prevent_default` 与 `stop_propagation` 顺序保持现状（AGENTS 里有说明） |
| 9 | `expose.py` | 运行期 `window.expose(fn)` 注册临时能力，做插件式工具时省一次改 `api.py` | 依旧是反射，必须自己维护白名单，不能裸暴露 |
| 10 | `async_api.py` | 去背、PDF 这类长任务改 `async def` + `asyncio.to_thread`，给前端一个"可取消"的口子 | pywebview 本来就把 js_api 调用放子线程，收益是并发与取消，不是"防卡界面" |
| 11 | `screens.py` | 多显示器时子窗口跟主窗口同屏打开 | `window.screens` 取当前屏再算 x/y |
| 12 | `loading_animation.py` | 站点首屏白屏（DeepSeek 冷启动约 1-2 秒）显示本地占位 | 用 `create_window(html=占位)` 再 `load_url`，别在主窗口做 |
| 13 | `on_top.py` / `fullscreen.py` / `hide_window.py` / `resize.py` | 子窗口的置顶、全屏、隐藏按钮 | `window.on_top = True` 可直接赋值，Windows 有效 |
| 14 | `custom_title_bar.py` / `frameless.py` / `drag_region.py` | 只有做自绘标题栏时才要 | 主窗口用 Arco 布局，优先级最低 |

## P2：只做参考

| 上游文件 | 为什么不搬 |
| --- | --- |
| `todos/`（main.py + assets/script.js） | 完整"页面 + js_api + 静态资源"骨架，pyflow 已是同构，看写法即可 |
| `http_server.py` / `localhost_ssl.py` / `multiple_servers.py` | 已用 `http_server=True` 内置服务；SSL 本地无场景 |
| `headers.py` / `user_agent.py` | 没有改 UA / 加头的需求 |
| `multiprocess.py` / `qt_test.py` / `py2app_setup.py` | 平台与后端相关（macOS / Qt），和 Windows+WebView2 不匹配 |
| `vibrancy.py` / `transparent.py` / `pystray_icon.py` | 视觉托盘类，和当前布局冲突 |
| `menu.py` / `localization.py` | 导航在 HTML 里做，原生菜单不用 |

## 建议的第一批（一个提交能闭环）

`saveFile` + `ALLOW_DOWNLOADS` + `clearSiteData`：三处都在 `api.py` / `main.py`，改动面小，
能立刻被现有页面用上（PDF 大纲另存、图片另存、嵌入站导出）。子窗口与注入跟着 [ds.md](ds.md) 走。
