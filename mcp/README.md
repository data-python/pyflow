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

- `mcp/sqlfill/server.js` 是兼容入口，只暴露 `sqlfill_scan` / `sqlfill_render`。
- 引擎只有一份：扫描/渲染/CSV 直接 `import` `src/core/sqlfill.js`、`src/core/json2csvActions.js`；真实执行走 `mcp/pyflow/exec/`，用 `mysql2` 连用户自带的库。
- 执行确认页是独立的小型 HTTP 服务（只绑 `127.0.0.1`），不依赖 Vue / element-plus-x。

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
| `sqlfill_profiles` | sqlfill | 是 | 列出本机保存的连接（id / 名字 / host / user / 库 / ssl 模式），不含密码；`probe=true` 时并发探测 |
| `sqlfill_exec_confirm` | sqlfill | 否 | 两阶段显式确认后执行单条 SQL；第一次只返回确认页，不连库；可传 `profile` 复用本机连接 |
| `json2csv_convert` | json2csv | 是 | JSON 对象数组转 CSV，超长截断并标 `csvTruncated` |

桌面端专用（MCP 不注册，调用会回 `UNKNOWN_TOOL`）：

| 工具 | 原因 |
| --- | --- |
| `sqlfill_collect` | 需要桌面弹窗收集参数并由用户确认 |
| `sqlfill_exec` | 需要选连接、写语句二次确认，且会真实落库 |

工具的参数 schema 直接来自契约；`inputSchema` 就是 action 的 `parameters`。MCP `annotations` 由 step 的 `readOnly` 推导：

- 扫描/渲染/CSV：`readOnlyHint: true`、`destructiveHint: false`
- `sqlfill_profiles`：`readOnlyHint: true`、`destructiveHint: false`（只读，`probe` 会建连但只跑 `SELECT 1`）
- `sqlfill_exec_confirm`：`readOnlyHint: false`、`destructiveHint: true`（可能写库）
- `openWorldHint: false`：除用户明确给出的 MySQL 与本地确认页外，不访问其他网络资源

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

### sqlfill_exec_confirm

真实执行 SQL 的唯一入口，两阶段，任何参数都不能跳过确认。

1. **第一次调用**（不带 `confirmId`）：只建确认单，返回
   `{ ok:false, code:"NEED_CONFIRM", confirmId, confirmUrl, kind, keyword, target, sqlPreview, expiresInSec }`。
   这一次不建数据库连接、不执行 SQL。
2. **用户确认**：在浏览器打开 `confirmUrl`（`127.0.0.1` 随机端口），页面展示目标库、用途、语句类型和完整 SQL（超 8000 字截断），
   用户点「批准并执行」或「拒绝」。页面不显示密码，也没有脚本和外链。
3. **第二次调用**：带同一个 `confirmId`。服务端检查确认单必须是 `approved`，且本次 SQL 与连接指纹和确认单一致；
   通过后立即把确认单标成 `used`，再连库执行。重复调用回 `CONFIRM_USED`，改 SQL/改连接回 `CONFIRM_MISMATCH` 并作废。

入参：`sql`（必填，单条，≤200000 字符）、`profile` 或 `connection`（二选一）、
`purpose`（可选，≤200 字）、`confirmId`（第二次调用时必填）。

- `connection`：明文连接对象，`host`、`port` 1-65535、`user`、`password`、`database`。
- `profile`：本机连接的 id 或名字（≤128 字），复用桌面「SQL 填充」页存下的加密连接，见下一节。

出参：`{ ok, kind, keyword, confirmId, target, profile?, columns, rows, rowCount, rowsOmitted, truncated, affectedRows, changedRows, applied, elapsedMs }`。
走 `profile` 时多一个 `profile` 字段回显名字。

- 读查询流式读取，满 500 行就停止并标 `truncated`；回给模型最多 10 行样本、总 JSON 约 2600 字，其余只报数量。
- 写操作单语句自动提交，`applied:true`、`affectedRows/changedRows` 有值；PyFlow 不做事务回滚。
- 连接只用于本次调用，不落盘、不写 SQLite、不回显密码；进程退出后内存里的确认单和连接一起消失。

安全边界：确认单是内存态，TTL 5 分钟，最多 20 个待确认；令牌只出现在确认 URL。
**确认 URL 会进入调用方 agent 的上下文，恶意或被注入的 agent 理论上可以自己打开并点批准。**
确认页只监听 `127.0.0.1`，所以 **MCP 服务进程和用户浏览器必须在同一台机器**；如果把 MCP 跑在容器或远端，需要自己做端口转发，
或者改用不依赖本地页面的确认通道。需要强隔离时改用 MCP URL elicitation（URL 不进入模型上下文），或让用户在独立设备上确认。

