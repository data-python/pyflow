# sqlfill MCP server

把 pyflow 现有的 MyBatis / BeetlSQL 填充能力暴露成只读 MCP 工具，供 AI 对话框、agent 或脚本调用。

这个 server 不连数据库、不执行 SQL、不读项目文件、不读桌面页签状态；只接收调用方传入的 SQL 文本并返回渲染结果。

## 运行

```bash
# 仓库根目录
pnpm install
pnpm mcp:sqlfill
```

等价于：

```bash
node mcp/sqlfill/server.js
```

stdio server 的 stdout 只走 JSON-RPC，日志走 stderr；不要把普通日志打到 stdout。

### MCP 客户端配置

```json
{
  "mcpServers": {
    "pyflow-sqlfill": {
      "command": "node",
      "args": ["/path/to/pyflow/mcp/sqlfill/server.js"]
    }
  }
}
```

Windows 上把 `command` 换成 `node.exe` 的绝对路径即可；`args` 用仓库绝对路径。

## 工具

### `sqlfill_scan`

扫描模板，先看有哪些参数、条件、循环，以及每个节点稳定的 `kind@offset` key。

入参：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `mode` | `mybatis` / `beetlsql` | 是 | 模板方言，不接受 `beetl` 别名 |
| `sql` | string | 是 | 模板原文，最多 256KB |

出参：

```json
{
  "ok": true,
  "dynamic": true,
  "params": [{ "name": "id", "spec": "", "count": 1, "type": "unknown" }],
  "conditions": [{ "key": "if@120", "kind": "if", "test": "id != null", "line": 3 }],
  "loops": [{ "key": "foreach@300", "kind": "foreach", "item": "it", "collection": "rows", "line": 5, "fields": ["name"] }],
  "errors": []
}
```

`scan` 只扫描，不判断值是否齐全；`type` 为 `unknown` 时由调用方根据业务决定。

### `sqlfill_render`

按调用方给的值渲染最终 SQL，并返回假设清单。`ok:false` 时 `sql` 一定为 `null`，不会返回带残留 `#{}` 的半成品。

入参：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `mode` | `mybatis` / `beetlsql` | 是 | 模板方言 |
| `sql` | string | 是 | 模板原文，最多 256KB |
| `values` | object | 否 | `{name: {type, value}}`，类型见下表 |
| `decisions` | object | 否 | `{kind@offset: boolean | index | "otherwise"}`，覆盖条件默认值 |
| `rows` | object | 否 | `{kind@offset: [{field: {type, value}}]}`，循环行 |
| `options` | object | 否 | `escapeBackslash` 默认 `true` |

值类型：

| `type` | `value` | 生成 |
| --- | --- | --- |
| `string` | 字符串 | 单引号包裹，内部单引号转义 |
| `number` | 数字或数字文本 | 原样数字，必须是合法数字 |
| `date` | `YYYY-MM-DD` | 字符串字面量 |
| `datetime` | `YYYY-MM-DD HH:MM:SS` | 字符串字面量 |
| `boolean` | `true` / `false` | `TRUE` / `FALSE` |
| `null` | 忽略 | `NULL` |
| `identifier` | 字符串 | 原样插入，不加引号；非法内容报错 |

`options.escapeBackslash` 默认按 MySQL 习惯把反斜杠双写；明确知道目标连接开了 `NO_BACKSLASH_ESCAPES` 时传 `false`。

出参：

```json
{
  "ok": true,
  "sql": "SELECT * FROM t WHERE id = 42",
  "assumptions": [
    { "key": "if@120", "kind": "if", "test": "id != null", "line": 3,
      "state": "true", "action": "keep", "manual": false }
  ],
  "errors": [],
  "params": [{ "name": "id", "type": "number", "count": 1 }],
  "conditions": [{ "key": "if@120", "kind": "if", "test": "id != null", "line": 3 }],
  "loops": []
}
```

- `assumptions` 沿用现有三值语义：`state` 为 `true / false / unknown / none / rows`，`action` 为 `keep / drop / auto`；`manual:true` 表示调用方用 `decisions` 覆盖过。
- `params / conditions / loops` 是本次模板的扫描结果，方便调用方决定下一步。
- 条件判不了时默认关闭；调用方可以用 `scan` 返回的 key 显式覆盖。
- `foreach` / `-- @for` 不替调用方造集合；不传 `rows` 时补一行空字段，和桌面页一致。

## 稳定 key

- 条件与循环的 key 为 `kind@offset`，例如 `if@120`、`choose@240`、`foreach@300`。
- 同一个 SQL 文本不编辑时稳定；SQL 改了 offset 会移动，旧 key 自然失效，调用方重新 `scan`。
- 不暴露内部 `n1/n2` 节点编号。

## 错误码

| code | 含义 |
| --- | --- |
| `INVALID_MODE` | `mode` 不是 `mybatis` / `beetlsql` |
| `EMPTY_SQL` | SQL 为空 |
| `PARSE_ERROR` | 语法、引号、注释、片段引用等错误 |
| `UNSUPPORTED_TAG` | 不支持的标签或指令 |
| `UNSUPPORTED_PLACEHOLDER` | 不支持的 `${}` / Beetl 原生占位 |
| `UNKNOWN_PARAM` | `decisions` / `rows` 引用了不存在的 key |
| `INVALID_VALUE` | 数字、日期、布尔、identifier 或缺少参数 |
| `PAYLOAD_TOO_LARGE` | 超过 SQL、行数或 payload 上限 |
| `RENDER_TIMEOUT` | 渲染超过 5 秒软上限 |

错误对象包含 `code`、`message`、`offset`、`line`；`message` 是可读中文，`code` 才是稳定判断依据。

## 限制

- SQL 最多 256KB。
- 单次 MCP 请求 payload 最多 1MB。
- 单个 `foreach` / `-- @for` 最多 200 行；总行数最多 2000。
- 软超时 5 秒；超时不杀进程。
- 只读：不连数据库、不执行 SQL、不读文件、不写 SQLite。

## DeepSeek 试点

试点脚本会启动同一个 stdio server，把 `sqlfill_scan` / `sqlfill_render` 转成 DeepSeek 的 function tools，跑一轮“扫描 → 补参数 → 渲染”的闭环；不会执行生成的 SQL。

```bash
export DEEPSEEK_API_KEY=sk-...
pnpm mcp:sqlfill:pilot --sql-file ./some.sql "把 id 填成 42，列出条件"
# 或直接传 SQL
pnpm mcp:sqlfill:pilot --sql 'SELECT * FROM t WHERE id = #{id}' "id=42"
```

可选参数：

- `--model`：默认 `deepseek-flash`，也可用 `deepseek-v4-pro`。
- `--max-turns`：默认 6。
- `--json`：输出结构化事件，便于脚本消费。

默认使用 `https://api.deepseek.com`；需要改地址时设置 `DEEPSEEK_BASE_URL`。试点默认关闭 DeepSeek 的 thinking，避免额外的 `reasoning_content` 回传要求。

没有 `DEEPSEEK_API_KEY` 时脚本会直接提示并以退出码 2 结束，不会伪造调用结果。
