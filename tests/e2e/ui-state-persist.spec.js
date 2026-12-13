import { test, expect } from '@playwright/test'

test.setTimeout(120_000)

// 界面偏好落在 <配置目录>/ui_state.sqlite3：换安装包、清站点数据、换 webview profile 都不该丢。
// 这里用内存 Map 顶替那张表，验的是「点一下按钮就写库、重开页面按库里的值还原」。
const fakeBridge = (page) => {
  return page.addInitScript(() => {
    const store = new Map()
    window.__uiWrites = []
    window.pywebview = {
      api: {
        uiStateGet: async (key) => ({ ok: true, key, value: store.has(key) ? store.get(key) : null, updatedAt: 1 }),
        uiStateSet: async (key, payload) => {
          window.__uiWrites.push({ key, payload })
          store.set(key, payload)
          return { ok: true, key }
        },
        uiStateClear: async (key) => {
          store.delete(key)
          return { ok: true, key }
        },
      },
    }
  })
}

test('助手切成常驻后，形态与宽度写进 sqlite，重开页面还按库里还原', async ({ page }) => {
  await fakeBridge(page)

  await page.goto('/')
  await page.getByRole('button', { name: '打开助手' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()

  // 点「常驻」把它变成布局的一列
  await page.getByTestId('assistant-pin').click()
  await expect.poll(async () => page.evaluate(() => window.__uiWrites.filter((w) => w.key === 'assistantHost').length)).toBeGreaterThan(0)

  const written = await page.evaluate(() => window.__uiWrites.filter((w) => w.key === 'assistantHost').at(-1).payload)
  expect(written.pinned).toBe(true)
  expect(written.width).toBeGreaterThan(0)

  // 重开页面：库里有 pinned=true，助手应当直接常驻，不用再点一次
  await page.reload()
  await expect(page.getByTestId('assistant-host')).toBeVisible()
  await expect(page.getByTestId('assistant-split')).toBeVisible()
})
