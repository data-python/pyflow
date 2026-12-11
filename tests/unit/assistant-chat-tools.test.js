import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import ArcoVue from '@arco-design/web-vue'
import AssistantChat from '../../src/components/AssistantChat.vue'
import CollectDialog from '../../src/components/CollectDialog.vue'
import { MYBATIS_SAMPLES } from '../../src/pages/sqlSamples.js'

const wrappers = []
const mountChat = () => {
  const wrapper = mount(AssistantChat, {
    attachTo: document.body,
    global: { plugins: [[ArcoVue, { componentPrefix: '' }]] },
  })
  wrappers.push(wrapper)
  return wrapper
}

const toolCall = (id, name, args) => ({
  id,
  type: 'function',
  function: { name, arguments: JSON.stringify(args) },
})

const button = (text) => Array.from(document.querySelectorAll('button')).find((item) => item.textContent.includes(text))

const settle = async () => {
  for (let i = 0; i < 6; i += 1) await flushPromises()
}

afterEach(() => {
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount())
  delete window.pywebview
  vi.restoreAllMocks()
})

describe('AssistantChat 能力回路', () => {
  it('模型发起 sqlfill_collect 时弹出收集框，确认后把渲染结果作为 tool 消息回给模型', async () => {
    const sql = MYBATIS_SAMPLES.find((item) => item.id === 'query').sql
    const aiChat = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        content: '',
        toolCalls: [toolCall('c1', 'sqlfill_collect', { mode: 'mybatis', sql })],
      })
      .mockResolvedValueOnce({ ok: true, content: 'SQL 已生成，可以直接复制。', toolCalls: [] })

    window.pywebview = {
      api: { aiStatus: vi.fn(async () => ({ ok: true, configured: true })), aiChat },
    }

    const wrapper = mountChat()
    await flushPromises()

    await wrapper.get('textarea').setValue('帮我填这个模板')
    await wrapper.get('form').trigger('submit')
    await settle()

    // 收集弹框已打开
    expect(document.querySelector('[data-testid="collect-confirm"]')).toBeTruthy()
    expect(wrapper.text()).toContain('等待你填写参数')

    button('确认').click()
    await settle()

    expect(aiChat).toHaveBeenCalledTimes(2)
    const second = aiChat.mock.calls[1][0].messages
    const toolMessage = second.at(-1)
    expect(toolMessage.role).toBe('tool')
    expect(toolMessage.tool_call_id).toBe('c1')
    expect(JSON.parse(toolMessage.content).ok).toBe(true)
    expect(JSON.parse(toolMessage.content).sql).toContain('tenant_id')

    expect(wrapper.text()).toContain('SQL 已生成，可以直接复制。')
    expect(wrapper.text()).toContain('sqlfill_collect · 已完成')
    expect(wrapper.findComponent(CollectDialog).props('visible')).toBe(false)
  })

  it('用户取消收集时回传 declined，模型照常收尾', async () => {
    const sql = MYBATIS_SAMPLES.find((item) => item.id === 'query').sql
    const aiChat = vi.fn()
      .mockResolvedValueOnce({ ok: true, content: '', toolCalls: [toolCall('c1', 'sqlfill_collect', { mode: 'mybatis', sql })] })
      .mockResolvedValueOnce({ ok: true, content: '好的，需要时再说。', toolCalls: [] })

    window.pywebview = {
      api: { aiStatus: vi.fn(async () => ({ ok: true, configured: true })), aiChat },
    }

    const wrapper = mountChat()
    await flushPromises()
    await wrapper.get('textarea').setValue('帮我填')
    await wrapper.get('form').trigger('submit')
    await settle()

    button('取消').click()
    await settle()

    const toolMessage = aiChat.mock.calls[1][0].messages.at(-1)
    expect(toolMessage.role).toBe('tool')
    expect(JSON.parse(toolMessage.content).code).toBe('DECLINED')
    expect(wrapper.text()).toContain('sqlfill_collect · 已取消')
    expect(wrapper.text()).toContain('好的，需要时再说。')
  })

  it('工具调用之后的第二轮请求带上 assistant.tool_calls 与 tool 结果', async () => {
    const aiChat = vi.fn()
      .mockResolvedValueOnce({ ok: true, content: '', toolCalls: [toolCall('c1', 'sqlfill_collect', { mode: 'mybatis', sql: 'SELECT id FROM t WHERE id = #{id}' })] })
      .mockResolvedValueOnce({ ok: true, content: '完成', toolCalls: [] })

    window.pywebview = {
      api: { aiStatus: vi.fn(async () => ({ ok: true, configured: true })), aiChat },
    }

    mountChat()
    await flushPromises()
    const chat = wrappers.at(-1)
    await chat.get('textarea').setValue('走一遍')
    await chat.get('form').trigger('submit')
    await settle()
    button('确认').click()
    await settle()

    const second = aiChat.mock.calls[1][0].messages
    expect(second.map((item) => item.role)).toEqual(['user', 'assistant', 'tool'])
    expect(second[1].tool_calls[0].id).toBe('c1')
    expect(second[1].content).toBe('')
  })
})

