# 挂到 MCP 客户端

PyFlow 的 MCP 服务是一个独立的 stdio 进程，用 Python 官方 SDK 实现，和桌面端共用同一批后端模块。

## 三平台怎么起

| 平台 | 命令 |
| --- | --- |
| Windows | `pyflow-mcp-<版本>.exe` |
| macOS | `/Applications/PyFlow.app/Contents/MacOS/pyflow-<版本> --mcp` |
| Linux | `./pyflow-<版本>/pyflow-<版本> --mcp` |

Windows 必须用专用 exe。主程序是窗口版，在 Windows 上等于 `/SUBSYSTEM:WINDOWS`，拿不到 stdout 句柄，MCP 客户端接上 stdio 也读不到一行 JSON-RPC；主程序带 `--mcp` 会以退出码 2 退出并提示换专用 exe。

macOS 与 Linux 不用第二个文件：那边的 `console=False` 只是「不开控制台窗口」，stdio 照常可用。代价是主包多背约 6MB 的 mcp 依赖——CI 里有一条 `--mcp --selftest` 冒烟专门钉住这个结论。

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

macOS：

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

## 十二个工具

| 工具 | 作用 | 写操作 |
| --- | --- | --- |
| `sqlfill_scan` | 解析动态 SQL，列出参数与片段 | 否 |
| `sqlfill_defaults` | 给模板生成一套骨架值，喂给 `sqlfill_render` | 否 |
| `sqlfill_render` | 按参数渲染出最终 SQL | 否 |
| `sqlfill_profiles` | 列出已保存的连接 | 否 |
| `sqlfill_exec_confirm` | 执行 SQL，两阶段 | 是 |
| `rename_plan` | 批量重命名预览，返回对照表 | 否 |
| `json2csv_convert` | JSON 转 CSV | 否 |
| `excelmerge_preview` | 多份同表头 XLSX 纵向汇总预览 | 否 |
| `excelmerge_merge_confirm` | 汇总并写出，两阶段 | 是 |
| `pdfoutline_read` | 读 PDF 目录大纲 | 否 |
| `handwrite_render_confirm` | 模拟手写渲染成图，两阶段 | 是 |
| `flow_run` | 跑一条 flow | 否 |

`rename_plan` 故意不回 `planId`：重命名计划存在进程内存里，跨进程用不了，回了模型会拿去桌面执行然后失败。

`flow_run` 接受一整条 flow 定义和输入值，执行语义与桌面端完全一致——两边注入的都是同一个 dispatch。它能串的动作仍然只限只读的：`requiresUi` 的动作在静态校验阶段就被拒。它也不能在 flow 里再调一次自己。

`sqlfill_scan → sqlfill_defaults → sqlfill_render` 是唯一一条已知能全自动跑通的链：默认值不需要人填格式，直接就能喂给 render。代价是渲染出来的 SQL 里参数位置是空串——骨架，不是可用 SQL。

## 确认页

`sqlfill_exec_confirm` 第一次调用返回 `NEED_CONFIRM` 和一个 `http://127.0.0.1:<随机端口>/...` 地址。模型把地址给你，你在浏览器里看 SQL 原文、确认目标库，点批准；再带 `confirmId` 调第二次才真正执行。

确认单绑 SQL 与目标指纹，一次性，5 分钟过期，最多同时挂 20 条。拒绝返回 `CONFIRM_DENIED`，重放返回 `CONFIRM_USED`，指纹不符返回 `CONFIRM_MISMATCH`。

确认页只绑 `127.0.0.1`，随机端口，带 CSP；不做鉴权以外的花活——本机服务，能连上就是本机用户。

## 动态 SQL 需要 node

`sqlfill_scan` / `sqlfill_render` 的解析引擎是前端那 1327 行 JS（`src/pages/sqlDynamic.js` + `sqlFill.js`）。MCP 侧起一个 Node 子进程复用它，不复制第二套实现。

所以本机要有 `node`。没有时这两个工具返回 `NO_NODE`，其余四个照常工作。`PYFLOW_NODE` 环境变量可以指定 node 的绝对路径，优先级高于 `PATH` 查找——macOS 上从 Finder 启动的客户端 PATH 里往往没有 `/opt/homebrew/bin`，这时就得靠它：

```json
"env": { "PYFLOW_NODE": "/opt/homebrew/bin/node" }
```

## 自检

```bash
pyflow-mcp-<版本>.exe --selftest
```

输出一行 JSON：工具清单、契约版本、有没有 node、bridge 能不能找到。不连客户端，排错先跑它。
