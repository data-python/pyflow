import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import FloatingDrawer from '../../src/components/FloatingDrawer.vue'

const DRAWER_TEXT = '抽屉内容'

const mountDrawer = (props = {}) =>
  mount(FloatingDrawer, {
    attachTo: document.body,
    props: {
      title: '测试助手',
      buttonLabel: '打开测试助手',
      ...props,
    },
    slots: {
      default: `<div>${DRAWER_TEXT}</div>`,
    },
  })

const pointerEvent = (type, { clientX = 0, clientY = 0, pointerId = 1 } = {}) => {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX,
    clientY,
  })
  Object.defineProperty(event, 'pointerId', { value: pointerId })
  return event
}

const mockButtonRect = (button, rect = { left: 900, top: 700, width: 52, height: 52 }) => {
  vi.spyOn(button, 'getBoundingClientRect').mockReturnValue({
    ...rect,
    right: rect.left + rect.width,
    bottom: rect.top + rect.height,
    x: rect.left,
    y: rect.top,
    toJSON: () => rect,
  })
}

const click = (el, detail = 0) => (el.element || el).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }))

const drawerIsOpen = () => {
  const overlays = [...document.querySelectorAll('.el-overlay.is-drawer')]
  const overlay = overlays.at(-1)
  return Boolean(overlay && overlay.style.display !== 'none') && document.body.textContent.includes(DRAWER_TEXT)
}

describe('FloatingDrawer', () => {
  it('点击悬浮按钮打开侧边抽屉', async () => {
    const wrapper = mountDrawer()
    const button = wrapper.get('button').element

    expect(button).toBeVisible()
    expect(button).toHaveAttribute('aria-expanded', 'false')

    click(button)
    await vi.waitFor(() => expect(drawerIsOpen()).toBe(true))

    expect(button).not.toBeVisible()
    expect(wrapper.emitted('open')).toHaveLength(1)
  })

  it('拖动超过阈值只移动按钮，不触发抽屉', async () => {
    const wrapper = mountDrawer()
    const button = wrapper.get('button').element
    mockButtonRect(button)

    button.dispatchEvent(pointerEvent('pointerdown', { clientX: 900, clientY: 700 }))
    window.dispatchEvent(pointerEvent('pointermove', { clientX: 960, clientY: 680 }))
    window.dispatchEvent(pointerEvent('pointerup', { clientX: 960, clientY: 680 }))
    click(button, 1)

    await wrapper.vm.$nextTick()

    expect(drawerIsOpen()).toBe(false)
    expect(button.style.left).toBe('960px')
    expect(button.style.top).toBe('680px')
    expect(button).toBeVisible()
  })

  it('拖拽后在按钮外松开不会打开抽屉', async () => {
    const wrapper = mountDrawer()
    const button = wrapper.get('button').element
    mockButtonRect(button)

    button.dispatchEvent(pointerEvent('pointerdown', { clientX: 900, clientY: 700 }))
    window.dispatchEvent(pointerEvent('pointermove', { clientX: 930, clientY: 700 }))
    window.dispatchEvent(pointerEvent('pointerup', { clientX: 930, clientY: 700 }))
    await wrapper.vm.$nextTick()

    expect(drawerIsOpen()).toBe(false)
    expect(button.style.left).toBe('930px')
  })

  it('小幅移动仍按点击处理', async () => {
    const wrapper = mountDrawer()
    const button = wrapper.get('button').element
    mockButtonRect(button)

    button.dispatchEvent(pointerEvent('pointerdown', { clientX: 900, clientY: 700 }))
    window.dispatchEvent(pointerEvent('pointermove', { clientX: 902, clientY: 701 }))
    button.dispatchEvent(pointerEvent('pointerup', { clientX: 902, clientY: 701 }))
    click(button)

    await vi.waitFor(() => expect(drawerIsOpen()).toBe(true))
  })

  it('关闭抽屉后悬浮按钮重新出现', async () => {
    const wrapper = mountDrawer()
    const button = wrapper.get('button').element

    click(button)
    await vi.waitFor(() => expect(drawerIsOpen()).toBe(true))

    wrapper.vm.close()
    await vi.waitFor(() => expect(button).toBeVisible())
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('支持通过 expose 的 open 方法打开', async () => {
    const wrapper = mountDrawer()

    wrapper.vm.open()
    await vi.waitFor(() => expect(drawerIsOpen()).toBe(true))
  })
})
