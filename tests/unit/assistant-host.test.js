import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 助手外壳的「常驻 + 宽度」要跨重启记住。
 * 它现在双写：localStorage 供模块顶层同步初始化，sqlite（key=assistantHost）是真身。
 * 这里验的是「库里有值时以库为准、库里没有时把本地推上去」，以及夹取宽度。
 */
const KEY = 'pyflow.assistant.host'

const load = async () => {
  vi.resetModules()
  return import('../../src/store/assistantHost.js')
}

const withApi = (api) => {
  window.pywebview = { api }
  return api
}

beforeEach(() => {
  localStorage.clear()
  delete window.pywebview
})

describe('assistantHost 持久化', () => {
  it('没有后端时按 localStorage 初始化（首帧不等异步）', async () => {
    localStorage.setItem(KEY, JSON.stringify({ pinned: true, width: 480 }))
    const { host } = await load()
    expect(host.pinned).toBe(true)
    expect(host.open).toBe(true)
    expect(host.width).toBe(480)
  })

  it('hydrate 用库里的值覆盖内存与本地缓存', async () => {
    localStorage.setItem(KEY, JSON.stringify({ pinned: false, width: 420 }))
    withApi({ uiStateGet: async () => ({ ok: true, value: { pinned: true, width: 500 } }) })
    const { host, hydrateHost } = await load()
    await hydrateHost()
    expect(host.pinned).toBe(true)
    expect(host.width).toBe(500)
    // 本地缓存跟着对齐，下次模块顶层同步初始化读到的就是库里的值
    expect(JSON.parse(localStorage.getItem(KEY))).toEqual({ pinned: true, width: 500 })
  })

  it('库里没存过时把本地这份推上去做一次性迁移', async () => {
    localStorage.setItem(KEY, JSON.stringify({ pinned: true, width: 460 }))
    const set = vi.fn(async () => ({ ok: true }))
    withApi({ uiStateGet: async () => ({ ok: true, value: null }), uiStateSet: set })
    const { host, hydrateHost } = await load()
    await hydrateHost()
    expect(set).toHaveBeenCalledWith('assistantHost', { pinned: true, width: 460 })
    expect(host.width).toBe(460)
  })

  it('库里的宽度超上限会被夹回来', async () => {
    withApi({ uiStateGet: async () => ({ ok: true, value: { pinned: true, width: 5000 } }) })
    const { host, hydrateHost, MAX_RATIO } = await load()
    await hydrateHost()
    expect(host.width).toBeLessThanOrEqual(Math.round(window.innerWidth * MAX_RATIO))
  })

  it('库读不到（后端不在 / 坏数据）时保持本地值，不把界面重置', async () => {
    localStorage.setItem(KEY, JSON.stringify({ pinned: true, width: 470 }))
    withApi({ uiStateGet: async () => ({ ok: false }) })
    const { host, hydrateHost } = await load()
    await hydrateHost()
    expect(host.pinned).toBe(true)
    expect(host.width).toBe(470)
  })

  it('切常驻 / 拖宽度都写库', async () => {
    const set = vi.fn(async () => ({ ok: true }))
    withApi({ uiStateSet: set })
    const { togglePin, setHostWidth, host } = await load()
    togglePin()
    expect(set).toHaveBeenLastCalledWith('assistantHost', { pinned: true, width: host.width })
    setHostWidth(520)
    expect(host.width).toBe(520)
    expect(set).toHaveBeenLastCalledWith('assistantHost', { pinned: true, width: 520 })
  })
})