### sqlfill_profiles

执行前先问「有哪些连接可选」，不要凭猜测拼 profile 名字——同名或改过名的直接撞 `PROFILE_AMBIGUOUS` / `PROFILE_NOT_FOUND`。

```json
{ "name": "sqlfill_profiles", "arguments": {} }
```

返回 `{ ok, count, profiles: [{ id, name, host, port, user, database, sslMode }] }`，**没有密码字段**。

- 一条都没存过时回 `count: 0`，不是错误——据此提示用户去桌面「SQL 填充」页加一条。
- `probe: true` 会并发探一遍，每条多一个 `probe` 字段（只在不通时出现 `{ code, message }`）。
  不探是几十毫秒，探了要等最慢那条的建连超时（死的远端一般 5 秒），日常调用别开。

### 复用本机连接（profile）

用户在桌面「SQL 填充」页存过的连接，MCP 可以直接按 id 或名字引用，不必每次把明文密码写进工具参数。

```json
{ "name": "sqlfill_exec_confirm", "arguments": { "profile": "本地验证库", "sql": "SELECT COUNT(*) FROM t_rows" } }
```

读取口径（与桌面共用同一份数据，跨语言对齐）：

| 项 | 位置/格式 |
| --- | --- |
| 连接库 | `~/.pyflow/sqlfill.sqlite3` 的 `mysql_conns` 表（`id`、`name`、`host`、`port`、`user`、`password`、`database`、`ssl_mode`、`ssl_ca`） |
| 主密钥 | `~/.pyflow/settings.key`：`RAW1\n` + 32 字节（Linux/macOS），`DPAPI1\n` + blob（Windows） |
| 密文 | `v1:` + base64(nonce[12] + ciphertext + tag[16])，AES-256-GCM，AAD `pyflow.ai.settings.v1` |
| 家目录覆盖 | 优先级 `PYFLOW_HOME` > 指针文件 > 默认，见下 |
| 指针文件 | `~/.pyflow-current`，单行绝对路径。桌面端切换配置目录或带 `--home` 启动时写入，复位时删除；MCP 启动读它自动跟随，不用再手改环境变量 |

- 目录解析顺序：`PYFLOW_HOME`（临时覆盖）→ `~/.pyflow-current`（桌面当前目录）→ `~/.pyflow`。指针读不到、为空、或不是绝对路径时当没有，不报错；指针指向的目录被删了也照用，只是查不到连接，好让报错指向你真正以为的目录。
- **只读打开**连接库，不写、不回填、不缓存；密码解出来只进本次建连参数，确认页和返回值里都没有。
- `profile` 与 `connection` 互斥，同时给回 `INVALID_CONNECTION`；`profile` 先按 id 精确匹配，再按名字匹配。
- 同名多条回 `PROFILE_AMBIGUOUS` 并在 `candidates` 里列出 id/host，调用方改用 id 重试。
- **Windows**：主密钥是 `DPAPI1\n` + `CryptProtectData` 的结果，entropy 为 `pyflow-settings-key-v1`。
  MCP 在 `win32` 上调 `powershell.exe` 走 `ProtectedData.Unprotect`（同一个 API、同一个当前用户），解出 32 字节主密钥后按密文摘要缓存，不会每次查连接都起进程。
  起不来、被拒绝、或不是同一个 Windows 用户时回 `PROFILE_UNREADABLE`，不做静默降级。**这条路径只在单测里用注入替身验过，没有 Windows 真机跑过。**
