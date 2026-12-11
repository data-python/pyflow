import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import ExecBar from '../../src/components/ExecBar.vue'

const wrappers = []
const settle = async (rounds = 5) => {
  for (let i = 0; i < rounds; i += 1) await flushPromises()
}
const open = async (props = {}, api = null) => {
  if (api) window.pywebview = { api }
  const wrapper = mount(ExecBar, {
    attachTo: document.body,
    props: { visible: true, sql: 'SELECT id FROM sys_user', purpose: '', ...props },
  })
  wrappers.push(wrapper)
  await settle()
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

const needConfirm = { ok: false, needConfirm: true, kind: 'write', keyword: 'delete', errorCode: 'NEED_CONFIRM' }

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount())
  delete window.pywebview
  vi.restoreAllMocks()
})

describe('ExecBar 只在需要二次确认时出现', () => {
  it('没有桌面端执行接口时只给提示，不给执行按钮', async () => {
    await open({}, {})
    expect(node('exec-no-desktop')).toBeTruthy()
    expect(button('exec-run')).toBeFalsy()
  })

  it('查询语句直接跑完，气泡下面不放任何条', async () => {
    const exec = vi.fn(readOk)
    const wrapper = await open({}, profilesApi(exec))

    expect(exec).toHaveBeenCalledTimes(1)
    expect(exec.mock.calls[0][0].confirmWrite).toBe(false)
    expect(exec.mock.calls[0][0].profileId).toBe('p1')

    // 没有条，结果直接交回能力回路
    expect(node('exec-bar')).toBeFalsy()
    const settled = wrapper.emitted('settle')
    expect(settled).toHaveLength(1)
    expect(settled[0][0].result.rowCount).toBe(2)
    expect(settled[0][0].connection).toEqual({ host: 'db.local', database: 'demo' })
  })

  it('写语句后端回 needConfirm 才把条摆出来，点「确认执行」才提交', async () => {
    const exec = vi.fn(async (payload) => (payload.confirmWrite
      ? { ok: true, kind: 'write', keyword: 'delete', applied: true, columns: [], rows: [], rowCount: 0, affectedRows: 4, elapsedMs: 5 }
      : needConfirm))
    const wrapper = await open({ sql: 'DELETE FROM sys_user WHERE id = 1' }, profilesApi(exec))

    // 探测一次（不落库），条这才出现
    expect(exec).toHaveBeenCalledTimes(1)
    expect(node('exec-bar')).toBeTruthy()
    expect(node('exec-confirm-bar').textContent).toContain('DELETE')
    expect(node('exec-confirm-bar').textContent).toContain('无法回滚')
    expect(wrapper.emitted('settle')).toBeFalsy()

    button('exec-run').click()
    await settle()

    expect(exec).toHaveBeenCalledTimes(2)
    expect(exec.mock.calls[1][0].confirmWrite).toBe(true)
    expect(wrapper.emitted('settle')[0][0].result.affectedRows).toBe(4)
  })

  it('前端看着像读、后端判成写时，也按后端决定停下来问', async () => {
    const exec = vi.fn(async (payload) => (payload.confirmWrite
      ? { ok: true, kind: 'write', keyword: 'insert', applied: true, columns: [], rows: [], rowCount: 0, affectedRows: 3, elapsedMs: 6 }
      : { ok: false, needConfirm: true, keyword: 'insert' }))
    const wrapper = await open({ sql: 'WITH t AS (SELECT 1) INSERT INTO a SELECT * FROM t' }, profilesApi(exec))

    expect(node('exec-confirm-bar').textContent).toContain('INSERT')
    button('exec-run').click()
    await settle()
    expect(exec.mock.calls[1][0].confirmWrite).toBe(true)
    expect(wrapper.emitted('settle')[0][0].result.affectedRows).toBe(3)
  })

  it('SELECT … INTO OUTFILE 不在后端判读范围内，先问一句再执行', async () => {
    const exec = vi.fn(readOk)
    await open({ sql: "SELECT id FROM t INTO OUTFILE '/tmp/a.txt'" }, profilesApi(exec))

    expect(exec).not.toHaveBeenCalled()
    expect(node('exec-confirm-bar').textContent.toLowerCase()).toContain('outfile')

    button('exec-run').click()
    await settle()
    expect(exec).toHaveBeenCalledTimes(1)
    expect(exec.mock.calls[0][0].confirmWrite).toBe(true)
  })

  it('探测失败时把错误留在条上，允许重试', async () => {
    const exec = vi.fn()
      .mockResolvedValueOnce({ ok: false, error: '认证失败：用户名或密码不对（1045）', errorCode: 'MYSQL' })
      .mockResolvedValueOnce(readOk())
    const wrapper = await open({}, profilesApi(exec))

    expect(node('exec-error').textContent).toContain('认证失败')
    expect(wrapper.emitted('settle')).toBeFalsy()

    button('exec-run').click()
    await settle()
    expect(exec).toHaveBeenCalledTimes(2)
    expect(wrapper.emitted('settle')[0][0].result.ok).toBe(true)
  })

  it('没有保存的连接时先让人填，填完点一下才探测', async () => {
    const exec = vi.fn(readOk)
    const wrapper = await open({}, {
      mysqlProfiles: vi.fn(async () => ({ ok: true, profiles: [] })),
      mysqlExec: exec,
    })

    expect(node('exec-no-profile')).toBeTruthy()
    expect(exec).not.toHaveBeenCalled()
    expect(button('exec-run').disabled).toBe(true)

    await wrapper.get('input[aria-label="执行主机"]').setValue('10.0.0.9')
    expect(button('exec-run').disabled).toBe(false)

    button('exec-run').click()
    await settle()
    expect(exec).toHaveBeenCalledTimes(1)
    expect(exec.mock.calls[0][0].host).toBe('10.0.0.9')
    expect(exec.mock.calls[0][0].profileId).toBe('')
    expect(wrapper.emitted('settle')[0][0].result.ok).toBe(true)
  })

  it('需要确认时点取消，按取消结算', async () => {
    const exec = vi.fn(async () => needConfirm)
    const wrapper = await open({ sql: 'DELETE FROM t' }, profilesApi(exec))

    expect(node('exec-bar')).toBeTruthy()
    button('exec-cancel').click()
    await settle()
    expect(wrapper.emitted('settle')[0][0]).toBeNull()
  })

  it('purpose 会展示在确认条上，方便判断这次执行在做什么', async () => {
    const exec = vi.fn(async () => needConfirm)
    await open({ sql: 'DELETE FROM t', purpose: '清一下测试用户' }, profilesApi(exec))
    expect(node('exec-purpose').textContent).toContain('清一下测试用户')
  })

  it('换连接会把探测重来一遍，写语句仍然不落库', async () => {
    const exec = vi.fn(async (payload) => (payload.profileId === 'p2'
      ? { ok: false, needConfirm: true, keyword: 'update' }
      : needConfirm))
    const api = {
      mysqlProfiles: vi.fn(async () => ({
        ok: true,
        profiles: [
          { id: 'p1', name: '本地库', host: 'db.local', port: 3306, user: 'root', database: 'demo', hasPassword: true },
          { id: 'p2', name: '测试库', host: 'db2.local', port: 3306, user: 'root', database: 'demo2', hasPassword: true },
        ],
      })),
      mysqlExec: exec,
    }
    const wrapper = await open({ sql: 'UPDATE t SET a = 1' }, api)
    expect(node('exec-confirm-bar').textContent).toContain('DELETE')

    await wrapper.get('[data-testid="exec-profile-select"]').setValue('p2')
    await settle()

    expect(exec).toHaveBeenCalledTimes(2)
    expect(exec.mock.calls[1][0].profileId).toBe('p2')
    expect(exec.mock.calls[1][0].confirmWrite).toBe(false)
    expect(node('exec-confirm-bar').textContent).toContain('UPDATE')
  })
})

// 顺手校验：settle 回传的结构能直接被 sqlfillActions 的摘要函数吃下
describe('ExecBar 与 handler 的契约', () => {
  it('回传结构是 {result, connection}，并带后端字段', async () => {
    const wrapper = await open({}, profilesApi(vi.fn(readOk)))
    const [outcome] = wrapper.emitted('settle')[0]
    expect(Object.keys(outcome).sort()).toEqual(['connection', 'result'])
    expect(outcome.result.columns).toEqual([{ name: 'id' }])
    expect(outcome.result.rowCount).toBe(2)
  })
})
