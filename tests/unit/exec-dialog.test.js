import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import ArcoVue from '@arco-design/web-vue'
import ExecDialog from '../../src/components/ExecDialog.vue'

const wrappers = []
const open = async (props = {}) => {
  const wrapper = mount(ExecDialog, {
    attachTo: document.body,
    props: { visible: false, sql: 'SELECT id FROM sys_user', purpose: '', ...props },
    global: { plugins: [[ArcoVue, { componentPrefix: '' }]] },
  })
  wrappers.push(wrapper)
  await wrapper.setProps({ visible: true })
  await flushPromises()
  return wrapper
}

const node = (testId) => document.querySelector(`[data-testid="${testId}"]`)
const button = (text) => Array.from(document.querySelectorAll('button')).find((item) => item.textContent.includes(text))

beforeEach(() => {
  window.pywebview = {
    api: {
      mysqlProfiles: vi.fn(async () => ({
        ok: true,
        profiles: [{ id: 'p1', name: '本地库', host: 'db.local', port: 3306, user: 'root', database: 'demo', hasPassword: true }],
      })),
      mysqlExec: vi.fn(async () => ({
        ok: true, kind: 'read', keyword: 'select', applied: false,
        columns: [{ name: 'id' }], rows: [[1], [2]], rowCount: 2, affectedRows: 0,
        truncated: false, maxRows: 500, elapsedMs: 9,
      })),
    },
  }
})

afterEach(() => {
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount())
  delete window.pywebview
  vi.restoreAllMocks()
})

