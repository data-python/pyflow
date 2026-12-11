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
                │ props 注入 / postMessage，按 manifest 声明
┌───────────────┴─────────────────────────────┐
│ 插件（远程，GitHub Pages 独立部署）           │
│  Wujie 载入：JS 在同域 iframe，DOM 进 shadowRoot│
│  拿不到本机对象，只能求壳代劳                   │
└─────────────────────────────────────────────┘
```

**关键约束：插件永远不直接调用 Python。** 它跨域跑在 iframe 里，手上只有一个 `postMessage`。壳收到请求先查三件事：能力在不在契约里、这个插件声明过没有、用户授权过没有。少了任何一步，远程页面就等于拿到了本机 shell，这是不能开的口子。

选远程而不是打进包，理由就是安装包更新太慢：**插件改一次 push 一次，用户下次打开就是新的；壳半年不动也没关系。**

## 三、插件：Wujie 微前端（参照 Coolma）

### 为什么不是裸 iframe

裸 iframe 能跑，但观感是割裂的：插件在自己的小窗里，样式不跟主应用走，弹窗被框住出不来，高度要自己算。Coolma 那个 `94-MdCoolma` 现在就是这样——一个铺满的 iframe，能用，但不像应用的一部分。

Wujie 换了个做法：**JS 跑在同域 iframe 里，DOM 挂到主文档的 shadowRoot 下**。于是：

- 插件的 DOM 就在主文档树里，能继承主应用的字体、间距、主题变量
- 弹窗、下拉、气泡能盖到整个窗口，不会被 iframe 边界切掉
- iframe 同域，能和主应用共享内存，通信不用序列化
- 支持保活，切走再切回来不用重建

对一个「外壳 + 插件」的产品，这几点直接决定它像不像一个应用。

### Wujie 怎么加载一个子应用

1. 解析子应用的 HTML，拆成 script / style / template 三份
2. 建一个**同域**的 iframe（把子应用 URL 的 origin 换成本地 origin），加载完之前 `stop()` 掉，防止把主应用的 HTML/JS 也跑一遍
3. script 注入这个 iframe 执行，JS 在里面的 window 里跑
4. style + template 注入 Web Component 的 shadowRoot
5. iframe 里拦截 `document`，把 DOM 操作统一指到 shadowRoot

所以隔离是两层：**JS 靠原生 iframe，CSS 靠 shadow DOM**。

### PyFlow 要解决的两个适配点

**一、跨域。** Wujie 要求 iframe 同域，而 PyFlow 的主文档在 `127.0.0.1:<随机端口>`，插件在 `data-python.github.io`。Wujie 的跨域方案是劫持 iframe 里的 `fetch`，转发到真实地址——GitHub Pages 有 `Access-Control-Allow-Origin: *`，资源能取到。但这套 fetch 劫持在 WebView2 / WKWebView / QtWebEngine 三个内核上行为是否一致，**没验过，是 P1 的第一个风险点**。

**二、安全边界变弱了。** 这是必须说清楚的：裸 iframe 跨域，是浏览器级别的硬隔离，插件碰不到主应用一根手指头。Wujie 的同域沙箱是**框架级拦截**——它拦 `document`、拦 `window`，但 iframe 本身是同域的，理论上存在绕过的可能。

Wujie 的设计前提是「加载自家公司的子应用」，不是「加载互联网上不认识的人写的代码」。所以：

| 插件来源 | 容器 | 理由 |
| --- | --- | --- |
| 官方插件（`data-python` 组织下维护） | Wujie | 可信，要的是观感统一 |
| 社区插件（任何人提 PR） | 裸 iframe，跨域 | 不可信，要的是硬隔离 |

双轨不是偷懒，是这两件事本来就不该用同一个方案。第一期只做官方插件，社区通道等有审核机制了再说。

### 托管布局（抄 Coolma）

参照 `coolma-all/scripts/build-pages.mjs`：**一个仓库挂多个站点，每包一个目录，base 设成 `/<包名>/`**。

```
data-python/pyflow-plugins（gh-pages）
├── index.json                  # 市场索引，所有 manifest 的汇总
├── excel-merge/
│   ├── index.html
│   └── assets/…
├── json-format/
│   ├── index.html
│   └── assets/…
└── …
```

每个目录自带 `manifest.json`，壳启动拉一次 `index.json` 就拿到全部元信息。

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
  "minShell": "20261210",
  "trust": "official"
}
```

`trust` 字段决定用哪个容器：`official` 走 Wujie，其他一律裸 iframe。

### 通信

Wujie 下同域，能直接挂对象。壳在 `props` 里注入一个 bridge：

```js
// 壳侧
setupApp({
  name: 'excel-merge',
  url: 'https://data-python.github.io/pyflow-plugins/excel-merge/',
  el: containerRef.value,
  props: { pyflow: bridge },      // bridge 里有 invoke / log / on
})
```

