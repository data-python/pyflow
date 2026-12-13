import { test, expect } from '@playwright/test'

// 首次冷启动 Vite 要预构建依赖，放宽首屏加载时间。
test.setTimeout(120_000)

const baseApi = () => ({
  aiStatus: async () => ({ ok: true, configured: true }),
  getTable: async () => ({ fontPath: 'C:\\fonts\\kai.ttf', outPath: 'C:\\out' }),
  openFontFile: async () => ['C:\\fonts\\kai.ttf'],
  openFolder: async () => ['C:\\out'],
  openPath: async () => ({ ok: true }),
})

const openAssistant = async (page) => {
  await page.goto('/')
  await page.getByRole('button', { name: '打开助手' }).click()
  const drawer = page.getByRole('dialog')
  await expect(drawer).toBeVisible()
  await drawer.getByPlaceholder('输入问题，Enter 发送，Shift+Enter 换行').fill('帮忙做一下')
  await drawer.getByRole('button', { name: '发送' }).click()
  return drawer
}

test('Excel 汇总：弹窗显示预检摘要，选输出并确认后回结果', async ({ page }) => {
  await page.addInitScript(() => {
    let turn = 0
    window.__calls = []
    window.pywebview = {
      api: {
        aiStatus: async () => ({ ok: true, configured: true }),
        getTable: async () => null,
        openPath: async () => ({ ok: true }),
        saveFile: async () => 'C:\\out\\汇总.xlsx',
        excelMerge: async (action, payload) => {
          window.__calls.push([action, payload])
          if (action === 'inspect') {
            return { ok: true, planId: 'plan-1', columns: ['序号', '姓名'], totalRows: 3, files: [{ path: 'a.xlsx' }, { path: 'b.xlsx' }] }
          }
          if (action === 'start') return { ok: true, jobId: 'job-1', totalRows: 3 }
          if (action === 'status') {
            window.__statusCalls = (window.__statusCalls || 0) + 1
            if (window.__statusCalls === 1) return { ok: true, state: 'running', processedRows: 1, totalRows: 3 }
            return { ok: true, state: 'done', processedRows: 3, totalRows: 3, output: 'C:\\out\\汇总.xlsx' }
          }
          return { ok: false, error: { message: 'unexpected' } }
        },
        aiChat: async () => {
          turn += 1
          if (turn === 1) {
            return {
              ok: true,
              content: '',
              toolCalls: [{
                id: 'call_1',
                type: 'function',
                function: { name: 'excelmerge_merge', arguments: JSON.stringify({ planId: 'plan-1', purpose: '月报' }) },
              }],
            }
          }
          return { ok: true, content: '汇总好了。' }
        },
      },
    }
  })

  const drawer = await openAssistant(page)

  const modal = page.getByTestId('excelmerge-modal')
  await expect(modal).toBeVisible({ timeout: 10_000 })
  await expect(modal.getByTestId('excelmerge-summary')).toHaveText('2 个文件3 行2 列')
  await expect(modal.getByTestId('excelmerge-columns')).toHaveText('序号 · 姓名')
  await expect(modal.getByTestId('excelmerge-purpose')).toHaveText('月报')
  // 没选输出前不能确认
  await expect(modal.getByTestId('excelmerge-confirm')).toBeDisabled()

  await modal.getByTestId('excelmerge-pick').click()
  // Arco 的 data-testid 落在 Input 的包裹层上，值要读里面的 input
  await expect(modal.getByTestId('excelmerge-output').locator('input')).toHaveValue('C:\\out\\汇总.xlsx')

  await modal.getByTestId('excelmerge-confirm').click()
  // 内嵌面板完成后立即收起，进度条只存在一两格：断言它出现过，别断言最终文案
  await expect(modal.getByTestId('excelmerge-job')).toBeVisible({ timeout: 5_000 })
  await expect(modal).toBeHidden({ timeout: 10_000 })

  await expect(drawer.getByText('excelmerge_merge · 已完成')).toBeVisible()
  await expect(drawer.getByText('汇总好了。')).toBeVisible()
  const actions = await page.evaluate(() => window.__calls.map((item) => item[0]))
  expect(actions).toEqual(['inspect', 'start', 'status', 'status'])
})