describe('ExecDialog 执行弹框', () => {
  it('没有桌面端执行接口时只给提示，不给执行按钮', async () => {
    window.pywebview = { api: {} }
    await open()
    expect(node('exec-no-desktop')).toBeTruthy()
    expect(node('exec-run')).toBeFalsy()
  })

  it('查询语句点执行只调一次接口（confirmWrite=false），出结果后关闭回传结果', async () => {
    const wrapper = await open()
    expect(node('exec-kind').textContent).toContain('查询语句')

    node('exec-run').click()
    await flushPromises()

    const calls = window.pywebview.api.mysqlExec.mock.calls
    expect(calls).toHaveLength(1)
    expect(calls[0][0].confirmWrite).toBe(false)
    expect(calls[0][0].sql).toBe('SELECT id FROM sys_user')

    expect(node('exec-result')).toBeTruthy()
    expect(node('exec-result').textContent).toContain('查询完成')
    expect(node('exec-result').querySelectorAll('tbody tr')).toHaveLength(2)

    node('exec-cancel').click()
    await flushPromises()

    const settled = wrapper.emitted('settle')
    expect(settled).toBeTruthy()
    const outcome = settled[0][0]
    expect(outcome.result.ok).toBe(true)
    expect(outcome.result.rowCount).toBe(2)
    expect(outcome.connection).toEqual({ host: '', database: '' })
    expect(wrapper.emitted('update:visible')[0][0]).toBe(false)
  })

  it('写语句先拿 needConfirm，再点确认才用 confirmWrite=true 真正执行（二次确认）', async () => {
    const api = window.pywebview.api
    api.mysqlExec.mockImplementation(async (payload) => (payload.confirmWrite
      ? { ok: true, kind: 'write', keyword: 'delete', applied: true, columns: [], rows: [], rowCount: 0, affectedRows: 4, elapsedMs: 5 }
      : { ok: false, needConfirm: true, kind: 'write', keyword: 'delete', errorCode: 'NEED_CONFIRM' }))

    const wrapper = await open({ sql: 'DELETE FROM sys_user WHERE id = 1' })
    expect(node('exec-kind').textContent).toContain('需二次确认')

    node('exec-run').click()
    await flushPromises()

    expect(api.mysqlExec.mock.calls).toHaveLength(1)
    expect(node('exec-confirm-bar')).toBeTruthy()
    expect(node('exec-confirm-bar').textContent).toContain('DELETE')
    expect(node('exec-result')).toBeFalsy()

    node('exec-confirm').click()
    await flushPromises()

    expect(api.mysqlExec.mock.calls).toHaveLength(2)
    expect(api.mysqlExec.mock.calls[1][0].confirmWrite).toBe(true)
    expect(node('exec-confirm-bar')).toBeFalsy()
    expect(node('exec-result').textContent).toContain('已提交')
    expect(node('exec-result').textContent).toContain('影响 4 行')

    node('exec-cancel').click()
    await flushPromises()
    expect(wrapper.emitted('settle')[0][0].result.affectedRows).toBe(4)
  })

  it('二次确认时点“再想想”不会执行，也不会被当成已完成', async () => {
    const api = window.pywebview.api
    api.mysqlExec.mockResolvedValue({ ok: false, needConfirm: true, kind: 'write', keyword: 'update' })

    const wrapper = await open({ sql: 'UPDATE t SET a = 1' })
    node('exec-run').click()
    await flushPromises()
    expect(node('exec-confirm-bar')).toBeTruthy()

    node('exec-confirm-back').click()
    await flushPromises()
    expect(api.mysqlExec.mock.calls).toHaveLength(1)
    expect(node('exec-confirm-bar')).toBeFalsy()

    node('exec-cancel').click()
    await flushPromises()
    // 没执行过就关掉 = declined，回传 null
    expect(wrapper.emitted('settle')[0][0]).toBeNull()
  })

  it('执行失败时显示错误、允许重试，关闭时把失败结果回传', async () => {
    const api = window.pywebview.api
    api.mysqlExec.mockResolvedValue({ ok: false, error: '认证失败：用户名或密码不对（1045）', errorCode: 'MYSQL' })

    const wrapper = await open()
    node('exec-run').click()
    await flushPromises()

    expect(node('exec-result').textContent).toContain('认证失败')
    expect(node('exec-run')).toBeTruthy()

    node('exec-cancel').click()
    await flushPromises()
    const outcome = wrapper.emitted('settle')[0][0]
    expect(outcome.result.ok).toBe(false)
    expect(outcome.result.errorCode).toBe('MYSQL')
  })

  it('选已保存的连接后，payload 带 profileId 与库名，密码留空沿用已保存密码', async () => {
    const wrapper = await open()
    const select = node('exec-profile-select')
    expect(select).toBeTruthy()

    wrapper.vm.selectedId = 'p1' // 真实交互里由 Select 的 v-model 写进来，这里直接给
    wrapper.vm.applyProfile('p1')
    await flushPromises()
    expect(wrapper.vm.form.host).toBe('db.local')
    expect(wrapper.vm.form.database).toBe('demo')
    expect(wrapper.vm.keepPassword).toBe(true)

    node('exec-run').click()
    await flushPromises()
    const payload = window.pywebview.api.mysqlExec.mock.calls[0][0]
    expect(payload.profileId).toBe('p1')
    expect(payload.host).toBe('db.local')
    expect(payload.database).toBe('demo')
    expect(payload.password).toBe('')
  })

  it('purpose 会展示给用户，方便判断这次执行在做什么', async () => {
    await open({ purpose: '查一下这个租户下的用户' })
    expect(node('exec-purpose').textContent).toContain('查一下这个租户下的用户')
  })

  it('SQL 为空时执行按钮禁用', async () => {
    await open({ sql: '' })
    expect(node('exec-sql-preview').textContent).toContain('没有可执行')
    expect(button('执行').disabled).toBe(true)
  })
})

// 顺手校验：settle 回传的结构能直接被 sqlfillActions 的摘要函数吃下
describe('ExecDialog 与 handler 的契约', () => {
  it('回传结构是 {result, connection}，并带后端字段', async () => {
    const wrapper = await open()
    node('exec-run').click()
    await flushPromises()
    node('exec-cancel').click()
    await flushPromises()

    const [outcome] = wrapper.emitted('settle')[0]
    expect(Object.keys(outcome).sort()).toEqual(['connection', 'result'])
    expect(outcome.result.columns).toEqual([{ name: 'id' }])
    expect(outcome.result.rowCount).toBe(2)
  })
})
