import { afterEach, describe, expect, it, vi } from 'vitest'
import { PDFOUTLINE_ACTIONS, createPdfoutlineHandlers } from '../../src/core/pdfoutlineActions.js'

const parse = (result) => JSON.parse(result.content)

afterEach(() => {
  delete window.pywebview
  vi.restoreAllMocks()
})

describe('pdfoutline 能力 handler', () => {
  it('只声明一个只读动作', () => {
    expect(PDFOUTLINE_ACTIONS).toEqual(['pdfoutline_read'])
  })

  it('没有路径时回 INVALID_INPUT', async () => {
    const handlers = createPdfoutlineHandlers({})
    const result = await handlers.pdfoutline_read({ pdfPath: '   ' })
    expect(result.ok).toBe(false)
    expect(parse(result).code).toBe('INVALID_INPUT')
  })

  it('没有桌面接口时回 NO_UI', async () => {
    const handlers = createPdfoutlineHandlers({})
    const result = await handlers.pdfoutline_read({ pdfPath: '/tmp/a.pdf' })
    expect(parse(result).code).toBe('NO_UI')
    expect(parse(result).message).toContain('没有读 PDF')
  })

  it('返回大纲、条数，无书签时 outline 为空', async () => {
    const pdfOutlines = vi.fn(async () => '# 第一章\n# 第二章')
    window.pywebview = { api: { pdfOutlines } }
    const handlers = createPdfoutlineHandlers({})
    const result = await handlers.pdfoutline_read({ pdfPath: ' /tmp/book.pdf ' })
    expect(pdfOutlines).toHaveBeenCalledWith('/tmp/book.pdf')
    const body = parse(result)
    expect(result.ok).toBe(true)
    expect(body.count).toBe(2)
    expect(body.outline.split('\n')).toEqual(['# 第一章', '# 第二章'])
    expect(body.omitted).toBe(0)
  })

  it('无书签时 count 为 0，不编造章节', async () => {
    window.pywebview = { api: { pdfOutlines: vi.fn(async () => '') } }
    const handlers = createPdfoutlineHandlers({})
    const body = parse(await handlers.pdfoutline_read({ pdfPath: '/tmp/plain.pdf' }))
    expect(body.count).toBe(0)
    expect(body.outline).toBe('')
  })

  it('书签过多时截断并交代省略条数', async () => {
    const long = Array.from({ length: 300 }, (_, index) => `# 第${index}章`).join('\n')
    window.pywebview = { api: { pdfOutlines: vi.fn(async () => long) } }
    const handlers = createPdfoutlineHandlers({})
    const result = await handlers.pdfoutline_read({ pdfPath: '/tmp/long.pdf' })
    const body = parse(result)
    expect(body.count).toBe(300)
    expect(body.outline.split('\n').length).toBe(200)
    expect(body.omitted).toBe(100)
    expect(result.content.length).toBeLessThanOrEqual(2600)
  })

  it('桌面接口抛错时回 READ_FAILED', async () => {
    window.pywebview = { api: { pdfOutlines: vi.fn(async () => { throw new Error('PDF 已加密') }) } }
    const handlers = createPdfoutlineHandlers({})
    const result = await handlers.pdfoutline_read({ pdfPath: '/tmp/secret.pdf' })
    expect(parse(result).code).toBe('READ_FAILED')
    expect(parse(result).message).toContain('PDF 已加密')
  })

  it('接口回对象而不是字符串时如实报错', async () => {
    window.pywebview = { api: { pdfOutlines: vi.fn(async () => ({ error: { message: '文件不存在' } })) } }
    const handlers = createPdfoutlineHandlers({})
    const result = await handlers.pdfoutline_read({ pdfPath: '/tmp/none.pdf' })
    expect(result.ok).toBe(false)
    expect(parse(result).message).toBe('文件不存在')
  })
})
