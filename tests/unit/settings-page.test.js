import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import ArcoVue from '@arco-design/web-vue'
import Settings from '../../src/pages/11-Settings.vue'

const wrappers = []
const mountSettings = () => {
  const wrapper = mount(Settings, {
    attachTo: document.body,
    global: { plugins: [[ArcoVue, { componentPrefix: '' }]] },
  })
  wrappers.push(wrapper)
  return wrapper
}

const findButton = (wrapper, text) =>
  wrapper.findAll('button').find((button) => button.text().includes(text))

afterEach(() => {
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount())
  delete window.pywebview
})

describe('Settings 页面', () => {
  it('读取本机状态，保存时把 key 交给 Python 后端并清空输入框', async () => {
    const aiConfigSave = vi.fn(async (payload) => ({
      ok: true,
      configured: true,
      keySource: 'local',
      baseUrl: payload.baseUrl,
      model: payload.model,
      updatedAt: 123,
    }))
    window.pywebview = {
      api: {
        aiConfigStatus: vi.fn(async () => ({
          ok: true,
          configured: false,
          keySource: 'none',
          baseUrl: 'https://api.deepseek.com',
          model: 'deepseek-chat',
          updatedAt: 0,
        })),
        aiConfigSave,
        aiConfigClear: vi.fn(),
      },
    }

    const wrapper = mountSettings()
    await flushPromises()
    expect(wrapper.text()).toContain('未配置')

    const inputs = wrapper.findAll('input')
    await inputs[0].setValue('sk-ui-test-1234')
    await inputs[1].setValue('https://api.deepseek.com/v1')
    await inputs[2].setValue('deepseek-chat')
    await findButton(wrapper, '保存').trigger('click')
    await flushPromises()

    expect(aiConfigSave).toHaveBeenCalledWith({
      apiKey: 'sk-ui-test-1234',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
    })
    expect(wrapper.text()).toContain('已保存')
    expect(inputs[0].element.value).toBe('')
  })

  it('已保存时留空 key 只更新地址，不回显旧 key', async () => {
    const aiConfigSave = vi.fn(async (payload) => ({
      ok: true,
      configured: true,
      keySource: 'local',
      baseUrl: payload.baseUrl,
      model: payload.model,
      updatedAt: 456,
    }))
    window.pywebview = {
      api: {
        aiConfigStatus: vi.fn(async () => ({
          ok: true,
          configured: true,
          keySource: 'local',
          baseUrl: 'https://api.deepseek.com',
          model: 'deepseek-chat',
          updatedAt: 1,
        })),
        aiConfigSave,
        aiConfigClear: vi.fn(),
      },
    }

    const wrapper = mountSettings()
    await flushPromises()
    expect(wrapper.text()).toContain('已保存')
    expect(wrapper.text()).not.toContain('sk-')

    const inputs = wrapper.findAll('input')
    await inputs[1].setValue('https://api.deepseek.com/v2')
    await findButton(wrapper, '保存').trigger('click')
    await flushPromises()

    expect(aiConfigSave).toHaveBeenCalledWith({
      baseUrl: 'https://api.deepseek.com/v2',
      model: 'deepseek-chat',
    })
  })
})
