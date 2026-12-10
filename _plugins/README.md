# _plugins

PyFlow 的插件源。一个目录一个插件，每个目录都是能独立部署的静态站。

**这里存的是源码，不是产物。** 构建后发到 GitHub Pages 的 `pyflow-plugins` 仓库，
壳从远程加载。壳本身不跟着插件更新，插件改一次 push 一次，用户下次打开就是新的。

## 目录

```
_plugins/
├── sdk/pyflow.js          # 插件侧 SDK，所有插件共用
├── serve.mjs              # 开发期静态服务（带 CORS，Wujie 跨域要用）
├── demo-json2csv/         # 第一个示例
│   ├── index.html
│   ├── main.js
│   └── manifest.json
└── <你的插件>/
```

## 写一个插件

最小形态就是三个文件，不需要构建工具。

**1. `manifest.json`**

```json
{
  "id": "my-tool",
  "name": "我的工具",
  "version": "0.1.0",
  "description": "一句话说清干什么",
  "url": "https://data-python.github.io/pyflow-plugins/my-tool/",
  "trust": "official",
  "capabilities": ["fs.pickFiles", "fs.writeFile"],
  "minShell": "20261210"
}
```

`capabilities` 是**声明式白名单**：没写进这里的，运行时调会被壳拒绝（`CAPABILITY_NOT_DECLARED`）。
别图省事把壳有的全列上，用户看得见这个清单。

**2. `index.html`** —— 普通页面，引 SDK 即可。

**3. `main.js`**

```js
import { invoke, on, status } from '../sdk/pyflow.js'

// 纯前端能算的，别问壳要能力 —— 少一次往返，也少一个失败点
const csv = toCsv(rows)

// 只有本机才有的（真实路径、系统对话框、Python 能力）才 invoke
const path = await invoke('fs.saveFile', { defaultName: 'data.csv' })
await invoke('fs.writeFile', { path, content: csv })
```

## 两条硬规矩

**一、插件不碰 Python。** 需要新能力就在壳里加一个，PR 到主仓，不要指望插件能 `exec`。
远程页面能跑任意代码，一旦开了这个口，能力白名单就没意义了。

**二、只传路径，不传文件内容。** 大块数据跨消息通道会卡窗口，而且白占内存。
插件要处理某个文件，就让壳给路径，插件自己读不了就让壳代读。

## 容器

`manifest.trust` 决定插件被谁装着：

| trust | 容器 | 隔离强度 |
| --- | --- | --- |
| `official` | Wujie（同域 iframe + shadow DOM） | 框架级，观感统一 |
| 其他/缺省 | 裸 iframe（跨域） | 浏览器级，样式各管各 |

自己维护的插件写 `official`。别人提上来的插件不要给这个值。

## 能调的能力

原语层（不碰业务）：

| 能力 | 参数 | 返回 |
| --- | --- | --- |
| `fs.pickDirectory` | — | 目录路径，取消为空 |
| `fs.pickDirectories` | — | 路径数组 |
| `fs.pickFiles` | — | 路径数组 |
| `fs.saveFile` | `defaultName`, `fileTypes` | 路径，取消为空 |
| `fs.writeFile` | `path`, `content` | 写入结果；content 上限 2MB |
| `fs.openPath` | `path` | — |
| `app.info` | — | 桌面能力探测 |
| `app.capabilities` | — | 契约清单 |

契约 action 层：`json2csv_convert`、`excelmerge_preview`、`excelmerge_merge`、`pdfoutline_read`。

## 开发

```bash
node _plugins/serve.mjs          # 插件站，5180
pnpm dev                         # 壳，3000
```

打开壳里的「插件」页，选插件即可。改插件代码刷新即可见，不用重启壳 —— 这正是
不走安装包的意义。
