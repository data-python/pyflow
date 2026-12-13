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
        flowOps: async () => ({
          ok: true,
          ops: [
            {
              name: 'sqlfill_scan',
              capability: 'sqlfill',
              capabilityTitle: 'SQL 挖空填充',
              step: 'scan',
              requiresUi: false,
              channels: ['mcp'],
              description: '只读扫描 MyBatis / BeetlSQL 模板',
              parameters: {
                type: 'object',
                properties: {
                  mode: { type: 'string', enum: ['mybatis', 'beetlsql'], description: '模板方言' },
                  sql: { type: 'string', description: '模板完整原文' },
                },
                required: ['mode', 'sql'],
              },
              outputs: {
                params: { type: 'array', description: '扫描出的参数' },
                dynamic: { type: 'boolean', description: '是否含动态标签' },
              },
            },
            {
              name: 'sqlfill_defaults',
              capability: 'sqlfill',
              capabilityTitle: 'SQL 挖空填充',
              step: 'render',
              requiresUi: false,
              channels: ['mcp'],
              description: '产出渲染要的骨架值',
              parameters: {
                type: 'object',
                properties: {
                  mode: { type: 'string', enum: ['mybatis', 'beetlsql'], description: '模板方言' },
                  sql: { type: 'string', description: '模板完整原文' },
                },
                required: ['mode', 'sql'],
              },
              outputs: {
                values: { type: 'object', description: '骨架值' },
                decisions: { type: 'object', description: '条件决策' },
                rows: { type: 'object', description: '循环行' },
                count: { type: 'number', description: '参数个数' },
              },
            },
            {
              name: 'sqlfill_render',
              capability: 'sqlfill',
              capabilityTitle: 'SQL 挖空填充',
              step: 'render',
              requiresUi: false,
              channels: ['mcp'],
              description: '把参数渲染进模板',
              parameters: {
                type: 'object',
                properties: {
                  mode: { type: 'string', enum: ['mybatis', 'beetlsql'], description: '模板方言' },
                  sql: { type: 'string', description: '模板完整原文' },
                  values: { type: 'object', description: '参数值' },
                },
                required: ['mode', 'sql'],
              },
              outputs: { sql: { type: 'string', description: '渲染后的 SQL' } },
            },
            {
              name: 'sqlfill_collect',
              capability: 'sqlfill',
              capabilityTitle: 'SQL 挖空填充',
              step: 'collect',
              requiresUi: true,
              channels: ['desktop'],
              description: '弹窗收集参数',
              parameters: { type: 'object', properties: {}, required: [] },
              outputs: { values: { type: 'object', description: '填好的值' } },
            },
          ],
        }),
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

test('节点 tab 能列出 action 并渲染参数', async ({ page }) => {
  await page.getByTestId('fl-tab-node').click()
  const options = page.getByTestId('fl-node-op').locator('option')
  await expect(options.filter({ hasText: 'sqlfill_scan' })).toHaveCount(1)
  await expect(options.filter({ hasText: 'sqlfill_collect' })).toHaveCount(1)
  await page.getByTestId('fl-node-op').selectOption('sqlfill_scan')
  await expect(page.getByTestId('fl-params')).toContainText('mode')
  await expect(page.getByTestId('fl-params')).toContainText('sql')
})

test('requiresUi 的 action 会标出来', async ({ page }) => {
  await page.getByTestId('fl-tab-node').click()
  await page.getByTestId('fl-node-op').selectOption('sqlfill_collect')
  await expect(page.getByTestId('fl-node-ui')).toContainText('桌面专属')
})

test('填固定值插入节点，JSON 里能看到', async ({ page }) => {
  await page.getByTestId('fl-tab-node').click()
  await page.getByTestId('fl-node-id').fill('scan1')
  await page.getByTestId('fl-node-op').selectOption('sqlfill_scan')
  await page.getByTestId('fl-val-mode').selectOption('mybatis')
  await page.getByTestId('fl-val-sql').fill('select 1 from t')
  await page.getByTestId('fl-node-insert').click()
  await expect(page.getByTestId('fl-state')).toContainText('已插入')

  await page.getByTestId('fl-tab-json').click()
  const flow = JSON.parse(await page.getByTestId('fl-text').inputValue())
  const node = flow.nodes.find((n) => n.id === 'scan1')
  expect(node.op).toBe('sqlfill_scan')
  expect(node.args).toEqual({ mode: 'mybatis', sql: 'select 1 from t' })
})

test('$in 模式插入的是引用对象', async ({ page }) => {
  await page.getByTestId('fl-tab-node').click()
  await page.getByTestId('fl-node-id').fill('scan2')
  await page.getByTestId('fl-node-op').selectOption('sqlfill_scan')
  await page.getByTestId('fl-val-mode').selectOption('mybatis')
  await page.getByTestId('fl-mode-sql-in').click()
  await page.getByTestId('fl-in-sql').selectOption('sql')
  await page.getByTestId('fl-node-insert').click()

  await page.getByTestId('fl-tab-json').click()
  const flow = JSON.parse(await page.getByTestId('fl-text').inputValue())
  expect(flow.nodes.find((n) => n.id === 'scan2').args.sql).toEqual({ $in: 'sql' })
})

