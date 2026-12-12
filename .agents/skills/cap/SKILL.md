---
name: cap
description: 给 pyflow 新增一个「AI 能自己调用的能力/示例」时用：写契约、注册 handler、接桌面弹框（收集参数或确认后执行）、挂 MCP 工具、补测试。用户说新写一个示例、接进契约、加个弹框收集数据、让模型能执行脚本、把这个工具接给 MCP 时读它。
---

# 能力接入

契约是唯一事实源：`pyapp/capabilities.py` 写一份，模型看到的工具声明、前端分派表、MCP 工具清单全部从它派生。**不要在别处再写一遍工具名或参数 schema。**

这里管的是「AI 能自己调用的能力」。只是加一个给人点的功能页、不需要模型参与，不走这份，按 `AGENTS.md` 的页面编号规范做。

## 0. 先定形态

| 形态 | 用户在场 | 范例 | 弹框 |
| --- | --- | --- | --- |
| 纯计算 | 否 | `json2csv_convert` | 无 |
| 收集参数再继续 | 是 | `sqlfill_collect` | `askCollect` |
| 执行前人工确认 | 是 | `sqlfill_exec` | `askExec` + `createConfirmGate`（只有 needConfirm 才在气泡下摆确认条） |
| 后台执行 | 否 | `sqlfill_exec_confirm` | 浏览器确认页（MCP） |

桌面通道（`channels: ['desktop']`）可以有弹框，`requiresUi: true`；MCP 通道没有 UI，写操作必须 `confirmation: 'explicit'`。两者不能混：`requiresUi: true` 一旦带 `mcp`，`validate()` 直接报错。

## 1. 写契约

`pyapp/capabilities.py` 的 `CAPABILITIES` 里加一条，或在现有能力下加 `actions`。收集型的最小条目：

```python
{
    'name': 'xxx_collect',          # 必须 <能力id>_ 开头，snake_case
    'step': 'scan',                 # 必须指向本能力 steps 里存在的 id
    'requiresUi': True,
    'channels': ['desktop'],
    'description': '一句话说清什么时候调、用户取消会怎样。≤400 字。',
    'parameters': {
        'type': 'object',
        'properties': {
            'mode': {'type': 'string', 'enum': ['a', 'b'], 'description': '选哪种方言'},
            'sql': {'type': 'string', 'description': '完整原文，不要截断'},
        },
        'required': ['mode', 'sql'],   # ≤6 个，且必须都在 properties 里
    },
},
```

有副作用的动作，先确认 step 标了确认：

```python
{'id': 'execute', 'name': '执行', 'readOnly': False, 'confirm': True, 'note': '...'}
```

然后动作上必须成对声明：

- 桌面弹框确认 → `'requiresUi': True, 'confirmation': 'ui'`
- MCP 确认页 → `'requiresUi': False, 'confirmation': 'explicit'`，且 `channels` 含 `mcp`

漏一个 `confirmation`，或 `ui` 配了 `requiresUi: False`，都会在 `validate()` 里报。

## 2. 导出快照

```bash
./pyenv/bin/python scripts/export-capabilities.py           # 改 mcp/contract.json
./pyenv/bin/python scripts/export-capabilities.py --check    # 只核对
```

**不跑这一步，MCP 侧工具清单还是旧的**，桌面却已经是新的，两边对不上。`mcp/contract.json` 要一起提交。

## 3. 写桌面 handler

文件 `src/core/<id>Actions.js`，键名必须与 action 名完全一致。纯计算型直接抄 `json2csvActions.js`；带弹框的照下面：

```js
export const XXX_ACTIONS = ['xxx_collect', 'xxx_exec']

const failure = (code, message, extra = {}) =>
  JSON.stringify({ ok: false, code, message, ...extra })

export function createXxxHandlers(ui = {}) {
  return {
    async xxx_collect(args = {}) {
      const sql = typeof args.sql === 'string' ? args.sql : ''
      if (!sql.trim()) {
        return { ok: false, content: failure('INVALID_INPUT', '需要模板原文') }
      }
      // 没有弹框的环境（浏览器预览）必须明说没做过，不能让模型以为跑过了
      if (typeof ui?.askCollect !== 'function') {
        return { ok: false, content: failure('NO_UI', '当前环境没有收集弹框，未继续') }
      }
      const answer = await ui.askCollect({ schema, defaults, mode })
      if (!answer) {
        return { ok: false, declined: true, content: failure('DECLINED', '用户取消了') }
      }
      // ... 拿到 answer 后干活
      return { ok: true, content: JSON.stringify(summarize(result)) }
    },
  }
}
```

