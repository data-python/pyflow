import { describe, expect, it } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { render } from '@testing-library/vue'
import dayjs from 'dayjs'
import ElementPlus, {
  ElMenu, ElMenuItem, ElSubMenu, ElTabs, ElTabPane, ElSelect, ElOption,
  ElSteps, ElStep, ElDropdown, ElDropdownMenu, ElDropdownItem, ElForm, ElFormItem,
  ElCarousel, ElCarouselItem, ElBreadcrumb, ElBreadcrumbItem, ElTable, ElTableColumn,
  ElDescriptions, ElDescriptionsItem, ElCollapse, ElCollapseItem, ElSpace, ElButton,
  ElPopover, ElTooltip, ElPopconfirm, ElSelectV2,
} from 'element-plus'
import Antd, {
  Menu as AntMenu, MenuItem as AntMenuItem, SubMenu as AntSubMenu,
  MenuDivider as AntMenuDivider, MenuItemGroup as AntMenuItemGroup,
  Tabs as AntTabs, TabPane as AntTabPane, Select as AntSelect,
  SelectOption as AntSelectOption, SelectOptGroup as AntSelectOptGroup,
  Tree as AntTree, TreeNode as AntTreeNode, Descriptions as AntDescriptions,
  DescriptionsItem as AntDescriptionsItem, Breadcrumb as AntBreadcrumb,
  BreadcrumbItem as AntBreadcrumbItem, Steps as AntSteps, Step as AntStep,
  Table as AntTable, Calendar as AntCalendar, Mentions as AntMentions,
  MentionsOption as AntMentionsOption, Drawer as AntDrawer, Modal as AntModal,
  Tooltip as AntTooltip, Popover as AntPopover, Popconfirm as AntPopconfirm,
  Space as AntSpace, Watermark as AntWatermark, Image as AntImage, Button as AntButton,
  ConfigProvider as AntConfigProvider, SpaceCompact as AntSpaceCompact,
} from 'ant-design-vue'
import naive, {
  NRow, NCol, NMenu, NMenuOption, NMenuOptionGroup, NSubmenu, NTabs, NTabPane,
  NSteps, NStep, NTimeline, NTimelineItem, NUpload, NUploadDragger, NUploadFileList,
  NUploadTrigger, NCollapse, NCollapseItem, NCarousel, NCarouselItem, NDrawer,
  NDrawerContent, NList as NListComp, NListItem, NDescriptions, NDescriptionsItem,
  NBreadcrumb, NBreadcrumbItem, NAnchor, NAnchorLink, NSpace, NDropdown,
  NPopover, NTooltip, NPopconfirm, NModal, NButton, NFlex, NEquation, NCountdown,
  NTime, NNumberAnimation, NGlobalStyle, NDialogProvider, NMessageProvider,
  NModalProvider, NNotificationProvider, NLoadingBarProvider, NImageGroup, NImage,
  useDialog, useMessage, useNotification, useLoadingBar, useModal,
  createDiscreteApi,
} from 'naive-ui'
import ArcoVue from '@arco-design/web-vue'
import { NativeTags } from '../../src/tag.js'

/**
 * 「必须待在父容器里」的组件，在上下文中的可用性验证。
 *
 * ui-registry 只能证明它们能注册、单独挂载不串库；单独挂载必然报
 * 「must be placed inside xxx」，所以这批组件的可用性一直空着。
 * 这里把它们装进正确的父容器，补上这块空白。
 *
 * 三种断言模式：
 *   class   —— 默认。渲染出本库类名 + 无别库类名
 *   content —— 无类名的功能性组件（Countdown/Time/Equation/动画/Provider），
 *              只要渲染出内容即可，不要求类名
 *   empty   —— 无任何可见输出（GlobalStyle 只往 head 注样式），只要求不抛异常
 * 弹层额外用 scope 指定节点，在自己那棵子树里查串味——查 document.body 会把
 * 上一个用例残留的别家弹窗算进来。
 */

