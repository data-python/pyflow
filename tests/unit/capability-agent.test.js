import { describe, expect, it, vi } from 'vitest'
import { createDispatcher, MAX_TURNS, runCapabilityLoop } from '../../src/core/capabilityAgent.js'

const toolCall = (id, name, args) => ({
  id,
  type: 'function',
  function: { name, arguments: JSON.stringify(args) },
})

describe('capabilityAgent：模型 ↔ 工具循环', () => {
  it('模型直接回复时立即收尾', async () => {
    const callModel = vi.fn(async () => ({ ok: true, content: '好的', toolCalls: [] }))
    const dispatch = vi.fn()
    const result = await runCapabilityLoop({ callModel, dispatch, messages: [{ role: 'user', content: '你好' }] })

    expect(result.ok).toBe(true)
    expect(result.content).toBe('好的')
    expect(dispatch).not.toHaveBeenCalled()
    expect(result.messages).toHaveLength(1)
  })

  it('调用一次工具后把结果回给模型，再由模型给出最终回复', async () => {
    const callModel = vi.fn()
      .mockResolvedValueOnce({ ok: true, content: '', toolCalls: [toolCall('c1', 'sqlfill_collect', { mode: 'mybatis', sql: 'select 1' })] })
      .mockResolvedValueOnce({ ok: true, content: 'SQL 已生成', toolCalls: [] })
    const dispatch = vi.fn(async () => ({ ok: true, content: '{"ok":true}' }))

    const result = await runCapabilityLoop({
      callModel,
      dispatch,
      messages: [{ role: 'user', content: '帮我填' }],
    })

    expect(callModel).toHaveBeenCalledTimes(2)
    expect(dispatch).toHaveBeenCalledWith('sqlfill_collect', { mode: 'mybatis', sql: 'select 1' })
    expect(result.ok).toBe(true)
    expect(result.content).toBe('SQL 已生成')
    // user + assistant(tool_calls) + tool + 模型最后一条不写回 history
    expect(result.messages.map((item) => item.role)).toEqual(['user', 'assistant', 'tool'])
    expect(result.messages[2]).toEqual({ role: 'tool', tool_call_id: 'c1', content: '{"ok":true}' })
  })

  it('模型同时说话和调工具时，中间文本作为事件抛出并写进 history', async () => {
    const events = []
    const callModel = vi.fn()
      .mockResolvedValueOnce({ ok: true, content: '我先扫一下模板', toolCalls: [toolCall('c1', 'sqlfill_collect', {})] })
      .mockResolvedValueOnce({ ok: true, content: '好了', toolCalls: [] })
    const result = await runCapabilityLoop({
      callModel,
      dispatch: async () => ({ ok: true, content: '{}' }),
      messages: [{ role: 'user', content: 'x' }],
      onEvent: (event) => events.push(event),
    })

    expect(events[0]).toEqual({ type: 'assistant', text: '我先扫一下模板' })
    expect(result.messages[1].content).toBe('我先扫一下模板')
  })

  it('工具参数不是合法 JSON 时返回 INVALID_JSON，不调用 handler', async () => {
    const dispatch = vi.fn()
    const callModel = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        content: '',
        toolCalls: [{ id: 'c1', type: 'function', function: { name: 'x', arguments: '{bad json' } }],
      })
      .mockResolvedValueOnce({ ok: true, content: '收到错误', toolCalls: [] })

    const result = await runCapabilityLoop({ callModel, dispatch, messages: [{ role: 'user', content: 'x' }] })
    expect(dispatch).not.toHaveBeenCalled()
    expect(JSON.parse(result.messages[2].content).code).toBe('INVALID_JSON')
  })

  it('用户取消（declined）也照常把结果回给模型', async () => {
    const events = []
    const callModel = vi.fn()
      .mockResolvedValueOnce({ ok: true, content: '', toolCalls: [toolCall('c1', 'sqlfill_collect', {})] })
      .mockResolvedValueOnce({ ok: true, content: '好，那就先不生成', toolCalls: [] })

    const result = await runCapabilityLoop({
      callModel,
      dispatch: async () => ({ ok: false, declined: true, content: '{"ok":false,"code":"DECLINED"}' }),
      messages: [{ role: 'user', content: 'x' }],
      onEvent: (event) => events.push(event),
    })
    expect(events.find((event) => event.type === 'tool')).toMatchObject({ declined: true, ok: false })
    expect(result.content).toBe('好，那就先不生成')
  })

  it('模型请求失败时终止并带错误', async () => {
    const result = await runCapabilityLoop({
      callModel: async () => ({ ok: false, error: { message: 'invalid key' } }),
      dispatch: async () => ({ ok: true, content: '' }),
      messages: [{ role: 'user', content: 'x' }],
    })
    expect(result.ok).toBe(false)
    expect(result.error).toBe('invalid key')
  })

  it('超过轮数上限时停止，不再无限循环', async () => {
    const callModel = vi.fn(async () => ({
      ok: true,
      content: '',
      toolCalls: [toolCall('c', 'x', {})],
    }))
    const result = await runCapabilityLoop({
      callModel,
      dispatch: async () => ({ ok: true, content: '{}' }),
      messages: [{ role: 'user', content: 'x' }],
      maxTurns: 2,
    })
    expect(callModel).toHaveBeenCalledTimes(2)
    expect(result.ok).toBe(false)
    expect(result.error).toContain('2 轮')
  })

  it('MAX_TURNS 默认是 4', () => {
    expect(MAX_TURNS).toBe(4)
  })
})

