import { mcpToolsToOpenAI, runPilot } from '../../mcp/sqlfill/pilot-deepseek.js'

const fakeOpenAI = (messages) => ({
  chat: { completions: { create: async () => ({ choices: [{ message: messages.shift() }] }) } },
})

const mcpTool = {
  name: 'sqlfill_scan',
  description: 'scan',
  inputSchema: { type: 'object', properties: { mode: { type: 'string' }, sql: { type: 'string' } }, required: ['mode', 'sql'] },
}

describe('DeepSeek pilot', () => {
  it('把 MCP 工具转成 OpenAI function tools', () => {
    expect(mcpToolsToOpenAI([mcpTool])[0]).toMatchObject({
      type: 'function',
      function: { name: 'sqlfill_scan', parameters: mcpTool.inputSchema },
    })
  })

  it('模型调用工具后把结果回填，再输出最终回答', async () => {
    const calls = []
    const openai = fakeOpenAI([
      { content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'sqlfill_scan', arguments: '{"mode":"mybatis","sql":"SELECT #{id}"}' } }] },
      { content: '扫描完成：需要 id，填 42 即可。' },
    ])
    const mcpClient = {
      listTools: async () => ({ tools: [mcpTool] }),
      callTool: async ({ name, arguments: args }) => {
        calls.push({ name, args })
        return { content: [{ type: 'text', text: JSON.stringify({ ok: true, params: [{ name: 'id' }] }) }] }
      },
    }
    const result = await runPilot({ openai, mcpClient, prompt: '扫描 SQL' })
    expect(calls).toEqual([{ name: 'sqlfill_scan', args: { mode: 'mybatis', sql: 'SELECT #{id}' } }])
    expect(result.text).toContain('需要 id')
    expect(result.events.map((event) => event.type)).toEqual(['tool', 'final'])
  })

  it('工具参数坏 JSON 不中断，回填错误后继续', async () => {
    const openai = fakeOpenAI([
      { content: null, tool_calls: [{ id: 'call_bad', type: 'function', function: { name: 'sqlfill_render', arguments: '{bad' } }] },
      { content: '参数格式不对，已停止。' },
    ])
    const mcpClient = { listTools: async () => ({ tools: [mcpTool] }), callTool: async () => { throw new Error('不应调用') } }
    const result = await runPilot({ openai, mcpClient, prompt: '渲染' })
    expect(result.events[0]).toMatchObject({ type: 'tool', ok: false })
    expect(result.text).toContain('参数格式')
  })
})
