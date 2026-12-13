import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, waitFor } from '@testing-library/vue'
import { h } from 'vue'
import ArcoVue from '@arco-design/web-vue'
import SqlFillPanel from '../../src/components/SqlFillPanel.vue'
import { BEETLSQL_SAMPLES, MYBATIS_SAMPLES } from '../../src/pages/sqlSamples.js'

vi.mock('../../src/components/SqlSourceEditor.vue', () => ({ default: {
  props: ['modelValue'], emits: ['update:modelValue'],
  setup: (props, { emit }) => () => h('textarea', {
    'aria-label': '原始 SQL', value: props.modelValue,
    onInput: event => emit('update:modelValue', event.target.value),
  }),
} }))

const buildStore = () => {
  let seq = 0
  const tabs = new Map()
  const active = {}
  const order = []
  const api = {
    sqlfillTabs: vi.fn(async (mode) => ({
      ok: true,
      tabs: order.filter(id => tabs.get(id).mode === mode).map(id => ({ id, title: tabs.get(id).title, updatedAt: 1 })),
      activeId: active[mode] || order.find(id => tabs.get(id).mode === mode) || '',
    })),
    sqlfillTabGet: vi.fn(async (mode, id) => {
      const tab = tabs.get(id)
      return tab && tab.mode === mode ? { ok: true, tab: { id, title: tab.title, payload: tab.payload } } : { ok: false, error: '页签不存在' }
    }),
    sqlfillTabCreate: vi.fn(async (mode, title, payload) => {
      const id = `tab-${++seq}`
      tabs.set(id, { mode, title: title || '未命名', payload })
      order.push(id)
      active[mode] = id
      return { ok: true, tab: { id, title: title || '未命名', payload } }
    }),
    sqlfillTabSave: vi.fn(async (mode, id, payload) => {
      const tab = tabs.get(id)
      if (!tab) return { ok: false, error: '页签不存在' }
      tab.payload = payload
      return { ok: true }
    }),
    sqlfillTabRename: vi.fn(async (mode, id, title) => {
      const tab = tabs.get(id)
      if (!tab) return { ok: false, error: '页签不存在' }
      tab.title = title
      return { ok: true }
    }),
    sqlfillTabDelete: vi.fn(async (mode, id) => {
      const index = order.indexOf(id)
      order.splice(index, 1)
      tabs.delete(id)
      const left = order.filter(item => tabs.get(item).mode === mode)
      const nextActiveId = left[Math.max(0, index - 1)] || left[0] || ''
      active[mode] = nextActiveId
      return { ok: true, nextActiveId, activeId: nextActiveId }
    }),
    sqlfillTabActive: vi.fn(async (mode, id) => { active[mode] = id; return { ok: true } }),
  }
  return { api, tabs, order }
}

const mountPanel = (store, mode = 'mybatis', samples = MYBATIS_SAMPLES) => {
  window.pywebview = { api: store.api }
  return render(SqlFillPanel, {
    props: { mode, samples, hint: 'test' },
    global: { plugins: [[ArcoVue, { componentPrefix: '' }]] },
  })
}

const sqlTabTitles = () => [...document.querySelectorAll('.sql-tab .tab-title')].map(node => node.textContent)
const sqlInput = name => document.querySelector(`.inline-sql input[aria-label="${name}"]`)

afterEach(() => {
  delete window.pywebview
})