```js
// 插件侧（通过 props 拿到）
export default {
  props: ['pyflow'],
  async mounted() {
    const dir = await this.pyflow.invoke('fs.pickDirectory')
    const summary = await this.pyflow.invoke('excelmerge_merge', { dir, pattern: '*.xlsx' })
  },
}
```

非 Wujie 的裸 iframe 插件走 postMessage，接口语义一致，只是传输层不同。**插件作者写同一套调用，不用关心自己被哪个容器装的。**

四条硬规则，两轨通用：

1. **能力必须先写进 manifest**，运行时调一个没声明的直接拒 `CAPABILITY_NOT_DECLARED`。
2. **只准调 `layer === 'core'` 的能力**，示例带来的不开放——别人删了示例，插件会悬空。
3. **每次调用留痕**：哪个插件、调了哪个能力、参数摘要、结果码，写本地日志，用户能查。
4. **只传路径不传文件内容**，大文件走消息通道会卡死也占内存。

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

**P1：Wujie 插件容器（直接远程，不做本地中间态）**

既然要的是「不发版」，就别先做本地目录插件再改远程，那是白做一遍。

1. **先验容器可行性**：在 pywebview 里起一个最小页面，`npm i wujie`，用 `setupApp` 加载 Coolma 那个远程站，确认三件事：跨域 fetch 能不能取到资源、shadowRoot 里的样式对不对、切走再切回保活有没有问题。这一步不过，后面全停——三端内核差异是最大变量。
2. 壳里加 `<PluginFrame>`：按 `manifest.trust` 分派，`official` 走 Wujie，其余走裸 iframe + `sandbox="allow-scripts"`。
3. 注入 bridge：Wujie 用 `props.pyflow`，裸 iframe 用 postMessage，接口语义一致。
4. 壳侧能力路由：查契约 → 查 manifest 声明 → 查 `layer === 'core'` → 执行 → 回结果，四条拒绝路径都要有码。
5. 第一个被测插件不用新写，拿 `94-MdCoolma` 那个 Coolma 站改造：加一段 bridge，调一次 `fs.pickDirectory`，跑通握手、调用、回传、拒绝。
6. 验收：改 Coolma 站的 HTML 推到 Pages，PyFlow 不重新打包就能看到新版；三端（Win/macOS/Linux）都过一遍第 1 步的验收集。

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
- **Wujie 的账**：同域沙箱是框架拦截不是浏览器强制，隔离强度低于跨域 iframe；每个子应用仍占一份 iframe 上下文，开三个插件就是三份内存；Wujie 要劫持 `fetch` 才能跨域取资源，这个劫持在 WebView2 / WKWebView / QtWebEngine 上是否一致没验过。所以有了下面的双轨。
- **容器的双轨制**：官方插件走 Wujie 求观感，社区插件走跨域 iframe 求隔离。两套容器意味着两套调试路径，出问题要先问「这个插件是哪个容器装的」。这是为安全付的税，认。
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
| `core/` / `samples/` 分层 | 已做。契约+samples 搬迁+MCP 解耦，`api.py` 拆成 `core/api_base`+`core/api_core`(57)+`samples/api_sample`(32)，装配只剩 15 行；无 samples 时 89→57 个方法、MCP 10→5 个工具，均实测 |
| 删掉 `samples/` 仍能打包 | **已验证**。本地补上 `libxcb-cursor0` 后打包 126 秒通过、产物启动 200；CI 新增 `no-samples` job，实测方法数 57、产物无 samples 目录、端口起来、index.html 200 |
| 菜单精简 + 收藏 | 已做：`src/store/favorites.js` 过滤，功能库勾选（含 Esc 关闭），首页快捷入口，开关走 `store/ui.js` |
| Wujie 微前端容器 | 已做：`wujie-vue3` 2.1.1，`PluginFrame.vue` 按 `trust` 分派，Chromium 下多插件切换与共存实测通过 |
| 裸 iframe 容器（社区插件用） | **已验**。加了 `raw-echo`（trust=community）当探针，修了 opaque origin 的两处判定；本地和线上跨域都通，隔离是浏览器硬隔离（origin=null，父窗口 document/localStorage/location 全 SecurityError） |
| 远程插件市场（`pyflow-plugins` 仓库 + Pages） | 已建，2 个插件在线（`demo-json2csv`、`json-merge`），五路径实测 200 |
| 全局搜索（Ctrl+K，菜单 + 插件两段） | 已做。`store/search.js` 纯函数打分，`plugins/index.js` 共享清单缓存；插件命中直接跳 `PluginHost?id=`，不做「安装」这一步 |
| 搜索第三段：能力反查 | 已做。`plugins/capabilities.js` 把 11 个能力翻成中文，搜「写入文件」列出声明了它全部插件，副标题标「会用到：…」；有守卫断言词典覆盖全部开放能力 |
| 裁剪器 / 工具生成器 | 未做 |
| 文档站内容对齐新定位 | 已做。首页/介绍/架构改成"造工具的底座"口径，新增 `guide/plugins.md`（manifest、能力表、拒绝码、最小插件、两条硬规矩、未就绪项），发布脚本 `docs-pyflow/publish.mjs` |
