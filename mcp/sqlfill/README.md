# sqlfill MCP（兼容入口）

只暴露 SQL 填充能力的 MCP stdio 服务，供只需要 `sqlfill_scan` / `sqlfill_render` 的客户端使用。

实现已收口到通用服务 [mcp/pyflow/server.js](../pyflow/server.js)，本目录不再维护第二份工具声明：

```js
createPyflowServer({
  onlyCapabilities: ['sqlfill'],
  onlyActions: ['sqlfill_scan', 'sqlfill_render'],
  name: 'pyflow-sqlfill',
})
```

## 运行与配置

```bash
pnpm mcp:sqlfill   # 等价于 node mcp/sqlfill/server.js
```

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

## 工具

- `sqlfill_scan`：扫描模板，返回参数、条件、循环与稳定 key。
- `sqlfill_render`：按 `values / decisions / rows` 渲染 SQL，返回 SQL 与假设清单。

参数、出参、错误码、限制与通用服务一致，详见 [mcp/README.md](../README.md)。需要 JSON → CSV、或要两阶段确认后真实执行 SQL，用 `mcp:pyflow`。
