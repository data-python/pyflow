import { test, expect } from '@playwright/test'

// 浏览器里没有 pywebview 注入的 api，先把外壳要用到的接口桩掉
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.pywebview = {
      api: {
        getTable: async () => null,
        getOwner: async () => 'tester',
        upsertTable: async () => 0,
      },
    }
  })
})

test('首页能加载并渲染侧栏', async ({ page }) => {
  await page.goto('/')

  await expect(page.getByRole('heading', { name: 'PyFlow' })).toBeVisible()
  await expect(page.getByRole('button', { name: '功能库', exact: true })).toBeVisible()
  // 侧栏按 9×9 大类折叠成组，默认收起
  await expect(page.locator('.arco-menu').getByText('[1]工具资源')).toBeVisible()
})

test('点击侧栏菜单跳转到对应页面', async ({ page }) => {
  await page.goto('/')

  // 侧栏只列收藏项，且分组默认收起，先展开 [1]工具资源
  await page.locator('.arco-menu').getByText('[1]工具资源').click()
  await page.locator('.arco-menu').getByText('[1-6]应用设置').click()

  await expect(page).toHaveURL(/#\/Settings$/)
  await expect(page.getByText('DeepSeek API Key')).toBeVisible()
})

test('系统信息页通过 pywebview api 读写用户名', async ({ page }) => {
  await page.goto('/#/SysInfo')

  await page.getByRole('button', { name: '更新本机用户名' }).click()

  await expect(page.getByText('用户名：tester')).toBeVisible()
})

test('腹黑模式在 body 上开关 arco-theme', async ({ page }) => {
  await page.goto('/')

  await page.getByRole('button', { name: '腹黑模式' }).click()
  await expect(page.locator('body')).toHaveAttribute('arco-theme', 'dark')

  await page.getByRole('button', { name: '停止腹黑' }).click()
  await expect(page.locator('body')).not.toHaveAttribute('arco-theme', 'dark')
})

test('侧栏收起时菜单图标水平居中', async ({ page }) => {
  await page.goto('/')
  await page.locator('.arco-layout-sider-trigger').click()

  const sider = page.locator('.arco-layout-sider-collapsed')
  await expect(sider).toBeVisible()
  await expect.poll(async () => Math.round((await sider.boundingBox()).width)).toBe(65)
  const siderBox = await sider.boundingBox()
  const icons = sider.locator('.arco-menu .arco-menu-icon > .arco-icon:visible')
  const iconCount = await icons.count()
  expect(iconCount).toBeGreaterThan(0)

  for (let index = 0; index < iconCount; index++) {
    const iconBox = await icons.nth(index).boundingBox()
    expect(Math.abs(iconBox.x + iconBox.width / 2 - (siderBox.x + siderBox.width / 2))).toBeLessThanOrEqual(1)
  }
})

test('未知路由落到 404 页', async ({ page }) => {
  await page.goto('/#/NotExists')

  await expect(page.getByRole('heading', { name: '代码未完成' })).toBeVisible()
})
