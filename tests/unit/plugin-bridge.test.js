import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 能力桥的四条拒绝路径 + 正常执行。
 *
 * 这层是插件的唯一出口，测它就是测"插件能不能越权"：
 * 没有 pywebview 时不能假装成功，没声明过的能力不能偷偷调到。
 */

const { createBridge, getCallLog, OPEN_CAPABILITIES } = await import('../../src/plugins/bridge')

/** 每个用例自己摆一个假的 pywebview.api */
function installHost(methods = {}) {
  const calls = []
  const api = new Proxy(methods, {
    get(target, prop) {
      if (prop in target) {
        return (...args) => {
          calls.push({ method: prop, args })
          return target[prop](...args)
        }
      }
      return undefined
    },
  })
  window.pywebview = { api }
  return calls
}

const manifest = {
  id: 'json-merge',
  capabilities: ['fs.pickFiles', 'fs.readFile', 'fs.saveFile', 'fs.writeFile'],
}

describe('createBridge', () => {
  afterEach(() => {
    delete window.pywebview
  })

  it('声明过的能力正常执行，参数原样传给本机', async () => {
    const calls = installHost({ readContent: () => 'hello' })
    const bridge = createBridge(manifest)

    const text = await bridge.invoke('fs.readFile', { path: '/tmp/a.json' })
    expect(text).toBe('hello')
    expect(calls[0]).toEqual({ method: 'readContent', args: ['/tmp/a.json'] })
  })

  it('没声明过的能力被拒，且不会碰到本机', async () => {
    const calls = installHost({ openFolder: () => '/tmp' })
    const bridge = createBridge(manifest)

    await expect(bridge.invoke('fs.pickDirectory')).rejects.toMatchObject({
      code: 'CAPABILITY_NOT_DECLARED',
    })
    expect(calls).toHaveLength(0)
  })

  it('壳里没有这个能力时拒绝码是 CAPABILITY_NOT_FOUND', async () => {
    installHost({})
    const bridge = createBridge(manifest)

    await expect(bridge.invoke('fs.teleport')).rejects.toMatchObject({
      code: 'CAPABILITY_NOT_FOUND',
    })
  })

  it('不在桌面包里时是 NO_HOST，不假装成功', async () => {
    const bridge = createBridge(manifest)

    await expect(bridge.invoke('fs.readFile', { path: '/tmp/a.json' })).rejects.toMatchObject({
      code: 'NO_HOST',
    })
  })

  it('本机抛错时包装成 HOST_ERROR，保留原始信息', async () => {
    installHost({
      readContent: () => {
        throw new Error('文件不存在')
      },
    })
    const bridge = createBridge(manifest)

    await expect(bridge.invoke('fs.readFile', { path: '/nope' })).rejects.toMatchObject({
      code: 'HOST_ERROR',
      message: '文件不存在',
    })
  })

  it('超过 2MB 的文本被拒，避免把大文件搬进消息通道', async () => {
    installHost({ readContent: () => 'x'.repeat(2 * 1024 * 1024 + 1) })
    const bridge = createBridge(manifest)

    await expect(bridge.invoke('fs.readFile', { path: '/big.txt' })).rejects.toThrow(/2MB/)
  })

  it('每次调用都留痕，成功和失败分别记', async () => {
    installHost({ readContent: () => 'ok' })
    const bridge = createBridge(manifest)

    await bridge.invoke('fs.readFile', { path: '/tmp/a.json' })
    await bridge.invoke('fs.pickDirectory').catch(() => {})

    const log = getCallLog('json-merge')
    expect(log.some((entry) => entry.name === 'fs.readFile' && entry.ok)).toBe(true)
    expect(log.some((entry) => entry.name === 'fs.pickDirectory' && entry.code === 'CAPABILITY_NOT_DECLARED')).toBe(true)
  })
})

describe('能力白名单', () => {
  it('对外只开原语和少量 action，示例专属能力不在里面', () => {
    expect(OPEN_CAPABILITIES).toContain('fs.readFile')
    expect(OPEN_CAPABILITIES).toContain('fs.writeFile')
    expect(OPEN_CAPABILITIES).not.toContain('execCodeStr')
    expect(OPEN_CAPABILITIES).not.toContain('openPath')
  })

  it('示例层能力不放出去，插件只能引用 core', () => {
    // excelMerge 在 samples/p17_excel_merge.py，属于示例
    expect(OPEN_CAPABILITIES).not.toContain('excelmerge_preview')
    expect(OPEN_CAPABILITIES).not.toContain('excelmerge_merge')
  })
})
