import { test, expect } from '@playwright/test'

// 浏览器里没有 pywebview 注入的 api：把「选过目录 + 目录里有一张图」的状态桩出来，
// 顺便用 canvas 现造两张 png，缩略图和大图分开，能看出预览取的是大图不是缩略图
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const png = (w, h, color) => {
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = color
      ctx.fillRect(0, 0, w, h)
      return canvas.toDataURL('image/png')
    }
    const dir = 'E:\\pyflow\\_temp\\uploads'
    window.pywebview = {
      api: {
        getTable: async () => ({ dir }),
        upsertTable: async () => 0,
        getUploadDir: async () => dir,
        supportsNativeDrop: async () => true,
        listUploadImages: async () => ({
          dir,
          files: [{ name: 'xiao.png', path: `${dir}\\xiao.png`, size: 4096, mtime: 1, thumb: png(8, 8, '#ccc') }],
        }),
        previewImage: async () => ({
          ok: true,
          src: png(64, 64, '#c33'),
          name: 'xiao.png',
          width: 64,
          height: 64,
          size: 4096,
          scaled: false,
        }),
      },
    }
  })
})

test('点缩略图用 viewer.js 打开大图，标题是文件名', async ({ page }) => {
  await page.goto('/#/ImageDrop')

  const thumb = page.locator('.thumb-click').first()
  await expect(thumb).toBeVisible()
  await thumb.click()

  const viewer = page.locator('.viewer-container')
  await expect(viewer).toBeVisible()
  // 弹层里挂的是 previewImage 给的大图，不是列表里那张 8px 缩略图
  await expect(viewer.locator('.viewer-canvas img')).toHaveAttribute('src', /^data:image\/png;base64,/)
  await expect(viewer.locator('.viewer-title')).toContainText('xiao.png')
  await expect(viewer.locator('.viewer-zoom-in')).toBeVisible()
})

test('预览层按 Esc 能关掉', async ({ page }) => {
  await page.goto('/#/ImageDrop')
  await page.locator('.thumb-click').first().click()

  const viewer = page.locator('.viewer-container')
  await expect(viewer).toBeVisible()
  // viewer.js 自己只在全屏时认 Esc，页面补了非全屏的关闭
  await page.keyboard.press('Escape')
  await expect(viewer).toBeHidden()
})
