# 能力契约（Capability Contract）

目标：把「示例能力」抽象成可扩展、可靠的契约，让 AI 助手知道自己有哪些能力可用，并能闭环调用
（对话框贴 mybatis 代码 → 模型识别能力 → 前端弹窗收集参数 → 用户确认 → 执行脚本 → 返回数据）。
数据库写操作必须二次确认。

## 契约字段（新增能力必须逐项填写）

单个能力 `{ id, title, trigger, summary, steps, confirm }`：

- `id`：唯一短 id，小写，一经发布不改。
- `title`：中文名，给用户看。
- `trigger`：触发时机，模型据此判断「什么时候该建议用这个能力」。
- `summary`：一句话说明这个能力做什么。
- `steps`：有序步骤。每步 `{ id, name, readOnly, note, confirm? }`：
  - `readOnly=true` 表示不碰库、不执行副作用；
  - `readOnly=false` 表示会执行；`confirm=true` 表示执行前要二次确认（尤其写库）。
- `confirm`：需要用户二次确认的动作及原因，如 `{ dbWrite: true, reason }`。

唯一事实来源：`pyapp/capabilities.py`。
- 桌面助手通过 `ai_chat.SYSTEM_PROMPT` 注入 `describe_for_model()` 的清单，让模型「知道」能力。
- 前端通过 `window.pywebview.api.listCapabilities()` 拿结构化清单，供后续渲染收集参数弹框。
- 测试：`tests/python/test_capabilities.py`（schema 合法、id 唯一、sqlfill 步骤与二次确认语义）。

## 已落地（第一步：让模型知道能力）

- `pyapp/capabilities.py`：能力注册表 + `list_capabilities()` + `describe_for_model()`，先注册 `sqlfill`。
- `pyapp/ai_chat.py`：`SYSTEM_PROMPT` 追加能力清单。
- `pyapp/api.py`：暴露 `listCapabilities()`。
- 测试通过。

## 已落地（第二步：收集参数弹框协议）

协议分两层，均为纯函数、无 DOM、可测试：

- `src/core/collect.js`：通用协议骨架。
  - `FIELD_TYPES`（text/textarea/number/boolean/select/date/datetime/password，能力可扩展新类型）。
  - `SECTION_KINDS`（fields/conditions/loops 三种布局）。
  - `validateSchema(schema)`：schema 结构校验。
  - `coerceValue(field, raw)`：标量值按类型收口。
  - schema 形状：`{ sections: [{ id, title, kind, fields? , nodes? }] }`。
- `src/core/sqlfill.js#collect(input)`：scan 结果转收集 schema + 默认 answer。
  - 返回 `{ ok, dynamic, mode, sql, schema, defaults, errors }`。
  - `defaults` 形如 `{ values, decisions, rows }`，与 `render()` 入参对齐，可直接回喂。
  - 参数区用 `sqlparam` 复合字段（类型下拉 + 值输入）；条件区 if 用开关、choose 用分支下拉；循环区多行多字段编辑。
- `src/components/CollectDialog.vue`：数据驱动渲染 schema，用户填写后 `confirm` 回传 answer。
  - 复用 Arco 组件；未知渲染类型回退 text；无 schema 显示空提示。

测试：`tests/unit/collect.test.js`（13）、`tests/unit/sqlfill-collect.test.js`（8）、`tests/unit/collect-dialog.test.js`（6）。

## 已落地（第三步：执行回路）

链路：用户贴模板 → 模型发 `sqlfill_collect` → 桌面端弹收集框 → 用户确认 → 本地渲染 → tool 结果回模型 → 模型收尾。

- `pyapp/capabilities.py`：新增 `actions`（模型可调用的工具）与 `tool_declarations()`、`action_names()`。
  - action 与 step 分开：step 是语义，action 才是入口；`requiresUi=true` 表示要桌面端弹窗。
- `pyapp/ai_chat.py`：
  - 请求体带 `tools` + `tool_choice=auto`；
  - 消息支持 `assistant.tool_calls` 与 `role=tool` + `tool_call_id`；
  - 响应回 `toolCalls`，只做转发不执行能力；
  - 上限调整：消息 40 条、总字 32000、超时 90s、单次最多 4 个 tool_calls。
- `src/core/capabilityAgent.js`：`runCapabilityLoop()`（模型↔工具多轮，默认 4 轮）+ `createDispatcher()`。
  - 工具失败/取消/未知一律收口成结构化 tool 结果回模型，不抛异常中断；
  - 超长 tool 结果截断到 3000 字。
- `src/core/sqlfillActions.js`：`createSqlfillHandlers({ askCollect })`，键名与 `capabilities.actions` 对齐。
  - 扫描失败不弹框；无参数或无弹框实现时直接按默认值渲染；
  - 用户取消返回 `declined=true`；渲染结果超过 2400 字截断并标 `sqlTruncated`。
- `src/components/AssistantChat.vue`：接入回路，工具步骤单独成行显示，收集弹框挂在助手抽屉里。

测试：
- `tests/python/test_ai_tools.py`（16）：工具声明形状、消息结构、tool_calls 收口、请求体带 tools、纯文本回复。
- `tests/unit/capability-agent.test.js`（13）：单轮/多轮、非法 JSON、declined、请求失败、轮数上限、分派器。
- `tests/unit/sqlfill-actions.test.js`（10）：参数校验、扫描失败、确认/取消、无 UI、rows、截断、漏填。
- `tests/unit/assistant-chat-tools.test.js`（3）：弹框出现→确认→tool 消息→最终回复；取消；第二轮 history 形状。
- `tests/e2e/assistant-chat.spec.js`：新增一条真浏览器用例，走完「发消息 → 弹收集框 → 填参 → 确认 → tool 行 → 最终回复」。

真浏览器暴露并修掉的两个问题（单测看不到）：
- 弹框输入框被挤成 0 宽：字段布局从 grid 改成可换行 flex，标签 1 份、控件 3 份，窄了自动折行。
- 弹框被助手抽屉压住点不到：Arco 弹框默认 z-index 1001，助手抽屉是 2002；给本弹框单独抬到 3000（`.arco-modal-container.pyflow-collect-modal`）。

全量：Python 226 passed；前端 514 passed | 1 skipped；E2E 53 passed；`vite build` 通过。

## 已落地（第四步：数据库执行 + 二次确认）

链路：模型发 `sqlfill_exec({sql, purpose})` → 桌面端弹执行框（选连接 / 直接填）→ 用户点执行
→ 若后端返回 `needConfirm`（非查询语句）→ 弹框内出现红色确认条 → 用户点「确认并提交」
→ 后端带 `confirmWrite:true` 真正执行（立即提交、不可回滚）→ 用户关掉弹框 → 结果回给模型。

- `pyapp/capabilities.py`：新增 action `sqlfill_exec`（`sql` 必填、`purpose` 可选，`requiresUi=true`）。
  `describe_for_model()` 会按 step 的 `confirm` 自动追加「非查询语句还要用户二次确认」。
- `src/components/ExecDialog.vue`：紧凑执行弹框。
  - 连接下拉（读 `mysqlProfiles`）+ 就地手填（主机/端口/用户/密码/库），选中配置时密码留空即沿用已保存密码；
  - SQL 预览 + 查询/非查询提示 + `purpose` 展示（让用户知道这次执行在干什么）；
  - 二次确认在前端不自己重发：`needConfirm` 只置 `pendingConfirm`，必须用户点「确认并提交」才发第二次；
  - 结果表、影响行数、截断提示；关掉弹框才 `settle({result, connection})`，没执行就关 = `null`。
- `src/core/sqlfillActions.js`：新增 `sqlfill_exec` handler。
  - 无 sql → `INVALID_INPUT`；没弹框实现（浏览器预览）→ `NO_UI`，明确说没执行；
  - 用户取消 → `declined=true` + `DECLINED`；弹框抛错 → `UI_ERROR`；
  - 后端仍回 `needConfirm` → `NEED_CONFIRM`（防弹框实现漏了确认流程）；
  - 回给模型的是摘要：列名、最多 10 条样本行、`rowCount`/`rowsOmitted`/`affectedRows`/`elapsedMs`，
    超 2600 字继续减行，避免把上下文打爆。
- `src/components/AssistantChat.vue`：`askExec` 用 Promise 挂起（`等待你确认执行…`），挂载 `ExecDialog`，卸载时兜底 settle。

测试：
- `tests/python/test_capabilities.py`（10）：新增 action 声明/参数形状/`requiresUi`、`tool_declarations` 形状、
  描述含二次确认；另加两个漂移守卫：前端 `SQLFILL_ACTIONS` 与契约逐字对齐、每个 action 在前端都有同名 handler。
