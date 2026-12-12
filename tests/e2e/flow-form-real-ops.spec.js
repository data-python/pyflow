import fs from 'node:fs'
import path from 'node:path'
import { test, expect } from '@playwright/test'

test.use({ viewport: { width: 1600, height: 1000 } })

// 直接读契约快照，保证每个真实 action 都在表单里演练一遍。
// 手写桩只覆盖四个 action，这里补齐全量，契约加了新能力会自动多出一条用例。
const ROOT = process.cwd()
const contract = JSON.parse(fs.readFileSync(path.join(ROOT, 'mcp/contract.json'), 'utf8'))

const ops = []
for (const cap of contract.capabilities) {
  for (const action of cap.actions || []) {
    ops.push({
      name: action.name,
      capability: cap.id,
      capabilityTitle: cap.title,
      step: action.step,
      stepTitle: (cap.steps || []).find((s) => s.id === action.step)?.name || action.step,
      requiresUi: !!action.requiresUi,
      channels: action.channels || [],
      description: action.description || '',
      parameters: action.parameters || {},
      outputs: action.outputs || {},
    })
  }
}

const SAMPLE_FLOW = {
  version: '1',
  id: 'probe',
  title: '探针',
  inputs: {
    type: 'object',
    properties: { sql: { type: 'string', description: '模板' } },
    required: ['sql'],
  },
  nodes: [],
}

const install = async (page) => {
  await page.addInitScript((payload) => {
    window.pywebview = {
      api: {
        flowOps: async () => ({ ok: true, ops: payload }),
        flowList: async () => ({ ok: true, flows: [] }),
        flowCheck: async () => ({ ok: true, problems: [], layers: [] }),
        flowRun: async () => ({ ok: true, layers: [], results: {} }),
      },
    }
  }, ops)
}

const fillRequired = async (page, op) => {
  const specs = op.parameters.properties || {}
  for (const name of op.parameters.required || []) {
    const spec = specs[name] || {}
    const box = page.getByTestId(`fl-val-${name}`)
    if (Array.isArray(spec.enum) && spec.enum.length) {
      await box.selectOption(String(spec.enum[0]))
    } else if (spec.type === 'object') {
      await box.fill('{}')
    } else if (spec.type === 'array') {
      await box.fill('[]')
    } else {
      await box.fill('x')
    }
  }
}

test.beforeEach(async ({ page }) => {
  await install(page)
  await page.goto('/#/FlowPage')
  await page.getByTestId('fl-text').fill(JSON.stringify(SAMPLE_FLOW))
})

for (const [index, op] of ops.entries()) {
  test(`真实节点 ${index + 1}/${ops.length} · ${op.name}`, async ({ page }) => {
    await page.getByTestId('fl-tab-node').click()
    await page.getByTestId('fl-node-id').fill(`t${index + 1}`)
    await page.getByTestId('fl-node-op').selectOption(op.name)

    for (const name of Object.keys(op.parameters.properties || {})) {
      await expect(page.locator(`[data-param="${name}"]`)).toHaveCount(1)
    }

    await fillRequired(page, op)
    await page.getByTestId('fl-node-insert').click()
    await expect(page.getByTestId('fl-state')).toContainText('已插入')

    await page.getByTestId('fl-tab-json').click()
    const flow = JSON.parse(await page.getByTestId('fl-text').inputValue())
    const node = flow.nodes.find((n) => n.id === `t${index + 1}`)
    expect(node.op).toBe(op.name)
    for (const name of op.parameters.required || []) {
      expect(node.args).toHaveProperty(name)
    }
  })
}