返回值只有三种形状：`{ok: true, content}`、`{ok: false, content}`、`{ok: false, declined: true, content}`。`content` 必须是 **JSON 字符串**（MCP 侧要 `JSON.parse` 它）。

## 4. 注册

`src/core/capabilityRegistry.js` 加一行：

```js
import { createXxxHandlers } from './xxxActions.js'

export const CAPABILITY_FACTORIES = {
  sqlfill: (ui) => createSqlfillHandlers(ui),
  json2csv: () => createJson2csvHandlers(),
  xxx: (ui) => createXxxHandlers(ui),      // 不需要弹框就别传 ui
}
```

只要不开弹框，改这一个文件就够了：`AssistantChat.vue` 只调 `buildRuntime({ askCollect, askExec })`，不需要知道有哪些能力。**需要弹框的继续往下走第 5 步**，那时必须改宿主。

## 5. 接弹框

**宿主建桥，组件只渲染**。`src/core/dialogBridge.js` 负责 Promise 挂起、每次打开重置字段、新请求顶掉旧请求、关掉即取消。组件里禁止再写 `resolve` 变量。

`AssistantChat.vue`（这是本步唯一要改的宿主文件，三个地方：import 组件、建桥、模板里放标签）：

```js
const xxxBridge = createDialogBridge({
  state: { sql: '', purpose: '' },
  onOpen: () => { phase.value = '等待你确认…'; scrollToBottom() },
  onClose: () => { phase.value = '' },
})

const askXxx = (payload) => xxxBridge.ask({ sql: String(payload?.sql || '') })
```

模板里挂 props + emit：

```vue
<XxxDialog
  :visible="xxxBridge.state.visible"
  :sql="xxxBridge.state.sql"
  @update:visible="xxxBridge.onVisible"
  @settle="xxxBridge.settle"
/>
```

组件里 `settle(value)` 交结果、`cancel()` 交 null。三条硬要求：

- 弹框必须自己带 `data-testid`，否则测试只能靠文案抓。
- z-index 要抬到 **3000**，而且必须写在 `.arco-modal-container.<你的 class>` 的**非 scoped 样式**里：`:z-index` 只作用在遮罩上，容器仍是 1001，抽屉的 overlay 会盖住按钮——Playwright 报的「div.el-overlay intercepts pointer events」就是它。
- `Message.success/error` 的 toast 挂在 body，断言用 `document.body.textContent`，不是 `wrapper.text()`。

执行类动作再加一道 `createConfirmGate`（`src/core/confirmGate.js`）：`probe()` 先试、后端回 `needConfirm` 就停在 `confirming`、必须用户点 `accept()` 才跑 `commit()`。**不许失败自动重发确认。**

执行确认不弹框：`ExecBar.vue` 挂在对话气泡下方（`visible` 由 bridge 控制，塞在消息列表和输入框之间），**但只在需要二次确认时才出现**。流程是 `probe()` 先跑一遍（`confirmWrite: false`）：后端回 `ok` 就当没这回事，结果直接回能力回路，气泡下面不留任何条；回 `needConfirm` 才展开确认条，用户点「确认执行」= `accept()` → `commit()`。条上常显「首关键字 X：执行后立即提交，无法回滚」。**`probe()` 绝不许带 `confirmWrite: true`，任何情况下都不许脚本替人点第二次。** 另外 `SELECT … INTO OUTFILE / DUMPFILE` 后端按首关键字会判成读，`ExecBar` 自己拦一道先问，别让它被静默执行。连接配置不用另造存储：`mysql_conns` 一套表存多条、密码走 `p16_ai_settings` 的主密钥加密，条上手填完点「存为连接」即落库（`mysqlProfileSave`），选中已存连接时按钮变「删除」（`mysqlProfileDelete`）；下拉框只回连接名，不回密码。

