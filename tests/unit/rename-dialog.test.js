import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import ArcoVue from '@arco-design/web-vue'
import RenameDialog, { clearLastPlan } from '../../src/components/RenameDialog.vue'

const wrappers = []
const PLANS = []

const open = async (props = {}) => {
  const wrapper = mount(RenameDialog, {
    attachTo: document.body,
    props: {
      visible: false,
      mode: 'preview',
      paths: ['/tmp/a.txt', '/tmp/b.txt'],
      template: '',
      purpose: '',
      planId: '',
      ...props,
    },
    global: { plugins: [[ArcoVue, { componentPrefix: '' }]] },
  })
  wrappers.push(wrapper)
  await wrapper.setProps({ visible: true })
  await flushPromises()
  return wrapper
}

const node = (testId) => document.querySelector(`[data-testid="${testId}"]`)
const click = async (testId) => {
  node(testId)?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  await flushPromises()
}
const drawerWidth = () => document.querySelector('.arco-drawer')?.style.width || ''

const planResponse = () => ({
  ok: true,
  planId: 'p1',
  changed: 2,
  entries: [
    { name: 'a.txt', targetName: '01-a.txt', changed: true },
    { name: 'b.txt', targetName: '02-b.txt', changed: true },
  ],
  errors: [],
})

beforeEach(() => {
  clearLastPlan()
  window.pywebview = {
    api: {
      renamePlan: vi.fn(async () => planResponse()),
      renameApply: vi.fn(async () => ({ ok: true, jobId: 'j1', batchId: 'b1', total: 2 })),
      renameStatus: vi.fn(async () => ({ ok: true, jobId: 'j1', batchId: 'b1', state: 'done', processed: 2, total: 2, errors: [] })),
    },
  }
})

afterEach(() => {
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount())
  delete window.pywebview
  document.body.innerHTML = ''
})

describe('重命名弹框', () => {
  it('不是桌面端时明说不可用', async () => {
    delete window.pywebview
    await open()
    expect(node('rename-no-desktop')).not.toBeNull()
    expect(node('rename-template')).toBeNull()
  })

  it('带模板打开会自动预览，并把对照渲染出来', async () => {
    await open({ template: '{seq:2}-{name}' })
    expect(window.pywebview.api.renamePlan).toHaveBeenCalledWith(expect.objectContaining({
      paths: ['/tmp/a.txt', '/tmp/b.txt'],
      template: '{seq:2}-{name}',
      seqStart: 1,
      seqStep: 1,
      trim: false,
      case: 'none',
    }))
    expect(node('rename-preview').textContent).toContain('01-a.txt')
    expect(node('rename-summary').textContent).toContain('2 个文件')
  })

  it('预览完成后交结果并关闭', async () => {
    const wrapper = await open({ template: '{seq:2}-{name}' })
    const settled = wrapper.emitted('settle')
    expect(settled?.length).toBe(1)
    expect(settled[0][0]).toMatchObject({ planId: 'p1', changed: 2 })
    expect(wrapper.emitted('update:visible')).toBeUndefined()
  })

  it('模板为空时预览按钮不可点', async () => {
    await open()
    expect(node('rename-preview-button').hasAttribute('disabled')).toBe(true)
  })

  it('右上角按钮在侧边和全屏之间切换', async () => {
    await open()
    const before = drawerWidth()
    await click('rename-layout-toggle')
    const after = drawerWidth()
    expect(after).not.toBe(before)
    expect(after === '100%' || before === '100%').toBe(true)
    await click('rename-layout-toggle')
    expect(drawerWidth()).toBe(before)
  })

  it('取消时只关不交结果', async () => {
    const wrapper = await open({ template: '{seq:2}-{name}' })
    wrapper.emitted('settle')?.splice(0)
    await click('rename-cancel')
    expect(wrapper.emitted('update:visible')?.at(-1)).toEqual([false])
    expect(wrapper.emitted('settle') ?? []).toHaveLength(0)
  })

  it('执行模式没有预览时不给点确认', async () => {
    await open({ mode: 'apply' })
    expect(node('rename-apply').hasAttribute('disabled')).toBe(true)
    expect(node('rename-summary').textContent).toContain('还没有预览')
  })

  it('先预览再执行：执行模式沿用预览结果并跑完轮询', async () => {
    const preview = await open({ template: '{seq:2}-{name}' })
    expect(preview.emitted('settle')?.length).toBe(1)
    preview.unmount()

    const wrapper = await open({ mode: 'apply', paths: [] })
    expect(node('rename-apply').hasAttribute('disabled')).toBe(false)
    await click('rename-apply')
    await flushPromises()
    await new Promise((resolve) => setTimeout(resolve, 400))
    await flushPromises()

    expect(window.pywebview.api.renameApply).toHaveBeenCalledWith({ planId: 'p1' })
    expect(window.pywebview.api.renameStatus).toHaveBeenCalled()
    const settled = wrapper.emitted('settle')
    expect(settled?.at(-1)[0]).toMatchObject({ ok: true, batchId: 'b1' })
  })

  it('冲突时不关闭弹框，把错误条摆出来让用户改模板', async () => {
    window.pywebview.api.renamePlan = vi.fn(async () => ({
      ok: false,
      planId: '',
      changed: 0,
      entries: [{ name: 'a.txt', targetName: 'a.txt', changed: false }],
      errors: [{ kind: 'conflict', message: '目标已存在且不属于本批：a.txt', path: '/tmp/a.txt' }],
    }))
    const wrapper = await open({ template: '{name}' })
    expect(node('rename-errors').textContent).toContain('目标已存在')
    expect(wrapper.emitted('settle')).toBeUndefined()
    expect(node('rename-preview-button')).not.toBeNull()
  })
})
