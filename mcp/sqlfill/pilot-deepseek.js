#!/usr/bin/env node
// DeepSeek pilot for the SQL fill MCP server.
// It starts the same stdio server used by other MCP clients, exposes its tools to DeepSeek,
// and lets the model call scan/render. The CLI never executes the rendered SQL.

import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import process from 'node:process'
import OpenAI from 'openai'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(HERE, '../..')
const SERVER_PATH = path.join(HERE, 'server.js')
const DEFAULT_MODEL = 'deepseek-flash'

const SYSTEM_PROMPT = [
  '你是 SQL 填充助手，只能通过提供的 MCP 工具工作。',
  '先用 sqlfill_scan 扫描模板，确认参数、条件、循环和稳定 key，再调用 sqlfill_render。',
  '不要编造缺失的参数值；缺什么就直接向用户说明。',
  '不要执行 SQL、不要连接数据库；render 返回的 sql 只是文本结果。',
  'error.code 非空时不要假装成功，先解释错误并按提示修正。',
].join('\n')

export const mcpToolsToOpenAI = (tools) => tools.map((tool) => ({
  type: 'function',
  function: {
    name: tool.name,
    description: tool.description || '',
    parameters: tool.inputSchema || { type: 'object', properties: {} },
  },
}))

const toolText = (result) => {
  const first = result?.content?.find?.((item) => item.type === 'text')
  return first?.text || JSON.stringify(result)
}

/**
 * Run one model/tool loop against an already connected MCP client.
 * Exported so the loop can be tested without a real API key.
 */
export async function runPilot({ openai, mcpClient, model = DEFAULT_MODEL, prompt, maxTurns = 6, onEvent = () => {} }) {
  const tools = mcpToolsToOpenAI((await mcpClient.listTools()).tools)
  const messages = [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: prompt },
  ]
  const events = []

  for (let turn = 0; turn < maxTurns; turn += 1) {
    const response = await openai.chat.completions.create({
      model,
      messages,
      tools,
      tool_choice: 'auto',
      temperature: 0,
      // OpenAI Node SDK 不会展开 extra_body；DeepSeek 的 thinking 要放在请求体顶层。
      thinking: { type: 'disabled' },
    })
    const message = response.choices?.[0]?.message
    if (!message) throw new Error('DeepSeek 返回了空 choices')

    const calls = message.tool_calls || []
    if (!calls.length) {
      const final = message.content || ''
      const event = { type: 'final', text: final }
      events.push(event)
      onEvent(event)
      return { text: final, events, messages }
    }

    messages.push({
      role: 'assistant',
      content: message.content || null,
      tool_calls: calls.map((call) => ({
        id: call.id,
        type: 'function',
        function: { name: call.function.name, arguments: call.function.arguments },
      })),
    })

    for (const call of calls) {
      let args = {}
      try {
        args = JSON.parse(call.function.arguments || '{}')
      } catch {
        const event = { type: 'tool', name: call.function.name, ok: false, error: '工具参数不是合法 JSON' }
        events.push(event)
        onEvent(event)
        messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify({ ok: false, errors: [{ code: 'INVALID_VALUE', message: '工具参数不是合法 JSON' }] }) })
        continue
      }
      let result
      try {
        result = await mcpClient.callTool({ name: call.function.name, arguments: args })
      } catch (error) {
        result = { isError: true, content: [{ type: 'text', text: JSON.stringify({ ok: false, errors: [{ code: 'PARSE_ERROR', message: error.message }] }) }] }
      }
      const text = toolText(result)
      const event = { type: 'tool', name: call.function.name, ok: !result?.isError, text }
      events.push(event)
      onEvent(event)
      messages.push({ role: 'tool', tool_call_id: call.id, content: text })
    }
  }
  const event = { type: 'final', text: `超过 ${maxTurns} 轮工具调用上限，已停止` }
  events.push(event)
  onEvent(event)
  return { text: event.text, events, messages }
}

const parseArgs = (argv) => {
  const out = { prompt: '', sqlFile: '', sql: '', model: process.env.DEEPSEEK_MODEL || DEFAULT_MODEL, maxTurns: 6, json: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--sql-file') out.sqlFile = argv[++i] || ''
    else if (arg === '--sql') out.sql = argv[++i] || ''
    else if (arg === '--model') out.model = argv[++i] || DEFAULT_MODEL
    else if (arg === '--max-turns') out.maxTurns = Math.max(1, Number(argv[++i]) || 6)
    else if (arg === '--json') out.json = true
    else if (!arg.startsWith('--')) out.prompt = out.prompt ? `${out.prompt} ${arg}` : arg
  }
  return out
}

const main = async () => {
  const args = parseArgs(process.argv.slice(2))
  if (!process.env.DEEPSEEK_API_KEY) {
    console.error('缺少 DEEPSEEK_API_KEY。先设置环境变量，再运行试点：')
    console.error('  export DEEPSEEK_API_KEY=sk-...')
    process.exitCode = 2
    return
  }
  const sql = args.sql || (args.sqlFile ? await readFile(args.sqlFile, 'utf8') : '')
  const prompt = [
    args.prompt || '请扫描下面的 SQL，缺参数时直接说明，能渲染就给出最终 SQL。',
    sql ? `\nSQL:\n${sql}` : '',
  ].join('')

  const openai = new OpenAI({
    apiKey: process.env.DEEPSEEK_API_KEY,
    baseURL: process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com',
  })
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [SERVER_PATH],
    cwd: REPO_ROOT,
    stderr: 'pipe',
  })
  const mcpClient = new Client({ name: 'deepseek-pilot', version: '0.1.0' }, { capabilities: {} })
  try {
    await mcpClient.connect(transport)
    const result = await runPilot({
      openai,
      mcpClient,
      model: args.model,
      prompt,
      maxTurns: args.maxTurns,
      onEvent: (event) => {
        if (args.json) return
        if (event.type === 'tool') {
          console.error(`[tool] ${event.name}${event.ok ? '' : ' error'}`)
        } else {
          console.log(event.text)
        }
      },
    })
    if (args.json) console.log(JSON.stringify({ text: result.text, events: result.events }, null, 2))
  } finally {
    await mcpClient.close()
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  main().catch((error) => {
    console.error('[deepseek-pilot]', error.message)
    process.exitCode = 1
  })
}
