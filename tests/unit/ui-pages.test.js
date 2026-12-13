import { describe, expect, it } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { fireEvent, render } from '@testing-library/vue'
import ElementPlus, {
  ElForm, ElFormItem, ElInput, ElSelect, ElOption, ElButton,
  ElTable, ElTableColumn, ElPagination, ElDialog, ElCard,
} from 'element-plus'
import Antd, {
  Form as AntForm, FormItem as AntFormItem, Input as AntInput, Button as AntButton,
  Table as AntTable, Pagination as AntPagination, Card as AntCard,
} from 'ant-design-vue'
import naive, {
  NForm, NFormItem, NInput, NButton, NDataTable, NPagination, NCard,
} from 'naive-ui'
import ArcoVue, {
  Form as ArcoForm, FormItem as ArcoFormItem, Input as ArcoInput, Button as ArcoButton,
  Table as ArcoTable, Pagination as ArcoPagination, Card as ArcoCard,
} from '@arco-design/web-vue'
import { NativeTags } from '../../src/tag.js'

/**
 * 三方页面接入验证。
 *
 * 四库共存的目的不是「自己写业务时随便挑」，而是把这个仓库当宿主，
 * 承接外部 Vue3 页面整页搬进来。所以这里测的不是单个组件，
 * 而是「一套库的一整页搬过来能不能跑」：搜索表单 + 表格 + 分页 + 弹窗。
 */

const ArcoBare = { install: (app) => app.use(ArcoVue, { componentPrefix: '' }) }
const ALL = [ArcoBare, ElementPlus, Antd, naive, NativeTags]

const PREFIX = { element: 'el-', antd: 'ant-', naive: 'n-', arco: 'arco-' }

const classList = (root) => {
  const set = new Set()
  for (const el of root.querySelectorAll('*')) for (const c of el.classList) set.add(c)
  return [...set]
}
const hasPrefix = (root, pf) => classList(root).some((c) => c.startsWith(pf))
const foreignLibs = (root, self) =>
  Object.entries(PREFIX)
    .filter(([lib, pf]) => lib !== self && classList(root).some((c) => c.startsWith(pf)))
    .map(([lib]) => lib)

const ROWS = [
  { id: 1, name: '张三', city: '北京' },
  { id: 2, name: '李四', city: '上海' },
  { id: 3, name: '王五', city: '广州' },
]

// ---------------------------------------------------------------- Element

const ElPage = defineComponent({
  name: 'ElPage',
  setup() {
    const keyword = ref('')
    const page = ref(1)
    const dialog = ref(false)
    const opened = ref(0)
    return () =>
      h('div', { class: 'el-page' }, [
        h(ElForm, { inline: true }, () => [
          h(ElFormItem, { label: '关键字' }, () =>
            h(ElInput, {
              modelValue: keyword.value,
              'onUpdate:modelValue': (v) => (keyword.value = v),
              placeholder: '姓名',
            }),
          ),
          h(ElFormItem, {}, () => [
            h(ElButton, { type: 'primary', class: 'el-search' }, () => '查询'),
            h(ElButton, {
              class: 'el-add',
              onClick: () => {
                dialog.value = true
                opened.value++
              },
            }, () => '新增'),
          ]),
        ]),
        h(ElTable, { data: ROWS }, () => [
          h(ElTableColumn, { prop: 'name', label: '姓名' }),
          h(ElTableColumn, { prop: 'city', label: '城市' }),
        ]),
        // ElPagination 有用法校验：传了 currentPage 就必须挂 update 监听器，
        // 否则 assertValidUsage 为 false，组件静默渲染 null（不是报错，是空）
        h(ElPagination, {
          total: 100,
          currentPage: page.value,
          'onUpdate:currentPage': (v) => (page.value = v),
        }),
        h(ElDialog, {
          modelValue: dialog.value,
          'onUpdate:modelValue': (v) => (dialog.value = v),
          title: '新增',
        }, () => h(ElInput, { placeholder: '姓名' })),
      ])
  },
})

// ---------------------------------------------------------------- Ant Design

const AntPage = defineComponent({
  name: 'AntPage',
  setup() {
    const keyword = ref('')
    return () =>
      h('div', { class: 'ant-page' }, [
        h(AntForm, { layout: 'inline' }, () => [
          h(AntFormItem, { label: '关键字' }, () =>
            h(AntInput, { value: keyword.value, 'onUpdate:value': (v) => (keyword.value = v) }),
          ),
          h(AntFormItem, {}, () => h(AntButton, { type: 'primary', class: 'ant-search' }, () => '查询')),
        ]),
        h(AntTable, {
          dataSource: ROWS,
          columns: [
            { title: '姓名', dataIndex: 'name', key: 'name' },
            { title: '城市', dataIndex: 'city', key: 'city' },
          ],
          pagination: false,
        }),
        h(AntPagination, { total: 100, pageSize: 10, current: 1 }),
      ])
  },
})