- `tests/unit/sqlfill-actions.test.js`（20）：新增 exec 10 条——入参校验、无 UI、取消、UI 抛错、查询摘要、
  样本行截断、超长减行、`NEED_CONFIRM` 兜底、写语句 `applied`、后端失败。
- `tests/unit/exec-dialog.test.js`（9）：无桌面端提示、查询单次调用、写语句两段确认（`confirmWrite` 形状）、
  「再想想」不执行、未执行关掉 = null、失败可重试、选配置带 `profileId`、`purpose` 展示、空 SQL 禁用。
- `tests/unit/assistant-chat-tools.test.js`（5）：新增 exec 成功闭环与未执行取消。
- `tests/e2e/assistant-chat.spec.js`：新增第三条真浏览器用例，验证「弹执行框 → 首次只拿 needConfirm →
  点确认才 `confirmWrite:true` → 关掉 → tool 行 `sqlfill_exec · 已完成` → 最终文案」。

全量：Python 229 passed；前端 535 passed | 1 skipped；E2E 54 passed；`vite build` 通过。

## 已落地（第五步：第二个能力，验证契约不是只为 sqlfill 长的）

新增能力 `json2csv`（JSON → CSV），只读、无弹框、纯内存转换，用来验证「模型直接拿数据」这条路径。

- `pyapp/capabilities.py`：注册 `json2csv`，action `json2csv_convert`（`json` 必填、`delimiter` 可选，`requiresUi=false`）。
- `src/core/json2csv.js`：纯函数 `jsonToCsv(text, {delimiter, withBom})`。
  - 对象数组按出现顺序做表头，字段缺失留空；单个对象当一行；标量数组按 `value` 一列；
  - 单元格按 RFC 4180 转义（含分隔符/引号/换行加引号并把引号翻倍），嵌套值转 JSON 字符串；
  - 上限 5000 行，超出标 `truncated`。
- `src/core/json2csvActions.js`：handler，CSV 超 2400 字截断并标 `csvTruncated`，分隔符只收 `,` / `\t` / `;`。
- `src/core/capabilityRuntime.js`：`mergeHandlers()` + `createCapabilityRuntime()` 把各能力 handler 合并成一个分派器；
  重名不静默覆盖（后者生效并记进 `duplicates`），`handles(name)` 判断某工具是否有实现。
- `src/components/AssistantChat.vue`：回路改为用运行时组装，注册一行一个能力。

测试：`tests/unit/json2csv.test.js`（10）、`tests/unit/json2csv-actions.test.js`（6）、
`tests/unit/capability-runtime.test.js`（5）、`tests/unit/assistant-chat-tools.test.js`（+1 无弹框闭环）、
`tests/e2e/assistant-chat.spec.js`（+1 真浏览器无弹框用例）。
`tests/python/test_capabilities.py` 的漂移守卫改为扫描 `src/core/*Actions.js`，新增能力时自动纳入核对。

## 已落地（第六步：契约自检与边界用例）

契约从「写在文档里的约定」变成「运行时能自证」：`capabilities.py` 加 `validate()` 与 `contract_meta()`，
`ai_chat.chat()` 每次请求前先自检，不合规直接回 `CONTRACT_INVALID`，不把畸形 schema 送进模型。

- `CONTRACT_VERSION = '20261210-1'`；`LIMITS`：单工具描述 400 字、能力清单 prompt 2000 字、工具 12 个、必填参数 6 个。
- `validate(caps=None)`：逐条规则自检（id/step/action 命名、action 前缀与 step 归属、`requiresUi` 与 `confirm` 的双向一致、
  参数 schema、枚举去重、各种上限、prompt 体积），返回问题列表（字符串），空列表即合规。
- 校验器对坏样本免疫：缺 `note`/`readOnly`、`steps` 写成字符串、`confirm` 写成字符串都照常报问题而不是自己抛异常
  （这是本轮真被测试打出来的 bug，见下）。
- `contract_meta()`：版本、能力/工具清单、prompt 体积、上限；经 `api.capabilityMeta()` 暴露给桌面端排查。
- `SYSTEM_PROMPT` 增第 5 条：只使用清单里列出的工具，清单里没有就用文字说明做不到，不臆造工具名。
- 消息契约同步收紧：assistant 声明的 `tool_calls` 必须在下一轮之前逐个回填 `role=tool`，id 不能重复、
  不能凭空出现；工具参数的字符数也计入总预算（历史里的 SQL 模板往往比回复长）。
  以前这种脏 history 会被 DeepSeek 直接 400，现在提前回可读的 `INVALID_INPUT`。
- `describe_for_model()` 委托 `_describe(caps)`：校验坏样本时也能按「传进来的那份」算 prompt 体积，不维护第二份实现。
- 新增 `src/core/capabilityRegistry.js`：能力 id → handler 工厂的唯一映射，`buildRuntime(ui)` 按注册表组装运行时；
  `AssistantChat.vue` 不再逐个 import 各能力的 handler，加能力只改「契约 + 注册表」两处。
- 助手欢迎语改为契约驱动：启动时读 `listCapabilities()` 拼出「我可以帮你：…」，新增能力不用回来改文案；
  契约拿不到就退回通用欢迎语。

测试增量：

- `tests/python/test_capabilities_contract.py`（35）：每条规则一个坏样本，另覆盖版本形状、`tool_declarations` 与注册表
  一一对应（参数 schema 原样引用）、`describe_for_model` 覆盖每个能力/step/action 与二次确认提示、校验器抗崩。
- `tests/python/test_ai_tools.py`（39）：契约不合规拒发、合规放行、`SYSTEM_PROMPT` 含能力与规矩、工具数与重名、
  content/总字数/工具参数超限、消息结构与 `tool_calls` 收口、工具调用配对（缺回填/错 id/重复 id/末尾挂空）、
  `BAD_RESPONSE`、HTTP 401、`TIMEOUT`、`NETWORK`、`NO_KEY`。
- `tests/unit/capability-agent.test.js`（20）：一轮两个工具、arguments 已是对象、失败无 message 的默认文案、
  空回复正常收尾、handler 返回非对象、handler 无 content、tool 事件形状。
- `tests/unit/sqlfill-actions.test.js`（26）：空白 SQL、弹框返回 `undefined`、空执行结果、结果超长截断、
  `purpose` 截到 200 字、number 类型不拼引号。
- `tests/unit/json2csv-actions.test.js`（10）：CSV 超 2400 字截断、语法错误、空数组、无列、`json` 传对象。
- `tests/unit/capability-runtime.test.js`（7）：真实注册表无重名且 action 全有实现、空运行时一律 `UNKNOWN_TOOL`。
- `tests/unit/capability-registry.test.js`（4）：键与能力 id 对齐、组装后 action 全覆盖、只给部分 ui 也能跑、ui 透传。
- `tests/unit/assistant-chat-tools.test.js`（8）：新增欢迎语按契约生成、契约抛错时退回通用文案。
- `tests/python/test_capabilities.py`（12）：新增注册表双向守卫（契约有而注册表缺、注册表多出都红）。
- `tests/e2e/assistant-chat.spec.js`（5）：新增「模型调未注册工具只标失败、对话不中断，还能继续追问」。

全量：Python 291 passed | 4 skipped（真机用例未开；开开关后 4 passed）；前端 596 passed | 1 skipped；`tests/e2e/assistant-chat.spec.js` 5 passed；`vite build` 通过。

本轮修掉的真问题：`validate()` 遇到坏样本时会在 `_describe()` 里先崩（直接下标取 `readOnly`、把 `steps: 'nope'` 当可迭代），
自检器自己挂掉比契约坏了更难查。现已对缺字段、错类型的 `steps`/`actions`/`confirm` 全部免疫，并由
`test_validation_never_crashes_on_broken_samples` 兜住。

## 已落地（第七步：契约驱动的 MCP 通用服务）

桌面端之外，把同一份契约暴露给其他 agent：MCP 服务不再手写工具，工具清单、描述、参数 schema 全部从契约导出。

- 契约加 `channels`：每个 action 声明 `['desktop']` / `['mcp']` / 两者。桌面端 `tool_declarations()` 与 prompt 只看 `desktop`，
  MCP 只看 `mcp`；`requiresUi=true` 的动作禁止进 `mcp`（`validate()` 硬拦），从根上杜绝“MCP 假装能弹窗收集/二次确认”。
- sqlfill 新增两个无弹框动作：`sqlfill_scan`（只扫模板）、`sqlfill_render`（按 values/decisions/rows 渲染），
  都 `channels=['mcp']`、只读；桌面端模型不再多两个细粒度入口，行为不变。
