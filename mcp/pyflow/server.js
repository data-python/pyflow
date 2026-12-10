// PyFlow 能力 MCP 服务：工具清单来自 mcp/contract.json（pyapp/capabilities.py 导出），
// 本文件不手写任何工具名或参数 schema。stdout 只走 JSON-RPC，日志一律走 stderr。

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js'
import { createMcpHandlers } from './handlers.js'
import { createExecTool } from './exec/index.js'

const MAX_PAYLOAD_CHARS = 1024 * 1024
const RESOURCE_URI = 'pyflow://capabilities'

// 正常运行时按本文件定位 mcp/contract.json；vitest 把 import.meta.url 改写成非 file 协议，
// 这时退回仓库根（测试与 CLI 都在仓库根运行）。
const contractPath = () => {
  try {
    return fileURLToPath(new URL('../contract.json', import.meta.url))
  } catch {
    return join(process.cwd(), 'mcp', 'contract.json')
  }
}

export const loadContract = () => JSON.parse(readFileSync(contractPath(), 'utf8'))

const entriesOf = (contract, onlyCapabilities, onlyActions) => {
  const caps = contract.capabilities.filter((cap) => !onlyCapabilities || onlyCapabilities.includes(cap.id))
  return caps.flatMap((cap) => cap.actions
    .filter((action) => Array.isArray(action.channels) && action.channels.includes('mcp'))
    .filter((action) => !onlyActions || onlyActions.includes(action.name))
    .map((action) => ({
      cap,
      action,
      step: cap.steps.find((step) => step.id === action.step) || {},
    })))
}

const toolOf = ({ cap, action, step }) => ({
  name: action.name,
  title: `${cap.title} · ${step.name || action.step}`,
  description: action.description,
  inputSchema: action.parameters,
  // 语义直接取自契约的 step，不靠每个工具手填
  annotations: {
    readOnlyHint: Boolean(step.readOnly),
    destructiveHint: step.readOnly === false,
    idempotentHint: Boolean(step.readOnly),
    openWorldHint: false,
  },
})

const textResult = (payload, isError = false) => ({
  content: [{ type: 'text', text: JSON.stringify(payload) }],
  ...(isError ? { isError: true } : {}),
})

/**
 * 组装 MCP 服务，不绑定传输层，便于进程内测试。
 * @param {{contract?: object, onlyCapabilities?: string[] | null, onlyActions?: string[] | null, name?: string}} options
 */
export function createPyflowServer({
  contract = loadContract(),
  onlyCapabilities = null,
  onlyActions = null,
  name = 'pyflow-capabilities',
  execTool = createExecTool(),
} = {}) {
  const handlers = createMcpHandlers({ execTool })
  const entries = entriesOf(contract, onlyCapabilities, onlyActions)
  const byName = new Map(entries.map((entry) => [entry.action.name, entry]))

  const server = new Server(
    { name, version: contract.contractVersion || '0.0.0' },
    { capabilities: { tools: {}, resources: {} } },
  )

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: entries.map(toolOf) }))

  // 客户端断开时关掉本地确认页服务，不留下监听端口
  server.onclose = () => {
    execTool.close().catch(() => {})
  }

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const name = request.params?.name
    const args = request.params?.arguments ?? {}
    if (JSON.stringify(args).length > MAX_PAYLOAD_CHARS) {
      return textResult({ ok: false, code: 'PAYLOAD_TOO_LARGE', message: `请求超过 ${MAX_PAYLOAD_CHARS} 字符` }, true)
    }
    if (!byName.has(name)) {
      return textResult({ ok: false, code: 'UNKNOWN_TOOL', message: `没有工具 ${name}` }, true)
    }
    const handler = handlers[name]
    if (typeof handler !== 'function') {
      return textResult({ ok: false, code: 'HANDLER_ERROR', message: `工具 ${name} 没有实现` }, true)
    }
    try {
      const payload = await handler(args)
      return textResult(payload, payload?.ok === false)
    } catch (error) {
      return textResult({ ok: false, code: 'HANDLER_ERROR', message: String(error?.message || error) }, true)
    }
  })

  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: [{
      uri: RESOURCE_URI,
      name: 'PyFlow 能力契约',
      mimeType: 'application/json',
      description: '能力、通道、步骤与参数 schema；桌面端与 MCP 共用同一份。',
    }],
  }))

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    if (request.params?.uri !== RESOURCE_URI) {
      throw new Error(`未知资源：${request.params?.uri}`)
    }
    return {
      contents: [{ uri: RESOURCE_URI, mimeType: 'application/json', text: JSON.stringify(contract) }],
    }
  })

  return server
}

export async function startStdio() {
  const server = createPyflowServer()
  await server.connect(new StdioServerTransport())
  return server
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (isMain) {
  startStdio().catch((error) => {
    console.error('[pyflow-mcp]', error)
    process.exitCode = 1
  })
}
