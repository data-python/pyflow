import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearUiState, loadUiState, saveUiState } from '../../src/store/uiState.js'

// 这三个函数是所有界面状态（收藏 / 对话 / 上次连接 / 助手形态）的公共出口，
// 它们的行为边界比具体业务更重要：读不到就当没存过，写失败绝不抛。
const withApi = (api) => {
  window.pywebview = { api }
  return api
}

afterEach(() => {
  delete window.pywebview
  vi.restoreAllMocks()
})

describe('loadUiState', () => {
  it('没有 pywebview 时直接说读不到，不给前端塞默认值', async () => {
    const res = await loadUiState('favorites')
    expect(res).toEqual({ ok: false, value: null, fresh: false })
  })

  it('后端有记录时回 value，fresh=false', async () => {
    withApi({ uiStateGet: async () => ({ ok: true, key: 'execProfile', value: 'p1' }) })
    const res = await loadUiState('execProfile')
    expect(res).toEqual({ ok: true, value: 'p1', fresh: false })
  })

  it('后端回 value=null 表示从没存过，fresh=true 让调用方做一次性迁移', async () => {
    withApi({ uiStateGet: async () => ({ ok: true, key: 'assistantHost', value: null }) })
    const res = await loadUiState('assistantHost')
    expect(res.ok).toBe(true)
    expect(res.value).toBeNull()
    expect(res.fresh).toBe(true)
  })

  it('后端回失败或抛异常都当读不到', async () => {
    withApi({ uiStateGet: async () => ({ ok: false, error: 'BAD_KEY' }) })
    expect((await loadUiState('chat')).ok).toBe(false)

    withApi({ uiStateGet: async () => { throw new Error('bridge gone') } })
    expect((await loadUiState('chat')).ok).toBe(false)
  })

  it('方法晚于 api 对象注入时，等到 pywebviewready 再读', async () => {
    const api = {}
    withApi(api)
    const pending = loadUiState('favorites')
    // 模拟 pywebview 6：api 先挂上，方法后注入
    api.uiStateGet = async () => ({ ok: true, key: 'favorites', value: ['Settings'] })
    window.dispatchEvent(new window.Event('pywebviewready'))
    expect(await pending).toEqual({ ok: true, value: ['Settings'], fresh: false })
  })

  it('等不到注入就降级，不会一直卡住界面', async () => {
    withApi({})
    const res = await loadUiState('favorites')
    expect(res.ok).toBe(false)
  })
})

describe('saveUiState', () => {
  it('写成功回 true', async () => {
    withApi({ uiStateSet: vi.fn(async () => ({ ok: true })) })
    await expect(saveUiState('execProfile', 'p1')).resolves.toBe(true)
    expect(window.pywebview.api.uiStateSet).toHaveBeenCalledWith('execProfile', 'p1')
  })

  it('后端回失败或没有方法都回 false，不抛', async () => {
    withApi({ uiStateSet: async () => ({ ok: false, errorCode: 'TOO_LARGE' }) })
    await expect(saveUiState('chat', {})).resolves.toBe(false)

    withApi({ uiStateSet: async () => { throw new Error('boom') } })
    await expect(saveUiState('chat', {})).resolves.toBe(false)

    withApi({})
    await expect(saveUiState('chat', {})).resolves.toBe(false)
  })
})

describe('clearUiState', () => {
  it('删掉后回 true；没接口就回 false', async () => {
    withApi({ uiStateClear: vi.fn(async () => ({ ok: true })) })
    await expect(clearUiState('execProfile')).resolves.toBe(true)
    expect(window.pywebview.api.uiStateClear).toHaveBeenCalledWith('execProfile')

    withApi({})
    await expect(clearUiState('execProfile')).resolves.toBe(false)
  })
})