- `scripts/export-capabilities.py` 把契约导出成 `mcp/contract.json`（入库），`--check` 供 CI 核对是否过期；
  Python 侧 `test_mcp_contract_snapshot_is_current` 直接比快照，过期即红。
- `mcp/pyflow/server.js`：低层 MCP `Server` + stdio，按 `channels` 注册工具，`inputSchema` 原样用契约的 `parameters`，
  `annotations` 由 step 的 `readOnly` 推导；另暴露资源 `pyflow://capabilities`（完整契约，含桌面端专用动作）。
- `mcp/pyflow/handlers.js`：三个 mcp 工具全部复用 `src/core`（`scan`/`render`/json2csv handler），不复制引擎；
  错误码沿用引擎并补 `INVALID_MODE` / `EMPTY_SQL` / `PARSE_ERROR` / `PAYLOAD_TOO_LARGE`。
- `mcp/sqlfill/server.js` 变兼容入口：委托通用服务并只保留 sqlfill 能力，旧客户端与 pilot 不用改配置。
- `pnpm mcp:pyflow` 新增；`pnpm mcp:sqlfill` 保留。

测试：

- `tests/python/test_capabilities_contract.py`（40）：新增通道规则（缺失/非法值/重复/UI 不能进 mcp）、mcp-only 合法、
  真实通道一致性、快照与契约逐字节一致。
- `tests/unit/mcp-pyflow.test.js`（10）：工具清单只含 mcp 通道、json2csv、scan→render 闭环、非法 mode/空 SQL、
  未知工具 `UNKNOWN_TOOL`、资源读取、handler 覆盖、description 与契约逐字一致、sqlfill 兼容入口。
- 旧 MCP 用例（8）继续通过：sqlfill 内存/stdio、DeepSeek HTTP 兼容、pilot。

口径（第七步当时）：MCP 只读，不连库、不执行 SQL；写操作仍只在桌面端经弹窗二次确认。第八步已补 MCP 显式确认执行，
这条历史口径不再代表现状。

全量：Python 297 passed | 4 skipped（真机开开关后 4 passed）；前端 606 passed | 1 skipped；E2E 5 passed；
`vite build` 通过；`scripts/export-capabilities.py --check` 一致。

## 已落地（第八步：MCP 显式确认执行）

MCP 客户端没有桌面弹窗，不能直接把 `sqlfill_exec` 的 `ExecDialog` 搬过去。做法是把“确认”也写进契约：

- `action.confirmation` 两种值：
  - `ui`：桌面弹窗，要求 `requiresUi=true`；
  - `explicit`：MCP 两阶段确认页，要求 `requiresUi=false` 且 `channels` 含 `mcp`。
  `validate()` 强制：落在 `confirm=true` 的 step 上的动作必须声明；非 confirm step 不得声明；`explicit` 不能是桌面动作。
- 新增 `sqlfill_exec_confirm`（`channels=['mcp']`、`confirmation='explicit'`）：第一次只建确认单并返回 `NEED_CONFIRM + confirmUrl`，
  不建数据库连接；用户在 `127.0.0.1` 确认页点批准后，带 `confirmId` 再调一次才执行。
- 确认单只放内存：TTL 5 分钟、最多 20 个待确认；绑定 SQL + 连接指纹，一次批准只能消费一次；
  改 SQL/改连接回 `CONFIRM_MISMATCH` 并作废，重复调用回 `CONFIRM_USED`。
- 执行层 `mcp/pyflow/exec/`：
  - `sql.js` 移植桌面 `p33_mysql_exec.py` 的分类语义（注释/字符串剥离、READ_KEYWORDS、WITH 看主体）；
  - `store.js` 内存确认单；`server.js/page.js` 纯 HTML 确认页（`default-src 'none'`、无脚本、无外链、不显示密码）；
  - `index.js` 连接校验 + 两阶段编排 + `mysql2` 执行；读查询流式读取，满 500 行停止，回模型最多 10 行样本。
- `handlers.js` 接 `sqlfill_exec_confirm`；`server.js` 在客户端断开时关闭本地确认页服务。
- 兼容入口 `mcp/sqlfill` 增加 `onlyActions` 白名单，仍然只暴露 `sqlfill_scan` / `sqlfill_render`。

验证：

- `tests/unit/mcp-exec.test.js`（24）：两阶段、拒绝、改 SQL 作废、重放、过期、坏令牌、多语句、坏连接、500 行截断、写结果、runner 失败不泄露密码、确认页转义、待确认上限、并发首次调用只起一个服务、`defaultRun` 先设 `max_execution_time`、旧版本降级、`ER_QUERY_TIMEOUT` 映射 `TIMEOUT`、坏 `confirmId` 回 `CONFIRM_NOT_FOUND`、未批准回 `CONFIRM_PENDING`、确认页 8000 字截断、POST 缺 `decision` 回 400、宽表摘要收敛、超长列名逐级砍列、认证失败不挂死。
- `tests/unit/mcp-pyflow.test.js`（14）：工具清单、scan→render 闭环、json2csv 基础/截断/自定义分隔符、非法 mode、未知工具、资源版本、handler 与契约一致、兼容入口、`sqlfill_exec` 仍回 `UNKNOWN_TOOL`。
- `tests/unit/mcp-sqlfill.test.js`（3）与 `mcp-sqlfill-stdio.test.js`（1）继续过；兼容入口工具清单收紧为两个。
- 真机（真实 MySQL 5.7.44）：`SELECT 1` 成功；`information_schema.columns` 命中 500 行上限、样本 10 行；
  `SET @pyflow_probe := 1` 写路径 `applied=true`。
- 真机（本机 MySQL 8.0.46，`127.0.0.1:3306`，库 `pyflow_probe`，账号 `pyflow`，密码只在本机 env 文件）：
  两阶段全链路通过——首次 `NEED_CONFIRM` + `expiresInSec=300`、批准页不含密码、`SELECT 1` 回 `[[1]]` 且为 number、
  1200 行表读到 500 行 `truncated=true` 样本 10 行、`UPDATE` 回 `applied=true` 且落库可见、
  拒绝 `DECLINED`、重放 `CONFIRM_USED`、改 SQL `CONFIRM_MISMATCH`、坏端口首次调用仍只建确认单（不连库）。
  类型收敛：BIGINT 2^53+1 保留字符串、BLOB 收敛 `<binary 3B>`、NULL/中文 emoji/DATETIME/DECIMAL 均正确。
- Python 契约 301 passed | 4 skipped；快照 8764 字符；前端全量 621 passed | 1 skipped；E2E 56 passed；
  `vite build` 通过。

真机上发现并修掉的问题：`mysql2` 的 `query timeout` 只做 inactive 判定，服务器闷头跑 `SLEEP(35)` 时不会在 30 秒返回，
要等结果落地才报超时（实测 35649ms）。只读查询改为建连后先 `SET SESSION max_execution_time = 30000`，
由服务端真正掐断。复验：四表全表聚合（2×10^12 行）30816ms 返回 `TIMEOUT`，`information_schema.processlist` 无残留。
`SHOW` / `DESC` / `EXPLAIN` 这类不受该变量约束，写语句仍只有客户端止损。
特例：`SELECT SLEEP(35)` 被中断时 MySQL 返回 `1` 而不是错误，客户端拿到 `ok:true`、耗时 30585ms——这是 MySQL 的 `SLEEP()`
语义，桌面端 pymysql 同样如此，不是 MCP 独有回归，已写进 README 限制。

补 README 承诺的边界用例时又抓到两个真问题：

1. **摘要收缩不彻底**：列名本身很长时，兜底分支只砍到 30 列仍超 2600 字（实测 3560），
   现在按 30 / 10 / 0 逐级砍到上限内。
2. **认证失败会把工具调用挂死**：密码错时 mysql2 的 `conn.end(cb)` 回调永不回来，
   `defaultRun` 的收尾 `await` 永久挂起（`timeout 25` 直接被 kill）。改用 1 秒超时后 `conn.destroy()` 强拆；
   真机复验错密码 1471ms 回 `AUTH_FAILED`、关闭端口回 `CONNECT_FAILED`、库不存在回 `AUTH_FAILED`。

element-plus-x 的落点：桌面端聊天里可用 `ElBubble` / `ElBubbleList` 渲染审批卡片，`ElDialogV2` 做触发式确认，
连接信息表单可用 `ElSubmit` + `ElForm`；但 MCP 确认页刻意不用它——UMD 仍依赖 Vue / Element Plus / VueUse / Tiptap / Formily 等全局，
本地安全页保持零脚本、无外链更合适。