test('Excel 汇总：取消就是不写文件，模型收到已取消', async ({ page }) => {
  await page.addInitScript(() => {
    let turn = 0
    window.__started = false
    window.pywebview = {
      api: {
        aiStatus: async () => ({ ok: true, configured: true }),
        getTable: async () => null,
        excelMerge: async (action) => {
          if (action === 'inspect') {
            return { ok: true, planId: 'plan-1', columns: ['序号'], totalRows: 2, files: [{ path: 'a.xlsx' }] }
          }
          if (action === 'start') {
            window.__started = true
            return { ok: true, jobId: 'job-1', totalRows: 2 }
          }
          return { ok: true, state: 'done', processedRows: 2, totalRows: 2, output: 'C:\\out\\x.xlsx' }
        },
        aiChat: async () => {
          turn += 1
          if (turn === 1) {
            return {
              ok: true,
              content: '',
              toolCalls: [{
                id: 'call_1',
                type: 'function',
                function: { name: 'excelmerge_merge', arguments: JSON.stringify({ planId: 'plan-1' }) },
              }],
            }
          }
          return { ok: true, content: '那就先不合并。' }
        },
      },
    }
  })

  const drawer = await openAssistant(page)

  const modal = page.getByTestId('excelmerge-modal')
  await expect(modal).toBeVisible({ timeout: 10_000 })
  await modal.getByTestId('excelmerge-cancel').click()
  await expect(modal).toBeHidden()

  await expect(drawer.getByText('excelmerge_merge · 已取消')).toBeVisible()
  await expect(drawer.getByText('那就先不合并。')).toBeVisible()
  expect(await page.evaluate(() => window.__started)).toBe(false)
})

test('手写图：字体和目录按页面记住的值预填，生成成功后回路径', async ({ page }) => {
  await page.addInitScript(() => {
    let turn = 0
    window.__renderArgs = null
    window.pywebview = {
      api: {
        aiStatus: async () => ({ ok: true, configured: true }),
        getTable: async () => ({ fontPath: 'C:\\fonts\\kai.ttf', outPath: 'C:\\out' }),
        openFontFile: async () => ['C:\\fonts\\kai.ttf'],
        openFolder: async () => ['C:\\out'],
        openPath: async () => ({ ok: true }),
        handwrite: async (text, fontPath, outputDir) => {
          window.__renderArgs = { text, fontPath, outputDir }
          return 'C:\\out\\明天开会.webp'
        },
        aiChat: async () => {
          turn += 1
          if (turn === 1) {
            return {
              ok: true,
              content: '',
              toolCalls: [{
                id: 'call_1',
                type: 'function',
                function: { name: 'handwrite_render', arguments: JSON.stringify({ text: '明天开会' }) },
              }],
            }
          }
          return { ok: true, content: '写好了。' }
        },
      },
    }
  })

  const drawer = await openAssistant(page)

  const modal = page.getByTestId('handwrite-modal')
  await expect(modal).toBeVisible({ timeout: 10_000 })
  await expect(modal.getByTestId('handwrite-text')).toHaveText('明天开会')
  // 同上：Arco 的 testid 在包裹层，值在内部 input 上
  await expect(modal.getByTestId('handwrite-font').locator('input')).toHaveValue('C:\\fonts\\kai.ttf')
  await expect(modal.getByTestId('handwrite-dir').locator('input')).toHaveValue('C:\\out')

  await modal.getByTestId('handwrite-confirm').click()
  await expect(modal).toBeHidden({ timeout: 10_000 })
  await expect(drawer.getByText('handwrite_render · 已完成')).toBeVisible()
  await expect(drawer.getByText('写好了。')).toBeVisible()
  expect(await page.evaluate(() => window.__renderArgs)).toEqual({
    text: '明天开会',
    fontPath: 'C:\\fonts\\kai.ttf',
    outputDir: 'C:\\out',
  })
})

