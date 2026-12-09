// MCP stdio server for the SQL fill capability.
// The process only reads JSON-RPC from stdin and writes JSON-RPC to stdout.
// Never print logs to stdout: it would corrupt the protocol stream.

import { pathToFileURL } from 'node:url'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { render, scan } from '../../src/core/sqlfill.js'

const MAX_PAYLOAD_CHARS = 1024 * 1024

const entrySchema = z.object({
  type: z.enum(['string', 'number', 'date', 'datetime', 'boolean', 'null', 'identifier']),
  value: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional(),
})

const valuesSchema = z.record(z.string(), entrySchema)
const rowsSchema = z.record(z.string(), z.array(z.record(z.string(), entrySchema)))
const decisionsSchema = z.record(z.string(), z.union([z.boolean(), z.number().int(), z.literal('otherwise')]))
const optionsSchema = z.object({ escapeBackslash: z.boolean().optional() }).optional()

const payloadSize = (args) => {
  try {
    return JSON.stringify(args).length
  } catch {
    return Infinity
  }
}

const jsonResult = (payload, isError = false) => ({
  content: [{ type: 'text', text: JSON.stringify(payload) }],
  ...(isError ? { isError: true } : {}),
})

const publicScan = (result) => ({
  ok: result.ok,
  dynamic: result.dynamic,
  params: result.params,
  conditions: result.conditions,
  loops: result.loops,
  errors: result.errors,
})

const publicRender = (result) => ({
  ok: result.ok,
  sql: result.sql,
  assumptions: result.assumptions,
  errors: result.errors,
  params: result.params,
  conditions: result.conditions,
  loops: result.loops,
})

const guard = (args) => {
  if (payloadSize(args) > MAX_PAYLOAD_CHARS) {
    return jsonResult({
      ok: false,
      dynamic: false,
      sql: null,
      assumptions: [],
      params: [],
      conditions: [],
      loops: [],
      errors: [{ code: 'PAYLOAD_TOO_LARGE', message: `请求超过 ${MAX_PAYLOAD_CHARS} 字符` }],
    }, true)
  }
  return null
}

/**
 * Create the SQL fill MCP server without binding it to a transport.
 * This keeps in-process tests and alternate transports possible.
 */
export function createSqlfillServer() {
  const server = new McpServer({ name: 'pyflow-sqlfill', version: '0.1.0' })

  server.registerTool('sqlfill_scan', {
    title: 'SQL 挖空扫描',
    description: [
      '只读扫描 MyBatis / BeetlSQL 模板，返回参数、条件、循环和稳定 key。',
      '不连库、不执行 SQL、不读文件；需要渲染请调用 sqlfill_render。',
    ].join(' '),
    inputSchema: {
      mode: z.enum(['mybatis', 'beetlsql']).describe('模板方言'),
      sql: z.string().describe('模板原文，最多 256KB'),
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (args) => {
    const limited = guard(args)
    if (limited) return limited
    try {
      return jsonResult(publicScan(scan(args)))
    } catch (error) {
      return jsonResult({ ok: false, dynamic: false, params: [], conditions: [], loops: [], errors: [{ code: 'PARSE_ERROR', message: error.message }] }, true)
    }
  })

  server.registerTool('sqlfill_render', {
    title: 'SQL 挖空渲染',
    description: [
      '把模板渲染成可直接执行的 SQL，返回 SQL、假设清单和错误。',
      '只读，不执行 SQL；缺参数时 sql 为 null，不会返回半成品。',
      '动态条件判不了默认关闭，可用 decisions 按 scan 返回的 key 覆盖。',
    ].join(' '),
    inputSchema: {
      mode: z.enum(['mybatis', 'beetlsql']).describe('模板方言'),
      sql: z.string().describe('模板原文，最多 256KB'),
      values: valuesSchema.optional().describe('参数值：{name: {type, value}}'),
      decisions: decisionsSchema.optional().describe('条件覆盖：{kind@offset: boolean | index | "otherwise"}'),
      rows: rowsSchema.optional().describe('循环行：{kind@offset: [{field: {type, value}}]}'),
      options: optionsSchema.describe('escapeBackslash 默认 true，按 MySQL 习惯双写反斜杠'),
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (args) => {
    const limited = guard(args)
    if (limited) return limited
    try {
      return jsonResult(publicRender(render(args)))
    } catch (error) {
      return jsonResult({ ok: false, sql: null, assumptions: [], params: [], conditions: [], loops: [], errors: [{ code: 'PARSE_ERROR', message: error.message }] }, true)
    }
  })

  return server
}

export async function startStdio() {
  const server = createSqlfillServer()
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