- 桌面换过主密钥（重装、删 `settings.key`）后旧密文也解不开，报 `PROFILE_UNREADABLE`。
- ssl 三档与桌面一致：`auto` 不带 ssl 参数；`require` 走 `{ rejectUnauthorized: false }`；`verify` 走 `{ ca, rejectUnauthorized: true }`，缺 `ssl_ca` 直接报错，不退回明文。
- 确认单指纹包含 `sslMode` 与 ssl 配置的 sha256，连接被改动（换库、换账号、改密码、改 ssl）后旧确认单会 `CONFIRM_MISMATCH` 作废。
- **首次调用会先探一下**：用 `SELECT 1` 走一遍真实建连（错误码与执行时一致），连不上就在返回体带
  `reachable: false` 和 `probe: { code, message }`，确认页对应多一行红字「连不上（CODE）：原因」。
  探测结果按 profile id 缓存 60 秒，死配置不会每次都等满 5 秒；直连 `connection` 不探测。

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
| `INVALID_CONNECTION` | 连接字段缺失、端口越界、类型不对，或 `profile` 与 `connection` 同时给 |
| `PROFILE_NOT_FOUND` | `profile` 的本机连接不存在，或连接库里没有 `mysql_conns` 表 |
| `PROFILE_AMBIGUOUS` | 同名的本机连接不止一条，`candidates` 里给出 id，改用 id 重试 |
| `PROFILE_UNREADABLE` | 主密钥读不到、长度不对、DPAPI 解不开（非 Windows 或换过用户），或密文被换过密钥解不开 |
| `SQL_TOO_LARGE` | SQL 超过 200000 字符 |
| `MULTI_STATEMENT` | 一次传了多条语句 |
| `NEED_CONFIRM` | 已生成确认页，等用户批准；不是失败，带 `confirmId` 再调 |
| `CONFIRM_NOT_FOUND` | 确认单不存在或令牌不匹配 |
| `CONFIRM_PENDING` | 确认页还没批准 |
| `CONFIRM_EXPIRED` | 确认单过有效期 |
| `CONFIRM_USED` | 确认单已执行过 |
| `CONFIRM_MISMATCH` | SQL 或连接与确认单不一致，确认单作废 |
| `DECLINED` | 用户拒绝 |
| `TOO_MANY_PENDING` | 待确认请求超过 20 个 |
| `AUTH_FAILED` | MySQL 账号/库权限被拒 |
| `CONNECT_FAILED` | 连不上 MySQL（拒绝连接、DNS、主机不可达） |
| `TIMEOUT` | 建连或查询超时 |
| `MYSQL_ERROR` | MySQL 返回的其他错误（表不存在、语法错误等） |

认证失败、连接被拒这类握手期错误会立即返回，不等查询超时；收尾时 `end` 不回来也会在 1 秒内强拆连接，不会让工具调用挂住。

业务层错误沿用引擎：`INVALID_VALUE`（缺参数/值非法）、`UNKNOWN_PARAM`（decisions/rows 引用了不存在的 key）、`UNSUPPORTED_TAG`、`UNSUPPORTED_PLACEHOLDER`、`RENDER_TIMEOUT`。`JSON`/CSV 侧：`INVALID_JSON`、`EMPTY_ARRAY`、`NO_COLUMNS`。

工具结果统一为 `content[0].text` 的 JSON 字符串；`ok:false` 时带 `isError:true`。

## 限制

- 单次 MCP 请求参数最多 1MB；扫描/渲染 SQL 最多 256KB。
- 单个 `foreach` / `-- @for` 最多 200 行，总行数最多 2000；渲染软超时 5 秒。
- 扫描/渲染/CSV 不连库、不读文件、不写 SQLite。`sqlfill_exec_confirm` 只在用户批准后连用户指定的 MySQL；
  确认页只监听 `127.0.0.1`，不对外网开放。
- `profile` 复用只在本机和 macOS/Linux 有效；Windows（DPAPI）与远端容器读不到桌面主密钥。
- `profile` 首次调用多一次建连探测：活库约几十毫秒，死了的库要等满 5 秒建连超时（结果缓存 60 秒）。
- 执行 SQL 最多 200000 字符；结果最多 500 行，模型样本最多 10 行。
- 查询超时靠服务端 `SET SESSION max_execution_time = 30000` 掐断只读语句（MySQL 5.7.8+）；
  旧版本缺这个变量时降级为客户端判定。写语句没有服务端止损，只有客户端 inactivity 超时。
- `SLEEP()` 这类可被信号唤醒的函数，被中断时返回 `1` 而不是报错，结果会像成功——这是 MySQL 行为，桌面端一致。

## 扩展一个新能力

1. 在 `pyapp/capabilities.py` 注册能力与 actions，给每个 action 写 `channels`；MCP 要用的动作必须 `requiresUi=false`。
   有真实副作用的动作落在 `confirm=true` 的 step 上时，必须声明 `confirmation`：桌面弹窗用 `ui`，MCP 两阶段用 `explicit`。
2. 在 `mcp/pyflow/handlers.js` 实现同名 handler，优先复用 `src/core` 的纯函数；执行类动作走 `mcp/pyflow/exec/`，不要在 handler 里另写连接逻辑。
3. 运行 `./pyenv/bin/python scripts/export-capabilities.py` 更新 `mcp/contract.json`。
4. 补三类测试：契约规则（Python）、MCP 工具与 handler（Vitest）、漂移守卫（快照 + 工具清单）。

漂移守卫：

- `tests/python/test_capabilities_contract.py::test_mcp_contract_snapshot_is_current`：快照过期即红。
- `tests/unit/mcp-pyflow.test.js`：工具清单、description、handler 覆盖与契约逐字对齐。

## 兼容入口

旧地址 `mcp/sqlfill/server.js` 仍可用，实现已委托给通用服务并过滤 `sqlfill` 能力；它的输入输出、错误码与本文一致，见 [sqlfill/README.md](sqlfill/README.md)。
