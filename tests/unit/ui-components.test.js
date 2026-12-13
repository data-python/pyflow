import { describe, expect, it } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { fireEvent, render } from '@testing-library/vue'
import ElementPlus, {
  ElButton, ElInput, ElSelect, ElOption, ElSwitch, ElCheckbox, ElRadio, ElRadioGroup,
  ElTable, ElTableColumn, ElForm, ElFormItem, ElTag, ElAlert, ElDialog, ElTabs, ElTabPane,
  ElDatePicker, ElInputNumber, ElSlider, ElProgress,
} from 'element-plus'
import Antd, {
  Button as AntButton, Input as AntInput, Select as AntSelect, Switch as AntSwitch,
  Checkbox as AntCheckbox, Table as AntTable, Form as AntForm, Tag as AntTag, Alert as AntAlert,
  Modal as AntModal, Tabs as AntTabs, TabPane as AntTabPane, DatePicker as AntDatePicker,
  InputNumber as AntInputNumber, Slider as AntSlider, Progress as AntProgress,
} from 'ant-design-vue'
import naive, {
  NButton, NInput, NSelect, NSwitch, NCheckbox, NRadio, NDataTable, NForm, NFormItem,
  NTag, NAlert, NModal, NTabs, NTabPane, NDatePicker, NInputNumber, NSlider, NProgress,
} from 'naive-ui'
import ArcoVue, {
  Button as ArcoButton, Input as ArcoInput, Select as ArcoSelect, Option as ArcoOption,
  Switch as ArcoSwitch, Checkbox as ArcoCheckbox, Radio as ArcoRadio, RadioGroup as ArcoRadioGroup,
  Table as ArcoTable, Form as ArcoForm, FormItem as ArcoFormItem, Tag as ArcoTag, Alert as ArcoAlert,
  Modal as ArcoModal, Tabs as ArcoTabs, TabPane as ArcoTabPane,
  DatePicker as ArcoDatePicker, InputNumber as ArcoInputNumber, Slider as ArcoSlider, Progress as ArcoProgress,
} from '@arco-design/web-vue'
import { NativeTags } from '../../src/tag.js'

// 测试里没法给 plugin 传参，Arco 的 componentPrefix 用一层壳带进去
const ArcoBare = { install: (app) => app.use(ArcoVue, { componentPrefix: '' }) }
// 挂载用例一律装齐四库：这才是真实运行环境，也能顺带抓「被别的库劫持」
const ALL = [ArcoBare, ElementPlus, Antd, naive, NativeTags]

const PREFIX = { element: 'el-', antd: 'ant-', naive: 'n-', arco: 'arco-' }

// noChild：Arco 的 DatePicker 把默认插槽当「自定义触发器」，传 children 会把它整个吃掉
const probe = (Comp, props = {}, { noChild = false, content } = {}) =>
  defineComponent({
    name: 'Probe',
    setup: () => () =>
      noChild ? h(Comp, props) : h(Comp, props, content || (() => 'X')),
  })

// 收集容器里所有类名，用来判断是哪个库渲染出来的
const classList = (container) => {
  const set = new Set()
  for (const el of container.querySelectorAll('*')) {
    for (const c of el.classList) set.add(c)
  }
  return [...set]
}

const hasPrefix = (container, prefix) => classList(container).some((c) => c.startsWith(prefix))

// 除自己以外，有没有别的库的类名混进来
const foreignLibs = (container, self) =>
  Object.entries(PREFIX)
    .filter(([lib, pf]) => lib !== self && classList(container).some((c) => c.startsWith(pf)))
    .map(([lib]) => lib)

const CASES = {
  element: {
    Button: [ElButton, { type: 'primary' }],
    Input: [ElInput, { modelValue: 'x' }],
    Select: [ElSelect, { modelValue: 'a' }],
    Switch: [ElSwitch, { modelValue: true }],
    Checkbox: [ElCheckbox, { modelValue: true }],
    Radio: [ElRadio, { modelValue: 'a' }],
    Table: [ElTable, { data: [] }],
    Form: [ElForm, {}],
    Tag: [ElTag, {}],
    Alert: [ElAlert, { title: '提示' }],
    Tabs: [ElTabs, {}],
    DatePicker: [ElDatePicker, { modelValue: '2026-12-07' }],
    InputNumber: [ElInputNumber, { modelValue: 1 }],
    Slider: [ElSlider, { modelValue: 10 }],
    Progress: [ElProgress, { percentage: 30 }],
  },
  antd: {
    Button: [AntButton, { type: 'primary' }],
    Input: [AntInput, { value: 'x' }],
    Select: [AntSelect, { value: 'a' }],
    Switch: [AntSwitch, { checked: true }],
    Checkbox: [AntCheckbox, { checked: true }],
    Table: [AntTable, { dataSource: [] }],
    Form: [AntForm, {}],
    Tag: [AntTag, {}],
    Alert: [AntAlert, { message: '提示' }],
    Tabs: [AntTabs, {}],
    DatePicker: [AntDatePicker, { value: null }],
    InputNumber: [AntInputNumber, { value: 1 }],
    Slider: [AntSlider, { value: 10 }],
    Progress: [AntProgress, { percent: 30 }],
  },
  naive: {
    Button: [NButton, { type: 'primary' }],
    Input: [NInput, { value: 'x' }],
    Select: [NSelect, { value: 'a', options: [{ label: 'A', value: 'a' }] }],
    Switch: [NSwitch, { value: true }],
    Checkbox: [NCheckbox, { checked: true }],
    Radio: [NRadio, { checked: true }],
    DataTable: [NDataTable, { columns: [], data: [] }],
    Form: [NForm, {}],
    Tag: [NTag, {}],
    Alert: [NAlert, { title: '提示' }],
    Tabs: [NTabs, {}],
    DatePicker: [NDatePicker, { value: null }],
    InputNumber: [NInputNumber, { value: 1 }],
    Slider: [NSlider, { value: 10 }],
    Progress: [NProgress, { percentage: 30 }],
  },
  arco: {
    Button: [ArcoButton, { type: 'primary' }],
    Input: [ArcoInput, { modelValue: 'x' }],
    Select: [ArcoSelect, { modelValue: 'a' }],
    Switch: [ArcoSwitch, { modelValue: true }],
    Checkbox: [ArcoCheckbox, { modelValue: true }],
    Radio: [ArcoRadio, { modelValue: 'a' }],
    Table: [ArcoTable, { data: [] }],
    Form: [ArcoForm, {}],
    Tag: [ArcoTag, {}],
    Alert: [ArcoAlert, { title: '提示' }],
    Tabs: [ArcoTabs, {}],
    // arco 的 DatePicker：不给 value 会渲染空；给默认插槽会被当成自定义触发器，两者都要避开
    DatePicker: [ArcoDatePicker, { value: '2026-12-07' }, { noChild: true }],
    InputNumber: [ArcoInputNumber, { modelValue: 1 }],
    Slider: [ArcoSlider, { modelValue: 10 }],
    Progress: [ArcoProgress, { percentage: 30 }],
  },
}

