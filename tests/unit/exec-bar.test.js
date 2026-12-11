import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import ExecBar from '../../src/components/ExecBar.vue'

const wrappers = []
const open = async (props = {}, api = null) => {
  if (api) window.pywebview = { api }
  const wrapper = mount(ExecBar, {
    attachTo: document.body,
    props: { visible: false, sql: 'SELECT id FROM sys_user', purpose: '', ...props },
  })
  wrappers.push(wrapper)
  await wrapper.setProps({ visible: true })
  await flushPromises()
  return wrapper
}

const node = (testId) => document.querySelector(`[data-testid="${testId}"]`)
const button = (testId) => node(testId)

const profilesApi = (execFn) => ({
  mysqlProfiles: vi.fn(async () => ({
    ok: true,
    profiles: [{ id: 'p1', name: '本地库', host: 'db.local', port: 3306, user: 'root', database: 'demo', hasPassword: true }],
  })),
  mysqlExec: execFn,
})

const readOk = async () => ({
  ok: true, kind: 'read', keyword: 'select', applied: false,
  columns: [{ name: 'id' }], rows: [[1], [2]], rowCount: 2, affectedRows: 0,
  truncated: false, maxRows: 500, elapsedMs: 9,
})

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount())
  delete window.pywebview
  vi.restoreAllMocks()
})

