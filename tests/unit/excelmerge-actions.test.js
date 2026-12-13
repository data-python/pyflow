import { afterEach, describe, expect, it, vi } from 'vitest'
import { EXCELMERGE_ACTIONS, createExcelmergeHandlers } from '../../src/core/excelmergeActions.js'

const files = ['/tmp/a.xlsx', '/tmp/b.xlsx']

const preview = (overrides = {}) => ({
  ok: true,
  planId: 'plan-1',
  columns: ['序号', '姓名'],
  totalRows: 3,
  files: [
    { path: '/tmp/a.xlsx', sheet: '明细', columns: 2, rows: 2, problems: [] },
    { path: '/tmp/b.xlsx', sheet: '明细', columns: 2, rows: 1, problems: [] },
  ],
  problems: [],
  ...overrides,
})

const plan = (overrides = {}) => ({
  ok: true,
  planId: 'plan-1',
  columns: ['序号', '姓名'],
  totalRows: 3,
  files: [{ path: '/tmp/a.xlsx' }, { path: '/tmp/b.xlsx' }],
  ...overrides,
})

const parse = (result) => JSON.parse(result.content)

const stubApi = (impl) => {
  window.pywebview = { api: { excelMerge: impl } }
}

afterEach(() => {
  delete window.pywebview
  vi.restoreAllMocks()
})

