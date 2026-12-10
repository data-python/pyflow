# PyFlow 能力 MCP

把 pyflow 的能力契约（`pyapp/capabilities.py`）暴露成标准 MCP stdio 服务，供 Claude Desktop、Cursor、其他 agent 或脚本复用。工具名、描述、参数 schema 全部从契约导出，服务端不手写第二份。

## 架构

```
pyapp/capabilities.py          唯一事实来源（能力 / 步骤 / 动作 / 通道 / 参数 schema）
        │  桌面端直接 import
        ├──────────────► PyFlow 桌面助手（ai_chat 的 tools + system prompt）
        │
        │  scripts/export-capabilities.py
        ▼
mcp/contract.json              契约快照（提交入库，CI 核对是否过期）
        │
        ▼
mcp/pyflow/server.js           通用 MCP 服务：按 channels 过滤、注册工具、转发调用
        │
        └──────────────► 任意 MCP 客户端
```

- `mcp/sqlfill/server.js` 是兼容入口，只暴露 `sqlfill` 能力，工具仍是 `sqlfill_scan` / `sqlfill_render`。
- 引擎只有一份：MCP 直接 `import` `src/core/sqlfill.js`、`src/core/json2csvActions.js`，不复制实现。

## 运行

```bash
pnpm install
pnpm mcp:pyflow     # node mcp/pyflow/server.js，全部能力
pnpm mcp:sqlfill    # 兼容入口，只含 SQL 填充
```

stdio 服务的 stdout 只走 JSON-RPC，日志一律走 stderr。

### 客户端配置

```json
{
  "mcpServers": {
    "pyflow": {
      "command": "node",
      "args": ["/path/to/pyflow/mcp/pyflow/server.js"]
    }
  }
}
```

Windows 把 `command` 换成 `node.exe` 的绝对路径，`args` 用仓库绝对路径。

## 通道（channels）

每个 action 在契约里声明 `channels`，决定它在哪些端出现：

| 通道 | 谁在用 | 过滤规则 |
| --- | --- | --- |
| `desktop` | 桌面助手（DeepSeek function calling） | 只给 `channels` 含 `desktop` 的动作 |
| `mcp` | 本服务、其他 agent | 只给 `channels` 含 `mcp` 的动作 |

硬规则（`capabilities.validate()` 强制）：`requiresUi=true` 的动作不能进 `mcp` 通道——MCP 没有弹窗，不能假装能收集参数或二次确认。

## 工具

| 工具 | 能力 | 只读 | 说明 |
| --- | --- | --- | --- |
| `sqlfill_scan` | sqlfill | 是 | 扫描 MyBatis / BeetlSQL 模板，返回参数、条件、循环与稳定 key |
| `sqlfill_render` | sqlfill | 是 | 按 values / decisions / rows 渲染 SQL，返回 SQL 与假设清单 |
| `json2csv_convert` | json2csv | 是 | JSON 对象数组转 CSV，超长截断并标 `csvTruncated` |

桌面端专用（MCP 不注册，调用会回 `UNKNOWN_TOOL`）：

| 工具 | 原因 |
| --- | --- |
| `sqlfill_collect` | 需要桌面弹窗收集参数并由用户确认 |
| `sqlfill_exec` | 需要选连接、写语句二次确认，且会真实落库 |

工具的参数 schema 直接来自契约；`inputSchema` 就是 action 的 `parameters`。MCP `annotations` 由 step 的 `readOnly` 推导：

- `readOnlyHint: true`、`destructiveHint: false`（三个工具都只读）
- `openWorldHint: false`（不联网、不读文件、不连库）

### sqlfill_scan

入参：`mode`（`mybatis` / `beetlsql`，必填）、`sql`（模板原文，必填）。

出参：`{ ok, dynamic, params, conditions, loops, errors }`。`params[].type` 为 `unknown` 时由调用方按业务决定；条件/循环的 `key` 形如 `if@120`，同一份 SQL 不编辑时稳定。

