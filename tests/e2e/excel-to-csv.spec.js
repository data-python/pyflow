import { test, expect } from '@playwright/test'

test.use({ viewport: { width: 1680, height: 1050 } })

const plan = {
  ok: true,
  planId: 'plan-1',
  totalSheets: 2,
  files: [{
    path: '/data/q1/月报.xlsx',
    size: 40960,
    sheets: [
      { name: '明细', visible: true, rows: 120, cols: 6, hiddenRows: 2, hiddenCols: 0, merges: 1 },
      { name: '汇总', visible: true, rows: 3, cols: 4, hiddenRows: 0, hiddenCols: 0, merges: 0 },
      { name: '草稿', visible: false, rows: 5, cols: 2, hiddenRows: 0, hiddenCols: 1, merges: 0 },
    ],
  }],
  defaults: [
    { path: '/data/q1/月报.xlsx', sheet: '明细' },
    { path: '/data/q1/月报.xlsx', sheet: '汇总' },
  ],
}

const install = async (page, patch = {}) => {
  await page.addInitScript((data) => {
    window.__calls = []
    window.__status = data.status
    window.__preview = data.preview
    window.pywebview = {
      api: {
        openFiles: async () => data.paths,
        openFolder: async () => '/data/out',
        openPath: async (path) => { window.__opened = path; return { ok: true } },
        excelCsv: async (action, payload) => {
          window.__calls.push([action, payload])
          if (action === 'preview') return window.__preview
          if (action === 'start') return { ok: true, jobId: 'job-1', totalSheets: (payload.picks || []).length }
          if (action === 'cancel') return { ok: true, state: 'canceled' }
          if (action === 'status') {
            const snap = window.__status.length > 1 ? window.__status.shift() : window.__status[0]
            return snap
          }
          return { ok: false }
        },
      },
    }
  }, {
    paths: patch.paths ?? ['/data/q1/月报.xlsx'],
    preview: patch.preview ?? plan,
    status: patch.status ?? [{
      ok: true, id: 'job-1', state: 'done', processedSheets: 2, totalSheets: 2, processedRows: 122,
      outputs: [
        { path: '/data/out/月报__明细.csv', rows: 119, guarded: 0, source: '/data/q1/月报.xlsx', sheet: '明细' },
        { path: '/data/out/月报__汇总.csv', rows: 3, guarded: 1, source: '/data/q1/月报.xlsx', sheet: '汇总' },
      ],
      error: null,
    }],
  })
}

test('选文件后列出工作表，默认勾选可见表，开始后给出输出清单', async ({ page }) => {
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await install(page)
  await page.goto('/#/ExcelToCsvPage')
  await page.getByTestId('e2c-pick').click()

  await expect(page.getByTestId('e2c-files')).toContainText('月报.xlsx')
  await expect(page.getByTestId('e2c-sheet-明细')).toContainText('120 行 × 6 列')
  await expect(page.getByTestId('e2c-sheet-明细')).toContainText('合并 1 处')
  await expect(page.getByTestId('e2c-sheet-明细')).toContainText('隐藏 2 行')
  await expect(page.getByTestId('e2c-sheet-草稿')).toContainText('隐藏表')

  await page.getByTestId('e2c-pickdir').click()
  await expect(page.getByTestId('e2c-dir').locator('input')).toHaveValue('/data/out')
  await page.getByTestId('e2c-run').click()

  await expect(page.getByTestId('e2c-outputs')).toContainText('月报__明细.csv')
  await expect(page.getByTestId('e2c-outputs')).toContainText('防注入 1 处')
  await expect(page.getByTestId('e2c-progress')).toContainText('完成 2/2')

  const calls = await page.evaluate(() => window.__calls)
  const start = calls.find(([action]) => action === 'start')[1]
  expect(start.picks).toEqual([
    { path: '/data/q1/月报.xlsx', sheet: '明细' },
    { path: '/data/q1/月报.xlsx', sheet: '汇总' },
  ])
  expect(start.bom).toBe(true)
  expect(start.escapeFormula).toBe(true)
  expect(errors).toEqual([])
})

test('勾掉一张表后不再提交它；关掉 BOM 与防护会传下去', async ({ page }) => {
  await install(page)
  await page.goto('/#/ExcelToCsvPage')
  await page.getByTestId('e2c-pick').click()
  await page.getByTestId('e2c-pickdir').click()

  await page.getByTestId('e2c-sheet-汇总').click()
  await page.getByTestId('e2c-bom').click()
  await page.getByTestId('e2c-guard').click()
  await page.getByTestId('e2c-run').click()

  const start = await page.evaluate(() => window.__calls.find(([action]) => action === 'start')[1])
  expect(start.picks).toEqual([{ path: '/data/q1/月报.xlsx', sheet: '明细' }])
  expect(start.bom).toBe(false)
  expect(start.escapeFormula).toBe(false)
})

test('预检被拒时把文件与格子说清楚，不显示假的文件清单', async ({ page }) => {
  await install(page, {
    preview: {
      ok: false,
      error: { kind: 'formula', message: '公式格没有缓存值（B2 等 1 处）：先用 Excel 打开保存一次', path: '/data/q1/月报.xlsx', sheet: '明细', coord: 'B2' },
    },
  })
  await page.goto('/#/ExcelToCsvPage')
  await page.getByTestId('e2c-pick').click()

  await expect(page.getByTestId('e2c-error')).toContainText('没有缓存值')
  await expect(page.getByTestId('e2c-error')).toContainText('B2')
  await expect(page.getByTestId('e2c-files')).toContainText('还没选文件')
})

test('取消后提示保留已写文件', async ({ page }) => {
  await install(page, {
    status: [
      { ok: true, id: 'job-1', state: 'running', processedSheets: 1, totalSheets: 2, processedRows: 60, outputs: [], error: null },
      { ok: true, id: 'job-1', state: 'canceled', processedSheets: 1, totalSheets: 2, processedRows: 60, outputs: [], error: null },
    ],
  })
  await page.goto('/#/ExcelToCsvPage')
  await page.getByTestId('e2c-pick').click()
  await page.getByTestId('e2c-pickdir').click()
  await page.getByTestId('e2c-run').click()

  await page.getByTestId('e2c-cancel').click()
  await expect(page.locator('.arco-message-content')).toContainText('已取消')
  expect(await page.evaluate(() => window.__calls.some(([action]) => action === 'cancel'))).toBe(true)
})

test('打开目录用的是输出目录', async ({ page }) => {
  await install(page)
  await page.goto('/#/ExcelToCsvPage')
  await page.getByTestId('e2c-pick').click()
  await page.getByTestId('e2c-pickdir').click()
  await page.getByTestId('e2c-run').click()
  await expect(page.getByTestId('e2c-outputs')).toContainText('月报__明细.csv')
  await page.getByTestId('e2c-open').click()
  expect(await page.evaluate(() => window.__opened)).toBe('/data/out')
})
