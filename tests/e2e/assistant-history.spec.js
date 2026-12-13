import { test, expect } from '@playwright/test'

test.setTimeout(120_000)

// 对话存档落在本机 sqlite：打开助手要能读回来，聊完要写回去，清空要删掉。
test('打开助手时读回上次的对话，聊完写回，清空后不再恢复', async ({ page }) => {
  await page.addInitScript(() => {
    // 用一个内存 Map 顶替 ui_state.sqlite3，够验读写契约
    const store = new Map([['chat', {
      messages: [
        { role: 'assistant', content: '上一轮的欢迎语' },
        { role: 'user', content: '上次问的问题' },
        { role: 'assistant', content: '上次的回答' },
      ],
      wire: [{ role: 'user', content: '上次问的问题' }],
    }]])
    window.__uiWrites = []
    window.__uiClears = []
    window.pywebview = {
      api: {
        aiStatus: async () => ({ ok: true, configured: true }),
        aiChat: async () => ({ ok: true, content: '这一轮的新回答' }),
        uiStateGet: async (key) => ({ ok: true, key, value: store.has(key) ? store.get(key) : null, updatedAt: 1 }),
        uiStateSet: async (key, payload) => {
          window.__uiWrites.push({ key, payload })
          store.set(key, payload)
          return { ok: true, key }
        },
        uiStateClear: async (key) => {
          window.__uiClears.push(key)
          store.delete(key)
          return { ok: true, key }
        },
      },
    }
  })

  await page.goto('/')
  await page.getByRole('button', { name: '打开助手' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()

  // 历史读回来了
  await expect(dialog.getByText('上次问的问题')).toBeVisible()
  await expect(dialog.getByText('上次的回答')).toBeVisible()

  // 聊一句，等防抖窗口过去后应该写进库里
  await dialog.getByPlaceholder('输入问题，Enter 发送，Shift+Enter 换行').fill('这一轮的新问题')
  await dialog.getByRole('button', { name: '发送' }).click()
  await expect(dialog.getByText('这一轮的新回答')).toBeVisible()

  await expect.poll(async () => page.evaluate(() => {
    const writes = window.__uiWrites.filter((item) => item.key === 'chat')
    if (!writes.length) return ''
    const last = writes.at(-1).payload
    return `${last.messages.length}|${last.messages.at(-1).content}`
  }), { timeout: 10_000 }).toContain('这一轮的新回答')

  // 清空：按钮只在这条气泡上有存在感，点了要真的删库
  await dialog.getByTestId('chat-clear').click()
  await expect(dialog.getByText('上次问的问题')).toBeHidden()
  await expect.poll(async () => page.evaluate(() => window.__uiClears.includes('chat'))).toBe(true)
})

test('功能库勾选写进 sqlite，重开页面按库里的值渲染侧栏', async ({ page }) => {
  await page.addInitScript(() => {
    // 库里只剩「批量重命名」一项，侧栏就不该出现默认那三个
    const store = new Map([['favorites', ['BatchFileRenamePage']]])
    window.__favWrites = []
    window.pywebview = {
      api: {
        aiStatus: async () => ({ ok: true, configured: true }),
        uiStateGet: async (key) => ({ ok: true, key, value: store.has(key) ? store.get(key) : null }),
        uiStateSet: async (key, payload) => {
          window.__favWrites.push({ key, payload })
          store.set(key, payload)
          return { ok: true, key }
        },
        uiStateClear: async () => ({ ok: true }),
      },
    }
  })

  await page.goto('/')
  // 侧栏按库里的收藏渲染：重命名那项在（分组默认折叠，只验存在）；
  // 它的父组 [1]工具资源 会跟着留下，但同组的应用设置不该冒出来
  await expect(page.locator('.arco-menu').getByText('[1-7]批量重命名')).toHaveCount(1)
  await expect(page.locator('.arco-menu').getByText('[1-6]应用设置')).toHaveCount(0)

  // 去功能库勾一项，写入应该落到 sqlite（顶部与空状态里各有一个同名入口）
  await page.getByRole('button', { name: '功能库' }).first().click()
  await page.locator('.lib__item').filter({ hasText: 'JSON编辑器' }).locator('input').click()
  await expect.poll(async () => page.evaluate(() => window.__favWrites.length)).toBeGreaterThan(0)
  const written = await page.evaluate(() => window.__favWrites.at(-1).payload)
  // 勾选后库里是「原来的 + 新勾的」，不是只剩新勾的那一个
  expect(written).toContain('BatchFileRenamePage')
})
