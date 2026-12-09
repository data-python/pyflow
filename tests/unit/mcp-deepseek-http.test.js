// 用本地假端点走真实 OpenAI SDK 请求，验证 DeepSeek 的 thinking 字段和 tools 没有被 SDK 改形。
import http from 'node:http'
import OpenAI from 'openai'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createSqlfillServer } from '../../mcp/sqlfill/server.js'
import { runPilot } from '../../mcp/sqlfill/pilot-deepseek.js'

const startFakeDeepSeek = async () => {
  const requests = []
  const server = http.createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk) => { raw += chunk })
    req.on('end', () => {
      const body = JSON.parse(raw)
      requests.push(body)
      const first = requests.length === 1
      const payload = first
        ? {
            id: 'chatcmpl-1', object: 'chat.completion', created: 0, model: 'deepseek-flash',
            choices: [{
              index: 0,
              message: {
                role: 'assistant', content: null,
                tool_calls: [{
                  id: 'call_1', type: 'function',
                  function: { name: 'sqlfill_scan', arguments: '{"mode":"mybatis","sql":"SELECT * FROM t WHERE id = #{id}"}' },
                }],
              },
              finish_reason: 'tool_calls',
            }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }
        : {
            id: 'chatcmpl-2', object: 'chat.completion', created: 0, model: 'deepseek-flash',
            choices: [{ index: 0, message: { role: 'assistant', content: '需要 id 参数。' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(payload))
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { server, requests, port: server.address().port }
}

describe('DeepSeek HTTP 兼容', () => {
  it('真实 OpenAI SDK 发送 thinking 顶层字段并跑通 MCP 工具循环', async () => {
    const { server, requests, port } = await startFakeDeepSeek()
    const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair()
    const mcpServer = createSqlfillServer()
    const mcpClient = new Client({ name: 'http-test', version: '0.0.0' }, { capabilities: {} })
    await Promise.all([mcpServer.connect(serverTransport), mcpClient.connect(clientTransport)])
    try {
      const openai = new OpenAI({ apiKey: 'test-key', baseURL: `http://127.0.0.1:${port}`, dangerouslyAllowBrowser: true })
      const result = await runPilot({ openai, mcpClient, prompt: '扫描 SQL' })
      expect(requests[0].thinking).toEqual({ type: 'disabled' })
      expect(requests[0].extra_body).toBeUndefined()
      expect(requests[0].tools.map((tool) => tool.function.name)).toEqual(['sqlfill_scan', 'sqlfill_render'])
      expect(result.text).toContain('需要 id')
    } finally {
      await mcpClient.close()
      await mcpServer.close()
      await new Promise((resolve) => server.close(resolve))
    }
  })
})