### sqlfill_render

入参：`mode`、`sql`（必填），`values`、`decisions`、`rows`、`options` 可选。

- `values`：`{name: {type, value}}`，`type` 取 `string / number / date / datetime / boolean / null / identifier`。
- `decisions`：`{kind@offset: true | false | 分支序号 | "otherwise"}`，key 来自 `sqlfill_scan`。
- `rows`：`{kind@offset: [{field: {type, value}}]}`，循环行；不传时补一行空字段。
- `options.escapeBackslash` 默认 `true`，按 MySQL 习惯双写反斜杠。

出参：`{ ok, sql, assumptions, errors, params, conditions, loops }`。`ok:false` 时 `sql` 一定为 `null`，不会返回带残留 `#{}` 的半成品。

### json2csv_convert

入参：`json`（必填，原文）、`delimiter`（可选，`,` / `\t` / `;`）。

出参：`{ ok, csv, csvTruncated, csvChars, columns, rowCount, total, truncated, delimiter, errors }`。CSV 超 2400 字只回前 2400 字。

## 资源

`resources/list` 暴露一个资源：

- `pyflow://capabilities`：完整契约 JSON（含桌面端专用动作及其 `channels`），客户端可据此解释“为什么有些能力调不到”。

## 错误码

MCP 层：

| code | 含义 |
| --- | --- |
| `UNKNOWN_TOOL` | 工具不存在，或该动作不属于 mcp 通道（如 `sqlfill_collect`） |
| `HANDLER_ERROR` | 工具实现抛异常 |
| `PAYLOAD_TOO_LARGE` | 单次请求参数超过 1MB |
| `INVALID_INPUT` | 参数不是对象 |
| `INVALID_MODE` | `mode` 不是 `mybatis` / `beetlsql` |
| `EMPTY_SQL` | `sql` 为空 |
| `PARSE_ERROR` | 模板语法、引号、注释、标签错误 |

业务层错误沿用引擎：`INVALID_VALUE`（缺参数/值非法）、`UNKNOWN_PARAM`（decisions/rows 引用了不存在的 key）、`UNSUPPORTED_TAG`、`UNSUPPORTED_PLACEHOLDER`、`RENDER_TIMEOUT`。`JSON`/CSV 侧：`INVALID_JSON`、`EMPTY_ARRAY`、`NO_COLUMNS`。

工具结果统一为 `content[0].text` 的 JSON 字符串；`ok:false` 时带 `isError:true`。

## 限制

- 单次 MCP 请求参数最多 1MB；SQL 最多 256KB。
- 单个 `foreach` / `-- @for` 最多 200 行，总行数最多 2000；渲染软超时 5 秒。
- 不连数据库、不执行 SQL、不读文件、不写 SQLite、不联网。

## 扩展一个新能力

1. 在 `pyapp/capabilities.py` 注册能力与 actions，给每个 action 写 `channels`；MCP 要用的动作必须 `requiresUi=false`。
2. 在 `mcp/pyflow/handlers.js` 实现同名 handler，优先复用 `src/core` 的纯函数。
3. 运行 `./pyenv/bin/python scripts/export-capabilities.py` 更新 `mcp/contract.json`。
4. 补三类测试：契约规则（Python）、MCP 工具与 handler（Vitest）、漂移守卫（快照 + 工具清单）。

漂移守卫：

- `tests/python/test_capabilities_contract.py::test_mcp_contract_snapshot_is_current`：快照过期即红。
- `tests/unit/mcp-pyflow.test.js`：工具清单、description、handler 覆盖与契约逐字对齐。

## 兼容入口

旧地址 `mcp/sqlfill/server.js` 仍可用，实现已委托给通用服务并过滤 `sqlfill` 能力；它的输入输出、错误码与本文一致，见 [sqlfill/README.md](sqlfill/README.md)。
