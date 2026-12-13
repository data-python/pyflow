import { test, expect } from '@playwright/test'

test.use({ viewport: { width: 1680, height: 1050 } })

const scanResult = () => ({
  ok: true,
  planId: 'plan-1',
  batchId: 'batch-1',
  dir: '/notes',
  assetsDir: '/notes/assets',
  totalFiles: 2,
  totalImages: 3,
  uniqueImages: 2,
  files: [
    {
      path: '/notes/a.md',
      rel: 'a.md',
      state: 'ready',
      reason: '',
      images: [
        { url: 'https://cdn/x.png?sig=1', display: 'https://cdn/x.png?…', alt: '图', line: 2, state: 'pending' },
        { url: 'https://cdn/y.png', display: 'https://cdn/y.png', alt: '', line: 5, state: 'pending' },
        { url: 'assets/local.png', display: 'assets/local.png', alt: '', line: 7, state: 'skipped', reason: '相对路径不动' },
      ],
      unsupported: [{ form: 'html', text: '<img src="…">', line: 9 }],
    },
    {
      path: '/notes/b.md',
      rel: 'b.md',
      state: 'skipped',
      reason: '不是可处理的 UTF-8（not-utf8）',
      images: [],
      unsupported: [],
    },
  ],
})

const doneSnapshot = () => ({
  ok: true,
  id: 'job-1',
  state: 'done',
  totalImages: 2,
  doneImages: 2,
  filesWritten: 1,
  filesTotal: 2,
  batchId: 'batch-1',
  assetsDir: '/notes/assets',
  error: '',
  log: [
    { url: 'https://cdn/x.png?…', status: 'ok', reason: '', detail: '' },
    { url: 'https://cdn/y.png', status: 'failed', reason: 'mime', detail: 'Content-Type 不是图片：text/html' },
  ],
  reports: [{ rel: 'a.md', state: 'written', reason: '', changed: 1 }],
})

const install = async (page, overrides = {}) => {
  await page.addInitScript((patch) => {
    const base = {
      openFolder: async () => '/notes',
      openPath: async () => ({ ok: true }),
    }
    window.__calls = []
    window.pywebview = {
      api: {
        ...base,
        mdImage: async (action, payload) => {
          window.__calls.push([action, payload])
          const handlers = {
            scan: async () => window.__scan,
            start: async () => ({ ok: true, jobId: 'job-1', totalImages: 2, batchId: 'batch-1' }),
            progress: async () => window.__snapshot,
            cancel: async () => ({ ok: true, state: 'canceled' }),
            batches: async () => ({ ok: true, batches: [{ batchId: 'batch-1', files: 1, at: '2026-12-12 10:00' }] }),
            restore: async () => ({
              ok: true,
              batchId: 'batch-1',
              results: [{ rel: 'a.md', state: 'restored', reason: '' }],
            }),
          }
          return handlers[action] ? handlers[action]() : { ok: false, error: { kind: 'action', message: action } }
        },
      },
    }
    window.__scan = patch.scan
    window.__snapshot = patch.snapshot
  }, { scan: overrides.scan ?? scanResult(), snapshot: overrides.snapshot ?? doneSnapshot() })
}

test('扫描后列出待下与不动的图，执行后给出失败清单', async ({ page }) => {
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await install(page)
  await page.goto('/#/MarkdownImageLocalizePage')

  await page.getByTestId('mdi-pick').click()
  await expect(page.getByTestId('mdi-files')).toContainText('a.md')
  await expect(page.getByTestId('mdi-files')).toContainText('不是可处理的 UTF-8')
  await expect(page.getByTestId('mdi-report')).toContainText('3 张远程图')

  await page.locator('.file-head').first().click()
  await expect(page.getByTestId('mdi-files')).toContainText('https://cdn/x.png?…')
  await expect(page.getByTestId('mdi-files')).toContainText('相对路径不动')
  await expect(page.getByTestId('mdi-files')).toContainText('未支持')

  await page.getByTestId('mdi-start').click()
  await expect(page.getByTestId('mdi-progress')).toContainText('没下下来的图（1）')
  await expect(page.getByTestId('mdi-progress')).toContainText('mime')
  await expect(page.getByTestId('mdi-progress')).toContainText('a.md')
  expect(errors).toEqual([])
})

test('目录为空时报错不假装成功', async ({ page }) => {
  await install(page, {
    scan: { ok: false, error: { kind: 'dir', message: '目录不存在：/notes', path: '/notes' } },
  })
  await page.goto('/#/MarkdownImageLocalizePage')
  await page.getByTestId('mdi-pick').click()
  await expect(page.getByTestId('mdi-error')).toContainText('目录不存在')
  await expect(page.getByTestId('mdi-start')).toBeDisabled()
})

test('取消后停在取消态，恢复批次能列出结果', async ({ page }) => {
  await install(page, {
    snapshot: {
      ok: true, id: 'job-1', state: 'canceled', totalImages: 2, doneImages: 1,
      filesWritten: 0, filesTotal: 2, batchId: 'batch-1', assetsDir: '', error: '',
      log: [{ url: 'https://cdn/x.png?…', status: 'ok', reason: '', detail: '' }], reports: [],
    },
  })
  await page.goto('/#/MarkdownImageLocalizePage')
  await page.getByTestId('mdi-pick').click()
  await page.getByTestId('mdi-start').click()
  await expect(page.getByTestId('mdi-progress')).toContainText('已取消')

  await page.getByTestId('mdi-batches').click()
  await page.locator('.arco-select-option:visible').first().click()
  await page.getByTestId('mdi-restore').click()
  await expect(page.getByTestId('mdi-restored')).toContainText('restored')
  await expect(page.getByTestId('mdi-restored')).toContainText('a.md')
})
