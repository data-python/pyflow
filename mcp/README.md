# PyFlow 能力 MCP

把 pyflow 的能力契约（`pyapp/capabilities.py`）暴露成标准 MCP stdio 服务，供 Claude Desktop、Cursor、其他 agent 或脚本复用。工具名、描述、参数 schema 全部从契约导出，服务端不手写第二份。

## 架构

```
pyapp/capabilities.py          唯一事实来源（能力 / 步骤 / 动作 / 通道 / 参数 schema）
        │
        ├──────────────► PyFlow 桌面助手（ai_chat 的 tools + system prompt）
        │
        ▼
pyapp/p30_mcp.py               通用 MCP 服务（Python，stdio）：按 channels 过滤、注册工具、转发调用
        │
        ├── 执行   ──► pyapp/p33_mysql_exec.py       （MySQL 连接、profile、SSL、写确认）
        ├── 改名   ──► pyapp/p17_rename.py           （预览算名，只读）
        ├── 密钥   ──► pyapp/p16_ai_settings.py      （主密钥、AES-GCM、Windows DPAPI）
        └── 解析   ──► mcp/bridge/sqlfill.mjs  ──►  src/core/sqlfill.js
                                                    src/pages/sqlDynamic.js
```

**为什么解析要绕到 Node**：MyBatis / BeetlSQL 动态 SQL 的解析引擎在 `src/pages/sqlDynamic.js`（1019 行）+ `src/pages/sqlFill.js`（308 行），浏览器里的 `SqlFillPanel.vue` 用 `computed` 在每次输入时同步重算——它是前端的实时渲染器，搬不到 Python，也不能改成异步。所以 MCP 进程起一个 Node 子进程复用同一份，只在调 `sqlfill_scan` / `sqlfill_render` 时才拉起（单次约 100ms）。**仓库里只有这一份解析实现，没有第二套。**

除了这一处桥，其余工具都是直接 `import` 后台引擎，跟桌面端跑的是同一份代码。

## 运行

装好的包，Windows 用专用入口（`pyflow-mcp-<版本>.exe`，和主程序一起发布）：

```bash
pyflow-mcp-<版本>.exe --selftest     # 不连客户端，打印工具清单与依赖状态
pyflow-mcp-<版本>.exe                # 正式跑，stdout 走 JSON-RPC
```

macOS / Linux **不用第二个文件**，主程序带 `--mcp` 就是同一个服务：

```bash
/Applications/PyFlow.app/Contents/MacOS/pyflow-<版本> --mcp --selftest
./pyflow-<版本>/pyflow-<版本> --mcp
```

源码树：

```bash
pyenv/bin/pip install -r pyapp/requirements.txt   # 首次
pyenv/bin/python pyapp/p30_mcp.py                 # 同上，日志全在 stderr
```

**为什么 Windows 要单独一个入口**：主程序是 windowed 构建（`console=False`），Windows 上等于 `/SUBSYSTEM:WINDOWS`，没有可用的 stdout 句柄——MCP 客户端接上 stdio 也读不到一行 JSON-RPC。所以那边单出一个 console 版目标（`pyapp/spec/mcp.spec`，不带 Qt / webview，实测 24.4MB）。macOS 的 `console=False` 只是不开控制台窗口并打成 `.app`，stdio 照常可用，于是主程序直接带 `--mcp`，代价是主包多背约 6MB 的 mcp 依赖。这个差异在 PyInstaller 文档里写得明白：讲 `sys.stdout` 被设为 `None` 的那一节，标题标着 *(Windows only)*。

## 客户端配置

Windows：

```json
{
  "mcpServers": {
    "pyflow": {
      "command": "C:\\Program Files\\pyflow\\pyflow-mcp-<版本>.exe",
      "args": []
    }
  }
}
```

macOS（`.app` 里的主二进制，**要带 `--mcp`**）：

```json
{
  "mcpServers": {
    "pyflow": {
      "command": "/Applications/PyFlow.app/Contents/MacOS/pyflow-<版本>",
      "args": ["--mcp"]
    }
  }
}
```

源码树：

```json
{
  "mcpServers": {
    "pyflow": {
      "command": "/path/to/pyflow/pyenv/bin/python",
      "args": ["/path/to/pyflow/pyapp/p30_mcp.py"]
    }
  }
}
```

动态 SQL 解析另需本机 `node`（`PYFLOW_NODE` 可指定绝对路径）。exe 里已经把 `mcp/bridge/sqlfill.mjs` 和它依赖的三个 `.js` 一起打进包内，所以只缺 node 这一个外部条件；没有 node 时 `sqlfill_scan` / `sqlfill_render` 返回 `NO_NODE`，其余工具照常。