describe('AssistantChat 执行回路', () => {
  it('模型发起 sqlfill_exec 时先探测，写语句才在气泡下摆「确认执行」，点了才执行并把结果回给模型', async () => {
    const aiChat = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        content: '',
        toolCalls: [toolCall('c2', 'sqlfill_exec', { sql: 'DELETE FROM sys_user WHERE id = 1', purpose: '清测试数据' })],
      })
      .mockResolvedValueOnce({ ok: true, content: '已执行完成。', toolCalls: [] })
    const mysqlExec = vi.fn(async (payload) => (payload.confirmWrite
      ? { ok: true, kind: 'write', keyword: 'delete', applied: true, columns: [], rows: [], rowCount: 0, affectedRows: 2 }
      : { ok: false, needConfirm: true, keyword: 'delete' }))

    window.pywebview = {
      api: {
        aiStatus: vi.fn(async () => ({ ok: true, configured: true })),
        aiChat,
        mysqlProfiles: vi.fn(async () => ({
          ok: true,
          profiles: [{ id: 'p1', name: '本地库', host: 'db.local', port: 3306, user: 'root', database: 'demo', hasPassword: true }],
        })),
        mysqlExec,
      },
    }

    const wrapper = mountChat()
    await flushPromises()
    await wrapper.get('textarea').setValue('执行这条删除')
    await wrapper.get('form').trigger('submit')
    await settle()

    expect(wrapper.text()).toContain('等待你确认执行')
    // 不弹框：探测拿到 needConfirm 后，确认条才出现在气泡下面
    expect(document.querySelector('[data-testid="exec-bar"]')).toBeTruthy()
    expect(mysqlExec).toHaveBeenCalledTimes(1)
    expect(mysqlExec.mock.calls[0][0].confirmWrite).toBe(false)

    button('确认执行').click()
    await settle()

    expect(mysqlExec).toHaveBeenCalledTimes(2)
    expect(mysqlExec.mock.calls[1][0].confirmWrite).toBe(true)
    // 成功即收口，不用再点关闭
    expect(document.querySelector('[data-testid="exec-bar"]')).toBeFalsy()

    const toolMessage = aiChat.mock.calls[1][0].messages.at(-1)
    expect(toolMessage.role).toBe('tool')
    expect(toolMessage.tool_call_id).toBe('c2')
    const body = JSON.parse(toolMessage.content)
    expect(body.ok).toBe(true)
    expect(body.applied).toBe(true)
    expect(body.affectedRows).toBe(2)

    expect(wrapper.text()).toContain('sqlfill_exec · 已完成')
    expect(wrapper.text()).toContain('已执行完成。')
  })

  it('用户点取消时回传 declined，界面标为已取消', async () => {
    const aiChat = vi.fn()
      .mockResolvedValueOnce({ ok: true, content: '', toolCalls: [toolCall('c3', 'sqlfill_exec', { sql: 'SELECT id FROM t' })] })
      .mockResolvedValueOnce({ ok: true, content: '好，先不执行。', toolCalls: [] })
    const mysqlExec = vi.fn()

    window.pywebview = {
      api: {
        aiStatus: vi.fn(async () => ({ ok: true, configured: true })),
        aiChat,
        mysqlProfiles: vi.fn(async () => ({ ok: true, profiles: [] })),
        mysqlExec,
      },
    }

    const wrapper = mountChat()
    await flushPromises()
    await wrapper.get('textarea').setValue('查一下')
    await wrapper.get('form').trigger('submit')
    await settle()

    button('取消').click()
    await settle()

    expect(mysqlExec).not.toHaveBeenCalled()
    const toolMessage = aiChat.mock.calls[1][0].messages.at(-1)
    expect(JSON.parse(toolMessage.content).code).toBe('DECLINED')
    expect(wrapper.text()).toContain('sqlfill_exec · 已取消')
  })

  it('查询语句不问人：跑完直接回给模型，气泡下面不出现确认条', async () => {
    const aiChat = vi.fn()
      .mockResolvedValueOnce({ ok: true, content: '', toolCalls: [toolCall('c5', 'sqlfill_exec', { sql: 'SELECT id FROM t' })] })
      .mockResolvedValueOnce({ ok: true, content: '一共 2 行。', toolCalls: [] })
    const mysqlExec = vi.fn(async () => ({
      ok: true, kind: 'read', keyword: 'select', applied: false,
      columns: [{ name: 'id' }], rows: [[1], [2]], rowCount: 2, affectedRows: 0,
    }))

    window.pywebview = {
      api: {
        aiStatus: vi.fn(async () => ({ ok: true, configured: true })),
        aiChat,
        mysqlProfiles: vi.fn(async () => ({
          ok: true,
          profiles: [{ id: 'p1', name: '本地库', host: 'db.local', port: 3306, user: 'root', database: 'demo', hasPassword: true }],
        })),
        mysqlExec,
      },
    }

    const wrapper = mountChat()
    await flushPromises()
    await wrapper.get('textarea').setValue('查一下')
    await wrapper.get('form').trigger('submit')
    await settle()

    expect(mysqlExec).toHaveBeenCalledTimes(1)
    expect(document.querySelector('[data-testid="exec-bar"]')).toBeFalsy()
    expect(wrapper.text()).toContain('sqlfill_exec · 已完成')
    expect(JSON.parse(aiChat.mock.calls[1][0].messages.at(-1).content).rowCount).toBe(2)
  })
})