test('$from 模式能从上游节点挑输出字段', async ({ page }) => {
  await page.getByTestId('fl-tab-node').click()
  await page.getByTestId('fl-node-id').fill('r2')
  await page.getByTestId('fl-node-op').selectOption('sqlfill_render')
  await page.getByTestId('fl-val-mode').selectOption('mybatis')
  await page.getByTestId('fl-mode-sql-in').click()
  await page.getByTestId('fl-in-sql').selectOption('sql')
  await page.getByTestId('fl-mode-values-from').click()
  await page.getByTestId('fl-from-values').selectOption('defaults')
  await expect(page.getByTestId('fl-field-values')).toContainText('values')
  await page.getByTestId('fl-field-values').selectOption('values')
  await page.getByTestId('fl-node-insert').click()

  await page.getByTestId('fl-tab-json').click()
  const flow = JSON.parse(await page.getByTestId('fl-text').inputValue())
  expect(flow.nodes.find((n) => n.id === 'r2').args.values).toEqual({
    $from: 'defaults.values',
  })
})

test('必填参数没给时拒绝插入', async ({ page }) => {
  await page.getByTestId('fl-tab-node').click()
  await page.getByTestId('fl-node-id').fill('x1')
  await page.getByTestId('fl-node-op').selectOption('sqlfill_scan')
  await page.getByTestId('fl-node-insert').click()
  await expect(page.getByTestId('fl-error')).toContainText('必填参数没给')
})

test('id 已存在时按钮变更新，点完不重复', async ({ page }) => {
  await page.getByTestId('fl-tab-node').click()
  await page.getByTestId('fl-node-id').fill('defaults')
  await page.getByTestId('fl-node-op').selectOption('sqlfill_scan')
  await page.getByTestId('fl-val-mode').selectOption('mybatis')
  await page.getByTestId('fl-val-sql').fill('select 2')
  await expect(page.getByTestId('fl-node-insert')).toContainText('更新节点')
  await page.getByTestId('fl-node-insert').click()

  await page.getByTestId('fl-tab-json').click()
  const flow = JSON.parse(await page.getByTestId('fl-text').inputValue())
  expect(flow.nodes.filter((n) => n.id === 'defaults')).toHaveLength(1)
  expect(flow.nodes.find((n) => n.id === 'defaults').op).toBe('sqlfill_scan')
})

test('节点 id 格式不对时拒绝', async ({ page }) => {
  await page.getByTestId('fl-tab-node').click()
  await page.getByTestId('fl-node-id').fill('Abc')
  await page.getByTestId('fl-node-op').selectOption('sqlfill_scan')
  await page.getByTestId('fl-node-insert').click()
  await expect(page.getByTestId('fl-error')).toContainText('只能小写字母')
})

test('载入已有节点能回填三态参数', async ({ page }) => {
  await page.getByTestId('fl-tab-node').click()
  await page.getByTestId('fl-node-pick').selectOption('render')
  await expect(page.getByTestId('fl-node-id')).toHaveValue('render')
  await expect(page.getByTestId('fl-node-op')).toHaveValue('sqlfill_render')
  await expect(page.getByTestId('fl-in-sql')).toHaveValue('sql')
  await expect(page.getByTestId('fl-from-values')).toHaveValue('defaults')
  await expect(page.getByTestId('fl-field-values')).toHaveValue('values')
})

test('载入已有节点的固定值参数能回填', async ({ page }) => {
  await page.getByTestId('fl-tab-node').click()
  await page.getByTestId('fl-node-pick').selectOption('defaults')
  await expect(page.getByTestId('fl-val-mode')).toHaveValue('mybatis')
})

test('$from 的上游节点列表里不含自己', async ({ page }) => {
  await page.getByTestId('fl-tab-node').click()
  await page.getByTestId('fl-node-id').fill('render')
  await page.getByTestId('fl-node-op').selectOption('sqlfill_render')
  await page.getByTestId('fl-mode-values-from').click()
  const options = page.getByTestId('fl-from-values').locator('option')
  await expect(options).toHaveCount(2)
  await expect(page.getByTestId('fl-from-values')).not.toContainText('render')
})

test('object 参数在值模式下是 textarea，插入时解析成对象', async ({ page }) => {
  await page.getByTestId('fl-tab-node').click()
  await page.getByTestId('fl-node-id').fill('r3')
  await page.getByTestId('fl-node-op').selectOption('sqlfill_render')
  const box = page.getByTestId('fl-val-values')
  await expect(box).toHaveJSProperty('tagName', 'TEXTAREA')
  await box.fill('{"id": {"type": "string", "value": "7"}}')
  await page.getByTestId('fl-val-mode').selectOption('mybatis')
  await page.getByTestId('fl-mode-sql-in').click()
  await page.getByTestId('fl-in-sql').selectOption('sql')
  await page.getByTestId('fl-node-insert').click()

  await page.getByTestId('fl-tab-json').click()
  const flow = JSON.parse(await page.getByTestId('fl-text').inputValue())
  expect(flow.nodes.find((n) => n.id === 'r3').args.values).toEqual({
    id: { type: 'string', value: '7' },
  })
})

test('切到 $in 再切回值，原来填的还在', async ({ page }) => {
  await page.getByTestId('fl-tab-node').click()
  await page.getByTestId('fl-node-op').selectOption('sqlfill_scan')
  await page.getByTestId('fl-val-sql').fill('select 9')
  await page.getByTestId('fl-mode-sql-in').click()
  await page.getByTestId('fl-mode-sql-value').click()
  await expect(page.getByTestId('fl-val-sql')).toHaveValue('select 9')
})

test('清空按钮把表单恢复成空', async ({ page }) => {
  await page.getByTestId('fl-tab-node').click()
  await page.getByTestId('fl-node-id').fill('zz')
  await page.getByTestId('fl-node-op').selectOption('sqlfill_scan')
  await page.getByTestId('fl-node-clear').click()
  await expect(page.getByTestId('fl-node-id')).toHaveValue('')
  await expect(page.getByTestId('fl-node-op')).toHaveValue('')
})
