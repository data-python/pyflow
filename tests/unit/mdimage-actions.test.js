import { afterEach, describe, expect, it, vi } from 'vitest'
import { MDIMAGE_ACTIONS, createMdimageHandlers } from '../../src/core/mdimageActions.js'

const dir = 'C:\\notes'
const parse = (result) => JSON.parse(result.content)

const stubApi = (impl) => {
  window.pywebview = { api: { mdImage: impl } }
}

afterEach(() => {
  delete window.pywebview
  vi.restoreAllMocks()
})

describe('mdimage 能力 handler', () => {
  it('声明了两个动作', () => {
    expect(MDIMAGE_ACTIONS).toEqual(['mdimage_scan', 'mdimage_localize'])
  })

  it('scan 没有目录时回 INVALID_INPUT', async () => {
    const handlers = createMdimageHandlers({})
    const result = await handlers.mdimage_scan({ dir: '   ' })
    expect(result.ok).toBe(false)
    expect(parse(result).code).toBe('INVALID_INPUT')
  })

  it('scan 没有桌面接口时回 NO_UI，并说明没读文件', async () => {
    const handlers = createMdimageHandlers({})
    const result = await handlers.mdimage_scan({ dir })
    expect(result.ok).toBe(false)
    expect(parse(result).code).toBe('NO_UI')
    expect(parse(result).message).toContain('没有读文件')
  })

  it('scan 成功时回文件数、图片数与 assets 目录', async () => {
    const mdImage = vi.fn(async () => ({
      ok: true,
      planId: 'plan-1',
      batchId: 'batch-1',
      assetsDir: 'C:\\notes\\assets',
      totalFiles: 3,
      totalImages: 12,
      uniqueImages: 9,
      files: [],
    }))
    stubApi(mdImage)
    const handlers = createMdimageHandlers({})
    const result = await handlers.mdimage_scan({ dir, recursive: true })
    expect(mdImage).toHaveBeenCalledWith('scan', { dir, recursive: true, assets: 'assets' })
    expect(result.ok).toBe(true)
    expect(parse(result)).toEqual({
      ok: true,
      files: 3,
      totalImages: 12,
      uniqueImages: 9,
      assetsDir: 'C:\\notes\\assets',
    })
  })

  it('scan 后端错误带路径时拼成一句人话', async () => {
    stubApi(async () => ({ ok: false, error: { kind: 'dir', message: '目录不存在', path: 'C:\\nope' } }))
    const handlers = createMdimageHandlers({})
    const result = await handlers.mdimage_scan({ dir: 'C:\\nope' })
    expect(result.ok).toBe(false)
    expect(parse(result).code).toBe('MDIMAGE_FAILED')
    expect(parse(result).message).toBe('目录不存在（C:\\nope）')
  })

  it('localize 没有目录时回 INVALID_INPUT', async () => {
    const handlers = createMdimageHandlers({})
    const result = await handlers.mdimage_localize({})
    expect(result.ok).toBe(false)
    expect(parse(result).code).toBe('INVALID_INPUT')
  })

  it('没有面板时回 NO_UI，且没改文件', async () => {
    const handlers = createMdimageHandlers({})
    const result = await handlers.mdimage_localize({ dir })
    expect(result.ok).toBe(false)
    expect(parse(result).code).toBe('NO_UI')
    expect(parse(result).message).toContain('没有改任何文件')
  })

  it('面板开着但用户关掉（null）时回 DECLINED', async () => {
    const askMdImage = vi.fn(async () => null)
    const handlers = createMdimageHandlers({ askMdImage })
    const result = await handlers.mdimage_localize({ dir, recursive: true, purpose: '离线备份' })
    expect(askMdImage).toHaveBeenCalledWith({ dir, recursive: true, purpose: '离线备份' })
    expect(result.ok).toBe(false)
    expect(result.declined).toBe(true)
    expect(parse(result).code).toBe('DECLINED')
  })

  it('面板没走完确认就回结果时回 NEED_CONFIRM', async () => {
    const handlers = createMdimageHandlers({ askMdImage: async () => ({ needConfirm: true }) })
    const result = await handlers.mdimage_localize({ dir })
    expect(result.ok).toBe(false)
    expect(parse(result).code).toBe('NEED_CONFIRM')
  })

  it('确认并跑完后回改写文件数、图片数与批次', async () => {
    const handlers = createMdimageHandlers({
      askMdImage: async () => ({
        ok: true,
        filesWritten: 3,
        doneImages: 9,
        assetsDir: 'C:\\notes\\assets',
        batchId: 'batch-1',
      }),
    })
    const result = await handlers.mdimage_localize({ dir })
    expect(result.ok).toBe(true)
    expect(parse(result)).toEqual({
      ok: true,
      files: 3,
      images: 9,
      assetsDir: 'C:\\notes\\assets',
      batchId: 'batch-1',
      reverted: false,
      message: '',
    })
  })

  it('用户在面板里撤销后，结果要说明已退回原样，别让模型说成"已改好"', async () => {
    const handlers = createMdimageHandlers({
      askMdImage: async () => ({
        ok: true,
        filesWritten: 3,
        doneImages: 9,
        assetsDir: 'C:\\notes\\assets',
        batchId: 'batch-1',
        reverted: true,
      }),
    })
    const result = await handlers.mdimage_localize({ dir })
    const payload = parse(result)
    expect(payload.ok).toBe(true)
    expect(payload.reverted).toBe(true)
    expect(payload.message).toContain('撤销')
  })

  it('跑失败时把后端错误转成人话', async () => {
    const handlers = createMdimageHandlers({
      askMdImage: async () => ({ ok: false, error: '这次扫描没有远程图片要处理' }),
    })
    const result = await handlers.mdimage_localize({ dir })
    expect(result.ok).toBe(false)
    expect(parse(result).message).toBe('这次扫描没有远程图片要处理')
  })

  it('面板抛错时回 UI_ERROR，不冒泡', async () => {
    const handlers = createMdimageHandlers({
      askMdImage: async () => {
        throw new Error('bridge 断了')
      },
    })
    const result = await handlers.mdimage_localize({ dir })
    expect(result.ok).toBe(false)
    expect(parse(result).code).toBe('UI_ERROR')
    expect(parse(result).message).toBe('bridge 断了')
  })
})