## 6. 挂 MCP（只在动作声明了 mcp 通道时）

MCP 服务是 Python（`pyapp/p30_mcp.py`），工具清单直接从 `capabilities.py` 生成，**不用注册、不用写 schema**。只要在能力里给 action 加上 `'channels': ['mcp']`，它下次启动就出现在 `tools/list` 里。

需要做的是实现：在 `CapabilityTool.dispatch` 的 `table` 里加一行，指向一个直接 import 后台引擎的方法。

```python
def xxx_run(self, args):
    if not args.get('path'):
        return {'ok': False, 'code': 'INVALID_INPUT', 'message': 'path 不能为空'}
    return p9x_engine.run({'path': args['path']})   # 引擎返回什么就回什么，别包一层
```

三条纪律：

- **不在 MCP 侧重写引擎**。能 `import` 就 `import`；前端独有的（浏览器实时渲染那类）走 `mcp/bridge/` 的子进程桥，仓库里始终只有一份实现。
- 写操作必须两阶段：第一次返回 `NEED_CONFIRM` + `confirmUrl`（`ConfirmServer` 起本地页），带 `confirmId` 二次调用才执行。参考 `sqlfill_exec_confirm`。
- 只读动作可以一步到位（如 `rename_plan`），但别回跨进程用不了的句柄（比如内存里的 planId），否则模型会拿它去别处执行然后失败。

### 打包（新增 mcp 动作后必看）

工具清单是自动生成的，但**模块依赖不是**。两个载体各管一段：

| 载体 | spec | 什么时候要动 |
| --- | --- | --- |
| `pyflow-mcp-<版本>.exe`（Windows 专用） | `pyapp/spec/mcp.spec` | 新动作 import 了新模块 → 加 `hiddenimports` |
| macOS / Linux 主程序的 `--mcp` | `macos.spec` / `linux.spec` | 新动作读仓库里的文件 → 加进 `BRIDGE_DATAS` |

- **`hiddenimports` 漏了不报错，跑起来才炸**。`mcp.spec` 只钉了 `pymysql`/`cryptography`/`p16_ai_settings`/`samples.p33_mysql_exec`/`samples.p17_rename`/`samples.p17_excel_merge`，因为这些模块只在函数体内 import，PyInstaller 的静态分析看不到。新动作要是 import 了新模块，必须补钉，否则打包成功、客户端一连就 ImportError。
- **`datas` 的目录层级不能平铺**。`mcp/bridge/sqlfill.mjs` 里写死了 `'../../src/core/sqlfill.js'`，spec 必须写成 `('src/core/sqlfill.js', 'src/core')` 保留相对位置。
- 主包反向排除：Windows 的 `windows.spec` excludes 了 `p30_mcp`/`mcp`（windowed 用不上）；macOS/Linux 不排，它们就靠主程序跑 `--mcp`。
- 打出来先跑 `<产物> --mcp --selftest`，确认 `tools` 数组里有新动作名，再谈端到端。

## 7. 自检

```bash
./pyenv/bin/python -c "import sys;sys.path.insert(0,'pyapp');import capabilities;print(capabilities.validate())"   # 必须是 []
./pyenv/bin/python scripts/export-capabilities.py --check
./pyenv/bin/python -m pytest tests/python -q
npx vitest run tests/unit/<新文件>.test.js
npx vite build
```

跑全量前端是 `npx vitest run --reporter=dot`（37 个文件，约 7 分钟，别以为卡死）。

测试三件套，一个都不能少：

1. 契约/声明：`tests/python/test_capabilities.py` 会读 `src/core/*Actions.js` 做两件事，不用手工登记，但卡得很死：
   - 所有 `= [...]` 数组里的字符串合起来必须**恰好等于**桌面通道的 action 集合，多一个少一个都红。常量数组只放 action 名，别把 enum 取值或注释里的词塞进去。
   - 每个桌面 action 都得能在 JS 里搜到 `async <名字>(`，否则说明契约声明了却没实现。
