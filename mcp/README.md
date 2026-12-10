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
        ├── 执行   ──► pyapp/p22_mysql_exec.py       （MySQL 连接、profile、SSL、写确认）
        ├── 改名   ──► pyapp/p91_rename.py           （预览算名，只读）
        ├── 密钥   ──► pyapp/p11_ai_settings.py      （主密钥、AES-GCM、Windows DPAPI）
        └── 解析   ──► mcp/bridge/sqlfill.mjs  ──►  src/core/sqlfill.js
                                                    src/pages/sqlDynamic.js
```

**为什么解析要绕到 Node**：MyBatis / BeetlSQL 动态 SQL 的解析引擎在 `src/pages/sqlDynamic.js`（1019 行）+ `src/pages/sqlFill.js`（308 行），浏览器里的 `SqlFillPanel.vue` 用 `computed` 在每次输入时同步重算——它是前端的实时渲染器，搬不到 Python，也不能改成异步。所以 MCP 进程起一个 Node 子进程复用同一份，只在调 `sqlfill_scan` / `sqlfill_render` 时才拉起（单次约 100ms）。**仓库里只有这一份解析实现，没有第二套。**

除了这一处桥，其余工具都是直接 `import` 后台引擎，跟桌面端跑的是同一份代码。

## 运行

```bash
# 依赖（首次）
pyenv/bin/pip install -r pyapp/requirements.txt

# 起服务（stdout 只走 JSON-RPC，日志全在 stderr）
pyenv/bin/python pyapp/p30_mcp.py
```

`pyflow --mcp` 也会进同一个入口，但只在**带控制台**的构建里可用：Windows / macOS 的正式包是 `console=False`，没有可用 stdout，MCP 必须从源码树用 Python 启动。

## 客户端配置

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

Windows 把 `command` 换成 `pyenv\\Scripts\\python.exe` 的绝对路径。动态 SQL 解析另需本机 `node`（`PYFLOW_NODE` 可指定绝对路径）；没有 node 时 `sqlfill_scan` / `sqlfill_render` 返回 `NO_NODE`，其余工具照常。

## 工具与通道

每个 action 在契约里声明 `channels`，决定它在哪些端出现：

| 通道 | 谁在用 | 过滤规则 |
| --- | --- | --- |
| `desktop` | 桌面助手（DeepSeek function calling） | 只给 `channels` 含 `desktop` 的动作 |
| `mcp` | 本服务、其他 agent | 只给 `channels` 含 `mcp` 的动作 |

当前 mcp 通道 6 个工具：`sqlfill_scan`、`sqlfill_render`、`sqlfill_profiles`、`sqlfill_exec_confirm`、`rename_plan`、`json2csv_convert`。

硬规则（`capabilities.validate()` 强制）：`requiresUi=true` 的动作不能进 `mcp` 通道——MCP 没有弹窗，不能假装能收集参数或二次确认。所以 `rename_collect` / `rename_apply` 只在桌面端；`rename_plan` 是给 MCP 的只读预览，返回对照表但**不回 planId**，因为 plan 存在进程内存里，跨进程用不了。

## 执行确认

`sqlfill_exec_confirm` 两阶段：

1. 第一次调用建确认单，返回 `NEED_CONFIRM` + `confirmUrl`（本地 `http.server`，只绑 `127.0.0.1`，端口随机）。
2. 用户在浏览器里看清目标库和 SQL，点「批准」。
3. 带同一个 `confirmId` 再调，才真正执行。

确认单只在内存里：绑 SQL 与连接指纹，一次性消费，5 分钟过期，最多 20 张待确认。改一个字符或换一个库都会判 `mismatch` 并作废。

## 契约快照

`mcp/contract.json` 由 `scripts/export-capabilities.py` 从 `capabilities.py` 导出并提交入库，CI 用 `--check` 核对是否过期。没有它也能跑（服务直接 import `capabilities`），它存在是为了让外部 agent 和文档拿到一份稳定的 JSON。
