# 写一个自己的插件

PyFlow 除了自带的功能页，还能加载**远程插件**。

插件是一个普通的网页，放在任意静态服务器上（GitHub Pages、公司内网、你自己的 OSS 都行）。壳启动时读一份清单，把插件当成页面打开。插件想读写文件、弹目录选择框，都走壳提供的能力桥——插件自己碰不到本机。

改插件只要重新 push 一次静态文件，用户重开就是新版本，**壳不用发版**。这是插件存在的全部理由。

## 为什么不是一个普通网页

因为两件事在浏览器里做不到：

1. **拿不到真实文件路径**。`<input type="file">` 给的是 `File` 对象，不是 `C:\Users\...\a.json`。而 PyFlow 一半的能力是按路径工作的。
2. **碰不到本机**。没有目录选择框、没有"用系统程序打开"、没有写盘。

所以插件不直连 Python，只向壳**要**这些动作。壳在前面挡一层白名单，插件声明过什么才能调什么。

## 目录长什么样

```
_plugins/
├── sdk/pyflow.js          # 插件侧唯一要引的文件
├── serve.mjs              # 本地开发用的静态服务
├── build.mjs              # 打包成可以传的静态站
├── publish.mjs            # 打包 + 推到 gh-pages
├── demo-json2csv/         # 完整示例：JSON 转 CSV
│   ├── manifest.json
│   ├── index.html
│   └── main.js
└── json-merge/            # 完整示例：多个 JSON 合并
```

一个插件一个目录，三个文件，不打包、不用构建工具。

## manifest.json

```json
{
  "id": "json-merge",
  "name": "JSON 合并",
  "version": "0.1.0",
  "description": "挑几个 JSON 文件拼成一个数组",
  "trust": "official",
  "capabilities": ["fs.pickFiles", "fs.readFile", "fs.saveFile", "fs.writeFile"],
  "minShell": "20261210"
}
```

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `id` | 是 | 目录名必须与它一致，壳用它拼地址 |
| `name` | 是 | 侧栏显示的名字 |
| `version` | 是 | 只在排查时用，壳不做版本比较 |
| `description` | 否 | 一句话说明 |
| `trust` | 是 | `official` 走 Wujie 容器（样式与主应用一致）；其他值走裸 iframe（跨域硬隔离） |
| `capabilities` | 是 | 要用的能力名。**没写在这里的能力，调了一定被拒** |
| `minShell` | 否 | 需要的最低壳版本，格式 `YYYYMMDD` |

`trust` 没有默认值。不写就按不可信处理，走裸 iframe。

两种容器的差别不只是观感：官方插件跑在同域，能拿到 `props` 里的能力桥；社区插件是 opaque origin，能力调用全程走 postMessage，并且**看不到主应用的 CSS 变量**（暗色模式要自己处理）。

## 能力表

目前对外开放的就这些。表里没有的一律拒绝——不是"暂不支持"，是壳里根本没有这条路。

### 文件

| 能力 | 参数 | 返回 |
| --- | --- | --- |
| `fs.pickDirectory` | — | 选中的目录路径，取消为 `null` |
| `fs.pickDirectories` | — | 路径数组 |
| `fs.pickFiles` | — | 路径数组 |
| `fs.saveFile` | `{ defaultName, fileTypes }` | 用户选的保存路径，取消为 `null` |
| `fs.readFile` | `{ path }` | 文本内容，超过 2MB 拒 |
| `fs.writeFile` | `{ path, content }` | 写盘结果，内容超过 2MB 拒 |
| `fs.openPath` | `{ path }` | 用系统程序打开 |

`fileTypes` 是 pywebview 的格式，例如 `['JSON (*.json)']`。

### 应用

| 能力 | 参数 | 返回 |
| --- | --- | --- |
| `app.info` | — | 桌面端能力信息 |
| `app.capabilities` | — | 完整能力契约 |

### 转换

| 能力 | 参数 | 返回 |
| --- | --- | --- |
| `json2csv_convert` | `{ path }` | 转换结果 |
| `pdfoutline_read` | `{ path }` | PDF 目录结构 |

## 调用

插件只需要引一个文件：

```js
import { invoke, status } from '../sdk/pyflow.js'
```

### `invoke(name, args)` → Promise

```js
const paths = await invoke('fs.pickFiles')
if (!paths?.length) return

const text = await invoke('fs.readFile', { path: paths[0] })
const data = JSON.parse(text)
```

被拒时 reject，`err.code` 是原因码：

