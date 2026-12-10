# 方案：PyFlow 作为可复用的工具底座

> 状态：方案稿，尚未实施。本文定的是方向与分期，不是已完成的实现。
> 落地时按「九、分期」推进，每一期做完再改这份文档的对应段落。

## 一、定位

**不是通用工具箱，是让别人快速造自己工具的地基。**

现有那 48 个功能页是**示例**，不是产品主体。它们的作用是证明「这套壳能干什么」，以及给人抄的时候有东西可抄。后续不会大量增加示例。

真正的价值在两件事上：

1. **前端是 Web 写的** —— 任何会 Vue / React 的人都能改，不用学 Qt、不用学原生控件。
2. **后端是 Python 写的** —— pandas、openpyxl、PyMuPDF、cryptography、paramiko 这些库直接用，Node 侧要么没有、要么得重写。

这两样单独的都不稀奇（pywebview、Ampere 都在做）。稀奇的是**配套的那套别人不愿意踩的坑**：三平台 PyInstaller spec、Qt 的 LGPL 合规与体积裁剪、Windows windowed 下没有 stdio、能力契约、MCP 通道、CI 三端冒烟。

所以对外的话术应该是：**「这是一个已经踩完坑的桌面应用骨架，你 fork 之后只写业务」**，而不是「一个有很多功能的工具箱」。

### 明确不做

- 不和 uTools 拼插件数量，不和 DevToys 拼通用工具覆盖，不和 Raycast 拼启动速度。
- 不做商业化：没有账号、没有付费、没有云同步、没有遥测。
- 不追求原生性能。Web 渲染在十万行表格、大文件预览上一定慢于原生，这是选型的固有代价，认。

## 二、形态：薄壳 + 插件 + 通用能力

三层，边界要硬：

```
┌─────────────────────────────────────────────┐
│ 壳（本地，随安装包发版）                      │
│  窗口 / 菜单 / 搜索 / 收藏 / 插件加载器        │
│  权限校验 / 能力路由                          │
└───────────────┬─────────────────────────────┘
                │ window.pyflow.invoke(cap, args)
┌───────────────┴─────────────────────────────┐
│ 能力层（本地 Python，随壳发版）               │
│  capabilities.py 契约 + pyapp/p<NN>_*.py     │
│  文件 / SQL / 脚本 / 图像 / 转换 …            │
└───────────────┬─────────────────────────────┘
                │ postMessage：manifest.capabilities 声明
┌───────────────┴─────────────────────────────┐
│ 插件（远程，GitHub Pages 独立部署）           │
│  iframe 载入，一个目录一个站                   │
│  拿不到本机对象，只能求壳代劳                   │
└─────────────────────────────────────────────┘
```

**关键约束：插件永远不直接调用 Python。** 它跨域跑在 iframe 里，手上只有一个 `postMessage`。壳收到请求先查三件事：能力在不在契约里、这个插件声明过没有、用户授权过没有。少了任何一步，远程页面就等于拿到了本机 shell，这是不能开的口子。

选远程而不是打进包，理由就是安装包更新太慢：**插件改一次 push 一次，用户下次打开就是新的；壳半年不动也没关系。**

## 三、插件的形态与协议（参照 Coolma）

### 形态：远程站点 + iframe

插件不是装进壳里的目录，而是一个**独立部署在 GitHub Pages 上的静态站**。壳只负责嵌它。

这个模式仓库里已经有先例：`src/pages/94-MdCoolma.vue` 就是一个 iframe 指向 `ui-javascript.github.io/demo-coolma-202205`。Coolma 那边更新，PyFlow 这边一行代码都不用改。插件就按这个来。

托管布局参照 `coolma-all/scripts/build-pages.mjs` 的做法：**一个仓库挂多个站点，每包一个目录，base 设成 `/<包名>/`**。

```
data-python/pyflow-plugins（gh-pages）
├── index.json                  # 市场索引，所有 manifest 的汇总
├── excel-merge/                # 一个插件一个目录，构建时 base=/${id}/
│   ├── index.html
│   └── assets/…
├── json-format/
│   ├── index.html
│   └── assets/…
└── …
```

每个目录自带 `manifest.json`，壳启动时拉一次 `index.json` 就拿到全部元信息，不用逐个探。

