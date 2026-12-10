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
  // 进度是 300ms 一格的瞬时状态，只断言它确实从 running 走到 done
  await expect(modal.getByTestId('excelmerge-job')).toContainText('3/3', { timeout: 10_000 })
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
