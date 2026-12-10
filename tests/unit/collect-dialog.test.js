import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import ArcoVue from '@arco-design/web-vue'
import CollectDialog from '../../src/components/CollectDialog.vue'

const schema = {
  sections: [
    {
      id: 'params', title: '参数', kind: 'fields',
      fields: [
        { id: 'tenantId', label: 'tenantId', type: 'sqlparam', valueTypes: ['string', 'number', 'boolean', 'null'], default: { type: 'string', value: '' } },
        { id: 'note', label: '备注', type: 'text' },
      ],
    },
    {
      id: 'conditions', title: '条件', kind: 'conditions',
      nodes: [
        { id: 'if@10', kind: 'if', label: 'name != null', default: false },
        { id: 'choose@20', kind: 'choose', label: 'choose', default: '', branches: [{ value: 0, label: 's==1' }, { value: 'otherwise', label: 'otherwise' }] },
      ],
    },
    {
      id: 'loops', title: '循环', kind: 'loops',
      nodes: [
        { id: 'loop@30', label: 'it in rows', fields: [{ id: 'name', label: 'name' }, { id: 'createTime', label: 'createTime' }], minRows: 1 },
      ],
    },
  ],
}
const defaults = {
  values: { tenantId: { type: 'string', value: '' } },
  decisions: { 'if@10': false },
  rows: { 'loop@30': [{ name: { type: 'string', value: '' }, createTime: { type: 'string', value: '' } }] },
}

const wrappers = []
const open = async (props = {}) => {
  const wrapper = mount(CollectDialog, {
    attachTo: document.body,
    props: { visible: false, schema, defaults, ...props },
    global: { plugins: [[ArcoVue, { componentPrefix: '' }]] },
  })
  wrappers.push(wrapper)
  await wrapper.setProps({ visible: true })
  await flushPromises()
  return wrapper
}
const button = (text) => Array.from(document.querySelectorAll('button')).find((item) => item.textContent.includes(text))

afterEach(() => {
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount())
  vi.restoreAllMocks()
})

describe('CollectDialog 收集弹框', () => {
  it('没有 schema 时只给空提示', async () => {
    await open({ schema: null })
    expect(document.querySelector('[data-testid="collect-empty"]')).toBeTruthy()
    expect(document.querySelector('[data-testid="collect-confirm"]')).toBeFalsy()
  })

  it('渲染字段区：sqlparam 复合控件含类型选择与值输入，普通 text 用输入框', async () => {
    await open()
    const field = document.querySelector('[data-testid="field-tenantId"]')
    expect(field).toBeTruthy()
    // sqlparam 复合控件：类型下拉 + 值输入，两个 input 起步
    expect(field.querySelectorAll('input').length).toBeGreaterThanOrEqual(2)
    expect(field.querySelector('.collect-type')).toBeTruthy()
    expect(field.querySelector('.collect-value')).toBeTruthy()
    expect(document.querySelector('input[aria-label="note"]')).toBeTruthy()
  })

  it('渲染条件区：if 用开关，choose 用分支下拉', async () => {
    await open()
    expect(document.querySelector('[data-testid="condition-if@10"] button')).toBeTruthy()
    expect(document.querySelector('[data-testid="condition-choose@20"]')).toBeTruthy()
    expect(document.querySelector('[data-testid="condition-choose@20"] .collect-branch')).toBeTruthy()
  })

  it('渲染循环区，默认一行，+ 行后增加一行', async () => {
    await open()
    const loop = document.querySelector('[data-testid="loop-loop@30"]')
    expect(loop).toBeTruthy()
    expect(loop.querySelectorAll('.collect-loop-row')).toHaveLength(1)
    button('+ 行').click()
    await flushPromises()
    expect(loop.querySelectorAll('.collect-loop-row')).toHaveLength(2)
  })

  it('确认时把 values / decisions / rows 作为 answer 回传', async () => {
    const wrapper = await open()
    const tenantInput = document.querySelector('input[aria-label="tenantId"]')
    tenantInput.value = '1001'
    tenantInput.dispatchEvent(new Event('input'))
    button('确认').click()
    await flushPromises()

    const emitted = wrapper.emitted('confirm')
    expect(emitted).toBeTruthy()
    const answer = emitted[0][0]
    expect(answer.values.tenantId).toEqual({ type: 'string', value: '1001' })
    expect(answer.decisions['if@10']).toBe(false)
    expect(answer.rows['loop@30']).toHaveLength(1)
  })

  it('取消时关闭弹框', async () => {
    const wrapper = await open()
    button('取消').click()
    await flushPromises()
    expect(wrapper.emitted('update:visible')).toBeTruthy()
    expect(wrapper.emitted('update:visible')[0][0]).toBe(false)
  })
})
