import { afterEach, describe, expect, it, vi } from 'vitest'
import { EXCELCSV_ACTIONS, createExcelCsvHandlers } from '../../src/core/excelCsvActions.js'

const paths = ['/tmp/a.xlsx', '/tmp/b.xlsx']
const parse = (result) => JSON.parse(result.content)

const stubApi = (impl) => {
  window.pywebview = { api: { excelCsv: impl } }
}

afterEach(() => {
  delete window.pywebview
  vi.restoreAllMocks()
})

describe('excel2csv 能力 handler', () => {
  it('声明了两个动作', () => {
    expect(EXCELCSV_ACTIONS).toEqual(['excel2csv_estimate', 'excel2csv_convert'])
  })

  it('estimate 没有文件时回 INVALID_INPUT', async () => {
    const handlers = createExcelCsvHandlers({})
    const result = await handlers.excel2csv_estimate({ paths: ['', '  '] })
    expect(result.ok).toBe(false)
    expect(parse(result).code).toBe('INVALID_INPUT')
  })

  it('estimate 没有桌面接口时回 NO_UI，并说明没读文件', async () => {
    const handlers = createExcelCsvHandlers({})
    const result = await handlers.excel2csv_estimate({ paths })
    expect(result.ok).toBe(false)
    expect(parse(result).code).toBe('NO_UI')
    expect(parse(result).message).toContain('没有读文件')
  })

  it('estimate 成功时回每份文件的工作表与默认总数', async () => {
    const excelCsv = vi.fn(async () => ({
      ok: true,
      planId: 'plan-1',
      files: [
        { path: '/tmp/a.xlsx', size: 10, sheets: [{ name: '明细', visible: true, rows: 3, cols: 2 }] },
        { path: '/tmp/b.xlsx', size: 20, sheets: [{ name: '汇总', visible: false, rows: 1, cols: 4 }] },
      ],
      defaults: [{ path: '/tmp/a.xlsx', sheet: '明细' }],
      totalSheets: 1,
    }))
    stubApi(excelCsv)
    const handlers = createExcelCsvHandlers({})
    const result = await handlers.excel2csv_estimate({ paths })
    expect(excelCsv).toHaveBeenCalledWith('preview', { paths })
    expect(result.ok).toBe(true)
    expect(parse(result)).toEqual({
      ok: true,
      files: [
        { path: '/tmp/a.xlsx', sheets: [{ name: '明细', visible: true, rows: 3, cols: 2 }] },
        { path: '/tmp/b.xlsx', sheets: [{ name: '汇总', visible: false, rows: 1, cols: 4 }] },
      ],
      totalSheets: 1,
    })
  })

  it('estimate 后端错误带位置时拼成一句人话', async () => {
    stubApi(async () => ({
      ok: false,
      error: { kind: 'formula', message: '公式格没有缓存值', path: 'C:\\a.xlsx', sheet: '明细', coord: 'B7' },
    }))
    const handlers = createExcelCsvHandlers({})
    const result = await handlers.excel2csv_estimate({ paths })
    expect(result.ok).toBe(false)
    expect(parse(result).code).toBe('EXCEL2CSV_FAILED')
    expect(parse(result).message).toBe('公式格没有缓存值（C:\\a.xlsx / 明细 / B7）')
  })

  it('convert 没有文件时回 INVALID_INPUT', async () => {
    const handlers = createExcelCsvHandlers({})
    const result = await handlers.excel2csv_convert({ paths: [] })
    expect(result.ok).toBe(false)
    expect(parse(result).code).toBe('INVALID_INPUT')
  })

  it('没有面板时回 NO_UI，且没写文件', async () => {
    const handlers = createExcelCsvHandlers({})
    const result = await handlers.excel2csv_convert({ paths })
    expect(result.ok).toBe(false)
    expect(parse(result).code).toBe('NO_UI')
    expect(parse(result).message).toContain('没有写任何文件')
  })

  it('面板开着但用户关掉（null）时回 DECLINED', async () => {
    const askExcelCsv = vi.fn(async () => null)
    const handlers = createExcelCsvHandlers({ askExcelCsv })
    const result = await handlers.excel2csv_convert({ paths, purpose: '交财务' })
    expect(askExcelCsv).toHaveBeenCalledWith({ paths, purpose: '交财务' })
    expect(result.ok).toBe(false)
    expect(result.declined).toBe(true)
    expect(parse(result).code).toBe('DECLINED')
  })

  it('面板没走完确认就回结果时回 NEED_CONFIRM', async () => {
    const handlers = createExcelCsvHandlers({ askExcelCsv: async () => ({ needConfirm: true }) })
    const result = await handlers.excel2csv_convert({ paths })
    expect(result.ok).toBe(false)
    expect(parse(result).code).toBe('NEED_CONFIRM')
  })

  it('确认并跑完后回写出的路径与行数', async () => {
    const handlers = createExcelCsvHandlers({
      askExcelCsv: async () => ({
        ok: true,
        outputs: ['C:\\out\\a-明细.csv', 'C:\\out\\b-汇总.csv'],
        totalSheets: 2,
        processedRows: 9,
      }),
    })
    const result = await handlers.excel2csv_convert({ paths })
    expect(result.ok).toBe(true)
    expect(parse(result)).toEqual({
      ok: true,
      files: 2,
      outputs: ['C:\\out\\a-明细.csv', 'C:\\out\\b-汇总.csv'],
      sheets: 2,
      rows: 9,
      message: '',
    })
  })

  it('跑失败时把后端错误转成人话', async () => {
    const handlers = createExcelCsvHandlers({
      askExcelCsv: async () => ({ ok: false, error: '输出目录不可写' }),
    })
    const result = await handlers.excel2csv_convert({ paths })
    expect(result.ok).toBe(false)
    expect(parse(result).message).toBe('输出目录不可写')
  })

  it('面板抛错时回 UI_ERROR，不冒泡', async () => {
    const handlers = createExcelCsvHandlers({
      askExcelCsv: async () => {
        throw new Error('bridge 断了')
      },
    })
    const result = await handlers.excel2csv_convert({ paths })
    expect(result.ok).toBe(false)
    expect(parse(result).code).toBe('UI_ERROR')
    expect(parse(result).message).toBe('bridge 断了')
  })
})