test('手写图：渲染失败留在弹窗里可改再试，不把错误抛回对话', async ({ page }) => {
  await page.addInitScript(() => {
    let turn = 0
    window.pywebview = {
      api: {
        aiStatus: async () => ({ ok: true, configured: true }),
        getTable: async () => ({ fontPath: 'C:\\fonts\\bad.ttf', outPath: 'C:\\out' }),
        openFontFile: async () => ['C:\\fonts\\kai.ttf'],
        openFolder: async () => ['C:\\out'],
        openPath: async () => ({ ok: true }),
        handwrite: async () => {
          throw new Error('No module named handright')
        },
        aiChat: async () => {
          turn += 1
          if (turn === 1) {
            return {
              ok: true,
              content: '',
              toolCalls: [{
                id: 'call_1',
                type: 'function',
                function: { name: 'handwrite_render', arguments: JSON.stringify({ text: '明天开会' }) },
              }],
            }
          }
          return { ok: true, content: '那我停在这里等你换字体。' }
        },
      },
    }
  })

  const drawer = await openAssistant(page)

  const modal = page.getByTestId('handwrite-modal')
  await expect(modal).toBeVisible({ timeout: 10_000 })
  await modal.getByTestId('handwrite-confirm').click()
  await expect(modal.getByTestId('handwrite-error')).toContainText('No module named handright')
  // 失败不结算：弹窗还在，工具事件也没出现
  await expect(modal).toBeVisible()
  await expect(drawer.getByText('handwrite_render · 失败')).toBeHidden()

  await modal.getByTestId('handwrite-cancel').click()
  await expect(modal).toBeHidden()
  await expect(drawer.getByText('handwrite_render · 已取消')).toBeVisible()
  await expect(drawer.getByText('那我停在这里等你换字体。')).toBeVisible()
})

test('批量重命名：有冲突停在对话里就地改模板，改好预览直接回结果', async ({ page }) => {
  await page.addInitScript(() => {
    let turn = 0
    window.__plans = []
    window.pywebview = {
      api: {
        aiStatus: async () => ({ ok: true, configured: true }),
        getTable: async () => null,
        renamePlan: async (payload) => {
          window.__plans.push(payload.template)
          const conflict = payload.template === '{seq:2}-{name}'
          return {
            ok: !conflict,
            planId: 'plan-1',
            changed: 1,
            entries: [{ path: 'D:\\a.txt', name: 'a.txt', targetName: '01-a.txt', changed: true }],
            errors: conflict ? [{ kind: 'DUPLICATE', message: '目标名和已有文件重名：01-a.txt' }] : [],
          }
        },
        aiChat: async () => {
          turn += 1
          if (turn === 1) {
            return {
              ok: true,
              content: '',
              toolCalls: [{
                id: 'call_1',
                type: 'function',
                function: {
                  name: 'rename_collect',
                  arguments: JSON.stringify({ paths: ['D:\\a.txt'], template: '{seq:2}-{name}', purpose: '整理下载' }),
                },
              }],
            }
          }
          return { ok: true, content: '按新模板改好了。' }
        },
      },
    }
  })

  const drawer = await openAssistant(page)
  // 内嵌面板挂在对话里，不再是抽屉浮层
  const panel = page.getByTestId('rename-drawer')
  await expect(panel).toBeVisible({ timeout: 10_000 })
  await expect(panel.getByTestId('rename-errors')).toContainText('重名')

  // Arco 的 data-testid 落在 Input 包裹层，值填里面的 input
  await panel.getByTestId('rename-template').locator('input').fill('{date}-{name}')
  await panel.getByTestId('rename-preview-button').click()

  await expect(panel).toBeHidden({ timeout: 10_000 })
  await expect(drawer.getByText('rename_collect · 已完成')).toBeVisible()
  await expect(drawer.getByText('按新模板改好了。')).toBeVisible()
  expect(await page.evaluate(() => window.__plans)).toEqual(['{seq:2}-{name}', '{date}-{name}'])
})

