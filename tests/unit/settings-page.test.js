import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import ArcoVue from '@arco-design/web-vue'
import Settings from '../../src/pages/16-Settings.vue'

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

  it('配置目录：显示来源，切换后把新路径写回界面', async () => {
    const homeSet = vi.fn(async (path) => ({
      ok: true,
      path,
      source: 'runtime',
      defaultPath: '/home/u/.pyflow',
      envPath: '',
      writable: true,
    }))
    window.pywebview = {
      api: {
        aiConfigStatus: vi.fn(async () => ({ ok: true, configured: false, keySource: 'none' })),
        aiConfigSave: vi.fn(),
        aiConfigClear: vi.fn(),
        homeInfo: vi.fn(async () => ({
          ok: true,
          path: '/home/u/.pyflow',
          source: 'default',
          defaultPath: '/home/u/.pyflow',
          envPath: '',
          writable: true,
        })),
        homeSet,
        homeReset: vi.fn(),
      },
    }

    const wrapper = mountSettings()
    await flushPromises()
    expect(wrapper.text()).toContain('默认位置')
    expect(wrapper.text()).toContain('/home/u/.pyflow')

    await findButton(wrapper, '切换').trigger('click')
    await flushPromises()
    expect(homeSet).toHaveBeenCalledWith('/home/u/.pyflow')

    // 按 placeholder 定位：页面下方还有 contract 上限的数字输入框，"最后一个 input" 已不再指这里
    await wrapper.find('input[placeholder="/home/you/.pyflow"]').setValue('/data/pyflow-b')
    await findButton(wrapper, '切换').trigger('click')
    await flushPromises()
    expect(homeSet).toHaveBeenLastCalledWith('/data/pyflow-b')
    expect(wrapper.text()).toContain('本进程切换')
  })

  it('配置目录：显示 MCP 指针，没写时说明走默认', async () => {
    window.pywebview = {
      api: {
        aiConfigStatus: vi.fn(async () => ({ ok: true, configured: false, keySource: 'none' })),
        aiConfigSave: vi.fn(),
        aiConfigClear: vi.fn(),
        homeInfo: vi.fn(async () => ({
          ok: true,
          path: '/home/u/alt',
          source: 'runtime',
          defaultPath: '/home/u/.pyflow',
          envPath: '',
          pointerPath: '/home/u/.pyflow-current',
          pointer: '/home/u/alt',
          writable: true,
        })),
        homeSet: vi.fn(),
        homeReset: vi.fn(),
      },
    }

    const wrapper = mountSettings()
    await flushPromises()
    expect(wrapper.text()).toContain('/home/u/.pyflow-current')
    expect(wrapper.text()).toContain('/home/u/alt')
  })

  it('配置目录：切换失败时提示，不动当前路径', async () => {
    window.pywebview = {
      api: {
        aiConfigStatus: vi.fn(async () => ({ ok: true, configured: false, keySource: 'none' })),
        aiConfigSave: vi.fn(),
        aiConfigClear: vi.fn(),
        homeInfo: vi.fn(async () => ({
          ok: true,
          path: '/home/u/.pyflow',
          source: 'default',
          defaultPath: '/home/u/.pyflow',
          envPath: '',
          writable: true,
        })),
        homeSet: vi.fn(async () => ({ ok: false, code: 'INVALID_PATH', message: '必须是绝对路径' })),
        homeReset: vi.fn(),
      },
    }

    const wrapper = mountSettings()
    await flushPromises()
    const inputs = wrapper.findAll('input')
    await inputs[inputs.length - 1].setValue('relative/x')
    await findButton(wrapper, '切换').trigger('click')
    await flushPromises()
    expect(document.body.textContent).toContain('必须是绝对路径')
    expect(wrapper.text()).toContain('默认位置')
  })

  it('配置目录：老后端没有 homeInfo 时不报错', async () => {
    window.pywebview = {
      api: {
        aiConfigStatus: vi.fn(async () => ({ ok: true, configured: false, keySource: 'none' })),
        aiConfigSave: vi.fn(),
        aiConfigClear: vi.fn(),
      },
    }
    const wrapper = mountSettings()
    await flushPromises()
    expect(wrapper.text()).toContain('配置目录')
  })
})