2. handler 语义：`tests/unit/<id>-actions.test.js`，覆盖入参非法、无弹框 `NO_UI`、用户取消 `DECLINED`、正常返回截断标记。
3. 完整链路：组件级测弹框开关与结果回传，或 Playwright 一条真人流程。

MCP 侧动过就补 `tests/python/test_mcp.py`：工具清单、确认单状态机、页面渲染，改执行路径的加一条 stdio 端到端。

## 硬门槛（validate 会拦，别等 CI 才知）

- action 名必须以能力 id 开头，全局唯一。
- `description` ≤ 400 字；`required` ≤ 6 个且都在 `properties` 里；每个 property 必须有 `type` + `description`。
- 单通道工具数 ≤ 12，`describe_for_model()` 每通道 ≤ 2000 字。加工具前先看余量。
- step 标了 `confirm=True` 就必须有 `confirmation`；没标就**不许**写 `confirmation`。
- 只读 step 不许标 `confirm`。

## 常见坑

| 坑 | 现象 | 处理 |
| --- | --- | --- |
| 改了契约没导出 | MCP 工具还是旧的 | 跑 `export-capabilities.py`，快照一起提交 |
| `requiresUi: true` 又加了 `mcp` | `validate()` 报依赖桌面弹框不能暴露 MCP | 拆成两个动作：桌面弹框版 + MCP 显式确认版 |
| 结果整表倒给模型 | 上下文被打爆 | 定字符/行数上限，超了截断并给 `xxxTruncated` / `rowsOmitted` |
| 组件里自己写 resolve | 两个 await 互等，弹框关不掉 | 一律走 `createDialogBridge` |
| 弹框被抽屉盖住 | 看不见输入框 / e2e 报 overlay 拦截点击 | `.arco-modal-container.<class> { z-index: 3000 !important }` 写进非 scoped `<style>`；`:z-index` 只抬遮罩，不管用 |
| Arco `Progress` 传了百分数 | 显示「10000%」，还多一行自带文字 | `percent` 要 0~1 的比值；自己已渲染文案就加 `:show-text="false"` |
| 没有弹框却执行了 | 模型以为跑过了 | 回 `NO_UI`，明说没做 |
| 落盘路径写死 `~/.pyflow` | 切配置目录后两边读不同的库 | 走 `pyapp/p00_home.py` 的 `path()` |
| 新增 Python 接口 | 前端调不到 | `pyapp/api.py` 里加同名方法即可，pywebview 自动暴露；命名与前端调用保持一致 |
| 引擎参数写成 `{'profile': id}` | 报「主机不能为空」 | 连接参数的键是 `profileId`；`connection` 要摊平到顶层，别传嵌套对象 |
| `CallToolResult(is_error=None)` | `1 validation error for CallToolResult`，工具直接失败 | 必须 `is_error=bool(...)` |
| 打包后新工具 ImportError、打包时却不报错 | 漏了 `hiddenimports` | 见上面「打包」小节 |
| 新增 mcp 动作后客户端看不到 | 没跑 `export-capabilities.py` | 快照 `mcp/contract.json` 要跟契约一起提交 |

## 范本

要抄整份实现，按形态挑：

- 纯计算：`src/core/json2csvActions.js`（49 行，最短）
- 收集弹框：`src/core/sqlfillActions.js` + `src/components/CollectDialog.vue`
- 执行确认：`src/core/sqlfillActions.js` 的 `sqlfill_exec` + `src/components/ExecBar.vue`（只在 needConfirm 时出现在气泡下）+ `createConfirmGate`
- MCP 显式确认：`pyapp/p30_mcp.py` 的 `sqlfill_exec_confirm` + `ConfirmStore` + `ConfirmServer`（本地 `http.server`）
- 产出文件 + 两阶段确认（最贴近新增能力）：`src/core/excelmergeActions.js` + `src/components/ExcelMergeDialog.vue` + `excelmerge_merge_confirm`；只产一张图的小号版本是 `handwrite`
- 只读、不需要弹框：`src/core/pdfoutlineActions.js` + `pdfoutline_read`（双通道，最短的对照片）