describe('AssistantChat 无弹框能力', () => {
  it('json2csv_convert 全程不弹框，直接把 CSV 作为 tool 结果回给模型', async () => {
    const aiChat = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        content: '',
        toolCalls: [toolCall('c4', 'json2csv_convert', { json: '[{"a":1,"b":2},{"a":3}]' })],
      })
      .mockResolvedValueOnce({ ok: true, content: '已转好，可以直接贴进表格。', toolCalls: [] })

    window.pywebview = {
      api: { aiStatus: vi.fn(async () => ({ ok: true, configured: true })), aiChat },
    }

    const wrapper = mountChat()
    await flushPromises()
    await wrapper.get('textarea').setValue('把这个 JSON 转成 CSV')
    await wrapper.get('form').trigger('submit')
    await settle()

    // 纯转换能力不该打扰用户
    expect(document.querySelector('[data-testid="collect-confirm"]')).toBeFalsy()
    expect(document.querySelector('[data-testid="exec-run"]')).toBeFalsy()
    expect(wrapper.text()).not.toContain('等待你')

    const toolMessage = aiChat.mock.calls[1][0].messages.at(-1)
    expect(toolMessage.role).toBe('tool')
    expect(toolMessage.tool_call_id).toBe('c4')
    const body = JSON.parse(toolMessage.content)
    expect(body.ok).toBe(true)
    expect(body.csv).toBe('a,b\r\n1,2\r\n3,')
    expect(body.rowCount).toBe(2)

    expect(wrapper.text()).toContain('json2csv_convert · 已完成')
    expect(wrapper.text()).toContain('已转好，可以直接贴进表格。')
  })
})

describe('AssistantChat 欢迎语来自契约', () => {
  it('启动时按能力 title 生成欢迎语，新增能力不用改组件', async () => {
    window.pywebview = {
      api: {
        aiStatus: async () => ({ ok: true, configured: true }),
        aiChat: async () => ({ ok: true, content: 'ok' }),
        listCapabilities: async () => [
          { id: 'sqlfill', title: 'SQL 挖空填充' },
          { id: 'json2csv', title: 'JSON 转 CSV' },
          { id: 'future', title: '未来能力' },
        ],
      },
    }
    const wrapper = mountChat()
    await settle()
    expect(wrapper.text()).toContain('我可以帮你：SQL 挖空填充、JSON 转 CSV、未来能力。')
  })

  it('契约拿不到或为空时退回通用欢迎语', async () => {
    window.pywebview = {
      api: {
        aiStatus: async () => ({ ok: true, configured: true }),
        aiChat: async () => ({ ok: true, content: 'ok' }),
        listCapabilities: async () => {
          throw new Error('boom')
        },
      },
    }
    const wrapper = mountChat()
    await settle()
    expect(wrapper.text()).toContain('把模板或数据贴给我')
  })
})