describe('createDispatcher：handler 分派', () => {
  it('把调用转给同名 handler 并保留 ok / declined', async () => {
    const handler = vi.fn(async () => ({ ok: true, content: 'hi' }))
    const dispatch = createDispatcher({ demo: handler })
    const result = await dispatch('demo', { a: 1 })
    expect(handler).toHaveBeenCalledWith({ a: 1 })
    expect(result).toEqual({ ok: true, declined: false, content: 'hi' })
  })

  it('未知工具返回 UNKNOWN_TOOL 而不是抛异常', async () => {
    const dispatch = createDispatcher({})
    const result = await dispatch('nope', {})
    expect(result.ok).toBe(false)
    expect(JSON.parse(result.content).code).toBe('UNKNOWN_TOOL')
  })

  it('handler 抛异常时收口成 HANDLER_ERROR', async () => {
    const dispatch = createDispatcher({ boom: async () => { throw new Error('炸了') } })
    const result = await dispatch('boom', {})
    expect(result.ok).toBe(false)
    expect(JSON.parse(result.content).message).toContain('炸了')
  })

  it('handler 返回空值时报 BAD_HANDLER', async () => {
    const dispatch = createDispatcher({ empty: async () => null })
    const result = await dispatch('empty', {})
    expect(JSON.parse(result.content).code).toBe('BAD_HANDLER')
  })

  it('超长结果按 3000 字截断，避免把上下文打爆', async () => {
    const dispatch = createDispatcher({ long: async () => ({ ok: true, content: 'x'.repeat(5000) }) })
    const result = await dispatch('long', {})
    expect(result.content.length).toBe(3001)
    expect(result.content.endsWith('…')).toBe(true)
  })
})

describe('capabilityAgent：一轮多个工具与脏返回', () => {
  it('一轮里两个工具调用都执行，按顺序各回一条 tool 消息', async () => {
    const callModel = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        content: '',
        toolCalls: [toolCall('c1', 'first', { a: 1 }), toolCall('c2', 'second', { b: 2 })],
      })
      .mockResolvedValueOnce({ ok: true, content: '两个都好了', toolCalls: [] })
    const dispatch = vi.fn(async (name) => ({ ok: true, content: `{"name":"${name}"}` }))

    const result = await runCapabilityLoop({ callModel, dispatch, messages: [{ role: 'user', content: 'x' }] })

    expect(dispatch).toHaveBeenCalledTimes(2)
    const toolMessages = result.messages.filter((item) => item.role === 'tool')
    expect(toolMessages.map((item) => item.tool_call_id)).toEqual(['c1', 'c2'])
    expect(JSON.parse(toolMessages[1].content).name).toBe('second')
  })

  it('arguments 已经是对象时也能分派，不要求一定是字符串', async () => {
    const dispatch = vi.fn(async () => ({ ok: true, content: '{}' }))
    const callModel = vi.fn()
      .mockResolvedValueOnce({ ok: true, content: '', toolCalls: [{ id: 'c1', type: 'function', function: { name: 'x', arguments: { a: 1 } } }] })
      .mockResolvedValueOnce({ ok: true, content: 'done', toolCalls: [] })
    await runCapabilityLoop({ callModel, dispatch, messages: [{ role: 'user', content: 'x' }] })
    expect(dispatch).toHaveBeenCalledWith('x', { a: 1 })
  })

  it('模型请求失败但没有 message 时给默认错误文案', async () => {
    const result = await runCapabilityLoop({
      callModel: async () => ({ ok: false }),
      dispatch: async () => ({ ok: true, content: '' }),
      messages: [{ role: 'user', content: 'x' }],
    })
    expect(result.ok).toBe(false)
    expect(result.error).toBe('模型请求失败')
  })

  it('模型空回复也算正常收尾，不报错', async () => {
    const result = await runCapabilityLoop({
      callModel: async () => ({ ok: true, content: '', toolCalls: [] }),
      dispatch: vi.fn(),
      messages: [{ role: 'user', content: 'x' }],
    })
    expect(result.ok).toBe(true)
    expect(result.content).toBe('')
  })

  it('handler 返回非对象时按 BAD_HANDLER 收口，不写进 history 的脏数据', async () => {
    const dispatch = createDispatcher({ weird: async () => '不是对象' })
    const result = await dispatch('weird', {})
    expect(result.ok).toBe(false)
    expect(JSON.parse(result.content).code).toBe('BAD_HANDLER')
  })

  it('handler 没给 content 时按空串回给模型，不抛异常', async () => {
    const dispatch = createDispatcher({ quiet: async () => ({ ok: true }) })
    const result = await dispatch('quiet', {})
    expect(result.content).toBe('')
    expect(result.ok).toBe(true)
  })

  it('tool 事件带 name 与 ok，界面据此渲染工具行', async () => {
    const events = []
    const callModel = vi.fn()
      .mockResolvedValueOnce({ ok: true, content: '', toolCalls: [toolCall('c1', 'demo', {})] })
      .mockResolvedValueOnce({ ok: true, content: '完成', toolCalls: [] })
    await runCapabilityLoop({
      callModel,
      dispatch: async () => ({ ok: true, content: '{}' }),
      messages: [{ role: 'user', content: 'x' }],
      onEvent: (event) => events.push(event),
    })
    const tool = events.find((event) => event.type === 'tool')
    expect(tool).toEqual({ type: 'tool', name: 'demo', ok: true, declined: false })
  })
})