describe('SQL 填充页签', () => {
  it('首次打开创建默认页签，标题与示例状态写入 SQLite', async () => {
    const store = buildStore()
    mountPanel(store)
    await waitFor(() => expect(document.querySelectorAll('.sql-tab')).toHaveLength(1))
    expect(sqlTabTitles()).toEqual(['默认'])
    expect(store.api.sqlfillTabCreate).toHaveBeenCalledTimes(1)
    const payload = store.api.sqlfillTabCreate.mock.calls[0][2]
    expect(payload.rawSql).toContain('SELECT id, user_name, enabled')
    expect(payload.values.displayName.value).toBeTruthy()
  })

  it('编辑防抖保存，payload 记录原始 SQL 与参数值', async () => {
    const store = buildStore()
    mountPanel(store)
    await waitFor(() => expect(document.querySelectorAll('.sql-tab')).toHaveLength(1))
    await fireEvent.input(sqlInput('displayName'), { target: { value: '张三' } })
    await waitFor(() => expect(store.api.sqlfillTabSave).toHaveBeenCalled(), { timeout: 1500 })
    const payload = store.api.sqlfillTabSave.mock.calls.at(-1)[2]
    expect(payload.values.displayName).toEqual({ type: 'string', value: '张三' })
    expect(payload.rawSql).toContain('SELECT id, user_name, enabled')
    await waitFor(() => expect(document.querySelector('.sql-tab.active .tab-dirty')).toBeFalsy())
  })

  it('新建页签是空白工作区，切回旧页签恢复 SQL 和参数值', async () => {
    const store = buildStore()
    mountPanel(store)
    await waitFor(() => expect(document.querySelectorAll('.sql-tab')).toHaveLength(1))
    await fireEvent.input(sqlInput('displayName'), { target: { value: '旧值' } })
    await fireEvent.click(document.querySelector('.tab-add'))
    await waitFor(() => expect(document.querySelectorAll('.sql-tab')).toHaveLength(2))
    expect(document.querySelectorAll('.sql-tab')[1].classList.contains('active')).toBe(true)
    expect(document.querySelector('[data-testid=sql-output]')).toBeNull()
    expect(document.querySelector('textarea[aria-label="原始 SQL"]').value).toBe('')
    await fireEvent.click(document.querySelectorAll('.sql-tab')[0])
    await waitFor(() => expect(document.querySelectorAll('.sql-tab')[0].classList.contains('active')).toBe(true))
    expect(document.querySelector('textarea[aria-label="原始 SQL"]').value).toContain('SELECT id, user_name, enabled')
    await waitFor(() => expect(sqlInput('displayName').value).toBe('旧值'))
  })

  it('foreach 行号会重新生成，切页签后仍按源码位置恢复每一行', async () => {
    const store = buildStore()
    mountPanel(store)
    await waitFor(() => expect(document.querySelectorAll('.sql-tab')).toHaveLength(1))
    const sql = 'select * from t where id in <foreach collection="ids" item="id" open="(" separator="," close=")">#{id}</foreach>'
    await fireEvent.input(document.querySelector('textarea[aria-label="原始 SQL"]'), { target: { value: sql } })
    await waitFor(() => expect(document.querySelectorAll('.foreach-row')).toHaveLength(1))
    await fireEvent.input(document.querySelector('.foreach-row input'), { target: { value: '7' } })
    await fireEvent.click(document.querySelector('.tab-add'))
    await waitFor(() => expect(document.querySelectorAll('.sql-tab')).toHaveLength(2))
    await fireEvent.click(document.querySelectorAll('.sql-tab')[0])
    await waitFor(() => expect(document.querySelectorAll('.foreach-row')).toHaveLength(1))
    await waitFor(() => expect(document.querySelector('.foreach-row input').value).toBe('7'))
  })

  it('双击页签名可重命名，空名不提交', async () => {
    const store = buildStore()
    mountPanel(store)
    await waitFor(() => expect(document.querySelectorAll('.sql-tab')).toHaveLength(1))
    const title = document.querySelector('.sql-tab .tab-title')
    await fireEvent.dblClick(title)
    const input = document.querySelector('.tab-rename')
    expect(input).toBeTruthy()
    await fireEvent.update(input, '查询 A')
    await fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(sqlTabTitles()).toEqual(['查询 A']))
    expect(store.api.sqlfillTabRename).toHaveBeenCalledWith('mybatis', store.order[0], '查询 A')

    await fireEvent.dblClick(document.querySelector('.sql-tab .tab-title'))
    await fireEvent.update(document.querySelector('.tab-rename'), '   ')
    await fireEvent.keyDown(document.querySelector('.tab-rename'), { key: 'Enter' })
    await waitFor(() => expect(sqlTabTitles()).toEqual(['查询 A']))
  })

  it('关闭当前页签回到左邻，最后一个页签关闭后重置为空白', async () => {
    const store = buildStore()
    mountPanel(store)
    await waitFor(() => expect(document.querySelectorAll('.sql-tab')).toHaveLength(1))
    await fireEvent.click(document.querySelector('.tab-add'))
    await waitFor(() => expect(document.querySelectorAll('.sql-tab')).toHaveLength(2))
    await fireEvent.click(document.querySelectorAll('.sql-tab')[1].querySelector('.tab-close'))
    await waitFor(() => expect(document.querySelectorAll('.sql-tab')).toHaveLength(1))
    expect(document.querySelectorAll('.sql-tab')[0].classList.contains('active')).toBe(true)
    await fireEvent.click(document.querySelector('.sql-tab .tab-close'))
    await waitFor(() => expect(document.querySelector('textarea[aria-label="原始 SQL"]').value).toBe(''))
    await waitFor(() => expect(store.api.sqlfillTabSave.mock.calls.at(-1)[2].rawSql).toBe(''), { timeout: 1500 })
  })

  it('BeetlSQL 页签按 beetl 模式独立存储与重命名', async () => {
    const store = buildStore()
    mountPanel(store, 'beetl', BEETLSQL_SAMPLES)
    await waitFor(() => expect(document.querySelectorAll('.sql-tab')).toHaveLength(1))
    expect(store.api.sqlfillTabCreate).toHaveBeenCalledWith('beetl', '默认', expect.objectContaining({ rawSql: expect.stringContaining('SELECT') }))
    await fireEvent.click(document.querySelector('.tab-add'))
    await waitFor(() => expect(document.querySelectorAll('.sql-tab')).toHaveLength(2))
    await fireEvent.dblClick(document.querySelectorAll('.sql-tab .tab-title')[1])
    await fireEvent.update(document.querySelector('.tab-rename'), 'Beetl 查询')
    await fireEvent.keyDown(document.querySelector('.tab-rename'), { key: 'Enter' })
    await waitFor(() => expect(sqlTabTitles()).toEqual(['默认', 'Beetl 查询']))
    expect(store.api.sqlfillTabRename).toHaveBeenCalledWith('beetl', store.order[1], 'Beetl 查询')
  })

  it('重新挂载后从 SQLite 恢复页签名、SQL 与参数值', async () => {
    const store = buildStore()
    const first = mountPanel(store)
    await waitFor(() => expect(document.querySelectorAll('.sql-tab')).toHaveLength(1))
    await fireEvent.input(sqlInput('remark'), { target: { value: '持久化备注' } })
    await waitFor(() => expect(store.api.sqlfillTabSave).toHaveBeenCalled(), { timeout: 1500 })
    first.unmount()
    mountPanel(store)
    await waitFor(() => expect(document.querySelectorAll('.sql-tab')).toHaveLength(1))
    await waitFor(() => expect(sqlInput('remark').value).toBe('持久化备注'))
    expect(document.querySelector('textarea[aria-label="原始 SQL"]').value).toContain('SELECT id, user_name, enabled')
  })
})