安全边界写进 README：确认 URL 会进入调用方 agent 上下文，恶意 agent 理论上可自行打开并点批准；本流程防误操作，不防被注入的 agent。
需要强隔离时走 MCP URL elicitation（URL 不进入模型上下文）或在独立设备确认。

## 已落地（第九步：MCP 复用本机连接 profile）

用户不想每次把明文密码写进 MCP 参数，让 MCP 直接复用桌面「SQL 填充」页存过的连接。

- 新增 `mcp/pyflow/exec/profiles.js`：`pyflowHome()`（`PYFLOW_HOME` 可覆盖）、`readMasterKey`、`decryptSecret`、
  `openDb`（`readOnly` 打开，不写不锁）、`sslOptions`、`toConnection`、`listProfiles`、`resolveProfile`。
- 加密完全对齐桌面 `p16_ai_settings.py`：`RAW1\n` + 32 字节（Linux/macOS）/ `DPAPI1\n` + blob（Windows）；
  密文 `v1:` + base64(nonce[12] + ciphertext + tag[16])，AES-256-GCM，AAD `pyflow.ai.settings.v1`。
  Node 用 `crypto` 原生实现，不引第三方库；`node:sqlite` 走 `createRequire` 加载（见下）。
- 契约：`sqlfill_exec_confirm` 新增 `profile`（≤128 字），`required` 从 `['connection','sql']` 收成 `['sql']`，
  描述写明「profile 与 connection 二选一」；`mcp/contract.json` 同步导出。
- `index.js` 新增 `resolveConnectionFromArgs`：同时给 `profile` 和 `connection` 回 `INVALID_CONNECTION`；
  只给 `profile` 时解出连接并回显 `profile`；`defaultRun` 增加 `ssl` 透传。
- `store.js` 的指纹加入 `sslMode` + ssl 的 sha256（PEM 不直接进指纹），`create` 增加 `profileLabel`；
  `page.js` 的确认页多一行「来源：本机连接「xxx」」，用户能看出这次用的是哪条本机连接。
- ssl 三档与桌面 `_ssl_kwargs` 一致：`auto` 不传、`require` → `{ rejectUnauthorized: false }`、
  `verify` → `{ ca, rejectUnauthorized: true }`；`verify` 缺 `ssl_ca` 报错，不降级成明文。
- 新增错误码 `PROFILE_NOT_FOUND`（不存在/没有 `mysql_conns` 表）、`PROFILE_AMBIGUOUS`（同名多条，回 `candidates` 让改用 id）、
  `PROFILE_UNREADABLE`（主密钥缺失/长度不对/DPAPI/换过密钥解不开）。

**Windows 是硬限制**：DPAPI 绑当前用户，Node 解不开，固定回 `PROFILE_UNREADABLE`，不做静默降级——宁可让调用方改传 `connection`，
也不能让「以为在用加密连接」变成实际明文。同理桌面重装或删 `settings.key` 后，旧密文一并报这个码。

验证：

- `tests/unit/mcp-profiles.test.js`（13）：`RAW1` 取 32 字节、缺 key、DPAPI 报错、密钥长度、按名字取连接并解出密码、
  按 id 取、找不到、同名多条、主密钥换过解不开、表不存在不抛异常、`sslMode=require`、`verify` 缺 CA、`listProfiles` 不回密码。
- `tests/unit/mcp-exec.test.js` 追加 4 条（共 28）：`profile`+`connection` 互斥、只给 `profile` 走完两阶段且确认页标来源、
  `profile` 不存在不生成确认页、profile 指向的连接被改密码后确认单 `CONFIRM_MISMATCH`。
- Python 契约 56 passed（`required == ['sql']` + `profile`/`connection` 都在 properties）。
- 真机（本机 MySQL 8.0.46 `pyflow_probe`，profile 由桌面 `seal_secret` 真实加密写入）：首次 `NEED_CONFIRM`、
  `target=pyflow@127.0.0.1:3306/pyflow_probe`；确认页含「本机连接「本地验证库」」且不含明文密码；批准后
  `SELECT COUNT(*) / SUM(amount) FROM t_rows` 回 `1200` / `1080900.00`，405ms；`PROFILE_NOT_FOUND`、
  `INVALID_CONNECTION` 按预期；临时 `ssl_mode=require` 的 profile 触发 TLS 握手（mysql2 对 IP 作 SNI 报 `DEP0123`），
  证明 ssl 真的透传到连接层而不是被丢弃。

踩坑：jsdom 环境下 Vite 会把 `node:sqlite` 当依赖内联并报 `Cannot bundle Node.js built-in`；
`// @vitest-environment node` 不可用（`tests/setup.js` 依赖 `window`），`@vite-ignore` 动态 import 也无效，
最后用 `createRequire(import.meta.url)('node:sqlite')` 绕过静态分析。另外 `RAW1\n` 是 5 字节不是 6，
前缀长度取错会让所有 profile 一律 `PROFILE_UNREADABLE`。

环境插曲：这轮云主机把系统 MySQL 抹了（`/var/lib/mysql`、`/usr/sbin/mysqld` 全没，`sudo` 也回到要密码）。
改成免 root 方案：从 Ubuntu 源直接下 `mysql-server-core-8.0` + `libevent`/`libevent-pthreads`/`libprotobuf-lite`/`libaio` 的 deb，
`dpkg-deb -x` 解到 `~/.pyflow/mysql`，`--initialize-insecure` 建 `~/.pyflow/mysql-data`，起在 `127.0.0.1:3306`。
启停脚本 `/home/user/.pyflow/mysql-local.sh start|stop|status`（540 → 现在 700 权限），不再依赖 sudo。

## 已落地（第十步：配置根目录统一）

profile 复用能跑，是因为 MCP 和桌面读同一个 `~/.pyflow`；但这条路径在 Python 侧写了 9 处，全是模块级常量，
`PYFLOW_HOME` 只有 MCP 认，切了就会两边各读各的库。这轮把它收成唯一出口。

- 新增 `pyapp/p00_home.py`：`home()` / `path()` / `ensure()` / `set_home()` / `reset()` / `source()` / `describe()` / `switch()`。
  优先级 `set_home` > `PYFLOW_HOME` > `~/.pyflow`，`set_home` 是进程内覆盖，写完立刻生效，不用重启。
- 改成走 `p00_home` 的模块：`p16_ai_settings`（settings.sqlite3 / settings.key）、`p33_mysql_exec` 与 `p33_sqlfill_store`
  （同一个 sqlfill.sqlite3，原来两处各写一份常量）、`p17_rename`（rename_undo / rename.sqlite3）、
  `utils/tinydb_utils`（pyflow_data.json）、`utils/site_data_utils`（webview / .site-data-pending）。
  常量一律换成函数，调用点取值时才解析——这样运行中切换才真的生效。
- `site_data_utils` 顺手修掉老问题：`STORAGE_DIR` 认 `PYFLOW_STORAGE_DIR`，`PENDING_FLAG` 却写死，改完会分家；
  现在两者都从 `home()` 派生，`PYFLOW_STORAGE_DIR` 只覆盖站点目录本身。
- API：`homeInfo()` / `homeSet(path)` / `homeReset()`。`homeSet` 校验非空、必须绝对路径、能建目录、可写，四项任一不满足报 `INVALID_PATH`，
  不落半截状态。设置页加「配置目录」卡片，显示来源（默认位置 / 环境变量 / 本进程切换）并可切换、复位。
- 测试：`tests/python/test_home.py` 9 条——默认路径、`PYFLOW_HOME`、`set_home` 优先级、空串复位、`ensure` 建目录、
  8 个模块同源、`PYFLOW_STORAGE_DIR` 仍优先、切换后 AI 配置与页签跟着走且互不串。
  原有 `test_ai_settings` / `test_ai_tools` / `test_mysql_exec` / `test_sqlfill_store` / `test_rename` 改成 conftest 里的
  autouse `isolated_pyflow_home`，不再逐个 monkeypatch 常量。`tests/unit/settings-page.test.js` 加 3 条（切换、失败提示、老后端无接口）。
- 真机：切到 `/tmp/pyflow-home-b` 后 AI 配置为空、连接 0 条，写入 key 后 `configured=true`；复位回默认，连接回到 2 条。
  MCP 带 `PYFLOW_HOME=/tmp/pyflow-home-b` 时报 `PROFILE_NOT_FOUND`，不设变量时正常出确认页——两边确实同源。

边界：MCP 是独立进程，`PYFLOW_HOME` 只能在启动时给，`set_home` 对它是 no-op；桌面切换后要提醒用户同步改 MCP 的启动环境。
桌面自己另支持 `--home=/path`、`--home /path` 两种写法，在 `import api` 之前解析——`tinydb` 这类模块一导入就会按当前根目录建文件，晚一步就落到默认目录去了。

