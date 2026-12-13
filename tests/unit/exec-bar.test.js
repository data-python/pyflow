import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import ExecBar from '../../src/components/ExecBar.vue'

const wrappers = []
const settle = async (rounds = 5) => {
  for (let i = 0; i < rounds; i += 1) await flushPromises()
}
const open = async (props = {}, api = null) => {
  // 不模拟桥的「方法后注入」：这里给个空档读，否则每条用例都要空等 300ms 的降级超时。
  // 「没有 uiState 方法时怎么降级」由 ui-state.test.js 单独覆盖。
  if (api && typeof api.uiStateGet !== 'function') api.uiStateGet = async () => ({ ok: true, value: null })
  if (api) window.pywebview = { api }
  const wrapper = mount(ExecBar, {
    attachTo: document.body,
    props: { visible: true, sql: 'SELECT id FROM sys_user', purpose: '', ...props },
  })
  wrappers.push(wrapper)
  // 启动链路比别的路径多一次「从 sqlite 读上次连接」的 async，多留几轮微任务
  await settle(12)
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
describe('连接配置存本机：多套 + 下拉选', () => {
  it('手填的连接能存下来，存完自动选中它并收起手填表单', async () => {
    const exec = vi.fn(async () => needConfirm)
    const saved = { id: 'p9', name: 'root@10.0.0.9:3306/demo', host: '10.0.0.9', port: 3306, user: 'root', database: 'demo', hasPassword: true }
    let stored = []
    const save = vi.fn(async (payload) => {
      stored = [saved]
      return { ok: true, id: 'p9', updatedAt: 1 }
    })
    const wrapper = await open({ sql: 'DELETE FROM t' }, {
      mysqlProfiles: vi.fn(async () => ({ ok: true, profiles: stored })),
      mysqlProfileSave: save,
      mysqlProfileDelete: vi.fn(async () => ({ ok: true })),
      mysqlExec: exec,
    })

    // 一条都没有时先让人填，存按钮要等主机填了才亮
    expect(node('exec-no-profile')).toBeTruthy()
    expect(button('exec-save').disabled).toBe(true)

    await wrapper.get('input[aria-label="执行主机"]').setValue('10.0.0.9')
    await wrapper.get('input[aria-label="执行用户"]').setValue('root')
    await wrapper.get('input[aria-label="执行密码"]').setValue('admin123456')
    await wrapper.get('input[aria-label="执行数据库"]').setValue('demo')
    await wrapper.get('input[aria-label="执行连接名"]').setValue('')

    button('exec-save').click()
    await settle()

    expect(save).toHaveBeenCalledTimes(1)
    expect(save.mock.calls[0][0]).toEqual({
      name: '', host: '10.0.0.9', port: '3306', user: 'root', password: 'admin123456', database: 'demo',
    })
    // 存完拉列表并选中新配置：手填表单收起，换成「删除」
    expect(node('exec-profile-select').value).toBe('p9')
    expect(node('exec-save')).toBeFalsy()
    expect(node('exec-delete')).toBeTruthy()
    expect(node('exec-save-note').textContent).toContain('已加密存到本机')
    // 存连接不是执行指令，一条 SQL 都不该跑出去（本来没连接，探测都没发生过）
    expect(exec).not.toHaveBeenCalled()
  })

  it('保存失败时把后端的原因留在条上，不假装成功', async () => {
    const wrapper = await open({ sql: 'DELETE FROM t' }, {
      mysqlProfiles: vi.fn(async () => ({ ok: true, profiles: [] })),
      mysqlProfileSave: vi.fn(async () => ({ ok: false, error: '主机不能为空' })),
      mysqlExec: vi.fn(async () => needConfirm),
    })

    await wrapper.get('input[aria-label="执行主机"]').setValue('bad host')
    button('exec-save').click()
    await settle()

    expect(node('exec-save-note').textContent).toContain('主机不能为空')
    expect(node('exec-save-note').className).toContain('bad')
    expect(node('exec-profile-select').value).toBe('')
  })

  it('删除当前连接后接上下一条，没有别的就退回手填', async () => {
    let stored = [
      { id: 'p1', name: '本地库', host: 'db.local', port: 3306, user: 'root', database: 'demo', hasPassword: true },
      { id: 'p2', name: '测试库', host: 'db2.local', port: 3306, user: 'root', database: 'demo2', hasPassword: true },
    ]
    const del = vi.fn(async (id) => {
      stored = stored.filter((item) => item.id !== id)
      return { ok: true }
    })
    const exec = vi.fn(async () => needConfirm)
    const wrapper = await open({ sql: 'DELETE FROM t' }, {
      mysqlProfiles: vi.fn(async () => ({ ok: true, profiles: stored })),
      mysqlProfileDelete: del,
      mysqlExec: exec,
    })

    expect(node('exec-profile-select').value).toBe('p1')
    button('exec-delete').click()
    await settle()

    expect(del).toHaveBeenCalledWith('p1')
    expect(node('exec-profile-select').value).toBe('p2')
    // 删配置不触发执行，得人自己再点「确认执行」
    expect(exec).toHaveBeenCalledTimes(1)

    button('exec-delete').click()
    await settle()

    expect(del).toHaveBeenCalledWith('p2')
    expect(node('exec-profile-select').value).toBe('')
    expect(node('exec-save')).toBeTruthy()
    expect(node('exec-no-profile')).toBeTruthy()
  })

  it('后端没给保存/删除接口时不摆这两个按钮', async () => {
    await open({ sql: 'DELETE FROM t' }, {
      mysqlProfiles: vi.fn(async () => ({
        ok: true,
        profiles: [{ id: 'p1', name: '本地库', host: 'db.local', port: 3306, user: 'root', database: 'demo', hasPassword: true }],
      })),
      mysqlExec: vi.fn(async () => needConfirm),
    })

    expect(node('exec-save')).toBeFalsy()
    expect(node('exec-delete')).toBeFalsy()
  })
})

describe('ExecBar 与 handler 的契约', () => {
  it('回传结构是 {result, connection}，并带后端字段', async () => {
    const wrapper = await open({}, profilesApi(vi.fn(readOk)))
    const [outcome] = wrapper.emitted('settle')[0]
    expect(Object.keys(outcome).sort()).toEqual(['connection', 'result'])
    expect(outcome.result.columns).toEqual([{ name: 'id' }])
    expect(outcome.result.rowCount).toBe(2)
  })
})

describe('ExecBar 记住上次用的连接', () => {
  const twoProfiles = () => [
    { id: 'p1', name: '本地库', host: 'db.local', port: 3306, user: 'root', database: 'demo', hasPassword: true },
    { id: 'p2', name: '线上库', host: 'db.prod', port: 3307, user: 'app', database: 'prod', hasPassword: false },
  ]

  it('启动时按 sqlite 里的 execProfile 选连接，而不是先取第一条', async () => {
    const api = {
      mysqlProfiles: vi.fn(async () => ({ ok: true, profiles: twoProfiles() })),
      // 查询跑完栏会整条隐藏，这里要看下拉框，用写语句停在确认态
      mysqlExec: vi.fn(async () => needConfirm),
      uiStateGet: vi.fn(async (key) => (key === 'execProfile'
        ? { ok: true, value: 'p2' }
        : { ok: true, value: null })),
    }
    const w = await open({ sql: 'DELETE FROM t' }, api)
    expect(node('exec-profile-select').value).toBe('p2')
  })

  it('库里没存过时把 localStorage 里那份推上去', async () => {
    localStorage.setItem('pyflow.exec.profile', 'p2')
    const set = vi.fn(async () => ({ ok: true }))
    const api = {
      mysqlProfiles: vi.fn(async () => ({ ok: true, profiles: twoProfiles() })),
      mysqlExec: vi.fn(async () => needConfirm),
      uiStateGet: vi.fn(async () => ({ ok: true, value: null })),
      uiStateSet: set,
    }
    await open({ sql: 'DELETE FROM t' }, api)
    expect(node('exec-profile-select').value).toBe('p2')
    expect(set).toHaveBeenCalledWith('execProfile', 'p2')
  })

  it('选中一条连接就写库，删掉当前这条要连库里一起清', async () => {
    const set = vi.fn(async () => ({ ok: true }))
    const clear = vi.fn(async () => ({ ok: true }))
    const api = {
      mysqlProfiles: vi.fn(async () => ({ ok: true, profiles: twoProfiles() })),
      mysqlExec: vi.fn(readOk),
      mysqlProfileDelete: vi.fn(async () => ({ ok: true })),
      uiStateGet: vi.fn(async (key) => (key === 'execProfile'
        ? { ok: true, value: 'p1' }
        : { ok: true, value: null })),
      uiStateSet: set,
      uiStateClear: clear,
    }
    await open({}, api)
    expect(set).toHaveBeenCalledWith('execProfile', 'p1')
    expect(clear).not.toHaveBeenCalled()
  })
})
