import { test, expect } from '@playwright/test'

test.use({ viewport: { width: 1680, height: 1050 } })

const base = {
  ok: true,
  id: 'job-1',
  state: 'done',
  method: 'GET',
  url: 'http://127.0.0.1:8000/echo',
  status: 200,
  headers: [['content-type', 'application/json'], ['x-trace', 'abc']],
  contentType: 'application/json',
  text: '{"ok": true}',
  base64: '',
  bytes: 12,
  truncated: false,
  elapsedMs: 8,
  redirects: [],
  error: null,
  note: '',
  cancelable: false,
}

// patch 只能传可序列化数据，所以快照与调用记录都走 window 上的变量
const install = async (page, patch = {}) => {
  await page.addInitScript((data) => {
    window.__calls = []
    window.__snapshots = data.snapshots
    window.__cancelCalled = false
    window.pywebview = {
      api: {
        httpRequestStart: async (payload) => {
          window.__calls.push(['start', payload])
          return { ok: true, jobId: 'job-1' }
        },
        httpRequestState: async () => {
          window.__calls.push(['state'])
          return window.__snapshots.length > 1 ? window.__snapshots.shift() : window.__snapshots[0]
        },
        httpRequestCancel: async (jobId) => {
          window.__cancelCalled = true
          window.__calls.push(['cancel', jobId])
          return { ok: true, state: 'canceled' }
        },
      },
    }
  }, patch)
}

test('GET：展示状态码、响应头与 body', async ({ page }) => {
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await install(page, { snapshots: [base] })
  await page.goto('/#/HttpRequestDebugPage')

  await page.getByTestId('hd-url').locator('input').fill('http://127.0.0.1:8000/echo')
  await page.getByTestId('hd-headers').locator('textarea').fill('X-Test: yes')
  await page.getByTestId('hd-send').click()

  await expect(page.getByTestId('hd-headers-out')).toContainText('x-trace: abc')
  await expect(page.getByTestId('hd-body-out')).toContainText('{"ok": true}')
  await expect(page.getByTestId('hd-meta')).toContainText('200')
  await expect(page.getByTestId('hd-error')).toHaveCount(0)

  const sent = await page.evaluate(() => window.__calls.find(([action]) => action === 'start')[1])
  expect(sent.headers).toEqual([{ name: 'X-Test', value: 'yes' }])
  expect(sent.verify).toBe(true)
  expect(sent.follow).toBe(false)
  expect(errors).toEqual([])
})

test('截断与二进制：有 truncated 提示，二进制按 base64 展示', async ({ page }) => {
  await install(page, {
    snapshots: [{
      ...base,
      status: 200,
      contentType: 'application/octet-stream',
      headers: [['content-type', 'application/octet-stream']],
      text: '',
      base64: 'AAECAwQ=',
      bytes: 5 * 1024 * 1024,
      truncated: true,
      elapsedMs: 431,
    }],
  })
  await page.goto('/#/HttpRequestDebugPage')
  await page.getByTestId('hd-url').locator('input').fill('http://127.0.0.1:8000/big/8')
  await page.getByTestId('hd-send').click()

  await expect(page.getByTestId('hd-truncated')).toContainText('5 MiB')
  await expect(page.getByTestId('hd-body-out')).toContainText('base64')
  await expect(page.getByTestId('hd-body-out')).toContainText('AAECAwQ=')
})

test('取消与证书开关：取消有反馈，关掉验证时有持续提示', async ({ page }) => {
  await install(page, {
    snapshots: [
      { ...base, state: 'running', status: 0, headers: [], text: '', bytes: 0 },
      { ...base, state: 'canceled', status: 0, headers: [], text: '', bytes: 0, elapsedMs: 120 },
    ],
  })
  await page.goto('/#/HttpRequestDebugPage')
  await page.getByTestId('hd-url').locator('input').fill('http://127.0.0.1:8000/slow')

  await page.getByTestId('hd-verify').click()
  await expect(page.getByTestId('hd-note')).toContainText('不验证证书')

  await page.getByTestId('hd-send').click()
  await page.getByTestId('hd-cancel').click()
  await expect(page.locator('.arco-message-content')).toContainText('已取消')
  expect(await page.evaluate(() => window.__cancelCalled)).toBe(true)
})

test('header 行写错：本地就报错，不发请求', async ({ page }) => {
  await install(page, { snapshots: [base] })
  await page.goto('/#/HttpRequestDebugPage')
  await page.getByTestId('hd-url').locator('input').fill('http://127.0.0.1:8000/echo')
  await page.getByTestId('hd-headers').locator('textarea').fill('这行没有冒号')
  await page.getByTestId('hd-send').click()

  await expect(page.getByTestId('hd-error')).toContainText('看不懂')
  expect(await page.evaluate(() => window.__calls.length)).toBe(0)
})