## 工具与通道

每个 action 在契约里声明 `channels`，决定它在哪些端出现：

| 通道 | 谁在用 | 过滤规则 |
| --- | --- | --- |
| `desktop` | 桌面助手（DeepSeek function calling） | 只给 `channels` 含 `desktop` 的动作 |
| `mcp` | 本服务、其他 agent | 只给 `channels` 含 `mcp` 的动作 |

`sqlfill_scan` / `sqlfill_render` 接受整条 MyBatis 语句：`<select>` / `<insert>` / `<update>` / `<delete>` / `<script>` 外壳会被剥掉，只解析语句体，返回的 `sql` 不含 XML 标签，错误里的 `line` 仍对回调用方给的原文；一次只接受一条语句，多条返回 `MULTI_STATEMENT`。

当前 mcp 通道 10 个工具：`sqlfill_scan`、`sqlfill_render`、`sqlfill_profiles`、`sqlfill_exec_confirm`、`rename_plan`、`json2csv_convert`、`excelmerge_preview`、`excelmerge_merge_confirm`、`pdfoutline_read`、`handwrite_render_confirm`。

硬规则（`capabilities.validate()` 强制）：`requiresUi=true` 的动作不能进 `mcp` 通道——MCP 没有弹窗，不能假装能收集参数或二次确认。所以 `rename_collect` / `rename_apply` 只在桌面端；`rename_plan` 是给 MCP 的只读预览，返回对照表但**不回 planId**，因为 plan 存在进程内存里，跨进程用不了。

## 手写图

`handwrite_render_confirm` 同 Excel 汇总一样两阶段：第一次不带 `confirmId` 出确认页（文本摘要、字数、字体、输出路径），批准后带同一个 `confirmId` 再调才写图。确认单绑 `text + fontPath + outputDir` 指纹，换任意一项都判 `mismatch` 并作废。

几条硬边界：只输出**第一页**（handright 会拆多张，引擎只落第一张）；同目录已有同名 `.webp` 直接回 `OUTPUT_EXISTS`，不覆盖；字体没传就用 6-4 页面存过的那个，两边都没有回 `NEED_FONT`；本进程缺 handright / Pillow 回 `MISSING_DEPS`，不假装生成。为了让它在这份 exe 里真能用，`mcp.spec` 已经不再排除 PIL，并把 handright 钉进 hiddenimports——MCP 产物会因此变大。

## PDF 书签

`pdfoutline_read` 只读：解析 PDF 内嵌书签，按层级还原成 Markdown 标题（`#` 为一级），按 200 行 / 2600 字符双截断并回 `omitted`。没有书签就是空列表，不猜章节。只接受本机绝对路径，加密或损坏的 PDF 回 `READ_FAILED`。

## Excel 汇总

同一表头的多个 `.xlsx` 合成一张（`pyapp/p17_excel_merge.py`，桌面端对应 17 号页面），MCP 侧两步：

1. `excelmerge_preview`：只读预检，回 `planId`、合并后的列、总行数、每个文件的表头/行数，以及表头不一致、重复列、公式文本这类问题。
2. `excelmerge_merge_confirm`：第一次调用不带 `confirmId`，建确认单并回 `NEED_CONFIRM` + `confirmUrl`；用户在确认页点批准后，带同一个 `confirmId` 再调才真正写文件，回输出路径与写入行数。

`planId` 存在 MCP 进程内存里，和 `rename_plan` 同源限制：换进程就用不了，重新预检即可。确认单绑 `planId + output` 指纹，换输出路径会判 `mismatch` 并把确认单作废，避免「批的是 A 却写成 B」。非 SQL 的写操作走通用确认页（确认单带 `title`/`lines` 时渲染），不再借用 SQL 模板。

## 执行确认

`sqlfill_exec_confirm` 两阶段：

1. 第一次调用建确认单，返回 `NEED_CONFIRM` + `confirmUrl`（本地 `http.server`，只绑 `127.0.0.1`，端口随机）。
2. 用户在浏览器里看清目标库和 SQL，点「批准」。
3. 带同一个 `confirmId` 再调，才真正执行。

确认单只在内存里：绑 SQL 与连接指纹，一次性消费，5 分钟过期，最多 20 张待确认。改一个字符或换一个库都会判 `mismatch` 并作废。

## 契约快照

`mcp/contract.json` 由 `scripts/export-capabilities.py` 从 `capabilities.py` 导出并提交入库，CI 用 `--check` 核对是否过期。没有它也能跑（服务直接 import `capabilities`），它存在是为了让外部 agent 和文档拿到一份稳定的 JSON。
