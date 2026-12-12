import { test, expect } from '@playwright/test'

test.use({ viewport: { width: 1680, height: 1050 } })

// 画布是纯前端布局，桌面接口只用来喂 flowOps（节点表单用）和 flowList，全给桩。
const install = async (page) => {
  await page.addInitScript(() => {
    window.pywebview = {
      api: {
        flowList: async () => ({ ok: true, flows: [] }),
        flowOps: async () => ({ ok: true, ops: [] }),
        flowCheck: async () => ({ ok: true, problems: [], layers: [] }),
      },
    }
  })
}

const SAMPLE = {
  version: '1',
  id: 'demo',
  title: '扫参、出骨架、再渲染',
  inputs: {
    type: 'object',
    properties: { sql: { type: 'string', description: 'MyBatis 模板' } },
    required: ['sql'],
  },
  nodes: [
    { id: 'scan', op: 'sqlfill_scan', args: { mode: 'mybatis', sql: { $in: 'sql' } } },
    { id: 'defaults', op: 'sqlfill_defaults', args: { mode: 'mybatis', sql: { $in: 'sql' } } },
    {
      id: 'render',
      op: 'sqlfill_render',
      args: { mode: 'mybatis', sql: { $in: 'sql' }, values: { $from: 'defaults.values' } },
    },
  ],
}

const openCanvas = async (page, flow) => {
  await page.goto('/#/FlowPage')
  await page.getByTestId('fl-text').fill(JSON.stringify(flow, null, 2))
  await page.getByTestId('fl-view-canvas').click()
}

test('画布画出节点、输入与参数级连线', async ({ page }) => {
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await install(page)
  await openCanvas(page, SAMPLE)

  await expect(page.getByTestId('fl-svg')).toBeVisible()
  await expect(page.getByTestId('fl-canvas-node-scan')).toBeVisible()
  await expect(page.getByTestId('fl-canvas-node-defaults')).toBeVisible()
  await expect(page.getByTestId('fl-canvas-node-render')).toBeVisible()

  // 边按 $from 生成，不是按节点顺序瞎连
  await expect(page.getByTestId('fl-edge-defaults-render')).toHaveCount(1)
  await expect(page.getByTestId('fl-edge-scan-render')).toHaveCount(0)

  // 参数级映射写在线与节点里
  await expect(page.getByTestId('fl-edge-defaults-render')).toContainText('values')
  await expect(page.getByTestId('fl-canvas-node-render')).toContainText('values ← defaults.values')
  await expect(page.getByTestId('fl-canvas-node-scan')).toContainText('← 输入.sql')

  // 输入节点只列声明的字段
  await expect(page.getByTestId('fl-canvas-input')).toContainText('sql')

  // 同层不重叠：scan 与 defaults 在同一列、不同高度
  const scanBox = await page.getByTestId('fl-canvas-node-scan').locator('rect').first().boundingBox()
  const defBox = await page.getByTestId('fl-canvas-node-defaults').locator('rect').first().boundingBox()
  expect(scanBox.x).toBeCloseTo(defBox.x, 0)
  expect(scanBox.y).not.toBeCloseTo(defBox.y, 0)

  expect(errors).toEqual([])
})

test('去掉 $from 后那条线就没了', async ({ page }) => {
  await install(page)
  const plain = JSON.parse(JSON.stringify(SAMPLE))
  delete plain.nodes[2].args.values
  await openCanvas(page, plain)

  await expect(page.getByTestId('fl-canvas-node-render')).toBeVisible()
  await expect(page.getByTestId('fl-edge-defaults-render')).toHaveCount(0)
})

test('有环时明说，不画一张自欺的图', async ({ page }) => {
  await install(page)
  await openCanvas(page, {
    version: '1',
    id: 'bad',
    nodes: [
      { id: 'a', op: 'o1', args: { v: { $from: 'b.x' } } },
      { id: 'b', op: 'o2', args: { v: { $from: 'a.y' } } },
    ],
  })

  await expect(page.getByTestId('fl-canvas-error')).toContainText('存在环')
  await expect(page.getByTestId('fl-svg')).toHaveCount(0)
})

test('引用不存在的节点单独提示，不混成环', async ({ page }) => {
  await install(page)
  await openCanvas(page, {
    version: '1',
    id: 'bad2',
    nodes: [{ id: 'a', op: 'o1', args: { v: { $from: 'ghost.x' } } }],
  })

  const err = page.getByTestId('fl-canvas-error')
  await expect(err).toContainText('不存在的节点')
  await expect(err).not.toContainText('存在环')
})

test('JSON 坏了就是解析错误，不静默给空画布', async ({ page }) => {
  await install(page)
  await page.goto('/#/FlowPage')
  await page.getByTestId('fl-text').fill('{ "nodes": [')
  await page.getByTestId('fl-view-canvas').click()

  await expect(page.getByTestId('fl-canvas-error')).toContainText('JSON 解析失败')
})

test('跨层的边绕到节点下方，不压过中间那列', async ({ page }) => {
  await install(page)
  await openCanvas(page, {
    version: '1',
    id: 'deep',
    inputs: { type: 'object', properties: { sql: { type: 'string' } }, required: ['sql'] },
    nodes: [
      { id: 'a', op: 'sqlfill_scan', args: { mode: 'mybatis', sql: { $in: 'sql' } } },
      { id: 'b', op: 'sqlfill_defaults', args: { mode: 'mybatis', sql: { $in: 'sql' } } },
      { id: 'c', op: 'sqlfill_render', args: { values: { $from: 'b.values' }, sql: { $in: 'sql' } } },
    ],
  })

  const d = await page
    .locator('[data-testid="fl-canvas"] svg path')
    .evaluateAll((paths) => paths.map((p) => p.getAttribute('d')))
  // 有一条从输入直连第三列节点的边，必须是直角折线绕行
  expect(d.some((item) => item && item.includes('V') && item.includes('H'))).toBe(true)
})