// ---------------------------------------------------------------- Naive

const NPage = defineComponent({
  name: 'NPage',
  setup() {
    const keyword = ref('')
    return () =>
      h('div', { class: 'n-page' }, [
        h(NForm, { inline: true }, () => [
          h(NFormItem, { label: '关键字' }, () =>
            h(NInput, { value: keyword.value, 'onUpdate:value': (v) => (keyword.value = v) }),
          ),
          h(NFormItem, {}, () => h(NButton, { type: 'primary', class: 'n-search' }, () => '查询')),
        ]),
        h(NDataTable, {
          columns: [
            { title: '姓名', key: 'name' },
            { title: '城市', key: 'city' },
          ],
          data: ROWS,
        }),
        h(NPagination, { itemCount: 100, pageSize: 10, page: 1 }),
      ])
  },
})

// ---------------------------------------------------------------- Arco（主力）

const ArcoPage = defineComponent({
  name: 'ArcoPage',
  setup() {
    const keyword = ref('')
    return () =>
      h('div', { class: 'arco-page' }, [
        h(ArcoForm, { layout: 'inline' }, () => [
          h(ArcoFormItem, { label: '关键字' }, () =>
            h(ArcoInput, { modelValue: keyword.value, 'onUpdate:modelValue': (v) => (keyword.value = v) }),
          ),
          h(ArcoFormItem, {}, () => h(ArcoButton, { type: 'primary', class: 'arco-search' }, () => '查询')),
        ]),
        h(ArcoTable, {
          data: ROWS,
          columns: [
            { title: '姓名', dataIndex: 'name' },
            { title: '城市', dataIndex: 'city' },
          ],
          pagination: false,
        }),
        h(ArcoPagination, { total: 100, pageSize: 10, current: 1 }),
      ])
  },
})

// ---------------------------------------------------------------- 混装宿主页

/**
 * 最真实的接入形态：宿主外壳已经是 Arco，外部页面以卡片块的形式塞进来。
 * 一个页面里同时出现四套库，谁也不能把谁吃掉。
 */
const HostPage = defineComponent({
  name: 'HostPage',
  setup() {
    return () =>
      h('div', { class: 'host' }, [
        h(ArcoCard, { title: '宿主框架（Arco）' }, () => [
          h(ArcoInput, { modelValue: 'arco', class: 'host-arco' }),
          h(ArcoButton, { type: 'primary' }, () => '保存'),
        ]),
        h(ElCard, { header: '外部页面 A（Element）' }, () => [
          h(ElInput, { modelValue: 'el', class: 'host-el' }),
          h(ElButton, { class: 'host-el-btn' }, () => '提交'),
        ]),
        h(AntCard, { title: '外部页面 B（Antd）' }, () => [
          h(AntInput, { value: 'ant', class: 'host-ant' }),
          h(AntButton, { type: 'primary' }, () => '提交'),
        ]),
        h(NCard, { title: '外部页面 C（Naive）' }, () => [
          h(NInput, { value: 'naive', class: 'host-n' }),
          h(NButton, { type: 'primary' }, () => '提交'),
        ]),
      ])
  },
})

// ---------------------------------------------------------------- 用例

describe('三方页面接入 · 单库整页', () => {
  // rowsInDom：表格数据行能不能在 jsdom 里断言。
  // Element 的 ElTable 靠真实 width 算列宽，jsdom 没有布局，连表头都不渲染，
  // 只剩一个空壳（组件本身没坏，浏览器里正常）。所以它只验挂载 + 不串味。
  const pages = [
    ['element', ElPage, '.el-page', '.el-table', '.el-pagination', '.el-form', false],
    ['antd', AntPage, '.ant-page', '.ant-table', '.ant-pagination', '.ant-form', true],
    ['naive', NPage, '.n-page', '.n-data-table', '.n-pagination', '.n-form', true],
    ['arco', ArcoPage, '.arco-page', '.arco-table', '.arco-pagination', '.arco-form', true],
  ]

  for (const [lib, Page, pageCls, tableCls, pagerCls, formCls, rowsInDom] of pages) {
    it(`${lib} 整页（表单+表格+分页）能跑起来`, async () => {
      const { container } = render(Page, { global: { plugins: ALL } })
      await nextTick()

      // 整页挂载要现场 transform 一整套第三方库（isolate:false 下同 worker 串行），
      // 机器忙时 4~5s 是常态，默认 5s 会随机判死；这里只防挂死，不当性能断言
      expect(container.querySelector(pageCls), `缺 ${pageCls}`).toBeTruthy()
      expect(container.querySelector(formCls), `缺 ${formCls}`).toBeTruthy()
      expect(container.querySelector(tableCls), `缺 ${tableCls}`).toBeTruthy()
      expect(container.querySelector(pagerCls), `缺 ${pagerCls}`).toBeTruthy()

      // 表格数据真的渲染出来了，不是空壳
      if (rowsInDom) {
        expect(container.textContent).toContain('张三')
        expect(container.textContent).toContain('李四')
      }

      // 整页不许混进别家的类名
      expect(foreignLibs(container, lib), `${lib} 整页串到了别的库`).toEqual([])
    }, 20_000)
  }
})