| code | 含义 |
| --- | --- |
| `CAPABILITY_NOT_FOUND` | 壳里没有这个能力名 |
| `CAPABILITY_NOT_DECLARED` | 有这能力，但 manifest 没声明 |
| `NO_HOST` | 不在桌面包里（比如直接用浏览器打开插件页） |
| `HOST_ERROR` | 能力执行时本机报错，`err.message` 是原始信息 |

`CAPABILITY_NOT_DECLARED` 和 `HOST_ERROR` 要区别对待：前者是你自己漏声明，后者才是真的出错了。

### `on(event, handler)` / `emit(event, payload)`

给"壳通知插件"这类一对多广播用，不要拿它做请求-响应——那要自己造请求 id、配超时、处理重入，等于把 postMessage 的麻烦搬回来。要返回值就用 `invoke`。

```js
const off = on('theme-change', (theme) => {
  document.body.dataset.theme = theme
})
```

### `status()`

```js
const { container } = status()
// 'wujie' | 'iframe' | 'none'
```

`none` 说明这个页面没在壳里被打开，所有 `invoke` 都会 `NO_HOST`。插件开发时建议把这句话显示在界面上，省得排查半天。

## 最小插件

`index.html`：

```html
<!doctype html>
<html>
  <body>
    <button id="pick">选一个文件</button>
    <pre id="out"></pre>
    <script type="module" src="./main.js"></script>
  </body>
</html>
```

`main.js`：

```js
import { invoke } from '../sdk/pyflow.js'

const out = document.querySelector('#out')

document.querySelector('#pick').addEventListener('click', async () => {
  try {
    const paths = await invoke('fs.pickFiles')
    if (!paths?.length) return
    out.textContent = await invoke('fs.readFile', { path: paths[0] })
  } catch (err) {
    out.textContent = `失败（${err.code}）：${err.message}`
  }
})
```

配一个 `manifest.json`（`capabilities` 写 `["fs.pickFiles", "fs.readFile"]`），就能跑。

## 两条硬规矩

**一、插件不碰 Python。** 你不能在插件里 `import` 任何 Python 模块，也不能执行 Python 代码。要新的本机能力，去改壳的能力层——那是发版的事。

**二、只传路径，不传内容。** 超过 2MB 的数据不要塞进 `invoke` 的参数里。内容要跨一层消息通道，几十兆会把窗口卡死。大文件的正确做法是"插件给路径，让壳自己读"。

## 本地开发

```bash
node _plugins/serve.mjs 5180
node_modules/.bin/vite        # 另开一个，壳跑在 3000
```

插件服务会在 `/index.json` 动态生成清单（扫目录），壳在 dev 模式下默认读它。改完插件刷新页面就见效，不用重启。

## 发布

```bash
node _plugins/publish.mjs
```

这条命令会构建整个插件站、推到 `gh-pages` 分支。它是**强推**，每次覆盖上一次的产物。

推完别马上访问——Pages 首次构建要一到三分钟。构建期间反复访问会把 404 缓存到 CDN 里，之后得等缓存过期。等 `gh api repos/data-python/pyflow-plugins/pages --jq '.status'` 返回 `built` 再看。

## 托管在哪

插件站是独立仓库 `data-python/pyflow-plugins`，`gh-pages` 分支。仓库里不存源码，只有构建产物。

线上地址：

- 清单 https://data-python.github.io/pyflow-plugins/index.json
- 示例 https://data-python.github.io/pyflow-plugins/demo-json2csv/

想让自己的插件也在这儿，把目录放进 `_plugins/` 提 PR 就行。

## 还没准备好的部分

说清楚免得踩空：

- **裸 iframe 是浏览器硬隔离，代价是拿不到主应用的主题。** iframe 的 origin 是 `null`，父窗口的 document、localStorage、location 一律 SecurityError，连自己的 cookie 都写不了。好处是安全边界硬；坏处是它看不见壳的 CSS 变量，暗色模式下你得自己处理。`_plugins/raw-echo` 是这条路的工作样本。
- **SDK 收响应时没有校验来源。** 它只认 `__pyflow` 标记和请求 id，理论上别的窗口能伪造一个 result。实际很难触发（拿不到那个 iframe 的 window 引用），但这是个缺口。
- **没有版本协商。** 壳不比较 `version`，也不管插件要不要更新。清单里有什么就加载什么。
- **没有权限提示。** 插件声明了 `fs.writeFile` 就能写盘，用户看不到"这个插件要写文件"的确认框。