describe('excelmerge 能力 handler', () => {
  it('声明了两个桌面动作', () => {
    expect(EXCELMERGE_ACTIONS).toEqual(['excelmerge_preview', 'excelmerge_merge'])
  })

  it('没有文件时回 INVALID_INPUT', async () => {
    const handlers = createExcelmergeHandlers({})
    const result = await handlers.excelmerge_preview({ files: ['', '  '] })
    expect(result.ok).toBe(false)
    expect(parse(result).code).toBe('INVALID_INPUT')
  })

  it('没有桌面接口时回 NO_UI，且如实说明没预检', async () => {
    const handlers = createExcelmergeHandlers({})
    const result = await handlers.excelmerge_preview({ files })
    expect(result.ok).toBe(false)
    expect(parse(result).code).toBe('NO_UI')
    expect(parse(result).message).toContain('没有做预检')
  })

  it('预检成功时回 planId、列、行数', async () => {
    const excelMerge = vi.fn(async () => preview())
    stubApi(excelMerge)
    const handlers = createExcelmergeHandlers({})
    const result = await handlers.excelmerge_preview({ files })
    expect(excelMerge).toHaveBeenCalledWith('preview', { files, sheets: {} })
    const body = parse(result)
    expect(result.ok).toBe(true)
    expect(body.planId).toBe('plan-1')
    expect(body.columns).toEqual(['序号', '姓名'])
    expect(body.totalRows).toBe(3)
    expect(body.files).toHaveLength(2)
    expect(body.filesOmitted).toBe(0)
  })

  it('文件与问题过多时截断并交代省略条数', async () => {
    const many = Array.from({ length: 20 }, (_, index) => ({
      path: `/tmp/${index}.xlsx`, sheet: '明细', columns: 2, rows: 1, problems: [],
    }))
    const problems = Array.from({ length: 9 }, (_, index) => ({
      kind: 'header_mismatch', path: `/tmp/${index}.xlsx`, sheet: '明细', coord: 'A1', message: '表头不一致',
    }))
    stubApi(vi.fn(async () => preview({ files: many, problems })))
    const handlers = createExcelmergeHandlers({})
    const result = await handlers.excelmerge_preview({ files })
    const body = parse(result)
    expect(body.files.length).toBeLessThan(20)
    expect(body.files.length + body.filesOmitted).toBe(20)
    expect(body.problems).toHaveLength(5)
    expect(body.problemsOmitted).toBe(4)
    expect(result.content.length).toBeLessThanOrEqual(2600)
  })

  it('预检失败时把 problems 透回去', async () => {
    stubApi(vi.fn(async () => preview({
      ok: false,
      problems: [{ kind: 'header_mismatch', path: '/tmp/b.xlsx', sheet: '明细', coord: 'A1', message: '表头不一致' }],
    })))
    const handlers = createExcelmergeHandlers({})
    const result = await handlers.excelmerge_preview({ files })
    expect(result.ok).toBe(false)
    expect(parse(result).problems[0].message).toBe('表头不一致')
  })

  it('桌面接口抛错时回 UI_ERROR', async () => {
    stubApi(vi.fn(async () => { throw new Error('boo') }))
    const handlers = createExcelmergeHandlers({})
    const result = await handlers.excelmerge_preview({ files })
    expect(parse(result).code).toBe('UI_ERROR')
    expect(parse(result).message).toContain('boo')
  })

  it('落盘缺 planId 时回 INVALID_INPUT', async () => {
    const handlers = createExcelmergeHandlers({ askExcelMerge: vi.fn() })
    const result = await handlers.excelmerge_merge({ output: '/tmp/out.xlsx' })
    expect(parse(result).code).toBe('INVALID_INPUT')
  })

  it('没有弹框时回 NO_UI，且不写文件', async () => {
    stubApi(vi.fn(async () => plan()))
    const handlers = createExcelmergeHandlers({})
    const result = await handlers.excelmerge_merge({ planId: 'plan-1' })
    expect(parse(result).code).toBe('NO_UI')
    expect(parse(result).message).toContain('没有写任何文件')
  })

  it('计划过期时不打扰用户，直接回 PLAN_EXPIRED', async () => {
    const askExcelMerge = vi.fn()
    stubApi(vi.fn(async () => ({ ok: false, error: { message: '计划不存在或已过期' } })))
    const handlers = createExcelmergeHandlers({ askExcelMerge })
    const result = await handlers.excelmerge_merge({ planId: 'plan-1' })
    expect(parse(result).code).toBe('PLAN_EXPIRED')
    expect(askExcelMerge).not.toHaveBeenCalled()
  })

  it('弹窗取消时回 declined', async () => {
    stubApi(vi.fn(async () => plan()))
    const handlers = createExcelmergeHandlers({ askExcelMerge: vi.fn(async () => null) })
    const result = await handlers.excelmerge_merge({ planId: 'plan-1' })
    expect(result.declined).toBe(true)
    expect(parse(result).code).toBe('DECLINED')
  })

  it('弹窗没走完确认时回 NEED_CONFIRM，不认结果', async () => {
    stubApi(vi.fn(async () => plan()))
    const handlers = createExcelmergeHandlers({ askExcelMerge: vi.fn(async () => ({ ok: true, needConfirm: true })) })
    const result = await handlers.excelmerge_merge({ planId: 'plan-1' })
    expect(result.ok).toBe(false)
    expect(parse(result).code).toBe('NEED_CONFIRM')
  })

  it('用户在弹窗里确认后回输出与行数', async () => {
    const excelMerge = vi.fn(async () => plan())
    stubApi(excelMerge)
    const askExcelMerge = vi.fn(async () => ({ ok: true, output: '/tmp/汇总.xlsx', rows: 3, columns: 2 }))
    const handlers = createExcelmergeHandlers({ askExcelMerge })
    const result = await handlers.excelmerge_merge({ planId: 'plan-1', output: '/tmp/汇总.xlsx', purpose: '月报' })

    expect(excelMerge).toHaveBeenCalledWith('inspect', { planId: 'plan-1' })
    expect(askExcelMerge).toHaveBeenCalledWith({
      planId: 'plan-1',
      output: '/tmp/汇总.xlsx',
      purpose: '月报',
      columns: ['序号', '姓名'],
      totalRows: 3,
      files: 2,
    })
    const body = parse(result)
    expect(result.ok).toBe(true)
    expect(body.output).toBe('/tmp/汇总.xlsx')
    expect(body.rows).toBe(3)
  })

  it('弹窗回来的失败结果照实回', async () => {
    stubApi(vi.fn(async () => plan()))
    const handlers = createExcelmergeHandlers({
      askExcelMerge: vi.fn(async () => ({ ok: false, error: { message: '输出文件已存在' } })),
    })
    const result = await handlers.excelmerge_merge({ planId: 'plan-1' })
    expect(result.ok).toBe(false)
    expect(parse(result).message).toBe('输出文件已存在')
  })
})