describe('三方页面接入 · 表单交互', () => {
  it('Element 整页里输入能回写、按钮能点', async () => {
    const { container } = render(ElPage, { global: { plugins: ALL } })
    const input = container.querySelector('.el-form input')
    expect(input).toBeTruthy()
    await fireEvent.update(input, '张')
    expect(input.value).toBe('张')
  })

  it('Element 整页里点新增能弹出 Dialog', async () => {
    const { container } = render(ElPage, { global: { plugins: ALL } })
    const btn = container.querySelector('.el-add')
    expect(btn, '没找到新增按钮').toBeTruthy()
    await fireEvent.click(btn)
    await nextTick()
    expect(document.body.querySelector('.el-dialog'), '弹窗没出现').toBeTruthy()
    // 弹窗里的输入框也是 Element 的，不能被 Arco 接走
    expect(document.body.querySelector('.el-dialog input')).toBeTruthy()
  })

  it('Antd 整页里输入能回写', async () => {
    const { container } = render(AntPage, { global: { plugins: ALL } })
    const input = container.querySelector('.ant-form input')
    expect(input).toBeTruthy()
    await fireEvent.update(input, '李')
    expect(input.value).toBe('李')
  })

  it('Naive 整页里输入能回写', async () => {
    const { container } = render(NPage, { global: { plugins: ALL } })
    const input = container.querySelector('.n-form input')
    expect(input).toBeTruthy()
    await fireEvent.update(input, '王')
    expect(input.value).toBe('王')
  })

  it('Arco 整页里输入能回写', async () => {
    const { container } = render(ArcoPage, { global: { plugins: ALL } })
    const input = container.querySelector('.arco-form input')
    expect(input).toBeTruthy()
    await fireEvent.update(input, '赵')
    expect(input.value).toBe('赵')
  })
})

describe('三方页面接入 · 四库同页混装', () => {
  it('宿主 Arco 外壳 + 三套外部页面共存，各归各家', async () => {
    const { container } = render(HostPage, { global: { plugins: ALL } })
    await nextTick()

    // 四块内容都在
    expect(container.querySelector('.host-arco'), 'Arco 块没了').toBeTruthy()
    expect(container.querySelector('.host-el'), 'Element 块没了').toBeTruthy()
    expect(container.querySelector('.host-ant'), 'Antd 块没了').toBeTruthy()
    expect(container.querySelector('.host-n'), 'Naive 块没了').toBeTruthy()

    // 四个库的根类名各自出现（混装页不判 foreign，因为本来就该有四家）
    for (const [lib, pf] of Object.entries(PREFIX)) {
      expect(hasPrefix(container, pf), `${lib} 的类名没出现`).toBe(true)
    }

    // 关键：Element 的输入框没被 Arco 抢走
    const elInput = container.querySelector('.host-el')
    expect(elInput.className, 'Element 输入框串成 Arco 了').not.toContain('arco-input')
    expect(container.querySelector('.host-n').className).not.toContain('arco-input')
  })

  it('混装页里每个库的按钮点击都落在自己身上', async () => {
    const clicked = []
    const Page = defineComponent({
      setup: () => () =>
        h('div', {}, [
          h(ArcoButton, { class: 'c-arco', onClick: () => clicked.push('arco') }, () => 'A'),
          h(ElButton, { class: 'c-el', onClick: () => clicked.push('element') }, () => 'E'),
          h(AntButton, { class: 'c-ant', onClick: () => clicked.push('antd') }, () => 'T'),
          h(NButton, { class: 'c-n', onClick: () => clicked.push('naive') }, () => 'N'),
        ]),
    })
    const { container } = render(Page, { global: { plugins: ALL } })
    for (const cls of ['c-arco', 'c-el', 'c-ant', 'c-n']) {
      const btn = container.querySelector(`.${cls}`)
      expect(btn, `没找到 ${cls}`).toBeTruthy()
      await fireEvent.click(btn)
    }
    expect(clicked).toEqual(['arco', 'element', 'antd', 'naive'])
  })
})
