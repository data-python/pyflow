import { test, expect } from '@playwright/test'

// 首次冷启动 Vite 要预构建 Monaco 等依赖，放宽首屏加载时间。
test.setTimeout(120_000)

test('悬浮按钮可以拖动，拖拽后点击才打开抽屉', async ({ page }) => {
  await page.goto('/')

  const button = page.getByRole('button', { name: '打开助手' })
  await expect(button).toBeVisible()

  const before = await button.boundingBox()
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2)
  await page.mouse.down()
  await page.mouse.move(before.x + before.width / 2 + 80, before.y + before.height / 2 - 60, { steps: 5 })
  await page.mouse.up()

  await expect(page.getByRole('dialog')).toBeHidden()
  const after = await button.boundingBox()
  expect(after.x).toBeGreaterThan(before.x)
  expect(after.y).toBeLessThan(before.y)

  await button.click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(page.getByText('PyFlow 助手').last()).toBeVisible()
})
