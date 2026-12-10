// 兼容入口：sqlfill 专用的 MCP 服务，工具清单仍然只有 sqlfill_scan / sqlfill_render。
// 实现已收口到 mcp/pyflow/server.js（契约驱动），这里不再手写工具声明。

import { pathToFileURL } from 'node:url'
import { createPyflowServer } from '../pyflow/server.js'

export function createSqlfillServer() {
  return createPyflowServer({
    onlyCapabilities: ['sqlfill'],
    onlyActions: ['sqlfill_scan', 'sqlfill_render'],
    name: 'pyflow-sqlfill',
  })
}

export async function startStdio() {
  const server = createSqlfillServer()
  const { StdioServerTransport } = await import('@modelcontextprotocol/sdk/server/stdio.js')
  await server.connect(new StdioServerTransport())
  return server
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (isMain) {
  startStdio().catch((error) => {
    console.error('[sqlfill-mcp]', error)
    process.exitCode = 1
  })
}
