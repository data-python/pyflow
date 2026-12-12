import { test, expect } from '@playwright/test'

test.use({ viewport: { width: 1680, height: 1050 } })

const install = async (page, overrides = {}) => {
  await page.addInitScript((patch) => {
    const state = { calls: [] }
    window.__calls = state.calls
    const replies = {
      // 页面里的 estimate 由 Python 负责；这里每个文件按 2 页回，够断言顺序与总数
      estimate: async (payload) => {
        const paths = payload.files || [payload.file]
        return {
          ok: true,
          totalPages: paths.length * 2,
          files: paths.map((path) => ({ path, pages: 2, bytes: 2048 })),
        }
      },
      merge: async () => ({ ok: true, jobId: 'job-1', pagesTotal: 4 }),
      split: async () => ({ ok: true, jobId: 'job-1', pagesTotal: 2 }),
      rotate: async () => ({ ok: true, jobId: 'job-1', pagesTotal: 2 }),
      progress: async () => window.__snapshot,
      cancel: async () => ({ ok: true, state: 'canceled', note: '当前页/当前文件做完就停' }),
    }
    window.pywebview = {
      api: {
        openFiles: async () => ['/pdf/a.pdf', '/pdf/b.pdf'],
        openPdfFile: async () => ['/pdf/a.pdf'],
        saveFile: async () => '/pdf/out.pdf',
        openPath: async () => ({ ok: true }),
        pdfOp: async (action, payload) => {
          state.calls.push([action, payload])
          if (action === 'split' && window.__splitError) {
            return { ok: false, error: { kind: 'range', message: '9 超出总页数 2' } }
          }
          return replies[action](payload)
        },
      },
    }
    window.__snapshot = patch.snapshot
    window.__splitError = patch.splitError
  }, {
    snapshot: overrides.snapshot ?? {
      ok: true, id: 'job-1', op: 'merge', state: 'done', pagesTotal: 4, pagesDone: 4,
      output: '/pdf/out.pdf', error: '', cancelable: false, detail: [],
    },
    splitError: overrides.splitError ?? false,
  })
}

const finished = (page) => expect(page.getByTestId('pdfo-progress')).toContainText('完成')

test('合并：按列表顺序提交，可上移，完成后给出输出路径', async ({ page }) => {
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await install(page)
  await page.goto('/#/PdfPageOperatePage')

  await page.getByTestId('pdfo-pick').click()
  await expect(page.getByTestId('pdfo-files')).toContainText('a.pdf')
  await expect(page.getByTestId('pdfo-total')).toContainText('合计 4 页')

  await page.getByTestId('pdfo-up').nth(1).click()
  await page.getByTestId('pdfo-run').click()
  await finished(page)
  await expect(page.getByTestId('pdfo-output')).toHaveText('/pdf/out.pdf')

  const calls = await page.evaluate(() => window.__calls)
  const merge = calls.find(([action]) => action === 'merge')
  expect(merge[1].files).toEqual(['/pdf/b.pdf', '/pdf/a.pdf'])
  expect(merge[1].output).toBe('/pdf/out.pdf')
  expect(errors).toEqual([])
})

test('拆分：页范围错误直接报错，不启动任务', async ({ page }) => {
  await install(page, { splitError: true })
  await page.goto('/#/PdfPageOperatePage')
  await page.getByTestId('pdfo-op').getByText('拆分', { exact: true }).click()
  await page.getByTestId('pdfo-pick').click()
  await page.getByTestId('pdfo-ranges').locator('input').fill('1-9')
  await page.getByTestId('pdfo-run').click()
  await expect(page.getByTestId('pdfo-error')).toContainText('超出总页数')
  await expect(page.getByTestId('pdfo-progress')).toHaveCount(0)
})

test('旋转：角度与页范围都进 payload，取消会给出「做完当前页」的说明', async ({ page }) => {
  await install(page, {
    snapshot: {
      ok: true, id: 'job-1', op: 'rotate', state: 'running', pagesTotal: 2, pagesDone: 1,
      output: '', error: '', cancelable: true, detail: [],
    },
  })
  await page.goto('/#/PdfPageOperatePage')
  await page.getByTestId('pdfo-op').getByText('旋转', { exact: true }).click()
  await page.getByTestId('pdfo-pick').click()
  await page.getByTestId('pdfo-pages').locator('input').fill('2')
  await page.locator('.angle-select').click()
  await page.locator('.arco-select-option:visible').filter({ hasText: '顺时针 270°' }).click()
  await page.getByTestId('pdfo-run').click()
  await expect(page.getByTestId('pdfo-progress')).toContainText('进行中')

  const calls = await page.evaluate(() => window.__calls)
  const rotate = calls.find(([action]) => action === 'rotate')
  expect(rotate[1].angle).toBe(270)
  expect(rotate[1].ranges).toBe('2')

  await page.getByTestId('pdfo-cancel').click()
  await expect(page.locator('.arco-message-content')).toContainText('当前页')
})
