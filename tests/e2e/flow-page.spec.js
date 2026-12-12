import { test, expect } from '@playwright/test'

test.use({ viewport: { width: 1680, height: 1050 } })

// 桌面接口用桩：这里只测页面自己的解析、状态与展示，真执行在 pytest 里已经覆盖。
const install = async (page, overrides = {}) => {
  await page.addInitScript((patch) => {
    window.__calls = []
    window.__store = []
    window.pywebview = {
      api: {
        flowList: async () => ({
          ok: true,
          flows: window.__store.map((f) => ({
            id: f.id,
            title: f.title,
            nodes: (f.nodes || []).length,
            updatedAt: 1,
          })),
        }),
        flowGet: async (id) => {
          const hit = window.__store.find((f) => f.id === id)
          return hit ? { ok: true, flow: hit } : { ok: false, error: '没有这条 flow' }
        },
        flowSave: async (flow) => {
          const index = window.__store.findIndex((f) => f.id === flow.id)
          if (index >= 0) window.__store[index] = flow
          else window.__store.push(flow)
          return { ok: true, id: flow.id, title: flow.title, updatedAt: 1 }
        },
        flowDelete: async (id) => {
          const index = window.__store.findIndex((f) => f.id === id)
          if (index < 0) return { ok: true, deleted: 0 }
          window.__store.splice(index, 1)
          return { ok: true, deleted: 1 }
        },
        flowCheck: async (flow) => {
          window.__calls.push(['check', flow])
          if (patch.checkFail) {
            return { ok: false, problems: ['op 不是已注册的 action：nope'], layers: [] }
          }
          return { ok: true, problems: [], layers: [['defaults'], ['render']] }
        },
        flowRun: async (flow, inputs) => {
          window.__calls.push(['run', flow, inputs])
          if (patch.runFail) {
            return {
              ok: false,
              code: 'NODE_FAILED',
              message: '渲染失败',
              node: 'render',
              layers: [['defaults'], ['render']],
            }
          }
          return {
            ok: true,
            layers: [['defaults'], ['render']],
            results: {
              defaults: { values: { id: { type: 'string', value: '' } }, count: 1 },
              render: { sql: "select 1 where id = ''" },
            },
          }
        },
      },
    }
  }, {
    checkFail: overrides.checkFail ?? false,
    runFail: overrides.runFail ?? false,
  })
}

test.beforeEach(async ({ page }) => {
  await install(page)
  await page.goto('/#/FlowPage')
})

test('页面打开就能看到示例 flow', async ({ page }) => {
  await expect(page.getByTestId('fl-text')).toHaveValue(/sqlfill_defaults/)
  await expect(page.getByTestId('fl-text')).toHaveValue(/sqlfill_render/)
})

test('校验通过后显示层数，结果里能看到分层', async ({ page }) => {
  await page.getByTestId('fl-check').click()
  await expect(page.getByTestId('fl-state')).toContainText('校验过')
  await expect(page.getByTestId('fl-state')).toContainText('2 层')
  await expect(page.getByTestId('fl-out')).toContainText('defaults')
})

test('运行示例 flow，结果里能看到渲染后的 SQL', async ({ page }) => {
  await page.getByTestId('fl-run').click()
  await expect(page.getByTestId('fl-state')).toContainText('跑完')
  await expect(page.getByTestId('fl-out')).toContainText("select 1 where id = ''")
})

test('运行会把 inputs 一起送过去', async ({ page }) => {
  await page.getByTestId('fl-run').click()
  await expect(page.getByTestId('fl-state')).toContainText('跑完')
  const calls = await page.evaluate(() => window.__calls)
  expect(calls.length).toBe(1)
  expect(calls[0][0]).toBe('run')
  expect(calls[0][2]).toEqual({ sql: 'select * from t where id = #{id}' })
})

test('校验失败把 problems 原样显示', async ({ page }) => {
  await install(page, { checkFail: true })
  await page.reload()
  await page.getByTestId('fl-check').click()
  await expect(page.getByTestId('fl-state')).toContainText('校验没过')
  await expect(page.getByTestId('fl-out')).toContainText('nope')
})

test('运行失败带出 code 与出错节点', async ({ page }) => {
  await install(page, { runFail: true })
  await page.reload()
  await page.getByTestId('fl-run').click()
  await expect(page.getByTestId('fl-state')).toContainText('失败')
  await expect(page.getByTestId('fl-state')).toContainText('NODE_FAILED')
  await expect(page.getByTestId('fl-out')).toContainText('render')
})

test('flow JSON 坏了不调后端，直接报错', async ({ page }) => {
  await page.getByTestId('fl-text').fill('{ 坏 json')
  await page.getByTestId('fl-check').click()
  await expect(page.getByTestId('fl-error')).toContainText('不是合法 JSON')
  const calls = await page.evaluate(() => window.__calls)
  expect(calls.length).toBe(0)
})

test('输入不是合法 JSON 时也不调后端', async ({ page }) => {
  await page.getByTestId('fl-inputs').fill('不是 json')
  await page.getByTestId('fl-run').click()
  await expect(page.getByTestId('fl-error')).toContainText('输入不是合法 JSON')
  const calls = await page.evaluate(() => window.__calls)
  expect(calls.length).toBe(0)
})

test('载入示例能恢复默认内容', async ({ page }) => {
  await page.getByTestId('fl-text').fill('{}')
  await page.getByTestId('fl-sample').click()
  await expect(page.getByTestId('fl-text')).toHaveValue(/sqlfill_defaults/)
})

test('格式化把压缩的 JSON 排版', async ({ page }) => {
  await page.getByTestId('fl-text').fill('{"version":"1","id":"t","title":"t","nodes":[]}')
  await page.getByTestId('fl-format').click()
  await expect(page.getByTestId('fl-text')).toHaveValue(/\n  "version"/)
})

test('保存后列表里出现这条 flow', async ({ page }) => {
  await page.getByTestId('fl-save').click()
  await expect(page.getByTestId('fl-state')).toContainText('已保存')
  await expect(page.getByTestId('fl-pick')).toContainText('demo')
})

test('载入已保存的 flow 会替换编辑器内容', async ({ page }) => {
  await page.getByTestId('fl-save').click()
  await expect(page.getByTestId('fl-state')).toContainText('已保存')
  await page.getByTestId('fl-text').fill('{}')
  await page.getByTestId('fl-pick').selectOption('demo')
  await expect(page.getByTestId('fl-text')).toHaveValue(/sqlfill_defaults/)
})

test('删除后列表里不再有它', async ({ page }) => {
  await page.getByTestId('fl-save').click()
  await expect(page.getByTestId('fl-state')).toContainText('已保存')
  await page.getByTestId('fl-delete').click()
  await expect(page.getByTestId('fl-state')).toContainText('已删除')
  await expect(page.getByTestId('fl-pick')).not.toContainText('demo')
})
