import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const repoRoot = process.cwd()
const serverPath = path.join(repoRoot, 'mcp/sqlfill/server.js')

describe('SQL fill MCP stdio 入口', () => {
  it('子进程初始化、tools/list 与 tools/call 都正常', async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [serverPath],
      cwd: repoRoot,
      stderr: 'pipe',
    })
    const client = new Client({ name: 'stdio-test', version: '0.0.0' }, { capabilities: {} })
    await client.connect(transport)
    try {
      const tools = await client.listTools()
      expect(tools.tools.map((tool) => tool.name).sort()).toEqual(['sqlfill_render', 'sqlfill_scan'])
      const result = await client.callTool({
        name: 'sqlfill_scan',
        arguments: { mode: 'mybatis', sql: 'SELECT * FROM t WHERE id = #{id}' },
      })
      const payload = JSON.parse(result.content[0].text)
      expect(payload.ok).toBe(true)
      expect(payload.params[0].name).toBe('id')
    } finally {
      await client.close()
    }
  })
})
