// 能力执行回路（Capability Agent Loop）。
// 模型 ↔ 工具的多轮循环；本模块不碰网络、不碰 DOM：
// - callModel(messages) 由调用方注入（桌面端走 pywebview.api.aiChat）；
// - dispatch(name, args) 由调用方注入（按能力名分派到具体实现，可弹窗收集参数）；
// 任一工具返回 ok=false 不中断，结果照常回给模型由它决定下一步。

export const MAX_TURNS = 4

const asText = (value, limit = 3000) => {
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  return text.length > limit ? `${text.slice(0, limit)}…` : text
}

/**
 * 把一组 handler 包成分派函数。未知工具不抛异常，返回结构化失败给模型。
 * @param {Record<string, (args: object) => Promise<{ok: boolean, content: string, declined?: boolean}>>} handlers
 */
export function createDispatcher(handlers = {}) {
  return async (name, args) => {
    const handler = handlers[name]
    if (typeof handler !== 'function') {
      return {
        ok: false,
        content: JSON.stringify({ ok: false, code: 'UNKNOWN_TOOL', message: `桌面端没有实现能力 ${name}` }),
      }
    }
    try {
      const result = await handler(args)
      if (!result || typeof result !== 'object') {
        return { ok: false, content: JSON.stringify({ ok: false, code: 'BAD_HANDLER', message: `能力 ${name} 返回了空结果` }) }
      }
      return {
        ok: Boolean(result.ok),
        declined: Boolean(result.declined),
        content: asText(result.content ?? ''),
      }
    } catch (error) {
      return {
        ok: false,
        content: JSON.stringify({ ok: false, code: 'HANDLER_ERROR', message: String(error?.message || error) }),
      }
    }
  }
}

const parseArgs = (call) => {
  const raw = call?.function?.arguments
  if (raw === undefined || raw === null || raw === '') return { ok: true, args: {} }
  if (typeof raw === 'object') return { ok: true, args: raw }
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? { ok: true, args: parsed }
      : { ok: false, args: {} }
  } catch {
    return { ok: false, args: {} }
  }
}

/**
 * 跑一轮完整对话：模型不回工具调用即收尾。
 * @param {{
 *   callModel: (messages: object[]) => Promise<{ok: boolean, content?: string, toolCalls?: object[], error?: {message?: string}}>,
 *   dispatch: (name: string, args: object) => Promise<{ok: boolean, content: string, declined?: boolean}>,
 *   messages: object[],
 *   maxTurns?: number,
 *   onEvent?: (event: object) => void,
 * }} options
 */
export async function runCapabilityLoop({
  callModel,
  dispatch,
  messages,
  maxTurns = MAX_TURNS,
  onEvent = () => {},
}) {
  const history = [...(messages || [])]
  const events = []

  for (let turn = 0; turn < maxTurns; turn += 1) {
    const result = await callModel(history)
    if (!result?.ok) {
      const event = { type: 'error', message: result?.error?.message || '模型请求失败' }
      events.push(event)
      onEvent(event)
      return { ok: false, error: event.message, content: '', messages: history, events }
    }

    const calls = Array.isArray(result.toolCalls) ? result.toolCalls : []
    if (!calls.length) {
      const content = result.content || ''
      events.push({ type: 'final', text: content })
      onEvent(events.at(-1))
      return { ok: true, content, messages: history, events }
    }

    history.push({
      role: 'assistant',
      content: result.content || '',
      tool_calls: calls.map((call) => ({
        id: call.id,
        type: 'function',
        function: { name: call.function?.name || '', arguments: call.function?.arguments ?? '{}' },
      })),
    })
    if (result.content) {
      // 模型边说话边调工具时，先把这段话给用户看，别让它悄无声息地消失
      events.push({ type: 'assistant', text: result.content })
      onEvent(events.at(-1))
    }

    for (const call of calls) {
      const name = call.function?.name || ''
      const parsed = parseArgs(call)
      let outcome
      if (!parsed.ok) {
        outcome = { ok: false, content: JSON.stringify({ ok: false, code: 'INVALID_JSON', message: '工具参数不是合法 JSON 对象' }) }
      } else {
        outcome = await dispatch(name, parsed.args)
      }
      history.push({ role: 'tool', tool_call_id: call.id, content: outcome.content })
      const event = { type: 'tool', name, ok: outcome.ok, declined: Boolean(outcome.declined) }
      events.push(event)
      onEvent(event)
    }
  }

  const event = { type: 'error', message: `超过 ${maxTurns} 轮工具调用上限，已停止` }
  events.push(event)
  onEvent(event)
  return { ok: false, error: event.message, content: '', messages: history, events }
}
