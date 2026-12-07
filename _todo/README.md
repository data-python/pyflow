# _todo 方案沉淀

本目录放"还没动手、但已经调研清楚"的方案，不是需求池。文件名以调研日期开头，格式 `YYYYMMDD-<主题>.md`；每个文件末尾都有可执行的第一批动作与验收方式。

**方案完成或被否掉后，用 `git mv` 移到 [`done/`](done/README.md)，不要删除、也不要留在根目录。** 归档文件开头补一行结论，仍在推进的留在根目录。

| 文件 | 内容 | 结论 |
| --- | --- | --- |
| [20261207-web.md](20261207-web.md) | **基线**：pyflow 的 Web 平台能力边界（实测） | 打包后走 pywebview 内置 `127.0.0.1` 服务（不是 `file://`，后者 ES module 直接被 CORS 拒载）；有 secure context、没有 `crossOriginIsolated`，`SharedArrayBuffer` 不可用，内置服务不设 COOP/COEP 且无开关 |
| [20261207-ds.md](20261207-ds.md) | 仿 DeepSeek-Desktop，把 DeepSeek 做成应用里的一个页签 | iframe 走不通（站点 CSP 禁嵌套），只能"路由页入口 + 独立原生子窗口"，可做 |
| [20261207-pw.md](20261207-pw.md) | pywebview 官方 examples 搬运清单 | 66 个示例筛出 6 条 P0，最缺的是保存对话框、下载放行、多窗口 |
| [20261207-rf.md](20261207-rf.md) | reflex-desktop-app 的桥接方式对现有实现的参考价值 | 对"文件对话框"零参考（该仓库没有这段代码）；窗口桥有 3 点可抄，反射式调用不能抄 |
| [20261207-pn.md](20261207-pn.md) | Panel 看板：后台线程起 FastAPI+uvicorn，pywebview 承载 | 能跑通（ws 会话、端口反查、1s 冷启动均实测），代价是 +100MB 体积；页签 iframe 需配 `websocket_origin`，否则空白 |
| [20261207-qt.md](20261207-qt.md) | Linux 端 Qt 绑定从 PyQt5（GPLv3）换成 PySide6（LGPLv3） | 已落地（706→639MB、glibc 2.34、LGPL 物料随包）；剩真机/Wayland、JS bridge 回归、Win/mac 复测 |
| [20261207-sqlfill.md](20261207-sqlfill.md) | SQL 参数挖空填充器（MyBatis `#{}` → 可执行 SQL） | 源头 BeetlSQL 版已是 Vue3 + arco，同栈可直接搬；净新增 `[0-6]SQL参数填充` 页签 |
| [20261207-snip.md](20261207-snip.md) | snippets 仓库可复用项盘点 | 4 项可搬（格式化函数、导出 PNG、懒加载树、题库），UI 层因 Vue2→Vue3 换代基本搬不动 |
| [20261207-upd.md](20261207-upd.md) | 应用内更新：点界面 → 读 GitHub Releases → 下载校验 → 提示更新 | pywebview 无更新机制、PyUpdater 已停维护、tufup 要自建签名仓库；结论是自研轻量更新器，MVP 只做检查+下载+校验+提示，不做静默替换 |
| [20261207-ot.md](20261207-ot.md) | 复刻 OmniTools 的日常小工具（130 个工具目录） | 不全搬：按"工具组"合并成约 14 个页签，分四批；B1 只做 JSON/编码/文本（零依赖），音视频 21 个不做，PDF 后置 |
| [20261207-cc.md](20261207-cc.md) | CyberChef 复刻（★36.7k，Apache-2.0） | 不嵌整站：506 个 operation 是干净 ESM 类，vendor 源码按需 import；先做 25 个编码/哈希，Magic 与图像/取证类不做 |
| [20261207-tf.md](20261207-tf.md) | transform 复刻（★9.3k，MIT） | 只回答"65 个转换页里哪些值得抄"（8 个）；正式规划见 [cg.md](20261207-cg.md) |
| [20261207-cg.md](20261207-cg.md) | **代码生成 CodeGen（重点）** | 统一 `TypeNode` 中间层，加目标语言只加一个 emitter；P0 十个目标零依赖，含 SQLAlchemy 模型与 DDL（服务自家 `db`） |
| [20261207-hp.md](20261207-hp.md) | 接口调试：Hoppscotch 引入取舍（★81k，MIT） | 不整站引入（要 Node+Postgres+Redis）；自建 Vue3 面板 + Python `requests` 执行层，顺带干掉 CORS 与自签证书 |
| [20261207-ex.md](20261207-ex.md) | Excalidraw 引入（手绘白板，★137k，MIT） | 可引：npm 包 + React root；+1.1MB gzip，资源默认走 `esm.sh` 必须自托管，中文字体 Xiaolai 13MB。**后续改为 wujie 子应用承载**，React 不进主包 |
| [20261207-rpa.md](20261207-rpa.md) | **RPA / 长任务执行层（FastAPI 放哪）** | 必须独立子进程，不是线程：GUI 占主线程、js_api 回调已在工作线程、RPA 崩溃要隔离；绑 `127.0.0.1:0` + 每进程 token，onefile 下子进程要重新解包 1–2 秒 |
| [20261207-pdf.md](20261207-pdf.md) | PDF 能力：pypdf + pikepdf + pdf.js | 只走许可干净的原生 Python 进程，前端 pdf.js 只做预览；AGPL 一律不评估、不 vendor |
| [20261207-rn.md](20261207-rn.md) | **批量重命名**（三个场景的公共底座） | 规则与执行**全在 Python**，前端只做拖拽/规则表单/预览，不写第二份逻辑；文件夹拖拽拿不到路径，必须留"添加文件夹"按钮兜底 |
| [20261207-db.md](20261207-db.md) | **本地库换 SQLite，tinydb 逐步退场** | SQLAlchemy 2.0.59 只用两成能力，不引 Alembic；过渡期用 `doc` 表当 tinydb 影子表，前端零改动；新表直接建真表 |
| [20261207-iv.md](20261207-iv.md) | 本地发票 / 票据整理 | 优先吃数电票 **XML**（纯结构化），PDF 文本层兜底；OFD/OCR 不做；同票多格式按发票号合并，红冲按负数 |
| [20261207-md.md](20261207-md.md) | Markdown / 笔记批量转换 + 图床本地化 | 图床本地化是刚需（9 种写法都要认，Referer 按域名反推）；md→html 用现成 vditor；docx/pdf 不做 |
| [20261207-rp.md](20261207-rp.md) | 特定格式报表导出 | 不猜格式，做模板机制（列/分组/汇总）；openpyxl + csv，**不引 pandas**；公式不写只写值 |

