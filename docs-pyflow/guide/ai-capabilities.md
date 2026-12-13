# AI 能力契约

窗口里的助手面板接的是 DeepSeek，走 function calling。工具不是散着写的：全部从 `pyapp/core/capabilities.py` 派生，模型看到的声明、前端分派表、MCP 工具清单都从这一份生成。

## 为什么要有一份契约

散着写会出三种毛病：模型看到的工具和实际实现对不上、写操作被模型误触发、MCP 侧又抄一遍 schema 然后慢慢跑偏。契约把这三件事钉在一处：

- 动作声明 `channels`，决定它出现在桌面还是 MCP
- 声明 `requiresUi` 与 `confirmation`，决定它能不能在没有界面的通道里出现
- `validate()` 在启动和 CI 里都跑，违反规则直接报错

## 两条通道

| 通道 | 谁在用 | 工具数 |
| --- | --- | --- |
| `desktop` | 窗口里的助手（DeepSeek function calling） | 9 |
| `mcp` | MCP 客户端 | 12 |

`requiresUi: true` 的动作不能进 `mcp` 通道——MCP 没有弹窗，不能假装能收集参数或二次确认。于是同一件事在两条通道上的形态不一样：批量重命名在桌面是「收集 → 确认 → 执行」，在 MCP 只给只读预览；SQL 写操作在桌面是弹框确认，在 MCP 是浏览器确认页。

## 每个动作要声明输出

除了入参 `parameters`，每个动作还要写 `outputs`——扁平的一层字段表，和 `parameters.properties` 不同构：

```python
'outputs': {
    'params': {'type': 'array', 'description': '扫描出的参数'},
    'dynamic': {'type': 'boolean', 'description': '是否含动态标签'},
}
```

它不是文档，是拿来用的：节点表单里 `$from` 的字段下拉，列的正是这里声明的字段。漏声明，下拉里就没这一项；写错名字，串起来的 flow 会拿到 `KeyError`。

`tests/python/test_contract_alignment.py` 会真调每个能无副作用执行的动作，断言「声明的字段 ⊆ 实际返回的字段」。反方向不要求——`next`、`sqlPreview` 这类纯展示字段故意不进 outputs。信封字段（`ok` / `code` / `message` / `declined`）由运行时统一填，也不许写进 outputs。

## 上限可调

`max_tools` 控制每个通道最多暴露多少工具，默认 20，可以在 `[1-6]应用设置` 的「契约上限」区块里改，范围 1–64。

调低到低于实际用量时，`validate()` 会直接报红。这是故意的：护栏的作用是拦住「又加一个工具」，不是偷偷把工具裁掉。真调低之后 `tool_declarations()` 仍返回全部工具——静默丢能力比报错危险。

值落在 `<home>/limits.json`，没有内存缓存，改完立刻生效；手改成越界值，读的时候会夹回范围。

## 写操作一律两拍

三种确认形态，同一条规则：**不许第一次就带 `confirmWrite`，不许失败后自动重发**。

| 形态 | 用在哪 | 实现 |
| --- | --- | --- |
| 弹框确认 | 桌面 SQL 执行 | `createConfirmGate`：`probe()` 试跑 → `confirming` → 用户 `accept()` 才 `commit()` |
| 浏览器确认页 | MCP SQL 执行 | `ConfirmStore` + `ConfirmServer`，绑 SQL 与目标指纹，一次性，5 分钟过期 |
| 计划预览 | 批量重命名 | 先出「原名 → 新名」对照表，用户点头才落盘 |

## 加一个能力要动哪些层

1. 在 `pyapp/core/capabilities.py` 写契约（含 `channels`、`requiresUi`、`confirmation`，以及 `outputs`）
2. 导出快照：`scripts/export-capabilities.py`，`mcp/contract.json` 一起提交
3. 写桌面 handler：`src/core/<id>Actions.js`
4. 注册：`src/core/capabilityRegistry.js`
5. 需要弹框才接宿主：`AssistantChat.vue` + `createDialogBridge`
6. 声明了 `mcp` 才写 MCP handler
7. 补测试；打包时把新 import 的模块钉进 `hiddenimports`

完整清单与踩坑记录在仓库 `.agents/skills/cap/SKILL.md`。
