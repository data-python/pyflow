import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createSqlfillServer } from '../../mcp/sqlfill/server.js'

const connect = async () => {
  const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair()
  const server = createSqlfillServer()
  const client = new Client({ name: 'sqlfill-test', version: '0.0.0' }, { capabilities: {} })
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
  return { server, client }
}

const textOf = (result) => JSON.parse(result.content[0].text)

describe('SQL fill MCP server', () => {
  it('列出只读工具并扫描 SQL', async () => {
    const { server, client } = await connect()
    const tools = await client.listTools()
    expect(tools.tools.map((tool) => tool.name)).toEqual(expect.arrayContaining(['sqlfill_scan', 'sqlfill_render']))
    const result = textOf(await client.callTool({
      name: 'sqlfill_scan',
      arguments: { mode: 'mybatis', sql: 'SELECT * FROM t WHERE id = #{id}' },
    }))
    expect(result.ok).toBe(true)
    expect(result.params[0].name).toBe('id')
    await client.close()
    await server.close()
  })

  it('渲染并返回稳定 key', async () => {
    const { server, client } = await connect()
    const sql = 'SELECT * FROM t WHERE id = #{id}\n<if test="id != null">AND status = 1</if>'
    const scan = textOf(await client.callTool({ name: 'sqlfill_scan', arguments: { mode: 'mybatis', sql } }))
    const result = textOf(await client.callTool({
      name: 'sqlfill_render',
      arguments: {
        mode: 'mybatis',
        sql,
        values: { id: { type: 'number', value: '42' } },
        decisions: { [scan.conditions[0].key]: true },
      },
    }))
    expect(result.ok).toBe(true)
    expect(result.sql).toContain('id = 42')
    expect(result.assumptions[0].key).toBe(scan.conditions[0].key)
    await client.close()
    await server.close()
  })

  it('缺参数时返回 null SQL 与错误码', async () => {
    const { server, client } = await connect()
    const result = textOf(await client.callTool({
      name: 'sqlfill_render',
      arguments: { mode: 'mybatis', sql: 'SELECT * FROM t WHERE id = #{id}' },
    }))
    expect(result.ok).toBe(false)
    expect(result.sql).toBeNull()
    expect(result.errors[0].code).toBe('INVALID_VALUE')
    await client.close()
    await server.close()
  })
})