```json
{
  "id": "excel-merge",
  "name": "Excel 汇总",
  "version": "1.0.3",
  "description": "多份同模板表纵向接成一张明细，表头不一致整批拒绝",
  "url": "https://data-python.github.io/pyflow-plugins/excel-merge/",
  "icon": "https://data-python.github.io/pyflow-plugins/excel-merge/icon.svg",
  "capabilities": ["fs.pickDirectory", "excelmerge_merge"],
  "permissions": ["fs.read"],
  "minShell": "20261210"
}
```

### 通信：postMessage 桥

iframe 跨域，插件拿不到 `window.pyflow`，一切走消息。壳在每个插件的 iframe 里注入一段 bridge（通过 `srcdoc` 外壳页面或首次 `postMessage` 握手），插件侧只有两个 API：

```js
// 插件里
const rows = await pyflow.invoke('excelmerge_merge', { files, sheetName })
pyflow.log('已合并 12 份')
```

```js
// 壳侧收到的消息
{ type: 'pyflow:invoke', reqId: 'r-17', capability: 'excelmerge_merge', args: {...} }
{ type: 'pyflow:log', level: 'info', text: '…' }
```

壳回：

```js
{ type: 'pyflow:result', reqId: 'r-17', ok: true, data: {...} }
{ type: 'pyflow:result', reqId: 'r-17', ok: false, code: 'USER_CANCELLED', message: '用户取消了选择' }
```

**六条硬规则：**

1. **`event.origin` 必须白名单校验**，只认 `https://data-python.github.io`。不校验等于任何页面都能让壳干活。
2. **能力必须先在 manifest 里声明**，运行时调一个没声明的直接拒，回 `CAPABILITY_NOT_DECLARED`。
3. **只允许调 `layer: 'core'` 的能力**，示例带来的能力不开放给外部插件——别人删了示例，插件会悬空。
4. **`sandbox` 用 `allow-scripts allow-same-origin`**，不给 `allow-top-navigation`、不给 `allow-popups-to-escape-sandbox`。跨域情况下这个组合拿不到壳的 DOM。
5. **每次调用留痕**：哪个插件、调了哪个能力、参数摘要、结果码，写本地日志，用户能查。
6. **不传原始文件内容**，传路径或句柄。大文件走 postMessage 会卡死也占内存。

### 文件能力必须由壳代理

这条是架构级约束，决定哪些功能能搬出去、哪些不能：

**iframe 里的 `<input type="file">` 只能拿到 `File` 对象，拿不到真实路径。** 而 PyFlow 一半的功能依赖真实路径——批量重命名要遍历目录、Excel 汇总要读多个文件、PDF 大纲要写回磁盘。

所以文件操作是这样分工的：

```
插件：我要处理这个目录
  ↓ pyflow.invoke('fs.pickDirectory')
壳：弹系统目录选择框，用户选完
  ↓ 返回 { path: 'D:\\报表\\2026-11' }
插件：把这个目录下的 xlsx 合并（传路径，不传文件）
  ↓ pyflow.invoke('excelmerge_merge', { dir, pattern: '*.xlsx' })
壳：读文件、合并、写结果，返回摘要
```

插件全程只经手路径字符串，不碰二进制。这样既绕开了 iframe 的文件限制，也把「读哪个目录」这个决定权留在了壳这边（用户点过才算数）。

### 哪些功能能搬、哪些搬不走

| 能做成远程插件 | 理由 |
| --- | --- |
| JSON2CSV、文本转换、格式校验 | 输入输出都是字符串，纯计算 |
| Markdown / JSON 编辑器 | 同上，最多加个下载 |
| 二维码、编码解码、哈希 | 纯前端库能干 |
| 翻译、分词、文本过滤 | 调外部 API，网络请求在 iframe 里也能发 |
| 各类外链入口 | 本来就是个跳转 |

| 搬不走，必须留在壳里 | 理由 |
| --- | --- |
| 批量重命名 | 要遍历目录、要原子性、要回滚 |
| Excel 汇总、PDF 目录 | 要读多个真实文件、要写回磁盘 |
| Python 执行器 | 直接跑本机代码，不能给远程页面 |
| 去背景、手写字体 | 依赖本机文件与本地 Python 库 |
| SQL 参数填充与执行 | 持有数据库凭据，绝不能进 iframe |

结论：**远程插件负责「轻的、纯数据的、经常要改的」；壳负责「重的、碰文件的、碰凭据的」**。这条分界线比技术选型更重要，划错了要么白干，要么开个安全洞。