**这四个场景有依赖关系**：`rn`（批量重命名）是底座，`iv`（发票改名归档）和 `md`（图片按哈希改名）都要调它，所以动手顺序是 **rn → iv → md → rp**；`rp` 只是把 `iv` 的输出导成台账，排在最后不会阻塞别的。

`db`（SQLite）是**横向的地基**，和上面四个场景交叉：`iv` 的台账、`hp` 的请求历史、`rp` 的模板都该直接建真表，所以 `db` 的 B1 要和 `rn` 一起先做，后面的场景才不用先写 tinydb 再迁一遍。

## 重点计划（按"能不能先做"排）

| 序 | 事项 | 为什么在这个位置 | 量 |
| --- | --- | --- | --- |
| 1 | [db.md](20261207-db.md) B1 | 地基。不做它，后面每个功能都得先写 tinydb 再迁一遍，等于干两次 | 半天 |
| 2 | [cg.md](20261207-cg.md) | **纯前端、零依赖、零迁移**，唯一能当天出货的；作者本人每天用；且它的 SQLAlchemy emitter 反过来服务 `db` | 1–2 天 |
| 3 | [rn.md](20261207-rn.md) | `iv` 与 `md` 的公共底座，不做它另两个落不下来 | 1–2 天 |
| 4 | [iv.md](20261207-iv.md) → [rp.md](20261207-rp.md) | 发票整理 + 台账导出，两个连着做才有意义 | 2–3 天 |
| 5 | [md.md](20261207-md.md) | 图床本地化，独立，可插空做 | 1 天 |
| 6 | 其余（[cc](20261207-cc.md)/[ex](20261207-ex.md)/[hp](20261207-hp.md)/[pdf](20261207-pdf.md)/[ot](20261207-ot.md)） | 有明确场景再启动，不占主线 | — |