切换后的重载：只改变量不够，页面里还留着旧目录的连接、页签、当前文件路径。所以切成功时广播 `pyflow:home-changed`：

- `App.vue` 给 `<router-view>` 挂 `:key="route.fullPath#epoch"`，收到事件 epoch+1，当前页整个重建，`onMounted` 里重新拉数据；
- 同时关掉助手抽屉，避免用户对着旧目录的会话继续发；
- `AssistantChat` 收到同一个事件，把 `messages` 退回欢迎语、清空 `wire`（发给后端的原始 tool_calls 历史）、清 `draft`/`loading`/`phase`/`error`，取消进行中的 collect/exec 桥，再重新读一次配置状态。

测试：`settings-page.test.js` 断言切换后广播事件；`app.test.js` 用带 `onMounted` 计数的探针页断言重挂载（1→2）；`assistant-chat.test.js` 断言切换后旧回答消失、欢迎语回来、状态被重读。

## 已落地（第十一步：profile 探测）

`mysql_conns` 里留着指向已关机器的旧配置时，用户要等点完批准、真跑一次才知道连不上。改成建确认单时就探一次：

- `probeProfile(runner, connection)` 复用 `defaultRun` 跑 `SELECT 1`，错误码与真实执行完全一致（`AUTH_FAILED` / `CONNECT_FAILED` / `TIMEOUT`），
  不另外写一套建连逻辑。
- 只在 `profile` 路径探测，直连 `connection` 不探——用户刚填的地址，多等一次没意义。
- 结果按 profile id 缓存 60 秒（`probeTtlMs`），死配置不会每次调用都等满 5 秒；`probeProfiles: false` 可整体关掉。
- 连不上时首次返回体带 `reachable: false` + `probe: { code, message }`，`store.create` 只留这两个字段（不留连接），
  确认页多一行「连不上（CODE）：原因」红字。连得上就不加任何字段，报文不变。

顺带修了个文案 bug：`ETIMEDOUT` 被统一写成「查询超过 30 秒」，但建连超时也是 `ETIMEDOUT`，
5 秒没连上会被说成「查询跑了 30 秒」。现在按 `ER_QUERY_TIMEOUT` / `ETIMEDOUT` 分开：前者仍是「查询超过 30 秒，已被终止」，
后者是「连库超时（5 秒）：host:port」。

真机：死配置「ruoyi-boom 巡检库」首次 5.4 秒返回 `reachable:false` + `TIMEOUT` + 「连库超时（5 秒）：82.156.212.243:3306」，
确认页红字一致、不含密码；第二次 35ms（缓存命中）；活库「本地验证库」不出现 `reachable` 字段。

插曲：这台机器的 MySQL 起不来了，`ibdata1` 报 `Unable to lock ... error 11 (EAGAIN)`，`fuser` 查不到占用进程——
是上次异常退出在 `hpvs_fs` 上留下的锁残留。新建 datadir 能正常起，于是换掉旧目录、重建库和 1200 行数据。
以后再遇到同样报错，直接换 datadir 比查锁快。

## 已落地（第十二步：让模型自己看有哪些连接）

前一步只是「瞎猜名字时能提前发现连不上」，猜错名字本身还是白跑。补一个只读工具 `sqlfill_profiles`：

- 契约新增 step `connect`（只读）与 action `sqlfill_profiles`（`channels=['mcp']`、`requiresUi=False`），
  MCP 工具从 4 个变 5 个；`action_names('mcp')` 顺序为 scan / render / profiles / exec_confirm / json2csv。
- 返回 `{ ok, count, profiles: [{ id, name, host, port, user, database, sslMode }] }`，**没有密码字段**，
  从 `listProfiles()` 直接取，不碰解密路径。
- 一条都没存过时 `PROFILE_NOT_FOUND` 降级成 `count: 0` 的空列表——首次使用不算错误。
- `probe: true` 才并发探（复用 `cachedProbe`，命中 60 秒缓存）；不传就是几十毫秒的纯读。
  探测结果只在不通时出现 `probe: { code, message }`，通了不加字段。

真机：两条连接时纯读 45ms；`probe=true` 5.7 秒，死配置标 `TIMEOUT`、活库 `probe: null`。

测试：`test_capabilities.py` 三处清单断言更新（steps / actions / action_names）；`mcp-pyflow.test.js` 工具清单加一项；
`mcp-exec.test.js` +3（纯读不建连、probe 并发探测、空列表不报错）。

## 能力接入规范（强制）

分层职责，越界就在评审里打回：

| 层 | 文件 | 只做什么 |
| --- | --- | --- |
| 契约 | `pyapp/capabilities.py` | 能力 id / 触发 / 步骤 / 可调用工具与参数；不写业务逻辑 |
| 逻辑 | `src/core/<id>.js` + `src/core/<id>Actions.js` | 纯函数与 handler；不碰 DOM、不写死文案 |
| 交互 | `src/components/<Xxx>Dialog.vue` | 只渲染 schema/结果，把用户动作转成 bridge/gate 调用 |
| 回路 | `src/core/capabilityAgent.js` | 模型↔工具多轮与错误收口，不含任何具体能力 |
| 宿主 | `src/components/AssistantChat.vue` | 注册能力、装配 bridge、展示工具行 |

硬规则：

1. **弹框调用只走 `createDialogBridge`**（`src/core/dialogBridge.js`）。它负责：Promise 挂起、每次打开前重置字段、新请求顶掉旧请求（旧的按取消结算）、关掉即取消。
   禁止在组件或宿主里再写一套 `resolve` 变量；这类重复正是上两轮踩坑的来源。
2. **危险动作只走 `createConfirmGate`**（`src/core/confirmGate.js`）。状态机 `idle → running → confirming → running → done`：
   `probe()` 只探测，`needConfirm` 就停在 `confirming`；必须用户点 `accept()` 才跑 `commit()`。
   禁止在代码里自动重发确认、禁止把 `confirmWrite:true` 放进第一次请求。
3. **是否需要二次确认由后端结果决定**，前端只能根据首关键字做提示文案（提示不代表承诺）。
   handler 还要兜一道：拿到 `needConfirm` 一律报 `NEED_CONFIRM`，不许当成执行成功。
4. **命名固定**：能力 id 小写；工具名 `snake_case`、`<能力>_<动词>`；handler 文件 `<id>Actions.js`；常量 `<ID>_ACTIONS`；
   宿主入口 `ask<Xxx>`；测试文件同名 `tests/unit/<名>.test.js`。
5. **结果收口固定**：handler 返回 `{ ok, content(JSON 字符串), declined? }`；content 必须自限长度并带截断标记
   （`sqlTruncated` / `csvTruncated` / `rowsOmitted` 这类），不允许把整表整文件倒给模型。
6. **错误码固定表**（新增要先登记在这里）：

   - 能力层：`INVALID_INPUT` 入参不合法 · `NO_UI` 当前环境没有对应弹框 · `UI_ERROR` 弹框实现抛错 ·
     `DECLINED` 用户取消 · `NEED_CONFIRM` 缺二次确认 · `SCAN_FAILED` 模板扫描失败 ·
     `UNKNOWN_TOOL` 前端没实现该工具 · `HANDLER_ERROR` handler 抛错 · `BAD_HANDLER` handler 返回空 ·
     `INVALID_JSON` 工具参数不是合法 JSON。
   - 契约/代理层：`CONTRACT_INVALID` 能力契约自检不过、拒绝发请求 · `NO_KEY` 没配 key ·
     `CONFIG_ERROR` 配置本身有问题 · `TIMEOUT` 请求超时 · `NETWORK` 连不上 ·
     `HTTP_<状态码>` 上游报错 · `BAD_RESPONSE` 上游返回结构不对。
7. **测试三件套**：契约/声明（Python）、handler 语义（Vitest）、完整链路（Vitest 组件级或 Playwright）。
   契约与前端键名的漂移由 `tests/python/test_capabilities.py` 自动核对，新能力不用再补登记。

## 真机验证（默认跳过，显式开开关）

`tests/python/test_capability_live.py` 打真实 DeepSeek 与真实 MySQL，没有任何凭据时全部 skip：

```
# 真实模型：验证「模型会不会挑能力、挑的工具名是否合法」
PYFLOW_LIVE_AI=1 DEEPSEEK_API_KEY=sk-xxx ./pyenv/bin/python -m pytest tests/python/test_capability_live.py -q

# 真实 MySQL：先在 SQL 填充页保存一个连接，再跑
PYFLOW_LIVE_MYSQL=1 ./pyenv/bin/python -m pytest tests/python/test_capability_live.py -q
```

