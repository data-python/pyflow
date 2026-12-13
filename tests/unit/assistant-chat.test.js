import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import AssistantChat from '../../src/components/AssistantChat.vue'

const wrappers = []
const mountChat = () => {
  const wrapper = mount(AssistantChat, { attachTo: document.body })
  wrappers.push(wrapper)
  return wrapper
}

afterEach(() => {
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount())
  delete window.pywebview
})

describe('AssistantChat', () => {
  it('发送消息并把 Python 代理返回的回复追加到对话', async () => {
    const aiChat = vi.fn(async ({ messages }) => ({
      ok: true,
      content: `收到：${messages.at(-1).content}`,
    }))
    window.pywebview = {
      api: {
        aiStatus: vi.fn(async () => ({ ok: true, configured: true })),
        aiChat,
      },
    }

    const wrapper = mountChat()
    await flushPromises()

    await wrapper.get('textarea').setValue('你好')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(aiChat).toHaveBeenCalledTimes(1)
    expect(aiChat.mock.calls[0][0].messages.at(-1)).toEqual({ role: 'user', content: '你好' })
    expect(wrapper.text()).toContain('你好')
    expect(wrapper.text()).toContain('收到：你好')
  })

  it('后端未配置 key 时禁用输入并提示', async () => {
    window.pywebview = {
      api: {
        aiStatus: vi.fn(async () => ({ ok: true, configured: false })),
        aiChat: vi.fn(),
      },
    }

    const wrapper = mountChat()
    await flushPromises()

    expect(wrapper.text()).toContain('尚未配置 DeepSeek API key')
    expect(wrapper.get('textarea').attributes('disabled')).toBeDefined()
    expect(wrapper.get('.assistant-chat__send').attributes('disabled')).toBeDefined()

    await wrapper.get('.assistant-chat__settings').trigger('click')
    expect(wrapper.emitted('settings')).toHaveLength(1)
  })

  it('设置保存后通过事件重新读取状态', async () => {
    const aiStatus = vi.fn()
      .mockResolvedValueOnce({ ok: true, configured: false })
      .mockResolvedValueOnce({ ok: true, configured: true, keySource: 'local' })
    window.pywebview = {
      api: { aiStatus, aiChat: vi.fn() },
    }

    const wrapper = mountChat()
    await flushPromises()
    expect(wrapper.get('textarea').attributes('disabled')).toBeDefined()

    window.dispatchEvent(new CustomEvent('pyflow:ai-config-changed'))
    await flushPromises()

    expect(aiStatus.mock.calls.length).toBeGreaterThanOrEqual(2)
    expect(wrapper.get('textarea').attributes('disabled')).toBeUndefined()
    expect(wrapper.text()).not.toContain('尚未配置 DeepSeek API key')
  })

  it('代理返回错误时展示错误并保留输入内容', async () => {
    window.pywebview = {
      api: {
        aiStatus: vi.fn(async () => ({ ok: true, configured: true })),
        aiChat: vi.fn(async () => ({
          ok: false,
          error: { code: 'HTTP_401', message: 'invalid key' },
        })),
      },
    }

    const wrapper = mountChat()
    await flushPromises()

    await wrapper.get('textarea').setValue('会失败的问题')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toBe('invalid key')
    expect(wrapper.get('textarea').element.value).toBe('会失败的问题')
  })

  it('浏览器预览没有 pywebview 时提示只能在桌面端使用', async () => {
    vi.useFakeTimers()
    try {
      const wrapper = mountChat()
      await vi.runAllTimersAsync()
      await flushPromises()

      expect(wrapper.text()).toContain('浏览器预览模式')
      expect(wrapper.get('textarea').attributes('disabled')).toBeDefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('切换配置目录后清空对话并重新读状态', async () => {
    const aiStatus = vi.fn(async () => ({ ok: true, configured: true }))
    window.pywebview = {
      api: {
        aiStatus,
        aiChat: vi.fn(async () => ({ ok: true, content: '旧目录的回答' })),
      },
    }

    const wrapper = mountChat()
    await flushPromises()
    await wrapper.get('textarea').setValue('你好')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.text()).toContain('旧目录的回答')

    const before = aiStatus.mock.calls.length
    window.dispatchEvent(new CustomEvent('pyflow:home-changed'))
    await flushPromises()

    expect(wrapper.text()).not.toContain('旧目录的回答')
    expect(wrapper.text()).toContain('PyFlow 助手')
    expect(aiStatus.mock.calls.length).toBeGreaterThan(before)
  })
})
