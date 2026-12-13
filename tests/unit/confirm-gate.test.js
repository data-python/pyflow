import { describe, expect, it, vi } from 'vitest'
import { createConfirmGate } from '../../src/core/confirmGate.js'

const okResult = (extra = {}) => ({ ok: true, kind: 'read', keyword: 'select', ...extra })

describe('confirmGate：危险动作两段式确认', () => {
  it('探测不需要确认时直接完成，不再调 commit', async () => {
    const probe = vi.fn(async () => okResult())
    const commit = vi.fn(async () => okResult())
    const gate = createConfirmGate({ probe, commit })

    const result = await gate.start()
    expect(result.ok).toBe(true)
    expect(gate.state.phase).toBe('done')
    expect(commit).not.toHaveBeenCalled()
  })

  it('探测返回 needConfirm 就停在 confirming，等用户点头', async () => {
    const probe = vi.fn(async () => ({ ok: false, needConfirm: true, keyword: 'delete' }))
    const commit = vi.fn(async () => okResult({ kind: 'write', applied: true, affectedRows: 2 }))
    const gate = createConfirmGate({ probe, commit })

    const first = await gate.start()
    expect(first.needConfirm).toBe(true)
    expect(gate.state.phase).toBe('confirming')
    expect(gate.state.keyword).toBe('delete')
    expect(commit).not.toHaveBeenCalled()

    const done = await gate.accept()
    expect(commit).toHaveBeenCalledTimes(1)
    expect(done.affectedRows).toBe(2)
    expect(gate.state.phase).toBe('done')
    expect(gate.state.keyword).toBe('')
  })

  it('没停在 confirming 时调 accept 无效（防止代码替用户确认）', async () => {
    const commit = vi.fn(async () => okResult())
    const gate = createConfirmGate({ probe: async () => okResult(), commit })
    await gate.start()
    expect(await gate.accept()).toBeNull()
    expect(commit).not.toHaveBeenCalled()
  })

  it('decline 退回确认前，什么都不执行', async () => {
    const commit = vi.fn(async () => okResult())
    const gate = createConfirmGate({
      probe: async () => ({ ok: false, needConfirm: true, keyword: 'update' }),
      commit,
    })
    await gate.start()
    gate.decline()
    expect(gate.state.phase).toBe('idle')
    expect(gate.state.keyword).toBe('')
    expect(await gate.accept()).toBeNull()
    expect(commit).not.toHaveBeenCalled()
  })

  it('probe 抛异常时不冒到界面，收口成 error 并回 idle', async () => {
    const gate = createConfirmGate({
      probe: async () => { throw new Error('连不上') },
      commit: async () => okResult(),
    })
    const result = await gate.start()
    expect(result.ok).toBe(false)
    expect(result.error).toContain('连不上')
    expect(gate.state.phase).toBe('idle')
  })

  it('commit 抛异常时同样收口，不回 done', async () => {
    const gate = createConfirmGate({
      probe: async () => ({ ok: false, needConfirm: true, keyword: 'insert' }),
      commit: async () => { throw new Error('执行失败') },
    })
    await gate.start()
    const result = await gate.accept()
    expect(result.ok).toBe(false)
    expect(gate.state.phase).toBe('idle')
    expect(gate.state.error).toContain('执行失败')
  })

  it('running 期间再点 start 直接忽略，避免重复执行', async () => {
    let release
    const gate = createConfirmGate({
      probe: () => new Promise((resolve) => { release = () => resolve(okResult()) }),
      commit: async () => okResult(),
    })
    const first = gate.start()
    expect(await gate.start()).toBeNull()
    release()
    await first
    expect(gate.state.phase).toBe('done')
  })

  it('reset 清干净状态，换一条 SQL 不会带着上次的确认条', async () => {
    const gate = createConfirmGate({
      probe: async () => ({ ok: false, needConfirm: true, keyword: 'drop' }),
      commit: async () => okResult(),
    })
    await gate.start()
    expect(gate.state.phase).toBe('confirming')
    gate.reset()
    expect(gate.state.phase).toBe('idle')
    expect(gate.state.keyword).toBe('')
    expect(gate.state.result).toBeNull()
  })

  it('默认判定读 result.needConfirm，也可自定义判定与关键字', async () => {
    const gate = createConfirmGate({
      probe: async () => ({ ok: false, confirm: true, action: 'publish' }),
      commit: async () => okResult(),
      needConfirm: (result) => Boolean(result.confirm),
      keyword: (result) => result.action,
    })
    await gate.start()
    expect(gate.state.phase).toBe('confirming')
    expect(gate.state.keyword).toBe('publish')
  })
})