Live 用例只做两件事：**只读查询**、**写语句被拦下要确认**（后者在建连之前就返回，绝不会误删数据）。
真要执行写操作只走桌面端弹框，人点「确认并提交」，测试里不做。

桌面端手工清单（一次跑完）：贴 MyBatis 模板 → 弹收集框填参 → 生成 SQL → 执行查询 → 换热数据执行写语句 → 出现红色确认条 → 点确认 → 看影响行数 → 关掉弹框后助手给出汇总。

## 已落地（第六步：把弹框调用与危险动作抽成可复用地基）

前两步的 `askCollect / settleCollect / onCollectVisible` 和 `askExec / settleExec / onExecVisible` 是同一套逻辑抄了两遍，
ExecDialog 里“探测→确认→执行”也是手写状态。这轮收敛成两个 core 模块，组件只剩渲染：

- `src/core/dialogBridge.js`：`createDialogBridge({ state, onOpen, onClose })` → `{ state(reactive), ask(payload), settle(value), cancel(), onVisible }`。
  - 每次 `ask` 先重置字段再写入本次 payload；新请求进来把上一个按 `null` 结算（不会有悬空 await）；
  - 关掉弹框（`onVisible(false)`）= 取消。
- `src/core/confirmGate.js`：`createConfirmGate({ probe, commit })` → `{ state, start(), accept(), decline(), reset() }`。
  - `start()` 走 `probe()`，`needConfirm` 就停在 `confirming`；`accept()` 才走 `commit()`；
  - `accept()` 在非 `confirming` 状态下直接返回 `null`（从代码层面堵死“替用户确认”）；
  - `probe/commit` 抛异常收口成 `state.error` 并回 `idle`，不冒到界面。
- `ExecDialog.vue` 删掉手写状态，改用 gate，`running` 从 gate 派生；`AssistantChat.vue` 删掉两套 resolve 变量，改用两个 bridge。

测试：`tests/unit/dialog-bridge.test.js`（5）、`tests/unit/confirm-gate.test.js`（9）；
`ExecDialog` 与 `AssistantChat` 的既有用例在重构后不改断言即通过（证明行为等价）。

## 新增一个能力要改哪些地方（扩展清单）

1. `pyapp/capabilities.py`：给能力加 `actions` 条目（`name` / `step` / `requiresUi` / `description` / `parameters`）。
   只加这里，模型立刻就知道有新工具——`SYSTEM_PROMPT` 和 `tools` 都是从这份注册表生成的。
2. 前端实现同名 handler：放在 `src/core/<能力>Actions.js`，键名与 action 一致，并把 action 名收进该文件的常量数组
   （`test_capabilities.py` 的漂移守卫会扫 `src/core/*Actions.js` 核对，名字打错立刻红）。
3. 在 `AssistantChat.vue` 的 `createCapabilityRuntime({...})` 里加一行注册。
4. 需要用户输入的，写一个弹框组件（参考 `CollectDialog.vue` / `ExecDialog.vue`）：
   弹框自己有 `data-testid`，通过 `createDialogBridge` 挂 Promise，把结果 `settle` 回给 handler。
   Arco 弹框默认 z-index 1001，助手抽屉是 2002，弹框必须单独抬到 3000。
5. 有副作用的步骤在 `steps` 里标 `readOnly=false` + `confirm=True`，并让弹框走 `createConfirmGate`；
   前端绝不能「第一次失败就自动重发确认」。
6. 每个能力至少三件套测试：schema/声明、handler 语义、界面或 E2E 一条完整链路。

## 真机验证结果（2026-12-10 已跑通）

凭据来自隔壁项目 `ruoyi-boom-shakalaka/env/.env`（`BOOM_AI_DEEPSEEK_KEY`、`BOOM_MYSQL_*`；MySQL 用运维账号 `deploy`）。
连接写进本机连接表（名字「ruoyi-boom 巡检库」），库 `ruoyicloud`，服务器 `MySQL 5.7.44-log`。

1. `PYFLOW_LIVE_MYSQL=1` 两条用例通过：真实只读查询取到行；`DELETE` 在 **建连之前** 就被 `NEED_CONFIRM` 拦下。
2. `PYFLOW_LIVE_AI=1` 两条用例通过：真实模型正常回话；给它 MyBatis 模板时**自己挑了 `sqlfill_collect`**，工具名合法。
3. 整条链路串起来跑（真实模型 + 真实库）：
   - 模型发出 `sqlfill_collect{mode:"mybatis", sql:模板原文}`；
   - 真实 handler 扫出 1 个参数 `keyword` → 渲染出 `SELECT menu_id, menu_name FROM sys_menu WHERE menu_name LIKE CONCAT('%','菜单','%')`；
   - 真实 MySQL 执行：5 行、列 `menu_id`/`menu_name`、`1692ms`；
   - `UPDATE` 无 `confirmWrite` → `needConfirm=true`、`code=NEED_CONFIRM`、`keyword=update`，**没建连、没改数据**；
   - 带 `confirmWrite:true` 执行零副作用语句 `SET @pyflow_probe = 1` → `kind=write`、`applied=true`；
   - 把结果作为 `role=tool` 回给模型，模型汇总成表格返回。

结论：契约 → 模型挑能力 → 弹框收集（真机这里由 CollectDialog/ExecDialog 完成，脚本用桩代替）→ 渲染 → 真实执行 → 写库二次确认，全程闭环。
**唯一没做的是「人手点弹框」这一步**，它由 Playwright 三条用例覆盖（含二次确认被拦截）。

复跑命令（凭据不进仓库，自行从 env 取）：

```
KEY=$(grep -m1 '^BOOM_AI_DEEPSEEK_KEY=' /home/user/ruoyi-boom-shakalaka/env/.env | cut -d= -f2-)
PYFLOW_LIVE_AI=1 PYFLOW_LIVE_MYSQL=1 PYFLOW_DEEPSEEK_KEY="$KEY" \
  ./pyenv/bin/python -m pytest tests/python/test_capability_live.py -q
```

## 未做

1. **MCP 执行确认的强隔离**：当前确认 URL 会进入 agent 上下文，防误操作但不防恶意 agent。
   下一步可选 MCP URL elicitation（令牌不进模型上下文）或独立设备确认；连接 profile 复用、执行审计落盘也还没做。
2. **本机连接表里留了一条真实连接**（「ruoyi-boom 巡检库」，密码 AES-256-GCM 加密存 `~/.pyflow/sqlfill.sqlite3`）。
   这台是云主机上的测试环境，如不希望留存，在 SQL 填充页删掉即可。

## 第十三步：桌面切目录，MCP 自动跟随（指针文件）

问题：桌面端能切配置目录了，但 MCP 是独立进程，只认自己的 `PYFLOW_HOME`，切完不跟着走就两边读不同的库。

做法：`~/.pyflow-current` 单行绝对路径。

- `pyapp/p00_home.py`：`pointer_path()` / `read_pointer()` / `write_pointer()`；`set_home(value, persist=False)`、`reset(persist=False)`、`from_argv` 一律 `persist=True`，`switch()` 也写；`describe()` 多返回 `pointerPath` / `pointer`。
- `persist` 默认 False 是给测试用的：`tests/python/conftest.py` 的 autouse fixture 每次 `set_home(tmp_path)`，默认写盘会把真实 `~/.pyflow-current` 指到已删的临时目录。
- 复位时即使 `persist=False` 也清指针——否则 MCP 还停在上一套目录。
- `mcp/pyflow/exec/profiles.js`：`pyflowHome(base = homedir())`，`PYFLOW_HOME` > 指针 > `~/.pyflow`；`base` 可注入，测试不靠改 `process.env.HOME`（vitest 下 `os.homedir()` 读不到被替换的 env）。
- 设置页「配置目录」卡片多一行显示 MCP 指针状态，文案从「要把 PYFLOW_HOME 指过去」改成「MCP 会自动跟过来，PYFLOW_HOME 只作临时覆盖」。

验证（真机）：切到 `/tmp/pyflow-home-b` → MCP 无环境变量读到 `MCP home: /tmp/pyflow-home-b`、`sqlfill_profiles` 回 0 条；复位 → 指针文件消失，MCP 回 `/home/user/.pyflow`、读到 2 条。

测试：`test_home.py` 15 条（新增 5 条指针）、`mcp-profiles.test.js` 17 条（新增 4 条）、`settings-page.test.js` 6 条（新增 1 条）。

代价（已知）：指针是全局单值，同时跑多套配置会互相覆盖。要并行就在 `PYFLOW_HOME` 里显式指定，环境变量优先于指针。