## 四、默认精简 + 收藏制

现在的菜单是一棵写死的树，四十多个条目全展开。改成两层结构：

**第一层：默认只有极少几个。** 首次启动只显示「设置」「文件」「搜索」，其余全部隐藏。判断依据是 `menu.js` 里已有的 `show` 字段（现在只被注释着用过一次）。

**第二层：收藏即入口。** 用户从「全部」里把要的收进收藏，收藏项直接铺在首页做快捷入口，也可以绑快捷键。收藏是纯本地数据，存在 `~/.pyflow` 的 TinyDB 里，跟着用户走。

这一步的意义不只是界面清爽：**它把「应用有什么」和「用户要什么」解耦了**。以后加一百个插件，老用户的界面不会变乱。

## 五、搜索即接入

搜索框不再只查本地菜单，而是三段合并：

1. **本地已装**：菜单项 + 收藏，秒出。
2. **插件索引**：拉一份远程 `index.json`（就是所有 `manifest.json` 的集合），匹配 id / name / description / 关键词。命中但未安装的，显示成「可安装」，点一下拉下来缓存到本地。
3. **能力反查**：输入「重命名」「SQL」这类词，匹配到能力名，反查出哪些插件提供了它。

索引文件本身也托管在 Pages 上，一份 JSON，改它就是改市场，不需要发版。

**先只做 1 和 2 的本地缓存版**：远程索引可以手工维护一份，插件先只用本地目录加载。等链路稳了再接网络（见分期）。

## 六、发布链路：插件不发版

这是这套方案最实际的好处：

| 内容 | 怎么更新 | 用户要做什么 |
| --- | --- | --- |
| 插件（页面 / 逻辑） | 改完 push 到 Pages | 什么都不做，下次打开就是新的 |
| 插件索引 | 改 `index.json` 再 push | 同上 |
| 壳（窗口 / 菜单 / 加载器） | 走现在的 tag → CI → releases | 下载新安装包 |
| 能力层（Python 侧） | 同壳 | 同壳 |

所以「无需发版」这句话只在**插件**这个范围内成立。壳和能力层动了仍然要发版——这点必须对使用者说清楚，不然他们以为改 Python 也能热更新。

插件更新用 `version` + 内容哈希双保险：内容变了但版本没改，也强制刷新缓存。

## 七、分层重构（前置，不做这个后面都是空谈）

现状的问题很具体：`p30_mcp.py`（MCP 服务，属于地基）依赖 `p11_ai_settings.py`（应用设置页的后端，属于示例）。也就是**删掉一个示例页，MCP 就坏**。这不是示例，这是地基压在了示例下面。

改成：

```
pyapp/
├── core/                 # 地基，删任何一个示例都不受影响
│   ├── home.py           # ~/.pyflow 路径
│   ├── store.py          # TinyDB 封装
│   ├── settings.py       # 连接配置 + DPAPI（从 p11_ai_settings 拆出）
│   ├── bridge.py         # api.py 的注册与权限校验
│   ├── plugin/           # 插件加载器、manifest 校验、能力路由
│   └── mcp.py            # MCP 服务（从 p30_mcp 拆出）
└── samples/              # 示例，可整目录删除
    ├── p22_sqlfill/      # SQL 参数填充
    ├── p91_rename/       # 批量重命名
    └── …
```

验收标准很硬：**把 `samples/` 整个删掉，壳仍能启动、MCP 仍能跑、打包仍能过。**

依赖方向只能是 `samples → core`，反向一律禁止。加一条 CI 检查：扫 `core/` 里有没有 import `samples`。

同时保留现有的 `p<NN>_` 编号规范——它已经在 `src/pages/README.md` 里成文，动了会让所有历史记录失效。编号描述的是「功能页」，`core/` 里的模块不参与编号。

## 八、和现有能力契约的关系

`capabilities.py` 不变，仍然是唯一事实源。新增的只有一件事：**给每个能力标上它属于哪一层**。

```python
{
    'name': 'excelmerge_merge',
    'layer': 'core',            # core = 壳自带；sample = 示例带来的
    'channels': ['desktop', 'mcp'],
    ...
}
```

这样裁剪的时候能自动算：删掉 `samples/`，哪些 capability 跟着消失；MCP 暴露的工具列表会不会因此变空。

插件声明 `capabilities` 时只能引用 `layer == 'core'` 的，示例带来的能力不给外部插件用——否则别人删了示例，插件就悬空了。

