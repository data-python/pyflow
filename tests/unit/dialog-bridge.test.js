import { describe, expect, it, vi } from 'vitest'
import { createDialogBridge } from '../../src/core/dialogBridge.js'

describe('dialogBridge：把弹框调用收口成 Promise', () => {
  it('ask 打开弹框并写入本次字段，settle 用确认值收口', async () => {
    const onOpen = vi.fn()
    const onClose = vi.fn()
    const bridge = createDialogBridge({
      state: { schema: null, title: '收集参数' },
      onOpen,
      onClose,
    })

    const pending = bridge.ask({ schema: { sections: [] }, title: '收集参数 · MyBatis' })
    expect(bridge.state.visible).toBe(true)
    expect(bridge.state.title).toBe('收集参数 · MyBatis')
    expect(bridge.pending).toBe(true)
    expect(onOpen).toHaveBeenCalledTimes(1)

    bridge.settle({ values: {} })
    await expect(pending).resolves.toEqual({ values: {} })
    expect(bridge.state.visible).toBe(false)
    expect(bridge.pending).toBe(false)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('cancel 与 onVisible(false) 都以 null 收口（关掉弹框等于取消）', async () => {
    const bridge = createDialogBridge({ state: { sql: '' } })

    const first = bridge.ask({ sql: 'DELETE FROM t' })
    bridge.cancel()
    await expect(first).resolves.toBeNull()

    const second = bridge.ask({ sql: 'SELECT 1' })
    bridge.onVisible(false)
    await expect(second).resolves.toBeNull()
  })

  it('上一个请求没收口时又 ask：旧的按取消结算，不会挂住', async () => {
    const bridge = createDialogBridge({ state: { sql: '' } })

    const first = bridge.ask({ sql: 'SELECT 1' })
    const second = bridge.ask({ sql: 'SELECT 2' })

    await expect(first).resolves.toBeNull()
    expect(bridge.state.visible).toBe(true)
    expect(bridge.state.sql).toBe('SELECT 2')

    bridge.settle('done')
    await expect(second).resolves.toBe('done')
  })

  it('每次 ask 都先重置字段，上一次的残留不会串到下一次', async () => {
    const bridge = createDialogBridge({ state: { schema: null, purpose: '' } })

    const first = bridge.ask({ schema: { sections: [1] }, purpose: '查用户' })
    bridge.cancel()
    await first

    const second = bridge.ask({})
    expect(bridge.state.schema).toBeNull()
    expect(bridge.state.purpose).toBe('')
    bridge.cancel()
    await second
  })

  it('settle 可以重复调，第二次不会重复 resolve 或报错', async () => {
    const bridge = createDialogBridge({ state: {} })
    const pending = bridge.ask({})
    bridge.settle('first')
    bridge.settle('second')
    await expect(pending).resolves.toBe('first')
  })
})