test('PDF 合并：面板等确认，选输出后跑完回路径', async ({ page }) => {
  await page.addInitScript(() => {
    let turn = 0
    window.__calls = []
    window.__statusCalls = 0
    window.pywebview = {
      api: {
        aiStatus: async () => ({ ok: true, configured: true }),
        getTable: async () => null,
        openPath: async () => ({ ok: true }),
        saveFile: async () => 'C:\\out\\合并.pdf',
        pdfOp: async (action, payload) => {
          window.__calls.push([action, payload])
          if (action === 'merge') return { ok: true, jobId: 'job-1', pagesTotal: 6 }
          if (action === 'progress') {
            window.__statusCalls += 1
            if (window.__statusCalls === 1) {
              return { ok: true, id: 'job-1', op: 'merge', state: 'running', pagesTotal: 6, pagesDone: 3 }
            }
            return { ok: true, id: 'job-1', op: 'merge', state: 'done', pagesTotal: 6, pagesDone: 6, output: 'C:\\out\\合并.pdf' }
          }
          return { ok: false, error: 'unexpected' }
        },
        aiChat: async () => {
          turn += 1
          if (turn === 1) {
            return {
              ok: true,
              content: '',
              toolCalls: [{
                id: 'call_1',
                type: 'function',
                function: {
                  name: 'pdf_merge',
                  arguments: JSON.stringify({ files: ['C:\\in\\a.pdf', 'C:\\in\\b.pdf'], purpose: '合月报' }),
                },
              }],
            }
          }
          return { ok: true, content: '合好了。' }
        },
      },
    }
  })

  const drawer = await openAssistant(page)

  const panel = page.getByTestId('pdf-panel')
  await expect(panel).toBeVisible({ timeout: 10_000 })
  await expect(panel.getByTestId('pdf-purpose')).toHaveText('合月报')
  await expect(panel.getByTestId('pdf-src')).toContainText('a.pdf')
  // 没选输出前不能确认
  await expect(panel.getByTestId('pdf-run')).toBeDisabled()

  await panel.getByTestId('pdf-pick').click()
  await expect(panel.getByTestId('pdf-output').locator('input')).toHaveValue('C:\\out\\合并.pdf')

  await panel.getByTestId('pdf-run').click()
  await expect(panel.getByTestId('pdf-job')).toBeVisible({ timeout: 5_000 })
  await expect(panel).toBeHidden({ timeout: 10_000 })

  await expect(drawer.getByText('pdf_merge · 已完成')).toBeVisible()
  await expect(drawer.getByText('合好了。')).toBeVisible()
  const calls = await page.evaluate(() => window.__calls.map((item) => item[0]))
  expect(calls).toEqual(['merge', 'progress', 'progress'])
  const first = await page.evaluate(() => window.__calls[0][1])
  expect(first).toEqual({ files: ['C:\\in\\a.pdf', 'C:\\in\\b.pdf'], output: 'C:\\out\\合并.pdf' })
})

test('PDF 旋转：取消就是不写文件，模型收到已取消', async ({ page }) => {
  await page.addInitScript(() => {
    let turn = 0
    window.__started = false
    window.pywebview = {
      api: {
        aiStatus: async () => ({ ok: true, configured: true }),
        getTable: async () => null,
        pdfOp: async () => {
          window.__started = true
          return { ok: true, jobId: 'job-1', pagesTotal: 2 }
        },
        aiChat: async () => {
          turn += 1
          if (turn === 1) {
            return {
              ok: true,
              content: '',
              toolCalls: [{
                id: 'call_1',
                type: 'function',
                function: {
                  name: 'pdf_rotate',
                  arguments: JSON.stringify({ file: 'C:\\in\\扫描.pdf', angle: 90 }),
                },
              }],
            }
          }
          return { ok: true, content: '那先不转。' }
        },
      },
    }
  })

  const drawer = await openAssistant(page)

  const panel = page.getByTestId('pdf-panel')
  await expect(panel).toBeVisible({ timeout: 10_000 })
  await expect(panel.getByTestId('pdf-src')).toContainText('扫描.pdf')
  await expect(panel.getByTestId('pdf-src')).toContainText('+90°')
  await panel.getByTestId('pdf-cancel').click()
  await expect(panel).toBeHidden()

  await expect(drawer.getByText('pdf_rotate · 已取消')).toBeVisible()
  await expect(drawer.getByText('那先不转。')).toBeVisible()
  expect(await page.evaluate(() => window.__started)).toBe(false)
})

