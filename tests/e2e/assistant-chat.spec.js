import { test, expect } from '@playwright/test'

// 首次冷启动 Vite 要预构建 Monaco 等依赖，放宽首屏加载时间。
test.setTimeout(120_000)

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.pywebview = {
      api: {
        aiStatus: async () => ({ ok: true, configured: true, baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat' }),
        aiChat: async ({ messages }) => ({
          ok: true,
          content: `代理回复：${messages.at(-1).content}`,
          model: 'deepseek-chat',
        }),
      },
    }
  })
})

test('抽屉里的对话通过 Python 代理收发消息', async ({ page }) => {
  await page.goto('/')

  await page.getByRole('button', { name: '打开助手' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()

  await dialog.getByPlaceholder('输入问题，Enter 发送，Shift+Enter 换行').fill('你好')
  await dialog.getByRole('button', { name: '发送' }).click()

  await expect(dialog.getByText('代理回复：你好')).toBeVisible()
  await expect(dialog.getByText('尚未配置 DeepSeek API key')).toBeHidden()
})