const ArcoBare = { install: (app) => app.use(ArcoVue, { componentPrefix: '' }) }
const ALL = [ArcoBare, ElementPlus, Antd, naive, NativeTags]

const PREFIX = { element: 'el-', antd: 'ant-', naive: 'n-', arco: 'arco-' }

const classList = (root) => {
  const set = new Set()
  if (!root) return []
  for (const el of root.querySelectorAll('*')) for (const c of el.classList) set.add(c)
  return [...set]
}
const foreignLibs = (root, self) =>
  Object.entries(PREFIX)
    .filter(([lib, pf]) => lib !== self && classList(root).some((c) => c.startsWith(pf)))
    .map(([lib]) => lib)

const check = async (build, lib, label, { mode = 'class', scope = null } = {}) => {
  const Page = defineComponent({ name: `Fam${label}`, setup: () => build })
  let err = null
  const { container } = render(Page, {
    global: { plugins: ALL, config: { errorHandler: (e) => (err = e) } },
  })
  await nextTick()
  await new Promise((r) => setTimeout(r, 0))

  expect(err, `${lib}/${label} 渲染抛异常: ${err && err.message}`).toBeNull()

  if (mode === 'empty') return

  if (mode === 'content') {
    const hasContent = container.textContent.trim().length > 0 || container.querySelectorAll('*').length > 0
    expect(hasContent, `${lib}/${label} 什么也没渲染`).toBe(true)
    return
  }

  const root = scope ? document.body.querySelector(scope) : container
  expect(root, `${lib}/${label} 没找到 ${scope || '容器'}`).toBeTruthy()
  expect(classList(root).some((c) => c.startsWith(PREFIX[lib])), `${lib}/${label} 没渲染出 ${PREFIX[lib]} 类`).toBe(true)
  expect(foreignLibs(root, lib), `${lib}/${label} 串到了别的库`).toEqual([])
}

// ============================================================ Element

const elFamilies = {
  Menu: () =>
    h(ElMenu, {}, () => [
      h(ElMenuItem, { index: '1' }, () => '首页'),
      h(ElSubMenu, { index: '2', title: '设置' }, () => h(ElMenuItem, { index: '2-1' }, () => '子项')),
    ]),
  Tabs: () => h(ElTabs, { modelValue: 'a' }, () => h(ElTabPane, { label: '页签一', name: 'a' }, () => '内容')),
  Select: () => h(ElSelect, { modelValue: 'a' }, () => h(ElOption, { value: 'a', label: '选项A' })),
  Steps: () => h(ElSteps, { active: 0 }, () => [h(ElStep, { title: '第一步' }), h(ElStep, { title: '第二步' })]),
  Dropdown: () =>
    h(ElDropdown, {}, {
      default: () => h(ElButton, {}, () => '更多'),
      dropdown: () => h(ElDropdownMenu, {}, () => h(ElDropdownItem, {}, () => '操作')),
    }),
  Form: () => h(ElForm, {}, () => h(ElFormItem, { label: '姓名' }, () => h('input'))),
  Carousel: () => h(ElCarousel, {}, () => [h(ElCarouselItem, {}, () => '图1'), h(ElCarouselItem, {}, () => '图2')]),
  Breadcrumb: () =>
    h(ElBreadcrumb, {}, () => [h(ElBreadcrumbItem, {}, () => '首页'), h(ElBreadcrumbItem, {}, () => '列表')]),
  Table: () => h(ElTable, { data: [{ name: '张三' }] }, () => h(ElTableColumn, { prop: 'name', label: '姓名' })),
  Descriptions: () =>
    h(ElDescriptions, { column: 1 }, () => h(ElDescriptionsItem, { label: '姓名' }, () => '张三')),
  Collapse: () =>
    h(ElCollapse, { modelValue: ['1'] }, () => h(ElCollapseItem, { title: '标题', name: '1' }, () => '内容')),
  Space: () => h(ElSpace, {}, () => [h(ElButton, {}, () => 'A'), h(ElButton, {}, () => 'B')]),
  Popover: () =>
    h(ElPopover, { visible: true, content: '气泡内容' }, { reference: () => h(ElButton, {}, () => '触发') }),
  Tooltip: () =>
    h(ElTooltip, { visible: true, content: '提示内容' }, { default: () => h(ElButton, {}, () => '触发') }),
  Popconfirm: () =>
    h(ElPopconfirm, { title: '确认删除？' }, { reference: () => h(ElButton, {}, () => '删除') }),
  SelectV2: () => h(ElSelectV2, { modelValue: 'a', options: [{ label: '选项A', value: 'a' }] }),
}

