import { test, expect } from '@playwright/test'

test.setTimeout(60_000)

// 助手外壳有两种形态：浮在右边的抽屉，和常驻成布局一列。这里只验形态与宽度，不碰业务能力。
const stubApi = () => {
  window.pywebview = {
    api: {
      aiStatus: async () => ({ ok: true, configured: true }),
      aiChat: async () => ({ ok: true, content: '在。' }),
    },
  }
}

test('助手可常驻成布局一列，拖左边缘改宽度，刷新后形态和宽度都还在', async ({ page }) => {
  await page.addInitScript(stubApi)
  await page.goto('/')

  await page.getByRole('button', { name: '打开助手' }).click()
  const host = page.getByTestId('assistant-host')
  await expect(host).toBeVisible()
  // 默认是浮层：fixed 定位，不挤占主内容
  await expect(host).not.toHaveClass(/is-docked/)

  await page.getByTestId('assistant-pin').click()
  await expect(host).toHaveClass(/is-docked/)
  await expect(page.getByTestId('assistant-pin')).toHaveText('取消常驻')
  const docked = await host.boundingBox()
  expect(docked.width).toBeGreaterThan(300)

  // 往左拖 160px，面板应该变宽
  const split = await page.getByTestId('assistant-split').boundingBox()
  await page.mouse.move(split.x + split.width / 2, split.y + 160)
  await page.mouse.down()
  await page.mouse.move(split.x - 160, split.y + 160, { steps: 8 })
  await page.mouse.up()

  await expect
    .poll(async () => (await host.boundingBox()).width)
    .toBeGreaterThan(docked.width + 100)
  const widened = (await host.boundingBox()).width

  // 刷新：常驻状态、宽度、默认打开三项都要留住
  await page.reload()
  await expect(host).toBeVisible()
  await expect(host).toHaveClass(/is-docked/)
  expect(Math.abs((await host.boundingBox()).width - widened)).toBeLessThan(3)

  // 取消常驻回到浮层
  await page.getByTestId('assistant-pin').click()
  await expect(host).not.toHaveClass(/is-docked/)
  await expect(page.getByTestId('assistant-split')).toHaveCount(0)
})