describe('ExecBar 气泡下的执行确认条', () => {
  it('没有桌面端执行接口时只给提示，不给执行按钮', async () => {
    await open({}, {})
    expect(node('exec-no-desktop')).toBeTruthy()
    expect(button('exec-run')).toBeFalsy()
  })

  it('查询语句点一次「确认执行」就执行（confirmWrite=false），成功后直接把结果交回能力回路', async () => {
    const exec = vi.fn(readOk)
    const wrapper = await open({}, profilesApi(exec))

    expect(node('exec-kind').textContent).toContain('查询语句')
    expect(button('exec-run').textContent).toContain('确认执行')

    button('exec-run').click()
    await flushPromises()

    const calls = exec.mock.calls
    expect(calls).toHaveLength(1)
    expect(calls[0][0].confirmWrite).toBe(false)
    expect(calls[0][0].sql).toBe('SELECT id FROM sys_user')
    expect(calls[0][0].profileId).toBe('p1')

    const settled = wrapper.emitted('settle')
    expect(settled).toHaveLength(1)
    expect(settled[0][0].result.rowCount).toBe(2)
    expect(settled[0][0].connection).toEqual({ host: 'db.local', database: 'demo' })
  })

  it('写语句点一次「确认执行」就带 confirmWrite=true 提交，不再弹框也不要求点第二次', async () => {
    const exec = vi.fn(async (payload) => (payload.confirmWrite
      ? { ok: true, kind: 'write', keyword: 'delete', applied: true, columns: [], rows: [], rowCount: 0, affectedRows: 4, elapsedMs: 5 }
      : { ok: false, needConfirm: true, kind: 'write', keyword: 'delete', errorCode: 'NEED_CONFIRM' }))
    const wrapper = await open({ sql: 'DELETE FROM sys_user WHERE id = 1' }, profilesApi(exec))

    expect(node('exec-kind').textContent).toContain('需确认')
    expect(node('exec-write-warn').textContent).toContain('无法回滚')

    button('exec-run').click()
    await flushPromises()

    expect(exec).toHaveBeenCalledTimes(1)
    expect(exec.mock.calls[0][0].confirmWrite).toBe(true)
    expect(wrapper.emitted('settle')[0][0].result.affectedRows).toBe(4)
  })

  it('前端猜成读而后端判定为写时，原地再停一次；点了才提交，绝不自动重发', async () => {
    const exec = vi.fn(async (payload) => (payload.confirmWrite
      ? { ok: true, kind: 'write', keyword: 'insert', applied: true, columns: [], rows: [], rowCount: 0, affectedRows: 3, elapsedMs: 6 }
      : { ok: false, needConfirm: true, kind: 'write', keyword: 'insert', errorCode: 'NEED_CONFIRM' }))
    const wrapper = await open({ sql: 'WITH t AS (SELECT 1) INSERT INTO a SELECT * FROM t' }, profilesApi(exec))

    button('exec-run').click()
    await flushPromises()

    expect(exec).toHaveBeenCalledTimes(1)
    expect(node('exec-confirm-bar')).toBeTruthy()
    expect(node('exec-confirm-bar').textContent).toContain('INSERT')
    expect(wrapper.emitted('settle')).toBeFalsy()

    button('exec-run').click()
    await flushPromises()

    expect(exec).toHaveBeenCalledTimes(2)
    expect(exec.mock.calls[1][0].confirmWrite).toBe(true)
    expect(node('exec-confirm-bar')).toBeFalsy()
    expect(wrapper.emitted('settle')[0][0].result.affectedRows).toBe(3)
  })

  it('执行失败时把错误留在条上、允许重试', async () => {
    const exec = vi.fn()
      .mockResolvedValueOnce({ ok: false, error: '认证失败：用户名或密码不对（1045）', errorCode: 'MYSQL' })
      .mockResolvedValueOnce(readOk())
    const wrapper = await open({}, profilesApi(exec))

    button('exec-run').click()
    await flushPromises()

    expect(node('exec-error').textContent).toContain('认证失败')
    expect(wrapper.emitted('settle')).toBeFalsy()

    button('exec-run').click()
    await flushPromises()
    expect(exec).toHaveBeenCalledTimes(2)
    expect(wrapper.emitted('settle')[0][0].result.ok).toBe(true)
  })

  it('没执行就点取消时按取消结算', async () => {
    const exec = vi.fn(readOk)
    const wrapper = await open({}, profilesApi(exec))
    button('exec-cancel').click()
    await flushPromises()
    expect(exec).not.toHaveBeenCalled()
    expect(wrapper.emitted('settle')[0][0]).toBeNull()
  })

  it('选已保存的连接后带 profileId 与库名，密码留空沿用已保存密码', async () => {
    const exec = vi.fn(readOk)
    await open({}, profilesApi(exec))

    expect(node('exec-profile-select')).toBeTruthy()
    expect(node('exec-no-profile')).toBeFalsy()
    expect(document.body.textContent).toContain('密码沿用已保存的')

    button('exec-run').click()
    await flushPromises()
    const payload = exec.mock.calls[0][0]
    expect(payload.profileId).toBe('p1')
    expect(payload.host).toBe('db.local')
    expect(payload.database).toBe('demo')
    expect(payload.password).toBe('')
  })

  it('没有保存的连接时露出手填字段，填了主机就能执行', async () => {
    const exec = vi.fn(readOk)
    const wrapper = await open({}, profilesApi(exec))
    window.pywebview.api.mysqlProfiles.mockResolvedValue({ ok: true, profiles: [] })
    await node('exec-refresh').click()
    await flushPromises()

    expect(node('exec-no-profile')).toBeTruthy()
    expect(button('exec-run').disabled).toBe(true)

    await wrapper.get('input[aria-label="执行主机"]').setValue('10.0.0.9')
    expect(button('exec-run').disabled).toBe(false)

    button('exec-run').click()
    await flushPromises()
    expect(exec.mock.calls[0][0].host).toBe('10.0.0.9')
    expect(exec.mock.calls[0][0].profileId).toBe('')
  })

  it('purpose 会展示给用户，方便判断这次执行在做什么', async () => {
    await open({ purpose: '查一下这个租户下的用户' }, profilesApi(vi.fn(readOk)))
    expect(node('exec-purpose').textContent).toContain('查一下这个租户下的用户')
  })

  it('SQL 为空时执行按钮禁用', async () => {
    await open({ sql: '' }, profilesApi(vi.fn(readOk)))
    expect(node('exec-sql-preview').textContent).toContain('没有可执行')
    expect(button('exec-run').disabled).toBe(true)
  })
})

// 顺手校验：settle 回传的结构能直接被 sqlfillActions 的摘要函数吃下
describe('ExecBar 与 handler 的契约', () => {
  it('回传结构是 {result, connection}，并带后端字段', async () => {
    const wrapper = await open({}, profilesApi(vi.fn(readOk)))
    button('exec-run').click()
    await flushPromises()

    const [outcome] = wrapper.emitted('settle')[0]
    expect(Object.keys(outcome).sort()).toEqual(['connection', 'result'])
    expect(outcome.result.columns).toEqual([{ name: 'id' }])
    expect(outcome.result.rowCount).toBe(2)
  })
})
