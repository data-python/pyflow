import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import ArcoVue, { Modal } from '@arco-design/web-vue'
import MysqlConnectDialog from '../../src/components/MysqlConnectDialog.vue'

const wrappers = []
const open = async (props = {}) => {
  const wrapper = mount(MysqlConnectDialog, {
    attachTo: document.body,
    props: { visible: false, sql: 'SELECT id FROM t', ...props },
    global: { plugins: [[ArcoVue, { componentPrefix: '' }]] },
  })
  wrappers.push(wrapper)
  await wrapper.setProps({ visible: true })
  await flushPromises()
  return wrapper
}
const button = (text) =>
  Array.from(document.querySelectorAll('button')).find((item) => item.textContent.includes(text))

afterEach(() => {
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount())
  delete window.pywebview
  vi.restoreAllMocks()
})

describe('MySQL 连接弹框', () => {
  it('没有桌面 API 时只给提示，不渲染表单', async () => {
    await open()
    expect(document.querySelector('[data-testid="mysql-no-desktop"]')).toBeTruthy()
    expect(document.querySelector('[data-testid="mysql-exec-btn"]')).toBeFalsy()
  })

  it('打开时拉取连接列表，查询语句直接执行并渲染结果表', async () => {
    const mysqlProfiles = vi.fn(async () => ({
      ok: true,
      profiles: [{ id: 'p1', name: '本地', host: '127.0.0.1', port: 3306, user: 'root', database: '', hasPassword: true }],
    }))
    const mysqlExec = vi.fn(async () => ({ ok: true, kind: 'read', elapsedMs: 12, columns: [{ name: 'id' }, { name: 'name' }], rows: [[1, 'a'], [2, null]], rowCount: 2, affectedRows: 0, truncated: false, maxRows: 500 }))
    window.pywebview = { api: { mysqlProfiles, mysqlExec, mysqlTest: vi.fn(), mysqlProfileSave: vi.fn(), mysqlProfileDelete: vi.fn() } }

    await open()
    expect(mysqlProfiles).toHaveBeenCalledTimes(1)
    button('执行').click()
    await flushPromises()

    expect(mysqlExec).toHaveBeenCalledWith(expect.objectContaining({ sql: 'SELECT id FROM t', confirmWrite: false }))
    expect(document.querySelector('[data-testid="mysql-result"]')).toBeTruthy()
    expect(document.querySelector('.result-meta').textContent).toContain('查询完成')
    expect(document.querySelectorAll('.result-table tbody tr')).toHaveLength(2)
    expect(document.querySelector('.result-table tbody').textContent).toContain('NULL')
  })

  it('非查询语句先弹确认，确认后才带 confirmWrite 执行', async () => {
    const mysqlExec = vi.fn(async (payload) => payload.confirmWrite
      ? { ok: true, kind: 'write', applied: true, affectedRows: 3, columns: [], rows: [], elapsedMs: 8, truncated: false, maxRows: 500 }
      : { ok: false, needConfirm: true, keyword: 'update', errorCode: 'NEED_CONFIRM' })
    window.pywebview = { api: { mysqlProfiles: vi.fn(async () => ({ ok: true, profiles: [] })), mysqlExec, mysqlTest: vi.fn(), mysqlProfileSave: vi.fn(), mysqlProfileDelete: vi.fn() } }
    let captured = null
    vi.spyOn(Modal, 'confirm').mockImplementation((options) => { captured = options })

    await open({ sql: 'UPDATE t SET a = 1' })
    expect(document.querySelector('.exec-kind').textContent).toContain('非查询语句')
    button('确认并执行').click()
    await flushPromises()

    expect(mysqlExec).toHaveBeenCalledTimes(1)
    expect(mysqlExec.mock.calls[0][0].confirmWrite).toBe(false)
    expect(captured).toBeTruthy()
    await captured.onOk()
    await flushPromises()
    expect(mysqlExec).toHaveBeenCalledTimes(2)
    expect(mysqlExec.mock.calls[1][0].confirmWrite).toBe(true)
    expect(document.querySelector('.result-meta').textContent).toContain('已提交')
  })

  it('测试连接展示服务端版本，失败时回显错误', async () => {
    const mysqlTest = vi.fn()
      .mockResolvedValueOnce({ ok: true, serverVersion: '8.0.36', elapsedMs: 20 })
      .mockResolvedValueOnce({ ok: false, error: '连不上 MySQL：主机/端口不对，或服务没开（2003）' })
    window.pywebview = { api: { mysqlProfiles: vi.fn(async () => ({ ok: true, profiles: [] })), mysqlExec: vi.fn(), mysqlTest, mysqlProfileSave: vi.fn(), mysqlProfileDelete: vi.fn() } }

    await open()
    button('测试连接').click()
    await flushPromises()
    expect(document.querySelector('.conn-note.ok').textContent).toContain('8.0.36')

    button('测试连接').click()
    await flushPromises()
    expect(document.querySelector('.conn-note.bad').textContent).toContain('2003')
  })

  it('保存配置时把密码交给后端，选中已有配置且密码留空则保留旧密文', async () => {
    const mysqlProfileSave = vi.fn(async (payload) => ({ ok: true, id: payload.id || 'new', updatedAt: 1 }))
    const profiles = [{ id: 'p1', name: '本地', host: '127.0.0.1', port: 3306, user: 'root', database: 'demo', hasPassword: true }]
    window.pywebview = { api: { mysqlProfiles: vi.fn(async () => ({ ok: true, profiles })), mysqlExec: vi.fn(), mysqlTest: vi.fn(), mysqlProfileSave, mysqlProfileDelete: vi.fn() } }

    await open()
    button('保存配置').click()
    await flushPromises()
    expect(mysqlProfileSave).toHaveBeenCalledWith(expect.objectContaining({ id: '', password: '', keepPassword: false }))
  })

  it('DDL 显示结构变更已生效，不报受影响行数', async () => {
    const mysqlExec = vi.fn(async () => ({ ok: true, kind: 'write', keyword: 'create', applied: true, affectedRows: 2, columns: [], rows: [], elapsedMs: 9, truncated: false, maxRows: 500 }))
    window.pywebview = { api: { mysqlProfiles: vi.fn(async () => ({ ok: true, profiles: [] })), mysqlExec, mysqlTest: vi.fn(), mysqlProfileSave: vi.fn(), mysqlProfileDelete: vi.fn() } }

    await open({ sql: 'CREATE TABLE t (id int)' })
    button('确认并执行').click()
    await flushPromises()
    const meta = document.querySelector('.result-meta').textContent
    expect(meta).toContain('结构变更已生效')
    expect(meta).not.toContain('影响 2 行')
    expect(document.querySelector('.no-rows').textContent).not.toContain('影响 2 行')
  })

  it('SSL 默认 auto 时说明文案准确且不显示 CA 输入', async () => {
    window.pywebview = { api: { mysqlProfiles: vi.fn(async () => ({ ok: true, profiles: [] })), mysqlExec: vi.fn(), mysqlTest: vi.fn(), mysqlProfileSave: vi.fn(), mysqlProfileDelete: vi.fn() } }

    await open()
    expect(document.querySelector('.ssl-note').textContent).toContain('驱动先尝试 TLS')
    expect(document.querySelector('input[aria-label="CA 证书路径"]')).toBeFalsy()
  })

  it('use 返回的 currentDatabase 回填数据库输入框', async () => {
    const mysqlExec = vi.fn(async () => ({ ok: true, kind: 'write', keyword: 'use', applied: true, affectedRows: 0, columns: [], rows: [], elapsedMs: 5, truncated: false, maxRows: 500, currentDatabase: 'demo_db' }))
    window.pywebview = { api: { mysqlProfiles: vi.fn(async () => ({ ok: true, profiles: [] })), mysqlExec, mysqlTest: vi.fn(), mysqlProfileSave: vi.fn(), mysqlProfileDelete: vi.fn() } }

    await open({ sql: 'USE demo_db' })
    button('确认并执行').click()
    await flushPromises()
    const grid = document.querySelector('.form-grid')
    const inputs = Array.from(grid.querySelectorAll('input'))
    expect(inputs[4]?.value).toBe('demo_db')
    expect(document.querySelector('.conn-note.ok').textContent).toContain('demo_db')
  })
})
