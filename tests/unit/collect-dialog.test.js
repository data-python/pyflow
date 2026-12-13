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
        { id: 'createdAt', label: 'createdAt', type: 'sqlparam', valueTypes: ['string', 'number', 'date', 'datetime', 'boolean', 'null', 'identifier'], default: { type: 'string', value: '' } },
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

  it('type 选 date / datetime 时值控件换成日期选择器，格式与 sqlfill 校验一致', async () => {
    await open({
      defaults: {
        values: {
          tenantId: { type: 'string', value: '' },
          createdAt: { type: 'date', value: '' },
        },
        decisions: { 'if@10': false },
        rows: { 'loop@30': [{ name: { type: 'string', value: '' }, createTime: { type: 'string', value: '' } }] },
      },
    })
    const field = document.querySelector('[data-testid="field-createdAt"]')
    // 日期类型不再是纯文本框：值是 DatePicker，占位提示带格式
    expect(field.querySelector('.arco-picker')).toBeTruthy()
    expect(field.querySelector('input[aria-label="createdAt"]')).toBeFalsy()

    await open({
      defaults: {
        values: { createdAt: { type: 'datetime', value: '' } },
        decisions: { 'if@10': false },
        rows: { 'loop@30': [{ name: { type: 'string', value: '' }, createTime: { type: 'string', value: '' } }] },
      },
    })
    const datetime = document.querySelector('[data-testid="field-createdAt"]')
    // datetime 带时间面板
    expect(datetime.querySelector('.arco-picker')).toBeTruthy()
    expect(datetime.querySelector('.arco-picker input').getAttribute('placeholder')).toContain('请选择')
  })

  it('从 string 切到 date 就换成日期控件，并清掉旧值', async () => {
    const wrapper = await open()
    const field = document.querySelector('[data-testid="field-createdAt"]')
    const input = field.querySelector('input[aria-label="createdAt"]')
    input.value = '不是日期'
    input.dispatchEvent(new Event('input'))
    await flushPromises()

    field.querySelector('.arco-select-view').click()
    await flushPromises()
    const option = Array.from(document.querySelectorAll('.arco-select-option')).find((node) => node.textContent.trim() === 'date')
    expect(option).toBeTruthy()
    option.click()
    await flushPromises()

    expect(field.querySelector('.arco-picker')).toBeTruthy()
    expect(field.querySelector('input[aria-label="createdAt"]')).toBeFalsy()

    button('确认').click()
    await flushPromises()
    expect(wrapper.emitted('confirm')[0][0].values.createdAt).toEqual({ type: 'date', value: '' })
  })

  it('取消时关闭弹框', async () => {
    const wrapper = await open()
    button('取消').click()
    await flushPromises()
    expect(wrapper.emitted('update:visible')).toBeTruthy()
    expect(wrapper.emitted('update:visible')[0][0]).toBe(false)
  })
})
