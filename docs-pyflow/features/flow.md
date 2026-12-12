# 流程编排

把几个只读动作串成一条有向无环图，一次跑完。适合「先扫模板再渲染」「先解析再转换」这种一步接一步的活。

## 怎么用

打开 `[0-4]流程编排`，左栏有两个标签页：

- **JSON**：直接写 flow 定义，适合改细节
- **节点**：选一个动作、填参数、点插入，适合从零搭

两个标签页改的是同一份东西，来回切不会丢。

## flow 长什么样

```json
{"version":"1","id":"chain","title":"扫参再渲染",
 "inputs":{"type":"object","properties":{"sql":{"type":"string","description":"模板"}},"required":["sql"]},
 "nodes":[
   {"id":"defaults","op":"sqlfill_defaults","args":{"mode":"mybatis","sql":{"$in":"sql"}}},
   {"id":"render","op":"sqlfill_render","args":{"mode":"mybatis","sql":{"$in":"sql"},"values":{"$from":"defaults.values"}}}
 ]}
```

节点之间不写边：`{"$from":"节点.字段"}` 本身就是一条边，表示这个参数取哪个节点的哪个输出。`{"$in":"字段"}` 取右上角「输入」里给的值。

## 节点表单

选完动作，参数会按契约里的声明自动生成控件：

- 枚举 → 下拉
- 对象 / 数组 → 文本框填 JSON
- 其余 → 单行输入

每个参数右侧有三个小按钮，决定值从哪来：

| 按钮 | 含义 |
| --- | --- |
| 值 | 直接写死，比如 `mybatis` |
| `$in` | 取 flow 输入里的某个字段 |
| `$from` | 取某个上游节点的某个输出字段 |

选 `$from` 时，字段下拉列的就是那个节点声明过的输出（带类型），不用回文档查字段名。节点 id 已经存在时，按钮会变成「更新节点」，点完是覆盖而不是插重复。

## 只允许只读动作

下面六个动作在表单里会标「桌面专属，flow 里跑不了」：`sqlfill_collect`、`sqlfill_exec`、`rename_collect`、`rename_apply`、`excelmerge_merge`、`handwrite_render`。它们要么要弹窗收参数，要么要人点确认，flow 里没有这个环节。

要执行写操作，去对应功能页由人确认。

## 存与取

toolbar 的「保存」把 flow 写进本机 SQLite（`<home>/flow.sqlite3`），旁边的下拉能载回来，也能删。保存前会先校验：画了环、引用了不存在的动作、必填参数漏了，都会被拦下来存不进去。

## 已知边界

- **没有画布**。拖拽连线还没做，现在只有 JSON 和表单两种编辑方式。
- **层内串行**。分层算出来了（`flow_start` 事件里带 `layers`），但同一层的多个节点仍是一个一个跑。
- **骨架要人填**。`sqlfill_defaults` 给的是一套空值，`render` 能把它渲染成 SQL，但那是「空串 SQL」——真要用还得把值补上。
- **AI 也能调**。MCP 侧有一个 `flow_run` 工具，把整条 flow 当参数传进去，执行语义和桌面完全一致。它不能嵌套调用自己。
