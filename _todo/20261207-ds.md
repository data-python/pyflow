# 方案：把 DeepSeek 做成一个页签

参考 [notlousybook/DeepSeek-Desktop](https://github.com/notlousybook/DeepSeek-Desktop)（pywebview + 站点注入）。目标是在 pyflow 侧边导航里点一个页签就能聊 DeepSeek，其它什么都不用装。

## 先说结论

**页签只能是"入口页 + 独立原生子窗口"，不能真的嵌在内容区。** 两条硬限制：

1. `chat.deepseek.com` 返回 `content-security-policy: frame-ancestors 'none'`（2026-12-07 实测），iframe 被浏览器直接拒载。
2. pywebview 一个窗口只有一个 webview，没有原生 tab 控件；WebView2 也不支持 `<webview>` 标签。

所以"像页签"的体验靠：菜单项点开 → 主窗口里显示状态页 → 子窗口载入站点；关闭子窗口即回到应用。想更贴近同窗口 tab，只有"整窗跳转到站点再跳回来"这种丢壳做法，不做。

## 与参考实现的差异

| DeepSeek-Desktop 的做法 | pyflow 怎么处理 |
| --- | --- |
| 整个应用就是一个窗口，直接 `create_window('https://chat.deepseek.com', js_api=api)` | 只在子窗口载入站点，**不传 js_api**（见安全一节） |
| `private_mode=False, storage_path='./data'` | 改成 `~/.pyflow/webview`，跟随 tinydb 的数据目录约定 |
| 注入 500 条问候语、更新器、customtkinter 日志窗、截图 | 都不搬，依赖重且和 pyflow 定位无关；只留"隐藏推广位 + 跟随主题" |
| 选择器写死哈希类名（`._6c7e7df`、`.fbb737a4`） | 保留同样的选择器表，但全部走"取不到就跳过"，站点改版只掉装饰不掉功能 |
| `requirements.txt` 额外装 customtkinter / pyperclip / requests | pyflow 不加任何新依赖 |

## 具体改法

### 1. 菜单（`src/menu.js`）

现有分组是 0-x / 1-x 顺序，AI 放 1-x 之前，不塞进 `ImproveTools`：

```js
{
  name: "AI",
  title: "[1-1]AI",
  children: [
    { name: "DeepSeek", title: "DeepSeek 对话" }
  ]
}
```

路由由 `src/pages/*.vue` 自动生成，菜单项 `name` 必须和文件名对上（`DeepSeek.vue`）。

### 2. 页面（`src/pages/DeepSeek.vue`，约 80 行）

- 状态卡：窗口是否已打开、登录态是否持久化、当前注入开关。
- 两个按钮：「打开对话窗口」「置顶」。
- 一段说明：首次登录后长期保留；站外链接走系统浏览器；不嵌在内容区的原因（一行 CSP 就够）。
- `onMounted` 先用 `waitApi()`（照抄 `ImageDrop.vue` 的实现）等 `pywebviewready`，否则 `window.pywebview.api` 是 `undefined`。

### 3. Python 侧（新文件 `pyapp/chat.py`，约 90 行）

唯一的子窗口创建点，`main.py` 与 `api.py` 都从这里走。

```python
_uid = None          # 单例标记
def open_ds():       # 已存在就 restore + 前置，不存在才建
def focus_ds():
def close_ds():
```

- `webview.create_window('DeepSeek', 'https://chat.deepseek.com', width=1000, height=760,
  min_size=(720, 520), text_select=True, js_api=None, background_color='#ffffff')`。
- **在 `js_api` 线程里调用 `create_window` 会立即建窗**（pywebview 6.2.1 的 `create_window`
  对非主线程分支直接 `guilib.create_window`），所以页面按钮点下去就能出窗口，不需要另起线程。
- 单例靠 `webview.windows` 里比对 `uid`，拿不到就重建；`window.events.closed`
  里把 `_uid` 置空，避免关掉后按钮点不动。
- 尺寸/位置存 tinydb 表 `ds_win`，下次开窗恢复（P1）。

### 4. 接口（`pyapp/api.py` 加 4 个薄方法）

| 方法 | 返回 | 说明 |
| --- | --- | --- |
| `dsOpen()` | `{open: true, uid}` | 幂等，已开就聚焦 |
| `dsFocus()` | `bool` | restore + on_top 取反由页面传参 |
| `dsClose()` | `bool` | |
| `dsState()` | `{open, injected}` | 页面刷新后恢复按钮状态 |

这些方法只在**主窗口**（本地页面）上下文可用；DeepSeek 窗口没有 `js_api`，站点脚本调不到。

### 5. 登录态持久化（唯一有全局影响的改动）

`pyapp/main.py` 的 `webview.start(...)` 增加：

```python
webview.start(
    ...,
    private_mode=False,                                  # 默认 True，会丢 cookie
    storage_path=os.path.join(os.path.expanduser('~'), '.pyflow', 'webview'),
    http_port=int(os.environ.get('PYFLOW_HTTP_PORT', 42100)),
)
```

pywebview 6.2.1 行为（已核源码）：

- WebView2 下 `cache_dir = storage_path or %APPDATA%/pywebview`，作为
  `CoreWebView2CreationProperties.UserDataFolder`，即 `private_mode=False` 才持久。
- **`private_mode=False` 且没给 `http_port` 时会强制用 `DEFAULT_HTTP_PORT`（42001）**
  （`webview/__init__.py` 里 `if not _state['private_mode'] and not http_port` 那段），
  端口被占就起不来。所以显式传端口，并留环境变量兜底。
- 这是全局开关：主窗口也会变成非隐私模式。当前前端没有用 localStorage，影响面只有
  WebView2 的缓存目录；但**单独一条提交**，回滚时能一把退掉。

> 如果不想动全局：保持 `private_mode=True`，代价是每次启动都要重新登录。按"页签能日常用"的标准，不建议。

### 6. 注入脚本（`pyapp/inject/ds.js`，首版 100 行内）

`window.events.loaded` 触发时读文件 + `evaluate_js`，失败只打日志不影响开窗。

首版只做三件事：

1. 隐藏推广位/推荐卡（选择器集中成 `CONFIG.selectors`，取不到就 `return`）。
2. 字体、滚动条、代码块配色跟随主应用（暗色时给 body 加 class）。
3. `Ctrl+Shift+D` 折叠/展开侧栏。

明确不搬：问候语系统（要 `fetch` GitHub + localStorage 缓存）、自动更新、日志窗、截图热键。

风险写在代码注释里：站点类名是构建哈希，改版必失效；注入只在 `loaded` 后跑一次并打
`window.__pyflowDs` 标记防重复，**不能用 MutationObserver 常驻**（首屏会明显掉帧）。

## 分批落地

| 批次 | 内容 | 验收 |
| --- | --- | --- |
| 1 | `chat.py` + 4 个 api + 菜单 + 页面（不含注入、不改 start） | `npm run start` 点页签出窗口；关掉再点能重开；主窗口其它页不受影响 |
| 2 | `private_mode` / `storage_path` / `http_port` | 登录一次，重启客户端仍是登录态；42001/42100 被占时有清楚报错 |
| 3 | `ds.js` 注入 + 开关 | 注入失败时站点照常可用；控制台只有一条 warn |
| 4 | 尺寸记忆、置顶、多屏跟随 | 关窗重开尺寸一致；副屏打开不跑到主屏 |

打包不用改：无新依赖，六个 spec 不动；`~/.pyflow` 在用户目录，不进 `_MEIPASS`。

## 已知坑

- `confirm_close=True` 别加在子窗口上：关了聊天窗弹"确定退出应用吗"很怪。
- `window.open` / `target=_blank` 默认走系统浏览器（`OPEN_EXTERNAL_LINKS_IN_BROWSER=True`），
  不要为了"看起来内嵌"去关它，登录第三方授权会直接卡死。
- 站点从 `chat.deepseek.com` 跳到 `account.deepseek.com` 时 `loaded` 会再触发一次，
  注入要幂等；只按 URL 前缀判断，别按 title。
- 真要"贴合主窗口"的自绘 tab（子窗口跟随主窗口 moved/resized），Windows 下可行但跨平台失效、
  还有焦点抢占，放 P2，先不做。