test('Excel 转 CSV：面板列 sheet、选目录后跑完回路径', async ({ page }) => {
  await page.addInitScript(() => {
    let turn = 0
    window.__calls = []
    window.__statusCalls = 0
    window.pywebview = {
      api: {
        aiStatus: async () => ({ ok: true, configured: true }),
        getTable: async () => null,
        openPath: async () => ({ ok: true }),
        openFolder: async () => ['C:\\out'],
        excelCsv: async (action, payload) => {
          window.__calls.push([action, payload])
          if (action === 'preview') {
            return {
              ok: true,
              planId: 'plan-1',
              files: [
                { path: 'C:\\in\\月报.xlsx', size: 100, sheets: [{ name: '明细', visible: true, rows: 3, cols: 2 }] },
              ],
              defaults: [{ path: 'C:\\in\\月报.xlsx', sheet: '明细' }],
              totalSheets: 1,
            }
          }
          if (action === 'start') return { ok: true, jobId: 'job-1', totalSheets: 1 }
          if (action === 'status') {
            window.__statusCalls += 1
            if (window.__statusCalls === 1) {
              return { ok: true, state: 'running', processedSheets: 0, totalSheets: 1, processedRows: 0 }
            }
            return {
              ok: true,
              state: 'done',
              processedSheets: 1,
              totalSheets: 1,
              processedRows: 3,
              outputs: ['C:\\out\\月报-明细.csv'],
            }
          }
          return { ok: false, error: { message: 'unexpected' } }
        },
        aiChat: async () => {
          turn += 1
          if (turn === 1) {
            return {
              ok: true,
              content: '',
              toolCalls: [{
                id: 'call_1',
                type: 'function',
                function: {
                  name: 'excel2csv_convert',
                  arguments: JSON.stringify({ paths: ['C:\\in\\月报.xlsx'], purpose: '交财务' }),
                },
              }],
            }
          }
          return { ok: true, content: '转好了。' }
        },
      },
    }
  })

  const drawer = await openAssistant(page)

  const panel = page.getByTestId('excelcsv-panel')
  await expect(panel).toBeVisible({ timeout: 10_000 })
  await expect(panel.getByTestId('excelcsv-purpose')).toHaveText('交财务')
  await expect(panel.getByTestId('excelcsv-files')).toContainText('明细')
  // 默认勾上可见 sheet，未选目录前不能确认
  await expect(panel.getByTestId('excelcsv-run')).toContainText('1 个 sheet')
  await expect(panel.getByTestId('excelcsv-run')).toBeDisabled()

  await panel.getByTestId('excelcsv-pickdir').click()
  await expect(panel.getByTestId('excelcsv-dir').locator('input')).toHaveValue('C:\\out')
  await expect(panel.getByTestId('excelcsv-run')).toBeEnabled()

  await panel.getByTestId('excelcsv-run').click()
  await expect(panel.getByTestId('excelcsv-job')).toBeVisible({ timeout: 5_000 })
  await expect(panel).toBeHidden({ timeout: 10_000 })

  await expect(drawer.getByText('excel2csv_convert · 已完成')).toBeVisible()
  await expect(drawer.getByText('转好了。')).toBeVisible()
  const calls = await page.evaluate(() => window.__calls.map((item) => item[0]))
  expect(calls).toEqual(['preview', 'start', 'status', 'status'])
  const startArgs = await page.evaluate(() => window.__calls[1][1])
  expect(startArgs).toEqual({
    planId: 'plan-1',
    outputDir: 'C:\\out',
    picks: [{ path: 'C:\\in\\月报.xlsx', sheet: '明细' }],
    bom: true,
    escapeFormula: true,
  })
})

