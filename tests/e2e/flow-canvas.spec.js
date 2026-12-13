import { test, expect } from '@playwright/test'

test.use({ viewport: { width: 1680, height: 1050 } })

const OPS = [
  {
    name: 'sqlfill_scan',
    requiresUi: false,
    description: '扫参',
    parameters: {
      type: 'object',
      properties: { mode: { type: 'string', enum: ['mybatis', 'beetlsql'] }, sql: { type: 'string' } },
      required: ['mode', 'sql'],
    },
    outputs: { params: { type: 'array' }, dynamic: { type: 'boolean' } },
  },
  {
    name: 'sqlfill_defaults',
    requiresUi: false,
    description: '出骨架',
    parameters: { type: 'object', properties: { sql: { type: 'string' } }, required: ['sql'] },
    outputs: { values: { type: 'object' } },
  },
  {
    name: 'sqlfill_render',
    requiresUi: false,
    description: '渲染',
    parameters: {
      type: 'object',
      properties: { sql: { type: 'string' }, values: { type: 'object' }, params: { type: 'array' } },
      required: ['sql'],
    },
    outputs: { sql: { type: 'string' } },
  },
]

const install = async (page) => {
  await page.addInitScript((ops) => {
    window.pywebview = {
      api: {
        flowList: async () => ({ ok: true, flows: [] }),
        flowOps: async () => ({ ok: true, ops }),
        flowCheck: async () => ({ ok: true }),
      },
    }
  }, OPS)
}

const SAMPLE = {
  version: '1',
  id: 'demo',
  title: '扫参、出骨架、再渲染',
  inputs: { type: 'object', properties: { sql: { type: 'string' } }, required: ['sql'] },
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
  await page.waitForSelector('[data-testid="fl-canvas"]')
  await page.waitForTimeout(400)
}

const jsonOf = (page) => page.getByTestId('fl-text').inputValue()

test('画布画出节点、参数行和已有的 $from 连线', async ({ page }) => {
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await install(page)
  await openCanvas(page, SAMPLE)

  await expect(page.getByTestId('fgb-node-scan')).toBeVisible()
  await expect(page.getByTestId('fgb-node-defaults')).toBeVisible()
  await expect(page.getByTestId('fgb-node-render')).toBeVisible()

  await expect(page.getByTestId('fgb-row-scan-mode')).toContainText('值')
  await expect(page.getByTestId('fgb-row-scan-sql')).toContainText('← 输入.sql')
  await expect(page.getByTestId('fgb-ref-render-values')).toHaveText('defaults.values')

  await expect(page.getByTestId('fgb-out-scan-params')).toBeVisible()
  await expect(page.getByTestId('fgb-out-defaults-values')).toBeVisible()

  await expect(page.locator('.vue-flow__edge')).toHaveCount(1)
  await expect(page.locator('.vue-flow__edge-text')).toContainText('values')
  expect(errors).toEqual([])
})

test('从输出端口拉到参数端口就写进 $from', async ({ page }) => {
  await install(page)
  const plain = JSON.parse(JSON.stringify(SAMPLE))
  delete plain.nodes[2].args.values
  await openCanvas(page, plain)

  expect(await jsonOf(page)).not.toContain('$from')

  const src = page.locator('.vue-flow__handle[data-handleid="out:values"]').first()
  const dst = page.locator('.vue-flow__handle[data-handleid="in:values"]').first()
  const sb = await src.boundingBox()
  const db = await dst.boundingBox()
  await page.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2)
  await page.mouse.down()
  await page.mouse.move(db.x + db.width / 2, db.y + db.height / 2, { steps: 16 })
  await page.mouse.up()
  await page.waitForTimeout(400)

  expect(await jsonOf(page)).toContain('"$from": "defaults.values"')
  await expect(page.locator('.vue-flow__edge')).toHaveCount(1)
  await expect(page.getByTestId('fgb-ref-render-values')).toHaveText('defaults.values')
})

test('选中线按 Delete 就把 $from 去掉，参数回到值', async ({ page }) => {
  await install(page)
  await openCanvas(page, SAMPLE)
  expect(await jsonOf(page)).toContain('$from')

  await page.locator('.vue-flow__edge').first().click({ force: true })
  await page.waitForTimeout(150)
  await page.keyboard.press('Delete')
  await page.waitForTimeout(400)

  expect(await jsonOf(page)).not.toContain('$from')
  await expect(page.locator('.vue-flow__edge')).toHaveCount(0)
  await expect(page.getByTestId('fgb-row-render-values')).toContainText('值')
})

test('拖节点只挪位置，不动 JSON', async ({ page }) => {
  await install(page)
  await openCanvas(page, SAMPLE)
  const before = await jsonOf(page)

  const node = page.locator('.vue-flow__node[data-id="defaults"]')
  const box = await node.boundingBox()
  await page.mouse.move(box.x + 60, box.y + 14)
  await page.mouse.down()
  await page.mouse.move(box.x + 60, box.y + 120, { steps: 12 })
  await page.mouse.up()
  await page.waitForTimeout(300)

  const after = await node.boundingBox()
  expect(after.y).toBeGreaterThan(box.y + 40)
  expect(await jsonOf(page)).toBe(before)
})

test('有环时明说，不画一张自欺的图', async ({ page }) => {
  await install(page)
  await openCanvas(page, {
    version: '1',
    id: 'bad',
    nodes: [
      { id: 'a', op: 'sqlfill_scan', args: { v: { $from: 'b.x' } } },
      { id: 'b', op: 'sqlfill_defaults', args: { v: { $from: 'a.y' } } },
    ],
  })

  await expect(page.getByTestId('fl-canvas-error')).toContainText('存在环')
  await expect(page.getByTestId('fgb')).toHaveCount(0)
})

test('引用不存在的节点单独提示，不混成环', async ({ page }) => {
  await install(page)
  await openCanvas(page, {
    version: '1',
    id: 'bad2',
    nodes: [{ id: 'a', op: 'sqlfill_scan', args: { v: { $from: 'ghost.x' } } }],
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
