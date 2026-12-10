import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { describe, expect, it, vi } from 'vitest'
import { createMcpHandlers } from '../../mcp/pyflow/handlers.js'
import { createPyflowServer, loadContract } from '../../mcp/pyflow/server.js'

const connect = async (options) => {
  const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair()
  const server = createPyflowServer(options)
  const client = new Client({ name: 'pyflow-mcp-test', version: '0.0.0' }, { capabilities: {} })
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
  return { server, client }
}

const textOf = (result) => JSON.parse(result.content[0].text)
const contract = loadContract()
const mcpActions = contract.capabilities.flatMap((cap) => cap.actions
  .filter((action) => action.channels.includes('mcp'))
  .map((action) => action.name))

describe('PyFlow 通用 MCP 服务', () => {
  it('工具清单来自契约的 mcp 通道，不含需要弹窗的动作', async () => {
    const { server, client } = await connect()
    const tools = await client.listTools()
    expect(tools.tools.map((tool) => tool.name)).toEqual(mcpActions)
    expect(mcpActions).not.toContain('sqlfill_collect')
    expect(mcpActions).not.toContain('sqlfill_exec')
    for (const tool of tools.tools) {
      expect(tool.inputSchema.type).toBe('object')
      expect(tool.description.length).toBeGreaterThan(0)
      if (tool.name === 'sqlfill_exec_confirm') {
        expect(tool.annotations.readOnlyHint).toBe(false)
        expect(tool.annotations.destructiveHint).toBe(true)
      } else {
        expect(tool.annotations.readOnlyHint).toBe(true)
      }
    }
    await client.close()
    await server.close()
  })

  it('json2csv_convert 直接返回 CSV', async () => {
    const { server, client } = await connect()
    const payload = textOf(await client.callTool({
      name: 'json2csv_convert',
      arguments: { json: '[{"a":1,"b":2},{"a":3}]' },
    }))
    expect(payload.ok).toBe(true)
    expect(payload.csv).toBe('a,b\r\n1,2\r\n3,')
    await client.close()
    await server.close()
  })

  it('scan → render 闭环，key 可直接回喂', async () => {
    const { server, client } = await connect()
    const sql = 'SELECT * FROM t WHERE id = #{id}\n<if test="id != null">AND status = 1</if>'
    const scanned = textOf(await client.callTool({ name: 'sqlfill_scan', arguments: { mode: 'mybatis', sql } }))
    expect(scanned.ok).toBe(true)
    expect(scanned.params[0].name).toBe('id')
    const rendered = textOf(await client.callTool({
      name: 'sqlfill_render',
      arguments: {
        mode: 'mybatis',
        sql,
        values: { id: { type: 'number', value: 42 } },
        decisions: { [scanned.conditions[0].key]: true },
      },
    }))
    expect(rendered.ok).toBe(true)
    expect(rendered.sql).toContain('id = 42')
    await client.close()
    await server.close()
  })

  it('非法 mode 与空 SQL 返回稳定错误码，不抛协议错误', async () => {
    const { server, client } = await connect()
    const badMode = textOf(await client.callTool({ name: 'sqlfill_scan', arguments: { mode: 'beetl', sql: 'SELECT 1' } }))
    expect(badMode.ok).toBe(false)
    expect(badMode.errors[0].code).toBe('INVALID_MODE')

    const empty = textOf(await client.callTool({ name: 'sqlfill_render', arguments: { mode: 'mybatis', sql: '  ' } }))
    expect(empty.ok).toBe(false)
    expect(empty.errors[0].code).toBe('EMPTY_SQL')
    await client.close()
    await server.close()
  })

  it('未知工具返回 UNKNOWN_TOOL 且标记 isError', async () => {
    const { server, client } = await connect()
    const result = await client.callTool({ name: 'sqlfill_collect', arguments: { mode: 'mybatis', sql: 'select 1' } })
    expect(result.isError).toBe(true)
    expect(textOf(result).code).toBe('UNKNOWN_TOOL')
    await client.close()
    await server.close()
  })

  it('契约作为资源可读，版本与快照一致', async () => {
    const { server, client } = await connect()
    const list = await client.listResources()
    expect(list.resources.map((item) => item.uri)).toEqual(['pyflow://capabilities'])
    const content = await client.readResource({ uri: 'pyflow://capabilities' })
    const parsed = JSON.parse(content.contents[0].text)
    expect(parsed.contractVersion).toBe(contract.contractVersion)
    expect(parsed.capabilities).toHaveLength(contract.capabilities.length)
    await client.close()
    await server.close()
  })
})

