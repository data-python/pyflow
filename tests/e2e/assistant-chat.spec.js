import { test, expect } from '@playwright/test'

// 首次冷启动 Vite 要预构建 Monaco 等依赖，放宽首屏加载时间。
test.setTimeout(120_000)

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.pywebview = {
      api: {
        aiStatus: async () => ({ ok: true, configured: true, baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat' }),
        aiChat: async ({ messages }) => ({
          ok: true,
          content: `代理回复：${messages.at(-1).content}`,
          model: 'deepseek-chat',
        }),
      },
    }
  })
})

test('抽屉里的对话通过 Python 代理收发消息', async ({ page }) => {
  await page.goto('/')

  await page.getByRole('button', { name: '打开助手' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()

  await dialog.getByPlaceholder('输入问题，Enter 发送，Shift+Enter 换行').fill('你好')
  await dialog.getByRole('button', { name: '发送' }).click()

  await expect(dialog.getByText('代理回复：你好')).toBeVisible()
  await expect(dialog.getByText('尚未配置 DeepSeek API key')).toBeHidden()
})

test('模型发起能力调用时气泡下摆出收集面板，确认后把结果回给模型', async ({ page }) => {
  await page.addInitScript(() => {
    const sql = 'SELECT id, user_name FROM sys_user WHERE tenant_id = #{tenantId,jdbcType=BIGINT}'
    let turn = 0
    window.pywebview = {
      api: {
        aiStatus: async () => ({ ok: true, configured: true }),
        aiChat: async () => {
          turn += 1
          if (turn === 1) {
            return {
              ok: true,
              content: '',
              toolCalls: [{
                id: 'call_1',
                type: 'function',
                function: { name: 'sqlfill_collect', arguments: JSON.stringify({ mode: 'mybatis', sql }) },
              }],
            }
          }
          return { ok: true, content: 'SQL 已生成，可以直接复制。' }
        },
      },
    }
  })

  await page.goto('/')
  await page.getByRole('button', { name: '打开助手' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()

  await dialog.getByPlaceholder('输入问题，Enter 发送，Shift+Enter 换行').fill('帮我填这个模板')
  await dialog.getByRole('button', { name: '发送' }).click()

  // 收集面板挂在对话里（不再盖住对话的浮层），参数按 field.id 渲染
  await expect(page.getByTestId('collect-confirm')).toBeVisible({ timeout: 10_000 })
  const field = page.getByTestId('field-tenantId')
  await expect(field).toBeVisible()

  // 类型换成 date 就该是日期选择器，不再是普通文本框。下拉必须能真的点到：
  // 弹层 z-index 若压在抽屉下面，用户点选项会点空。
  await page.locator('input[aria-label="tenantId"]').fill('1001')
  await field.locator('.collect-type').click()
  await page.locator('.arco-select-option').filter({ hasText: /^date$/ }).click()
  await expect(field.locator('.arco-picker')).toBeVisible()
  await expect(field.locator('input[aria-label="tenantId"]')).toHaveCount(0)
  // 换类型会清空旧值：原来的 "1001" 不能留在日期控件里
  await expect(field.locator('.arco-picker input')).toHaveValue('')

  // 日历能点开（不是画了个图标点不动），选出来的值必须是 sqlfill 认的 YYYY-MM-DD
  await field.locator('.arco-picker').click()
  await expect(page.locator('.arco-picker-container').first()).toBeVisible()
  await page.locator('.arco-picker-container .arco-picker-cell').nth(10).click()
  await expect(field.locator('.arco-picker input')).toHaveValue(/^\d{4}-\d{2}-\d{2}$/)

  // 换回 string，输入框回来，重新填值再确认
  await field.locator('.collect-type').click()
  await page.locator('.arco-select-option').filter({ hasText: /^string$/ }).click()
  await page.locator('input[aria-label="tenantId"]').fill('1001')

  await page.getByTestId('collect-confirm').click()

  await expect(dialog.getByText('sqlfill_collect · 已完成')).toBeVisible()
  await expect(dialog.getByText('SQL 已生成，可以直接复制。')).toBeVisible()
})

test('模型发起执行调用：写语句探测后气泡下才摆「确认执行」，点了才落库，结果回给模型', async ({ page }) => {
  await page.addInitScript(() => {
    let turn = 0
    window.__execCalls = []
    window.pywebview = {
      api: {
        aiStatus: async () => ({ ok: true, configured: true }),
        mysqlProfiles: async () => ({
          ok: true,
          profiles: [{ id: 'p1', name: '本地库', host: 'db.local', port: 3306, user: 'root', database: 'demo', hasPassword: true }],
        }),
        mysqlExec: async (payload) => {
          window.__execCalls.push({ confirmWrite: Boolean(payload.confirmWrite), sql: payload.sql })
          if (!payload.confirmWrite) {
            return { ok: false, needConfirm: true, kind: 'write', keyword: 'delete', errorCode: 'NEED_CONFIRM' }
          }
          return {
            ok: true, kind: 'write', keyword: 'delete', applied: true,
            columns: [], rows: [], rowCount: 0, affectedRows: 2,
            truncated: false, maxRows: 500, elapsedMs: 7,
          }
        },
        aiChat: async () => {
          turn += 1
          if (turn === 1) {
            return {
              ok: true,
              content: '',
              toolCalls: [{
                id: 'call_exec',
                type: 'function',
                function: {
                  name: 'sqlfill_exec',
                  arguments: JSON.stringify({ sql: 'DELETE FROM sys_user WHERE id = 1', purpose: '删掉这个测试用户' }),
                },
              }],
            }
          }
          return { ok: true, content: '已删除 2 行，提交完成。' }
        },
      },
    }
  })

  await page.goto('/')
  await page.getByRole('button', { name: '打开助手' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()

  await dialog.getByPlaceholder('输入问题，Enter 发送，Shift+Enter 换行').fill('帮我把这条删了并执行')
  await dialog.getByRole('button', { name: '发送' }).click()

  // 探测先跑一遍（不落库），后端说需要确认，条才出现在气泡下方
  await expect(page.getByTestId('exec-bar')).toBeVisible({ timeout: 10_000 })
  await expect(page.getByTestId('exec-purpose')).toContainText('删掉这个测试用户')
  await expect(page.getByTestId('exec-kind')).toContainText('需确认')
  await expect(page.getByTestId('exec-confirm-bar')).toContainText('无法回滚')
  let calls = await page.evaluate(() => window.__execCalls)
  expect(calls).toHaveLength(1)
  expect(calls[0].confirmWrite).toBe(false)

  // 点「确认执行」才是二次确认：这一下带 confirmWrite 落库（这里没有真实 MySQL，按 mock 语义验证调用形状）
  await page.getByTestId('exec-run').click()
  calls = await page.evaluate(() => window.__execCalls)
  expect(calls).toHaveLength(2)
  expect(calls[1].confirmWrite).toBe(true)
  expect(calls[1].sql).toContain('DELETE FROM sys_user')

  // 成功后条自己收口，结果回给模型
  await expect(page.getByTestId('exec-bar')).toBeHidden()
  await expect(dialog.getByText('sqlfill_exec · 已完成')).toBeVisible()
  await expect(dialog.getByText('已删除 2 行，提交完成。')).toBeVisible()
})

test('查询语句不问人：直接跑完，气泡下面不出现确认条', async ({ page }) => {
  await page.addInitScript(() => {
    let turn = 0
    window.__execCalls = []
    window.pywebview = {
      api: {
        aiStatus: async () => ({ ok: true, configured: true }),
        mysqlProfiles: async () => ({
          ok: true,
          profiles: [{ id: 'p1', name: '本地库', host: 'db.local', port: 3306, user: 'root', database: 'demo', hasPassword: true }],
        }),
        mysqlExec: async (payload) => {
          window.__execCalls.push({ confirmWrite: Boolean(payload.confirmWrite), sql: payload.sql })
          return {
            ok: true, kind: 'read', keyword: 'select', applied: false,
            columns: [{ name: 'id' }], rows: [[1]], rowCount: 1, affectedRows: 0,
            truncated: false, maxRows: 500, elapsedMs: 4,
          }
        },
        aiChat: async () => {
          turn += 1
          if (turn === 1) {
            return {
              ok: true,
              content: '',
              toolCalls: [{
                id: 'call_read',
                type: 'function',
                function: { name: 'sqlfill_exec', arguments: JSON.stringify({ sql: 'SELECT id FROM sys_user' }) },
              }],
            }
          }
          return { ok: true, content: '查到 1 行。' }
        },
      },
    }
  })

  await page.goto('/')
  await page.getByRole('button', { name: '打开助手' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()

  await dialog.getByPlaceholder('输入问题，Enter 发送，Shift+Enter 换行').fill('查一下用户表')
  await dialog.getByRole('button', { name: '发送' }).click()

  await expect(dialog.getByText('sqlfill_exec · 已完成')).toBeVisible({ timeout: 10_000 })
  await expect(dialog.getByText('查到 1 行。')).toBeVisible()
  await expect(page.getByTestId('exec-bar')).toBeHidden()

  const calls = await page.evaluate(() => window.__execCalls)
  expect(calls).toHaveLength(1)
  expect(calls[0].confirmWrite).toBe(false)
})

test('纯转换能力不弹窗：模型调 json2csv_convert 直接拿到 CSV', async ({ page }) => {
  await page.addInitScript(() => {
    let turn = 0
    window.pywebview = {
      api: {
        aiStatus: async () => ({ ok: true, configured: true }),
        aiChat: async () => {
          turn += 1
          if (turn === 1) {
            return {
              ok: true,
              content: '',
              toolCalls: [{
                id: 'call_csv',
                type: 'function',
                function: { name: 'json2csv_convert', arguments: JSON.stringify({ json: '[{"a":1,"b":2}]' }) },
              }],
            }
          }
          return { ok: true, content: '转好了：a,b / 1,2' }
        },
      },
    }
  })

  await page.goto('/')
  await page.getByRole('button', { name: '打开助手' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()

  await dialog.getByPlaceholder('输入问题，Enter 发送，Shift+Enter 换行').fill('把这个 JSON 转成 CSV')
  await dialog.getByRole('button', { name: '发送' }).click()

  await expect(dialog.getByText('json2csv_convert · 已完成')).toBeVisible({ timeout: 10_000 })
  await expect(dialog.getByText('转好了：a,b / 1,2')).toBeVisible()
  // 全程没有弹任何收集/执行框
  await expect(page.getByTestId('collect-confirm')).toBeHidden()
  await expect(page.getByTestId('exec-run')).toBeHidden()
})

test('模型调了未注册的工具时只标失败，对话不中断', async ({ page }) => {
  await page.addInitScript(() => {
    let turn = 0
    window.pywebview = {
      api: {
        aiStatus: async () => ({ ok: true, configured: true }),
        aiChat: async ({ messages }) => {
          turn += 1
          // 第一轮臆造一个不存在的工具，第二轮起按普通对话回复。
          if (turn === 1) {
            return {
              ok: true,
              content: '',
              toolCalls: [{
                id: 'call_x',
                type: 'function',
                function: { name: 'sqlfill_magic', arguments: '{}' },
              }],
            }
          }
          return { ok: true, content: `第二轮回复：${messages.at(-1).content.slice(0, 40)}` }
        },
      },
    }
  })

  await page.goto('/')
  await page.getByRole('button', { name: '打开助手' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()

  await dialog.getByPlaceholder('输入问题，Enter 发送，Shift+Enter 换行').fill('用不存在的工具试试')
  await dialog.getByRole('button', { name: '发送' }).click()

  // 未注册工具按失败展示，工具名如实显示
  await expect(dialog.getByText('sqlfill_magic · 失败')).toBeVisible({ timeout: 10_000 })

  // 模型拿到 UNKNOWN_TOOL 后仍能收尾，界面回到可继续输入的状态
  await expect(dialog.getByText(/第二轮回复：/u)).toBeVisible({ timeout: 10_000 })
  const input = dialog.getByPlaceholder('输入问题，Enter 发送，Shift+Enter 换行')
  await expect(input).toBeEnabled()
  await input.fill('再问一句')
  await dialog.getByRole('button', { name: '发送' }).click()
  await expect(dialog.getByText(/第二轮回复：再问一句/u)).toBeVisible({ timeout: 10_000 })
})

test('手填的 MySQL 连接能存到本机，存完下拉框直接能选', async ({ page }) => {
  await page.addInitScript(() => {
    let turn = 0
    window.__saved = []
    const stored = []
    window.pywebview = {
      api: {
        aiStatus: async () => ({ ok: true, configured: true }),
        mysqlProfiles: async () => ({ ok: true, profiles: stored.slice() }),
        mysqlProfileSave: async (payload) => {
          window.__saved.push({ ...payload })
          stored.length = 0
          stored.push({ id: 'p9', name: 'root@10.0.0.9:3306/demo', host: payload.host, port: 3306, user: payload.user, database: payload.database, hasPassword: true })
          return { ok: true, id: 'p9', updatedAt: 1 }
        },
        mysqlProfileDelete: async () => ({ ok: true }),
        mysqlExec: async () => ({ ok: false, needConfirm: true, kind: 'write', keyword: 'delete', errorCode: 'NEED_CONFIRM' }),
        aiChat: async () => {
          turn += 1
          if (turn === 1) {
            return {
              ok: true,
              content: '',
              toolCalls: [{
                id: 'call_exec',
                type: 'function',
                function: {
                  name: 'sqlfill_exec',
                  arguments: JSON.stringify({ sql: 'DELETE FROM sys_user WHERE id = 1', purpose: '删掉这个测试用户' }),
                },
              }],
            }
          }
          return { ok: true, content: '等你确认。' }
        },
      },
    }
  })

  await page.goto('/')
  await page.getByRole('button', { name: '打开助手' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()

  await dialog.getByPlaceholder('输入问题，Enter 发送，Shift+Enter 换行').fill('删掉这个用户')
  await dialog.getByRole('button', { name: '发送' }).click()

  // 一条连接都没存过：先让人填，存按钮等主机填了才可用
  await expect(page.getByTestId('exec-bar')).toBeVisible({ timeout: 10_000 })
  await expect(page.getByTestId('exec-no-profile')).toBeVisible()
  const save = page.getByTestId('exec-save')
  await expect(save).toBeDisabled()

  await page.locator('input[aria-label="执行主机"]').fill('10.0.0.9')
  await page.locator('input[aria-label="执行用户"]').fill('root')
  await page.locator('input[aria-label="执行密码"]').fill('Boom@Dev2026')
  await page.locator('input[aria-label="执行数据库"]').fill('demo')
  await expect(save).toBeEnabled()
  await save.click()

  await expect(page.getByTestId('exec-save-note')).toContainText('已加密存到本机')
  await expect(page.getByTestId('exec-profile-select')).toHaveValue('p9')
  await expect(page.getByTestId('exec-save')).toBeHidden()
  await expect(page.getByTestId('exec-delete')).toBeVisible()

  const saved = await page.evaluate(() => window.__saved)
  expect(saved).toHaveLength(1)
  expect(saved[0].host).toBe('10.0.0.9')
  expect(saved[0].password).toBe('Boom@Dev2026')
  expect(saved[0].database).toBe('demo')
})
