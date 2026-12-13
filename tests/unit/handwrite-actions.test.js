import { describe, expect, it, vi } from 'vitest'
import { HANDWRITE_ACTIONS, createHandwriteHandlers } from '../../src/core/handwriteActions.js'

const parse = (result) => JSON.parse(result.content)

describe('handwrite 能力 handler', () => {
  it('只声明一个桌面动作', () => {
    expect(HANDWRITE_ACTIONS).toEqual(['handwrite_render'])
  })

  it('空文本回 INVALID_INPUT', async () => {
    const handlers = createHandwriteHandlers({})
    const result = await handlers.handwrite_render({ text: '   ' })
    expect(result.ok).toBe(false)
    expect(parse(result).code).toBe('INVALID_INPUT')
  })

  it('超长文本先拦下，不去打扰弹窗', async () => {
    const askHandwrite = vi.fn()
    const handlers = createHandwriteHandlers({ askHandwrite })
    const result = await handlers.handwrite_render({ text: '字'.repeat(301) })
    expect(parse(result).code).toBe('TEXT_TOO_LONG')
    expect(parse(result).limit).toBe(300)
    expect(askHandwrite).not.toHaveBeenCalled()
  })

  it('没有弹窗回 NO_UI，且不假装生成过', async () => {
    const handlers = createHandwriteHandlers({})
    const result = await handlers.handwrite_render({ text: '你好' })
    expect(parse(result).code).toBe('NO_UI')
    expect(parse(result).message).toContain('没有生成图片')
  })

  it('弹窗取消回 declined', async () => {
    const handlers = createHandwriteHandlers({ askHandwrite: vi.fn(async () => null) })
    const result = await handlers.handwrite_render({ text: '你好' })
    expect(result.declined).toBe(true)
    expect(parse(result).code).toBe('DECLINED')
  })

  it('没走完确认就回来的结果一律不认', async () => {
    const handlers = createHandwriteHandlers({ askHandwrite: vi.fn(async () => ({ ok: true, needConfirm: true })) })
    const result = await handlers.handwrite_render({ text: '你好' })
    expect(result.ok).toBe(false)
    expect(parse(result).code).toBe('NEED_CONFIRM')
  })

  it('成功时回路径、字数，并交代只出第一页', async () => {
    const askHandwrite = vi.fn(async () => ({ ok: true, path: '/tmp/便签.webp' }))
    const handlers = createHandwriteHandlers({ askHandwrite })
    const result = await handlers.handwrite_render({
      text: '明天开会',
      fontPath: '/fonts/a.ttf',
      outputDir: '/tmp',
      purpose: '便签',
    })
    expect(askHandwrite).toHaveBeenCalledWith({
      text: '明天开会',
      fontPath: '/fonts/a.ttf',
      outputDir: '/tmp',
      purpose: '便签',
    })
    const body = parse(result)
    expect(body.ok).toBe(true)
    expect(body.path).toBe('/tmp/便签.webp')
    expect(body.chars).toBe(4)
    expect(body.pages).toBe(1)
    expect(body.note).toContain('第一页')
  })

  it('缺 handright 时回 MISSING_DEPS，并给装包提示', async () => {
    const handlers = createHandwriteHandlers({
      askHandwrite: vi.fn(async () => ({ ok: false, error: 'No module named handright' })),
    })
    const result = await handlers.handwrite_render({ text: '你好' })
    const body = parse(result)
    expect(body.code).toBe('MISSING_DEPS')
    expect(body.hint).toContain('requirements-handright')
  })

  it('普通失败回 RENDER_FAILED，照实带原因', async () => {
    const handlers = createHandwriteHandlers({
      askHandwrite: vi.fn(async () => ({ ok: false, error: '同目录已有同名图片' })),
    })
    const body = parse(await handlers.handwrite_render({ text: '你好' }))
    expect(body.code).toBe('RENDER_FAILED')
    expect(body.message).toBe('同目录已有同名图片')
  })

  it('弹窗里抛错回 UI_ERROR', async () => {
    const handlers = createHandwriteHandlers({
      askHandwrite: vi.fn(async () => { throw new Error('bridge broken') }),
    })
    const body = parse(await handlers.handwrite_render({ text: '你好' }))
    expect(body.code).toBe('UI_ERROR')
    expect(body.message).toContain('bridge broken')
  })
})