describe('MCP handler 覆盖与契约一致', () => {
  it('执行确认工具通过协议返回 NEED_CONFIRM，且服务关闭时一并清理', async () => {
    const close = vi.fn(async () => {})
    const execTool = {
      sqlfill_exec_confirm: vi.fn(async () => ({
        ok: false,
        code: 'NEED_CONFIRM',
        confirmId: 'confirm-1',
        confirmUrl: 'http://127.0.0.1:1/confirm/confirm-1',
      })),
      close,
    }
    const { server, client } = await connect({ execTool })
    const result = await client.callTool({
      name: 'sqlfill_exec_confirm',
      arguments: { connection: { host: 'h', user: 'u' }, sql: 'SELECT 1' },
    })
    expect(result.isError).toBe(true)
    expect(textOf(result).code).toBe('NEED_CONFIRM')
    await client.close()
    await server.close()
    expect(close).toHaveBeenCalled()
  })

  it('mcp 通道的每个动作都有实现，且没有多余 handler', () => {
    const handlers = createMcpHandlers()
    expect(Object.keys(handlers).sort()).toEqual([...mcpActions].sort())
  })

  it('工具 description 字面取自契约，不手写第二份', async () => {
    const { server, client } = await connect()
    const tools = (await client.listTools()).tools
    const byName = new Map(contract.capabilities.flatMap((cap) => cap.actions).map((action) => [action.name, action]))
    for (const tool of tools) {
      expect(tool.description).toBe(byName.get(tool.name).description)
    }
    await client.close()
    await server.close()
  })

  it('sqlfill 兼容入口只暴露两个 sqlfill 工具', async () => {
    const { server, client } = await connect({
      onlyCapabilities: ['sqlfill'],
      onlyActions: ['sqlfill_scan', 'sqlfill_render'],
      name: 'pyflow-sqlfill',
    })
    const tools = await client.listTools()
    expect(tools.tools.map((tool) => tool.name)).toEqual(['sqlfill_scan', 'sqlfill_render'])
    await client.close()
    await server.close()
  })
})


describe('通用 MCP stdio 入口', () => {
  it('子进程 tools/list 返回四个 mcp 工具', async () => {
    const serverPath = path.join(process.cwd(), 'mcp/pyflow/server.js')
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [serverPath],
      cwd: process.cwd(),
      stderr: 'pipe',
    })
    const client = new Client({ name: 'pyflow-stdio-test', version: '0.0.0' }, { capabilities: {} })
    await client.connect(transport)
    try {
      const tools = await client.listTools()
      expect(tools.tools.map((tool) => tool.name)).toEqual(['sqlfill_scan', 'sqlfill_render', 'sqlfill_profiles', 'sqlfill_exec_confirm', 'json2csv_convert'])
    } finally {
      await client.close()
    }
  })
})

describe('MCP 工具边界：桌面专用与 CSV 截断', () => {
  it('sqlfill_exec 属于桌面通道，MCP 调用回 UNKNOWN_TOOL', async () => {
    const { server, client } = await connect()
    const result = await client.callTool({ name: 'sqlfill_exec', arguments: { sql: 'SELECT 1' } })
    expect(result.isError).toBe(true)
    expect(textOf(result).code).toBe('UNKNOWN_TOOL')
    await client.close()
    await server.close()
  })

  it('json2csv_convert 超 2400 字只回前段并标 csvTruncated', async () => {
    const { server, client } = await connect()
    const rows = Array.from({ length: 80 }, (_, index) => ({ id: index, name: `名字-${index}`, tag: 'x'.repeat(20) }))
    const payload = textOf(await client.callTool({ name: 'json2csv_convert', arguments: { json: JSON.stringify(rows) } }))

    expect(payload.ok).toBe(true)
    expect(payload.csvChars).toBeGreaterThan(2400)
    expect(payload.csvTruncated).toBe(true)
    expect(payload.csv.endsWith('…')).toBe(true)
    expect(payload.csv).toHaveLength(2401)
    expect(payload.total).toBe(80)
    await client.close()
    await server.close()
  })

  it('json2csv_convert 支持自定义分隔符', async () => {
    const { server, client } = await connect()
    const payload = textOf(await client.callTool({
      name: 'json2csv_convert',
      arguments: { json: '[{"a":1,"b":2},{"a":3,"b":4}]', delimiter: '\t' },
    }))

    expect(payload.ok).toBe(true)
    expect(payload.delimiter).toBe('\t')
    expect(payload.csv).toBe('a\tb\r\n1\t2\r\n3\t4')
    await client.close()
    await server.close()
  })
})