describe('父容器类组件 · element', () => {
  for (const [name, build] of Object.entries(elFamilies)) {
    it(`${name} 在上下文中可用`, async () => check(build, 'element', name))
  }
})

// ============================================================ Ant Design

const antFamilies = {
  Menu: () =>
    h(AntMenu, { selectedKeys: ['1'] }, () => [
      h(AntMenuItem, { key: '1' }, () => '首页'),
      h(AntSubMenu, { key: '2', title: '设置' }, () => h(AntMenuItem, { key: '2-1' }, () => '子项')),
      h(AntMenuItemGroup, { title: '分组' }, () => h(AntMenuItem, { key: '3' }, () => '组内')),
      h(AntMenuDivider),
    ]),
  Tabs: () => h(AntTabs, { activeKey: 'a' }, () => h(AntTabPane, { tab: '页签一', key: 'a' }, () => '内容')),
  // antd 的 Select 内部 warningProps 会对 OptGroup 的 slot 调 childs.every，
  // 单个子节点时 .default() 返回的不是数组会崩；子节点一律用数组包一层
  Select: () =>
    h(AntSelect, { value: 'a' }, () => [
      h(AntSelectOptGroup, { label: '分组' }, () => [h(AntSelectOption, { value: 'b' }, () => '选项B')]),
    ]),
  Tree: () => h(AntTree, { treeData: [{ title: '节点1', key: '1' }] }, () => h(AntTreeNode, { title: '节点', key: 'n' })),
  Descriptions: () =>
    h(AntDescriptions, {}, () => h(AntDescriptionsItem, { label: '姓名' }, () => '张三')),
  Breadcrumb: () =>
    h(AntBreadcrumb, {}, () => [h(AntBreadcrumbItem, {}, () => '首页'), h(AntBreadcrumbItem, {}, () => '列表')]),
  Steps: () => h(AntSteps, { current: 0 }, () => [h(AntStep, { title: '第一步' }), h(AntStep, { title: '第二步' })]),
  Table: () =>
    h(AntTable, {
      dataSource: [{ key: '1', name: '张三' }],
      columns: [{ title: '姓名', dataIndex: 'name', key: 'name' }],
      pagination: false,
    }),
  Calendar: () => h(AntCalendar, { value: dayjs('2026-12-07') }),
  Mentions: () =>
    h(AntMentions, { value: '@' }, () => h(AntMentionsOption, { value: 'zhang', label: '张三' })),
  Drawer: { build: () => h(AntDrawer, { open: true, title: '抽屉' }, () => h('div', '内容')), scope: '.ant-drawer' },
  Modal: { build: () => h(AntModal, { open: true, title: '弹窗' }, () => h('div', '内容')), scope: '.ant-modal' },
  Tooltip: () => h(AntTooltip, { open: true, title: '提示' }, () => h(AntButton, {}, () => '触发')),
  Popover: () => h(AntPopover, { open: true, content: '气泡' }, () => h(AntButton, {}, () => '触发')),
  Popconfirm: () => h(AntPopconfirm, { title: '确认？' }, () => h(AntButton, {}, () => '删除')),
  Space: () => h(AntSpace, {}, () => [h(AntButton, {}, () => 'A'), h(AntButton, {}, () => 'B')]),
  // Watermark 输出的是 div + background-image，本身没有 ant- 类
  Watermark: { build: () => h(AntWatermark, { content: '水印' }, () => h('div', '内容')), mode: 'content' },
  Image: () =>
    h(AntImage, { src: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', width: 40 }),
  ConfigProvider: () => h(AntConfigProvider, { theme: {} }, () => h(AntButton, {}, () => '按钮')),
}

describe('父容器类组件 · antd', () => {
  for (const [name, cfg] of Object.entries(antFamilies)) {
    const opts = typeof cfg === 'function' ? {} : { scope: cfg.scope, mode: cfg.mode }
    const build = typeof cfg === 'function' ? cfg : cfg.build
    it(`${name} 在上下文中可用`, async () => check(build, 'antd', name, opts))
  }
})

// ============================================================ Naive

const nFamilies = {
  RowCol: () => h(NRow, {}, () => [h(NCol, { span: 12 }, () => '左'), h(NCol, { span: 12 }, () => '右')]),
  Menu: () =>
    h(NMenu, { value: '1' }, () => [
      h(NMenuOption, { key: '1', label: '首页' }),
      h(NSubmenu, { key: '2', label: '设置' }, () => h(NMenuOption, { key: '2-1', label: '子项' })),
      h(NMenuOptionGroup, { key: 'g', label: '分组' }, () => h(NMenuOption, { key: '3', label: '组内' })),
    ]),
  Tabs: () => h(NTabs, { value: 'a' }, () => h(NTabPane, { name: 'a', tab: '页签一' }, () => '内容')),
  Steps: () => h(NSteps, { current: 0 }, () => [h(NStep, { title: '第一步' }), h(NStep, { title: '第二步' })]),
  Timeline: () =>
    h(NTimeline, {}, () => [h(NTimelineItem, { title: '事件一' }), h(NTimelineItem, { title: '事件二' })]),
  Upload: () =>
    h(NUpload, { defaultUpload: false }, () => [
      h(NUploadDragger, {}, () => '拖拽上传'),
      h(NUploadFileList),
      h(NUploadTrigger, {}, () => h(NButton, {}, () => '选择文件')),
    ]),
  Collapse: () =>
    h(NCollapse, { defaultExpandedNames: ['1'] }, () => [h(NCollapseItem, { title: '标题', name: '1' }, () => '内容')]),
  Carousel: () => h(NCarousel, {}, () => [h(NCarouselItem, {}, () => '图1'), h(NCarouselItem, {}, () => '图2')]),
  Drawer: {
    build: () => h(NDrawer, { show: true, width: 300 }, () => h(NDrawerContent, { title: '抽屉', closable: true }, () => '内容')),
    scope: '.n-drawer',
  },
  List: () => h(NListComp, {}, () => [h(NListItem, {}, () => '条目一'), h(NListItem, {}, () => '条目二')]),
  Descriptions: () => h(NDescriptions, { column: 1 }, () => h(NDescriptionsItem, { label: '姓名' }, () => '张三')),
  Breadcrumb: () =>
    h(NBreadcrumb, {}, () => [h(NBreadcrumbItem, {}, () => '首页'), h(NBreadcrumbItem, {}, () => '列表')]),
  Anchor: () =>
    h(NAnchor, {}, () => [h(NAnchorLink, { title: '章节一', href: '#a' }), h(NAnchorLink, { title: '章节二', href: '#b' })]),
  Space: () => h(NSpace, {}, () => [h(NButton, {}, () => 'A'), h(NButton, {}, () => 'B')]),
  Flex: () => h(NFlex, {}, () => [h(NButton, {}, () => 'A'), h(NButton, {}, () => 'B')]),
  Dropdown: () =>
    h(NDropdown, { show: true, options: [{ label: '操作', key: 'a' }] }, { default: () => h(NButton, {}, () => '更多') }),
  Popover: () =>
    h(NPopover, { show: true, trigger: 'click' }, { trigger: () => h(NButton, {}, () => '触发'), default: () => '气泡' }),
  Tooltip: () => h(NTooltip, { show: true }, { trigger: () => h(NButton, {}, () => '触发'), default: () => '提示' }),
  Popconfirm: () =>
    h(NPopconfirm, { show: true }, { trigger: () => h(NButton, {}, () => '删除'), default: () => '确认？' }),
  Modal: { build: () => h(NModal, { show: true, preset: 'card' }, () => h('div', '内容')), scope: '.n-modal' },
  ImageGroup: () =>
    h(NImageGroup, {}, () =>
      h(NImage, { src: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', width: 40 }),
    ),
}

// 无类名、但确实有输出的功能性组件
const nHeadless = {
  Equation: () => h(NEquation, { value: 'E=mc^2' }),
  Countdown: () => h(NCountdown, { value: Date.now() + 60000 }),
  Time: () => h(NTime, { time: Date.now() }),
  NumberAnimation: () => h(NNumberAnimation, { from: 0, to: 100, duration: 100 }),
  Providers: () =>
    h(NDialogProvider, {}, () => [
      h(NMessageProvider, {}, () => [
        h(NNotificationProvider, {}, () => [
          h(NLoadingBarProvider, {}, () => [h(NModalProvider, {}, () => h('div', '内容'))]),
        ]),
      ]),
    ]),
}

describe('父容器类组件 · naive', () => {
  for (const [name, cfg] of Object.entries(nFamilies)) {
    const opts = typeof cfg === 'function' ? {} : { scope: cfg.scope, mode: cfg.mode }
    const build = typeof cfg === 'function' ? cfg : cfg.build
    it(`${name} 在上下文中可用`, async () => check(build, 'naive', name, opts))
  }

  for (const [name, build] of Object.entries(nHeadless)) {
    it(`${name} 在上下文中可用（无类名）`, async () => check(build, 'naive', name, { mode: 'content' }))
  }

  // 只往 head 注样式，没有任何 DOM 输出
  it('GlobalStyle 渲染不抛异常', async () => check(() => h(NGlobalStyle), 'naive', 'GlobalStyle', { mode: 'empty' }))
})

// ============================================================ naive composable

describe('naive composable 在 provider 中可调用', () => {
  const compos = {
    useDialog: [NDialogProvider, () => useDialog()],
    useMessage: [NMessageProvider, () => useMessage()],
    useNotification: [NNotificationProvider, () => useNotification()],
    useLoadingBar: [NLoadingBarProvider, () => useLoadingBar()],
    useModal: [NModalProvider, () => useModal()],
  }

  for (const [name, [Provider, call]] of Object.entries(compos)) {
    it(`${name} 在 provider 里调得通`, async () => {
      const Inner = defineComponent({
        setup() {
          call()
          return () => h('div', 'ok')
        },
      })
      let err = null
      const { container } = render(h(Provider, {}, () => h(Inner)), {
        global: { plugins: ALL, config: { errorHandler: (e) => (err = e) } },
      })
      await nextTick()
      expect(err, `${name} 抛出异常: ${err && err.message}`).toBeNull()
      expect(container.textContent).toContain('ok')
    })
  }

  it('createDiscreteApi 无需 provider 即可调用', async () => {
    const api = createDiscreteApi(['message'])
    expect(typeof api.message.info).toBe('function')
  })
})

// ============================================================ 已知未验证

/**
 * 这几个不是「放错位置」，是别的原因，如实留在这里，不要当成已验证：
 *
 * - antd SpaceCompact：render 函数里给数组子节点，渲染结果只有 `<!--[object Object]-->`
 *   并伴随 `Invalid vnode type when creating vnode: undefined`。模板写法可能正常，
 *   但 jsdom + render 函数下拿不到任何结构，浏览器层再验。
 * - ElTableV2 / ATableColumn / NTh·NTd·NTr·NThead·NTbody·NLi / NFormItemGi 系列：
 *   要么是表格内部单元格、要么是 grid 内部实现，公开导出但不对应独立可用场景，
 *   强行单测只能验「不报错」，价值为零。
 */
it.skip('antd SpaceCompact 在 render 函数下渲染为空（已记录，待浏览器验证）', () => {})