for (const [lib, cases] of Object.entries(CASES)) {
  describe(`${lib} 组件可用`, () => {
    for (const [name, [Comp, props, opts]] of Object.entries(cases)) {
      it(`${name} 渲染出 ${PREFIX[lib]} 类，且没串到别的库`, () => {
        const { container } = render(probe(Comp, props, opts), { global: { plugins: ALL } })
        // 不能是「空注释」——那说明组件压根没渲染出来
        expect(container.innerHTML.length).toBeGreaterThan(20)
        expect(hasPrefix(container, PREFIX[lib]), `${name} 没渲染出 ${PREFIX[lib]} 类`).toBe(true)
        expect(foreignLibs(container, lib), `${name} 串到了别的库`).toEqual([])
      })
    }
  })
}

// 弹层类默认关着，必须显式打开才能验到内容；内容走 teleport，要到 body 里找
describe('弹层组件能打开', () => {
  const modals = [
    ['element', ElDialog, { modelValue: true }, 'el-dialog'],
    ['antd', AntModal, { open: true }, 'ant-modal'],
    // naive 的 NModal 只认元素内容，纯文本插槽不会落地
    ['naive', NModal, { show: true }, 'n-modal', () => h('div', '内容')],
    ['arco', ArcoModal, { visible: true }, 'arco-modal'],
  ]

  for (const [lib, Comp, props, expectClass, content] of modals) {
    it(`${lib} Modal/Dialog 打开后有 ${expectClass}`, async () => {
      render(probe(Comp, props, { content }), { global: { plugins: ALL } })
      // 弹层走 teleport + transition；naive 的 lazy-teleport 还要多等一个宏任务才落地
      await nextTick()
      await new Promise((r) => setTimeout(r, 0))
      expect(document.body.querySelector(`.${expectClass}`), `没找到 .${expectClass}`).toBeTruthy()
      expect(foreignLibs(document.body, lib)).toEqual([])
    })
  }
})

// 表单控件的双向绑定：输入/勾选后 v-model 要能回写
const vmHarness = (Comp, key, initial) => {
  const val = ref(initial)
  const Comp2 = defineComponent({
    name: 'VM',
    setup: () => () =>
      h(Comp, {
        [key]: val.value,
        [`onUpdate:${key}`]: (v) => {
          val.value = v
        },
      }),
  })
  return { Comp2, val }
}

describe('表单控件 v-model 双向绑定', () => {
  const inputs = [
    ['element', ElInput, 'modelValue'],
    ['antd', AntInput, 'value'],
    ['naive', NInput, 'value'],
    ['arco', ArcoInput, 'modelValue'],
  ]

  for (const [lib, Comp, key] of inputs) {
    it(`${lib} Input 输入能回写`, async () => {
      const { Comp2, val } = vmHarness(Comp, key, '')
      const { container } = render(Comp2, { global: { plugins: ALL } })
      const input = container.querySelector('input')
      expect(input, `${lib} 没渲染出 input`).toBeTruthy()
      await fireEvent.update(input, 'abc')
      expect(val.value).toBe('abc')
    })
  }

  const checks = [
    ['element', ElCheckbox, 'modelValue'],
    ['antd', AntCheckbox, 'checked'],
    ['naive', NCheckbox, 'checked'],
    ['arco', ArcoCheckbox, 'modelValue'],
  ]

  for (const [lib, Comp, key] of checks) {
    it(`${lib} Checkbox 勾选能回写`, async () => {
      const { Comp2, val } = vmHarness(Comp, key, false)
      const { container } = render(Comp2, { global: { plugins: ALL } })
      const box = container.querySelector('input[type="checkbox"], [role="checkbox"]')
      expect(box, `${lib} 没渲染出可勾选元素`).toBeTruthy()
      await fireEvent.click(box)
      expect(val.value).toBe(true)
    })
  }
})
