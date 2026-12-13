import { describe, expect, it, vi } from 'vitest'

/**
 * 对话存档：裁剪规则、读写契约、坏数据不当历史。
 * 后端是 sqlite（uiStateGet / uiStateSet / uiStateClear），这里全用 stub，
 * 真实落盘由 tests/python/test_ui_state.py 兜。
 */

const fakeApi = (store) => ({
  uiStateGet: vi.fn(async (key) => ({ ok: true, key, value: store.has(key) ? store.get(key) : null, updatedAt: 1 })),
  uiStateSet: vi.fn(async (key, payload) => { store.set(key, payload); return { ok: true, key } }),
  uiStateClear: vi.fn(async (key) => { store.delete(key); return { ok: true, key } }),
})

const { clearChat, loadChat, saveChat, watchChat } = await import('../../src/store/chatHistory')

describe('loadChat', () => {
  it('没存过返回 null，让调用方保留欢迎语', async () => {
    const api = fakeApi(new Map())
    expect(await loadChat(api)).toBeNull()
  })

  it('读回 messages 与 wire', async () => {
    const store = new Map([['chat', { messages: [{ role: 'user', content: '你好' }], wire: [{ role: 'user', content: '你好' }] }]])
    const got = await loadChat(fakeApi(store))
    expect(got.messages).toHaveLength(1)
    expect(got.wire).toHaveLength(1)
  })

  it('形状不对的存档当没存过，不把脏数据灌进界面', async () => {
    const store = new Map([['chat', { messages: [{ role: 1, content: null }, '不是对象'] }]])
    expect(await loadChat(fakeApi(store))).toBeNull()
  })

  it('没有 uiStateGet 的环境直接返回 null', async () => {
    expect(await loadChat({})).toBeNull()
  })
})

describe('saveChat', () => {
  it('写入 messages 与 wire', async () => {
    const store = new Map()
    const api = fakeApi(store)
    const out = await saveChat(api, { messages: [{ role: 'user', content: '甲' }], wire: [{ role: 'user', content: '甲' }] })
    expect(out.ok).toBe(true)
    expect(store.get('chat').messages[0].content).toBe('甲')
    expect(store.get('chat').wire[0].content).toBe('甲')
  })

  it('超过 200 条只留最近的，并且从用户发言处切，不把孤立助手消息当首条', async () => {
    const store = new Map()
    const messages = []
    for (let i = 0; i < 130; i += 1) {
      messages.push({ role: 'user', content: `问 ${i}` })
      messages.push({ role: 'assistant', content: `答 ${i}` })
    }
    // 末尾再补一条助手消息，让截断点正好落在助手消息上
    messages.push({ role: 'assistant', content: '多出来的一句' })
    await saveChat(fakeApi(store), { messages, wire: [{ role: 'user', content: '旧' }] })
    const kept = store.get('chat').messages
    expect(kept.length).toBeLessThanOrEqual(200)
    expect(kept[0].role).toBe('user')
    // 一旦裁剪，wire 就清空：上下文已被截断，留着旧 wire 会让模型看到串味的对话
    expect(store.get('chat').wire).toEqual([])
  })

  it('没超长时不裁 wire', async () => {
    const store = new Map()
    const wire = [{ role: 'user', content: '甲' }]
    await saveChat(fakeApi(store), { messages: [{ role: 'user', content: '甲' }], wire })
    expect(store.get('chat').wire).toEqual(wire)
  })

  it('超大被后端拒绝时给出人话，而不是抛栈', async () => {
    const api = {
      uiStateSet: vi.fn(async () => ({ ok: false, errorCode: 'TOO_LARGE', error: 'raw' })),
    }
    const out = await saveChat(api, { messages: [{ role: 'user', content: '甲' }], wire: [] })
    expect(out.ok).toBe(false)
    expect(out.error).toContain('清掉')
  })

  it('没有后端时明确说不保存', async () => {
    expect((await saveChat({}, { messages: [], wire: [] })).ok).toBe(false)
  })
})

describe('clearChat', () => {
  it('删掉存档', async () => {
    const store = new Map([['chat', { messages: [] }]])
    expect((await clearChat(fakeApi(store))).ok).toBe(true)
    expect(store.has('chat')).toBe(false)
  })
})

describe('watchChat', () => {
  it('消息变化后防抖写一次，flushNow 立即落盘', async () => {
    vi.useFakeTimers()
    const store = new Map()
    const api = fakeApi(store)
    const state = { messages: [{ role: 'user', content: '甲' }], wire: [] }
    // watch 需要响应式源；这里用 ref 模拟组件里的 messages
    const { ref } = await import('vue')
    const messages = ref(state.messages)
    const watcher = watchChat(() => api, () => ({ messages: messages.value, wire: state.wire }), () => {})

    messages.value = [...messages.value, { role: 'user', content: '乙' }]
    await vi.advanceTimersByTimeAsync(1000)
    expect(store.get('chat').messages).toHaveLength(2)

    messages.value = [...messages.value, { role: 'user', content: '丙' }]
    await watcher.flushNow()
    expect(store.get('chat').messages).toHaveLength(3)

    watcher.stop()
    vi.useRealTimers()
  })
})
