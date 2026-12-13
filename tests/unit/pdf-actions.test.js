import { afterEach, describe, expect, it, vi } from 'vitest'
import { PDF_ACTIONS, createPdfHandlers } from '../../src/core/pdfActions.js'

const files = ['/tmp/a.pdf', '/tmp/b.pdf']
const parse = (result) => JSON.parse(result.content)

const stubApi = (impl) => {
  window.pywebview = { api: { pdfOp: impl } }
}

afterEach(() => {
  delete window.pywebview
  vi.restoreAllMocks()
})

describe('pdf 能力 handler', () => {
  it('声明了四个动作', () => {
    expect(PDF_ACTIONS).toEqual(['pdf_estimate', 'pdf_merge', 'pdf_split', 'pdf_rotate'])
  })

  it('estimate 没有文件时回 INVALID_INPUT', async () => {
    const handlers = createPdfHandlers({})
    const result = await handlers.pdf_estimate({ files: ['', '  '] })
    expect(result.ok).toBe(false)
    expect(parse(result).code).toBe('INVALID_INPUT')
  })

  it('estimate 没有桌面接口时回 NO_UI，并说明没读文件', async () => {
    const handlers = createPdfHandlers({})
    const result = await handlers.pdf_estimate({ files })
    expect(result.ok).toBe(false)
    expect(parse(result).code).toBe('NO_UI')
    expect(parse(result).message).toContain('没有读文件')
  })

  it('estimate 成功时回总页数', async () => {
    const pdfOp = vi.fn(async () => ({ ok: true, totalPages: 7, files: [{ path: files[0], pages: 3 }] }))
    stubApi(pdfOp)
    const handlers = createPdfHandlers({})
    const result = await handlers.pdf_estimate({ files })
    expect(pdfOp).toHaveBeenCalledWith('estimate', { files })
    expect(result.ok).toBe(true)
    expect(parse(result)).toEqual({ ok: true, totalPages: 7, files: [{ path: files[0], pages: 3 }] })
  })

  it('estimate 后端失败时把错误转成人话', async () => {
    stubApi(async () => ({ ok: false, error: { kind: 'encrypted', message: '这份 PDF 有密码' } }))
    const handlers = createPdfHandlers({})
    const result = await handlers.pdf_estimate({ files })
    expect(result.ok).toBe(false)
    expect(parse(result).code).toBe('PDF_FAILED')
    expect(parse(result).message).toBe('这份 PDF 有密码')
  })

  it('merge 不足两份时回 INVALID_INPUT', async () => {
    const handlers = createPdfHandlers({})
    const result = await handlers.pdf_merge({ files: ['/tmp/a.pdf'] })
    expect(result.ok).toBe(false)
    expect(parse(result).code).toBe('INVALID_INPUT')
  })

  it('没有面板时回 NO_UI，且没写文件', async () => {
    const handlers = createPdfHandlers({})
    const result = await handlers.pdf_merge({ files })
    expect(result.ok).toBe(false)
    expect(parse(result).code).toBe('NO_UI')
    expect(parse(result).message).toContain('没有写任何文件')
  })

  it('面板开着但用户关掉（null）时回 DECLINED', async () => {
    const askPdf = vi.fn(async () => null)
    const handlers = createPdfHandlers({ askPdf })
    const result = await handlers.pdf_merge({ files, purpose: '合成一份' })
    expect(askPdf).toHaveBeenCalledWith({
      op: 'merge',
      purpose: '合成一份',
      files,
      file: '',
      ranges: '',
      angle: null,
      output: '',
    })
    expect(result.ok).toBe(false)
    expect(result.declined).toBe(true)
    expect(parse(result).code).toBe('DECLINED')
  })

  it('面板没走完确认就回结果时回 NEED_CONFIRM', async () => {
    const handlers = createPdfHandlers({ askPdf: async () => ({ needConfirm: true }) })
    const result = await handlers.pdf_merge({ files })
    expect(result.ok).toBe(false)
    expect(parse(result).code).toBe('NEED_CONFIRM')
  })

  it('确认并跑完后回输出路径与页数', async () => {
    const handlers = createPdfHandlers({
      askPdf: async () => ({ ok: true, output: '/tmp/out.pdf', pagesTotal: 7 }),
    })
    const result = await handlers.pdf_merge({ files })
    expect(result.ok).toBe(true)
    expect(parse(result)).toEqual({ ok: true, output: '/tmp/out.pdf', pages: 7, message: '' })
  })

  it('跑失败时把后端错误转成人话', async () => {
    const handlers = createPdfHandlers({
      askPdf: async () => ({ ok: false, output: '', error: '输出文件已存在' }),
    })
    const result = await handlers.pdf_split({ file: '/tmp/a.pdf', ranges: '1-2' })
    expect(result.ok).toBe(false)
    expect(parse(result).message).toBe('输出文件已存在')
  })

  it('split 缺页码范围时回 INVALID_INPUT', async () => {
    const handlers = createPdfHandlers({})
    const result = await handlers.pdf_split({ file: '/tmp/a.pdf', ranges: '  ' })
    expect(result.ok).toBe(false)
    expect(parse(result).code).toBe('INVALID_INPUT')
  })

  it('rotate 拒绝非 90 整数倍、0、超范围', async () => {
    const askPdf = vi.fn()
    const handlers = createPdfHandlers({ askPdf })
    for (const angle of [0, 45, 450, null]) {
      const result = await handlers.pdf_rotate({ file: '/tmp/a.pdf', angle })
      expect(result.ok).toBe(false)
      expect(parse(result).code).toBe('INVALID_INPUT')
    }
    expect(askPdf).not.toHaveBeenCalled()
  })

  it('rotate 接受负角并原样传给面板', async () => {
    const askPdf = vi.fn(async () => ({ ok: true, output: '/tmp/r.pdf', pagesTotal: 2 }))
    const handlers = createPdfHandlers({ askPdf })
    const result = await handlers.pdf_rotate({ file: '/tmp/a.pdf', angle: -90, ranges: '1' })
    expect(askPdf).toHaveBeenCalledWith({
      op: 'rotate',
      purpose: '',
      files: [],
      file: '/tmp/a.pdf',
      ranges: '1',
      angle: -90,
      output: '',
    })
    expect(result.ok).toBe(true)
  })

  it('面板抛错时回 UI_ERROR，不冒泡', async () => {
    const handlers = createPdfHandlers({
      askPdf: async () => {
        throw new Error('bridge 断了')
      },
    })
    const result = await handlers.pdf_merge({ files })
    expect(result.ok).toBe(false)
    expect(parse(result).code).toBe('UI_ERROR')
    expect(parse(result).message).toBe('bridge 断了')
  })
})