test('Markdown 图片本地化：扫完停下等确认，跑完留在结果页可撤销', async ({ page }) => {
  await page.addInitScript(() => {
    let turn = 0
    window.__calls = []
    window.__polls = 0
    window.pywebview = {
      api: {
        aiStatus: async () => ({ ok: true, configured: true }),
        getTable: async () => null,
        openPath: async () => ({ ok: true }),
        openFolder: async () => ['C:\\notes'],
        mdImage: async (action, payload) => {
          window.__calls.push([action, payload])
          if (action === 'scan') {
            return {
              ok: true,
              planId: 'plan-1',
              batchId: 'batch-1',
              assetsDir: 'C:\\notes\\assets',
              totalFiles: 3,
              totalImages: 12,
              uniqueImages: 9,
              files: [],
            }
          }
          if (action === 'start') return { ok: true, jobId: 'job-1', totalImages: 9, batchId: 'batch-1' }
          if (action === 'progress') {
            window.__polls += 1
            if (window.__polls === 1) {
              return {
                ok: true,
                id: 'job-1',
                state: 'running',
                totalImages: 9,
                doneImages: 3,
                filesWritten: 0,
                batchId: 'batch-1',
                assetsDir: 'C:\\notes\\assets',
              }
            }
            return {
              ok: true,
              id: 'job-1',
              state: 'done',
              totalImages: 9,
              doneImages: 9,
              filesWritten: 3,
              batchId: 'batch-1',
              assetsDir: 'C:\\notes\\assets',
              error: '',
            }
          }
          if (action === 'restore') return { ok: true }
          if (action === 'cancel') return { ok: true, state: 'running' }
          return { ok: false, error: { message: 'unexpected' } }
        },
        aiChat: async () => {
          turn += 1
          if (turn === 1) {
            return {
              ok: true,
              content: '',
              toolCalls: [{
                id: 'call_1',
                type: 'function',
                function: {
                  name: 'mdimage_localize',
                  arguments: JSON.stringify({ dir: 'C:\\notes', purpose: '离线备份' }),
                },
              }],
            }
          }
          return { ok: true, content: '图片都拉到本地了。' }
        },
      },
    }
  })

  const drawer = await openAssistant(page)

  const panel = page.getByTestId('mdimage-panel')
  await expect(panel).toBeVisible({ timeout: 10_000 })
  await expect(panel.getByTestId('mdimage-purpose')).toHaveText('离线备份')
  await expect(panel.getByTestId('mdimage-stat')).toContainText('3 个 md')
  await expect(panel.getByTestId('mdimage-stat')).toContainText('12 处网络图片')
  await expect(panel.getByTestId('mdimage-stat')).toContainText('9 张')
  await expect(panel.getByTestId('mdimage-run')).toContainText('9 张')

  await panel.getByTestId('mdimage-run').click()
  await expect(panel.getByTestId('mdimage-job')).toBeVisible({ timeout: 5_000 })

  // 这个能力改用户的 .md，跑完不自动收：停在结果页，让人看清改了多少、还能不能退
  await expect(panel.getByTestId('mdimage-result')).toBeVisible({ timeout: 10_000 })
  await expect(panel.getByTestId('mdimage-result')).toContainText('3')
  await expect(panel.getByTestId('mdimage-result')).toContainText('9')
  await expect(drawer.getByText('mdimage_localize · 已完成')).toBeHidden()

  await panel.getByTestId('mdimage-revert').click()
  await expect(panel.getByTestId('mdimage-reverted')).toBeVisible()

  await panel.getByTestId('mdimage-close').click()
  await expect(panel).toBeHidden()
  await expect(drawer.getByText('mdimage_localize · 已完成')).toBeVisible()
  await expect(drawer.getByText('图片都拉到本地了。')).toBeVisible()

  const calls = await page.evaluate(() => window.__calls.map((item) => item[0]))
  expect(calls).toEqual(['scan', 'start', 'progress', 'progress', 'restore'])
  const scanArgs = await page.evaluate(() => window.__calls[0][1])
  expect(scanArgs).toEqual({ dir: 'C:\\notes', recursive: false, assets: 'assets' })
})