## 九、分期

**P0：壳瘦身（不发版也能做，纯本地）**

1. `core/` 与 `samples/` 拆开，依赖方向加 CI 守卫。
2. `p30_mcp` 从 `p11_ai_settings` 里解耦（DPAPI 那部分下沉到 `core/settings.py`）。
3. 菜单默认精简 + 收藏制 + 首页快捷入口。
4. 验收：删 `samples/` 能启动、能打包、MCP 能跑。

**P1：iframe 插件容器（直接远程，不做本地中间态）**

既然要的是「不发版」，就别先做本地目录插件再改远程，那是白做一遍。

1. 壳里加一个 `<PluginFrame>`：按 id 打开一个 iframe，`sandbox="allow-scripts allow-same-origin"`，`event.origin` 白名单只认插件站。
2. 实现 postMessage 双向桥：`pyflow:invoke` / `pyflow:result` / `pyflow:log`，带 `reqId` 配对与超时。
3. 壳侧能力路由：查契约 → 查 manifest 声明 → 查 `layer === 'core'` → 执行 → 回结果。
4. 第一个被测插件不用新写，直接拿 `94-MdCoolma` 那个 Coolma 站改造：给它加一段 bridge 脚本，调一次 `fs.pickDirectory`，跑通握手、调用、回传、拒绝四条路径。
5. 验收：改 Coolma 站的 HTML 推到 Pages，PyFlow 不重新打包就能看到新版。

**P2：索引与搜索（把市场接上）**

1. `index.json` 托管到 Pages，汇总所有 manifest。
2. 搜索框接远程索引，命中未装的显示「可安装」；装了的是「打开」。
3. 缓存策略：按 `version` + 内容哈希，内容变了就刷。
4. 验收：在搜索框输入一个新插件名，能装上并打开，全程没动壳。

**P3：开放给别人用**

1. `npm create pyflow-app` 之类的裁剪器：勾选要哪些示例 / 要不要 AI / 要不要 MCP，生成最小仓库。
2. 「加一个工具」生成器：一条命令出 Vue 页面 + Python 模块 + 契约条目 + 测试骨架 + 注册。
3. 打包链独立可拷：四个 spec + CI 冒烟能被人单独拿走用。
4. 验收：从零到跑起来一个自定义工具 < 10 分钟，且不用读本文。

## 十、要认的代价

- **性能**：Web 渲染在大数据量上不如原生，这是选型代价，不在优化范围。但设两条底线：单个插件首屏 < 2s，常驻内存 < 150MB。超了就说明这个插件不该做成 Web。
- **iframe 的账**：每个 iframe 都是一套独立的 JS 上下文，开三个插件就是三份内存；跨域拿不到父页面 DOM，样式只能各管各的，做不出统一的观感；postMessage 是异步的，插件里没法「同步读一个值」。这些都不是 bug，是这条路本身的成本。
- **网络**：远程插件意味着断网就没了。壳自带的功能必须能在完全离线时跑，插件是「有网才更好」的那部分，不能反过来。
- **安全**：远程页面 + 本地能力是高危组合。P1 之前必须先有权限校验和白名单，不能先跑通再补。
- **iOS / Android**：不在范围内。pywebview 理论上支持 Android，但 PyFlow 的打包链和 Qt 依赖都是桌面思路，碰这块会拖垮主线。
- **插件质量**：开源市场没有审核，别人装到坏插件是常态。缓解手段是「能力声明可见 + 每次调用有记录」，不是审核。

## 十一、当前进度对照

| 事项 | 状态 |
| --- | --- |
| 能力契约（`capabilities.py`，desktop 5 / mcp 6） | 已有 |
| MCP stdio 服务（Python 官方 SDK） | 已有 |
| 三平台打包 + CI 冒烟 | 已有 |
| 文档站（data-python/docs-pyflow） | 已有 |
| `core/` / `samples/` 分层 | 未做，本文第七节 |
| 菜单精简 + 收藏 | 未做（`menu.js` 有 `show` 字段，未启用） |
| iframe 插件容器 + postMessage 桥 | 未做，本文第三节与 P1 |
| 远程插件市场（`pyflow-plugins` 仓库） | 未做 |
| 远程索引与搜索接入 | 未做，本文第五节与 P2 |
| 裁剪器 / 工具生成器 | 未做 |