`cg` 排在 `rn` 前面不是因为更急，是它**不依赖任何东西**，可以在 `db`/`rn` 卡住时并行推，风险最低。

调研时间 2026-12-07，环境：pywebview 6.2.1 + Python 3.14.10 + Windows/WebView2；Panel 部分在 Python 3.12.11 容器里实测（panel 1.11.2 / bokeh 3.10.2）；`web.md` 的能力边界在 Chromium 1248 里对真实 `dist/` 实测。

## 许可红线（pyflow 是专有软件，2026-12-07 复核）

`LICENSE` 原文是"Copyright (c) 2026 luo0412. All rights reserved. / 专有软件"。所以**看中一个项目先看许可，再看好不好用**：

| 项目 | 许可 | 判断 |
| --- | --- | --- |
| **任何 AGPL-3.0 实现**（含以 wasm / 静态站点形式打包的） | AGPL-3.0 | **直接排除**，不评估、不 vendor、不"只借交互"；换许可干净的方案 |
| CyberChef | Apache-2.0 | 可用，保留文件头 `@license` 与 NOTICE |
| transform / Hoppscotch / Excalidraw / pypdf / pdf-lib | MIT / BSD-3 | 可用，保留版权声明 |
| pdf.js | Apache-2.0 | 可用，保留 NOTICE |
| pikepdf | MPL-2.0 | 可用（只约束它自己的源文件，不传染调用方） |

顺带一条已经在踩的：Linux 侧 Qt 绑定必须是 PySide6（LGPLv3），不能是 PyQt5（GPLv3），同一个理由。

## 这批新页面的既有约定

0. 总基调见 [`AGENTS.md`](../AGENTS.md) 的「软件定调」：**主线是小众且具体的功能，复刻来的公共函数只是基础层供复用**。下面几条是该基调在前端侧的具体化。
1. 组件库：**原生 Vue3 优先 → Element Plus 次之**，Arco / Antd / Naive 不进新页面（存量页面仍是 Arco 裸名主力，不冲突）。
2. 单页优先：一个页签里用分段控件切子功能，不做"每个小功能一条路由"。
3. 纯逻辑进 `src/tools/_lib/`，页面只做 UI——纯函数单测比挂载组件快两个数量级。
4. 第三方静态资源（字体、wasm、cmap）一律进 `public/` 自托管，**不许运行时从 CDN 拉**（离线桌面壳会白屏）。Excalidraw 的 `EXCALIDRAW_ASSET_PATH`、pdf.js 的 cmap 都是这个坑。

## 三条已被否掉的路

1. **iframe 内嵌 chat.deepseek.com**：站点返回 `content-security-policy: frame-ancestors 'none'`（实测），浏览器层面直接拒载，不存在绕法。`MdCoolma.vue` 那种 iframe 只对允许嵌套的静态站有效。
2. **反射式窗口桥**（reflex 模板的 `getattr(self.window, method)`）：等于把 `evaluate_js` / `load_url` / `destroy` 全交给页面，而 `js_api` 会注入到窗口加载的**任意**页面（无 origin 校验）。主应用现在的显式方法 + 私有 `_window` 是对的，不要改回去。
3. **把主 `API` 挂到一个加载第三方站点的窗口**：同一个 `API` 里有 `readContent` / `writeFile` / `execCodeStr` / `execPyFile`，站点脚本能直接调。第三方窗口一律 `js_api=None`。