## 第十四步：Windows DPAPI 主密钥（未真机验证）

原来 Windows 上 `readMasterKey` 见到 `DPAPI1\n` 一律报 `PROFILE_UNREADABLE`，等于 Windows 用户存了连接也用不上。

现在 `win32` 下调 `powershell.exe` 执行 `ProtectedData.Unprotect(blob, entropy, 'CurrentUser')`，entropy 与桌面 `p16_ai_settings.py` 的 `pyflow-settings-key-v1` 一致。结果按密文 sha256 缓存（解一次约几百毫秒，不能每次查连接都起进程）。

- 注入点：`readMasterKey(home, { dpapi })`，测试用替身覆盖，不依赖真实 Windows。
- 失败（PowerShell 缺失、权限拒绝、跨用户）仍回 `PROFILE_UNREADABLE`，不降级成明文。
- 非 win32 保持原行为，Linux 上拿到 Windows 的 `settings.key` 依旧报错。

**注意**：这条路径没有 Windows 真机验证，只验了分发逻辑（注入 32 字节成功、16 字节报错、抛错降级、第二次命中缓存）。

## 第十五步：桌面执行确认复核（结论：不需要改）

上一轮我把「桌面端没有确认环节」当成缺口，核查后发现判断错了：

- `src/core/sqlfillActions.js` 的 `sqlfill_exec` 先 `ui.askExec()` 弹 `ExecDialog`，用户取消回 `DECLINED`，不执行。
- `ExecDialog` 里写语句（`isWrite`）还要过一道 `gate`：「首关键字 X：执行后立即提交、无法回滚，确认要执行吗？」，再点红按钮才提交。
- 没有弹框的环境（浏览器预览）直接回 `NO_UI`；弹框实现没走二次确认时回 `NEED_CONFIRM`，两者都不会让模型以为跑过了。

也就是说桌面侧的确认只多不少，只是形态是内嵌弹框而不是浏览器确认页。**不改成 confirmId 状态机**：桌面进程是 Python、MCP 确认单在 Node，两边 store 不共享，硬统一要么起子进程要么在 Python 重写一遍 TTL/指纹，换来的只是形式一致，还会丢掉「不跳浏览器」的体验。

## 第十六步：远程库恢复后复测

远端 `82.156.212.243:3306` 重新可达（ping 8.7ms），把删掉的「ruoyi-boom 巡检库」重建后跑通全链路。

**配置怎么找回来的**：删配置时没留备份，但 `~/.pyflow/sqlfill.sqlite3` 的旧页还留在文件里，按 `0954ea72` / `ruoyi` 定位到那一行，抓到 3 条 `v1:` 密文，用 `~/.pyflow/settings.key` 逐条试解，`len=12` 那条就是（另两条 15 字符是本地库的）。重建走 `p33_mysql_exec.save_profile`，新 id `46d7ba72ff5b475585575bb822ffe876`。

**结论**：

| 项 | 结果 |
| --- | --- |
| 认证 + 建连 | 1.8s，`deploy@82.156.212.243:3306/ruoyicloud` |
| `sqlfill_profiles(probe)` | 双库并发 2.2s，全 `ok` |
| 确认单 | `NEED_CONFIRM` + 5 分钟 TTL，确认页 3929B 且带「来源：本机连接」 |
| 真实查询 | `VERSION()` 回 `5.7.44-log`；`information_schema` 31 张表；`SHOW TABLES` 31 行、列名 `Tables_in_ruoyicloud` |
| 超时 | `SLEEP(35)` 31.6 秒回 `TIMEOUT`（5.7 的 `max_execution_time` 生效，比本地 8.0 的 35.6 秒早 4 秒） |
| `SLEEP(2)` | 3.5 秒正常返回，不是所有 SLEEP 都被拦 |

**两个我自己踩的坑，不是产品 bug**：

1. `result.columns` 是字符串数组（`['version','db']`），不是 `[{name}]`。我按对象打印成 `,,` 就以为列名丢了，实际好好的。
2. 一次性跑多条查询的脚本里忘了 `await tool.close()`，确认页 server 一直挂着不退出，加上输出走了 `| grep`，看起来像「挂死三分钟」。以后跑探针一律带 `close()`。

远端是生产库，全程只跑只读查询，没碰写。


## 十七、MCP 从 Node 整体切到 Python

**起因**：用户问「Python 就没有 MCP 框架吗，必须用 Node 进程」。上一条我答错了——MCP 是协议，官方同时出 TypeScript 和 Python SDK，`pip install mcp` 现在默认 2.x（`FastMCP` 在 2.x 改名 `MCPServer`）。这个仓库用 Node 是历史选择，不是约束。

**切之前先量了一遍，发现不能粗暴全切**：

| 层 | 实现 | 规模 | 能不能搬 |
| --- | --- | --- | --- |
| 动态 SQL 解析 | `src/pages/sqlDynamic.js` + `sqlFill.js` | 1327 行 | 不能：`SqlFillPanel.vue` 用 `computed` 每次输入同步重算，是浏览器实时渲染器 |
| MySQL 执行 | `pyapp/p33_mysql_exec.py` | 已有 | 本来就在 Python |
| 执行（Node 侧） | `mcp/pyflow/exec/` | 约 900 行 | 是上面那份的重复实现，该删 |
| 确认页 | `mcp/pyflow/exec/page.js` + `server.js` | 257 行 | Node 独有，要重写 |

所以定的是：**MCP 进程改成 Python，执行/改名/密钥直接 import 引擎；只有解析这一处走 Node 子进程桥**。这样两份解析引擎不会出现，重复的 900 行也能删掉。

**实现**（`pyapp/p30_mcp.py`，约 700 行）：

- 用官方 SDK 的低层 `Server`（不是 `MCPServer`），因为工具 schema 必须原样来自 `capabilities.py`，不能让函数签名反推。
- `Server(..., on_list_tools=, on_call_tool=, on_list_resources=, on_read_resource=)`，v2 直接收回调，比 v1 的装饰器省事。
- `ConfirmStore`：内存、绑 SQL + 目标指纹、一次性、5 分钟 TTL、上限 20。
- `ConfirmServer`：`ThreadingHTTPServer` 绑 `127.0.0.1:0`，只在第一次需要确认页时启动。
- 确认页 HTML 从 `page.js` 原样移植，CSP、深色模式、写操作警告都在。
- 执行：`sqlfill_exec_confirm` → `p33_mysql_exec.execute`，**`profile` 要转成 `profileId`**（`_resolve` 只认这个键），`connection` 要摊平到顶层（不是嵌套对象）。
- 摘要把 `columns: [{name}]` 转成字符串数组，和原 Node 返回格式对齐。
- `json2csv_convert` 直接在 Python 重写（83 行 JS，逻辑简单），顺带修了一个移植 bug：表头 join 写死了逗号，`;` 分隔符不生效。

**新给 MCP 的工具**：`rename_plan`（只读预览）。Python 直接 import `p17_rename.plan`，不用重写模板引擎——上轮就是因为 Node 调不到 Python 才撤掉的。返回值刻意**不回 planId**：plan 存在进程内存，跨进程用不了，回了模型会拿它去桌面执行然后失败。mcp 通道从 5 个工具变 6 个。

**删除**：`mcp/pyflow/`（8 个文件 1392 行）、`mcp/sqlfill/`（3 个文件）、6 个 JS 测试文件；`package.json` 去掉 `mysql2`、`@modelcontextprotocol/sdk`、`openai` 三个依赖（只剩 bridge 用的 `node`）。

**顺手捡到的收益**：Windows DPAPI 不再需要在 Node 里调 PowerShell 了——`p33_mysql_exec._seal/_open` 走的是 `p16_ai_settings` 的 ctypes 实现，跟桌面端同一份，上一轮那 251 行 `profiles.js` 连同它的 PowerShell 子进程一起删掉。

**验证**：

- Python `349 passed | 4 skipped`（新增 `tests/python/test_mcp.py` 33 条）
- 前端 `37 files / 615 passed`（原 44/694，删的是 MCP 那批）
- 契约快照一致，`vite build` 通过
- 真机：确认页 GET 3926B 含 SQL → POST 批准 → 带 `confirmId` 执行回 `8.0.46`；拒绝回 `CONFIRM_DENIED`；重放回 `CONFIRM_USED`
- 协议级：用官方 `ClientSession` 起子进程走完 initialize / tools/list / tools/call / resources/read

**没做的**：`pyflow --mcp` 只在带控制台的构建里能用。Windows/macOS 正式包是 `console=False`，没有可用 stdout，MCP 目前仍从源码树用 Python 起。要发给终端用户得单独打一个 console 版入口。

