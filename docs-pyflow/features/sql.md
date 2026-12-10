# [2] SQL 查询

<span class="n">2-1</span> SQL 形式查询 CSV · <span class="n">2-2</span> MyBatis 参数填充 · <span class="n">2-3</span> BeetlSQL 参数填充

## 参数填充

2-2 与 2-3 是同一个组件的两个模式（`SqlFillPanel.vue`，920 行），区别只在方言：

| 模式 | 认什么 |
| --- | --- |
| MyBatis | `#{name}`、`#{name,jdbcType=...}`，动态标签 `if` / `choose` / `where` / `set` / `trim` / `foreach` / `sql` / `include` |
| BeetlSQL | Beetl 自己那套占位与判断语法 |

解析引擎是 `src/pages/sqlDynamic.js`（1019 行）加 `sqlFill.js`（308 行）。它跑在浏览器里，每次输入同步重算——所以是实时的，也因此搬不到 Python 侧：`computed` 不能改成异步。

**解析不了的地方会明说。** 片段外的 `${...}` 不处理，原样保留在输出里，不会假装已经填过。

## 执行

填完参数可以直接在页面里执行，也可以交给 AI 助手。两条路都守「先探后执行」：

- 页面直连：选连接 → 试跑 → 确认 → 执行
- 助手：`sqlfill_exec` → 弹框确认 → 执行

连接信息在 [1-1 应用设置](/features/settings) 里维护。多语句会被拒（`MULTI_STATEMENT`），不是靠前端拦，后端也拦。

## SQL 查 CSV

2-1 是 <https://github.com/harelba/q> 的入口卡片。用 SQL 查 CSV 这件事本身在外部工具里做，应用内不解析 CSV。