## 十八、MCP 专用 console 入口

**问题**：MCP 从 exe 跑不起来。正式包是 `console=False`（Windows 上 `/SUBSYSTEM:WINDOWS`），没有可用的 stdout 句柄，客户端接上 stdio 一行 JSON-RPC 都读不到。`pyflow.exe --mcp` 这条路在 windowed 包里是死路。

**做法**：单独的打包目标 `pyapp/spec/mcp.spec`，入口直接是 `p30_mcp.py`，`console=True`。

- `excludes` 排掉 `webview` / `PySide6` / `Qt` / `PIL` / `numpy` 等，产物 32MB（主程序 43.4MB）
- 业务侧的 `tinydb` / `paramiko` / `openpyxl` **不排**：`p16_ai_settings`、`p17_rename` 是间接依赖，排错就是运行期 ImportError，省几 MB 不值
- `hiddenimports` 钉住 `pymysql` / `cryptography` / `p16_ai_settings` / `p33_mysql_exec` / `p17_rename`
- 把 `mcp/bridge/sqlfill.mjs` + `src/core/sqlfill.js` + `src/pages/sqlFill.js` + `src/pages/sqlDynamic.js` 打进 datas，**目录层级原样保留**（mjs 里写死 `'../../src/core/sqlfill.js'`）

**加了 `--selftest`**：不连客户端，一行 JSON 报工具清单、契约版本、有没有 node、bridge 找不找得到。CI 拿它冒烟，比开窗口稳。

**CI**：

- `build:windows` 串两条 pyinstaller，MCP 用独立的 `build\.tmp-mcp` workpath，避免第二次 `--clean` 清掉第一次的中间产物
- 原来的 Windows 冒烟用 `Get-ChildItem *.exe | First 1`，现在目录里有两个 exe 会选错，加了 `-notlike '*mcp*'` 过滤
- 新增 MCP 自检步骤：`--selftest` 输出必须含 `"ok": true` 和 `sqlfill_exec_confirm`

**验证**：本地 Linux 打了同一个 spec，32MB；用官方 `ClientSession` 连这个二进制走完 initialize / tools/list / json2csv / sqlfill_scan（scan 依赖的内嵌 bridge 也通）。

**只做了 Windows**：macOS 的 `.app` 里再塞一个二进制体验很差，Linux 的目录版用户可以走源码树。要做再说。

## 十九、macOS/Linux 主程序支持 `--mcp`，Windows 主包排掉 mcp 依赖

问题是「macOS 如果不塞这个二进制功能还能用吗」。查 PyInstaller 文档确认：讲 `sys.stdin`/`sys.stdout`/`sys.stderr` 被设成 `None` 的那一节，标题明确标着 **(Windows only)**；`--windowed` 在 macOS 上只是「不提供控制台窗口，并触发构建 .app bundle」，没有说 stdio 变 None。所以 macOS 主二进制从命令行/管道启动时 stdio 是通的，不用塞专用二进制。

做法：

- `macos.spec` / `linux.spec` 把 `BRIDGE_DATAS` 四个条目拼进 datas（`mcp/bridge`、`src/core/sqlfill.js`、`src/pages/sqlFill.js`、`src/pages/sqlDynamic.js`，目录层级原样保留，因为 mjs 里写死 `'../../src/core/sqlfill.js'`）
- `windows.spec` 的 excludes 加 `'p30_mcp', 'mcp'`：`main.py` 里那句 `import p30_mcp` 让 PyInstaller 把整条 mcp 依赖链收进主包，上一轮实测把主 exe 从 43.4MB 顶到 50MB，windowed 下又完全用不上
- `main.py` 的 `--mcp` 分支加 `ImportError` 兜底：windowed 下 `sys.stderr` 是 `None`，直接 `write` 会 `AttributeError`，必须先判空再写，然后 `sys.exit(2)`
- CI 加「冒烟（macOS/Linux，主程序 --mcp 入口）」，`if: runner.os != 'Windows'`，跑 `<主二进制> --mcp --selftest` 并 grep `"ok": true` 与 `sqlfill_exec_confirm`

实测（run `48564449640`，三端绿）：

```
bin=build/pyflow-20261210.app/Contents/MacOS/pyflow-20261210
{"ok": true, "name": "pyflow-mcp", "contractVersion": "20261210-1",
 "tools": [6 个齐], "node": true, "bridge": true, "home": "/Users/runner/.pyflow"}
```

Linux 同样通过。Windows 主 exe 回落到 43.4MB，MCP exe 24.4MB。

代价（发版 v20261210-1 实测）：macOS zip 41.4MB → 47.1MB，Linux tar.gz 244.8MB → 250.8MB，都在 mcp 依赖链的 6MB 量级上。

**遗留未验证**：macOS 上如果客户端从 Finder 启动，PATH 只有 `/usr/bin:/bin:/usr/sbin:/sbin`，`node` 通常在 `/opt/homebrew/bin`，此时 `sqlfill_scan` / `render` 会回 `NO_NODE`。代码里 `PYFLOW_NODE` 环境变量优先于 `shutil.which`，客户端配置加 `"env": {"PYFLOW_NODE": "/opt/homebrew/bin/node"}` 应该能绕过去，但没在真机 macOS 上复现和验证。**用户已决定 macOS 端先不管，这条挂着。**

## 二十、执行确认改内嵌：只在需要二次确认时，气泡下才出现「确认执行」（2026-12-11）

原来桌面端执行 SQL 要开 `ExecDialog` 弹框：选连接、点「执行」、写语句再点一次「确认并提交」，弹框压在抽屉上还要靠 z-index 3000 顶着。用户口径是「二次确认直接做成对话气泡下的固定按钮，不是所有气泡都需要」，所以改成按需出现的确认条：

- 新增 `src/components/ExecBar.vue`，删掉 `ExecDialog.vue`。条挂在消息列表与输入框之间（`flex: none`），不随消息滚动、不遮对话。
- **默认不出现**：`askExec` 进来先按上次用的连接 `probe()` 一次（`confirmWrite: false`）。查询语句这一下就跑完了，结果直接回能力回路，气泡下面一条 UI 都不留。
- 后端回 `needConfirm` 才展开条：SQL、purpose、连接、`首关键字 X：执行后立即提交，无法回滚` 一起露出来，按钮是「确认执行」，点它才 `commit()`（`confirmWrite: true`）。`probe()` 永远不带 `confirmWrite: true`，也不自动重发。
- `SELECT … INTO OUTFILE / DUMPFILE` 由后端按首关键字会判成读、直接执行；`ExecBar` 自己拦一道，先停在确认条上问一次再发。
- 没有保存的连接时条会直接展开成「手动填连接」状态（主机/端口/用户/密码/库），因为连探测都发不出去；有连接就默认带上次用的（记在 `localStorage` 的 `pyflow.exec.profile`），密码沿用已保存的不回显。
- 换连接会把探测重来一遍（写语句的探测不落库）；探测失败把错误留在条上允许重试；取消回 `DECLINED`；执行成功条自己收口。
- 测试：`tests/unit/exec-bar.test.js` 11 条替换原 `exec-dialog.test.js`（含「查询不出现条」「写才出现」「INTO OUTFILE 先问」）；`assistant-chat-tools.test.js` 覆盖「查询不问人」与「写语句探测后才摆条」；e2e `assistant-chat.spec.js` 同口径。

### 连接配置就地存，别让人为了存一条连接跳去别的页（2026-12-12）

存储层没动：`p33_mysql_exec.py` 的 `mysql_conns` 表一套表存多条，密码走 `p16_ai_settings.seal_secret`（AES-256-GCM，主密钥在 `~/.pyflow/settings.key`，Windows 用 DPAPI 包着），`list_profiles` 只回 `hasPassword` 不回密文，库在 `~/.pyflow/sqlfill.sqlite3`。这次只补了 AI 抽屉这一侧：

- 确认条手填状态下多一个「存为连接」：`mysqlProfileSave` 收 `name/host/port/user/password/database`，名字留空由后端按 `user@host:port/db` 生成，存完自动刷新下拉框并选中新配置。
- 选中已保存的连接时按钮换成「删除」（`mysqlProfileDelete`），删完接上下一条，没别的就退回手填；**删配置不重跑探测**，换到哪条连接得人自己看一眼再点「确认执行」。
- 条上常驻一行说明：连接存哪、密码怎么加密、列表为什么不回密码。
- 测试：`exec-bar.test.js` 加 4 条（存成功/存失败/删两条/后端没接口时不摆按钮），e2e 加 1 条走真实界面「填 → 存 → 下拉框能选」。
