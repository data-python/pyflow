import { describe, expect, it } from 'vitest'
import { createApp, createVNode, nextTick, render as vrender } from 'vue'
import ElementPlus from 'element-plus'
import Antd from 'ant-design-vue'
import naive from 'naive-ui'
import ArcoVue from '@arco-design/web-vue'
import { NativeTags } from '../../src/tag.js'

/**
 * 全量注册冒烟：把四个库 app.use 后注册表里的每个组件都挂一次。
 *
 * 只守四件事：
 *   1. 不出现别库的类名前缀（劫持/串味）—— 硬断言，必须 0
 *   2. 报错的组件必须落在 PARENT_REQUIRED 名单里（脱离父容器/无 provider 必然报错的那批）
 *   3. 正常渲染的数量不低于基线（防某个库升级后大面积失效）
 *   4. 注册表里的垃圾项数量不变（element/naive 的 app.use 会塞进非组件）
 *
 * 不要求每个组件都渲染出内容：子组件、纯逻辑组件、默认关闭的弹层本就渲染空。
 */

const ArcoBare = { install: (app) => app.use(ArcoVue, { componentPrefix: '' }) }

const LIB_PREFIXES = ['el-', 'ant-', 'n-', 'arco-']

// 脱离父容器 / 缺 provider / 缺必填 props 就会报错的组件，属预期
const PARENT_REQUIRED = {
  element: [
    'ElCarouselItem', 'ElDropdownItem', 'ElDropdownMenu', 'ElMenuItem', 'ElSubMenu',
    'ElOption', 'ElSelectV2', 'ElStep', 'ElTableColumn', 'ElTableV2', 'ElTabPane',
    'ElBreadcrumbItem', 'ElRadioGroup', 'ElCheckboxGroup', 'ElCollapseItem', 'ElTimelineItem',
    'ElTourStep', 'ElAnchorLink', 'ElSplitterPanel',
  ],
  antd: [
    'ACalendar', 'AMentionsOption', 'AMenuItem', 'ASubMenu', 'AMenuDivider',
    'AMenuItemGroup', 'ATableSummary', 'ATableSummaryCell', 'ATour', 'ATreeNode',
  ],
  naive: [
    'NAnchorLink', 'NCarouselItem', 'NCol', 'NCollapseItem', 'NDrawerContent', 'NDropdown',
    'NFormItemCol', 'NFormItemGridItem', 'NFormItemGi', 'NGridItem', 'NGi', 'NListItem',
    'NMenuOption', 'NMenuOptionGroup', 'NSubmenu', 'NLayoutSider', 'NTabPane', 'NTabPanel',
    'NRadioGroup', 'NCheckboxGroup', 'NPopselect', 'NPopover', 'NTooltip', 'NPopconfirm',
    'NSlider', 'NUpload', 'NTransfer',
    // 子组件，必须待在父容器里
    'NStep', 'NTab', 'NTimelineItem', 'NUploadDragger', 'NUploadFileList', 'NUploadTrigger',
    // 依赖 provider 或运行时配置，不是组件
    'NuseDialog', 'NuseDialogReactiveList', 'NuseLoadingBar', 'NuseMessage',
    'NuseModal', 'NuseModalReactiveList', 'NuseNotification', 'NcreateDiscreteApi',
  ],
  arco: [],
}

// app.use 时被当成组件塞进注册表的非组件项（库自身的历史遗留）
const JUNK = {
  element: ['undefined'],
  antd: [],
  // naive 的 install 统一加 N 前缀，所以脏 key 也带 N
  naive: [
    'Nundefined',
    'N[object Object]',
    'NheatmapMockData',
    'NtreeGetClickTarget',
    'NpublicDownload',
    'Nfunction String() { [native code] }',
    'Nfunction String() { [native code] },function Number() { [native code] }',
    // 8 个 composable / 工厂函数，被 install 顺带当组件注册了
    'NcreateDiscreteApi', 'NuseDialog', 'NuseDialogReactiveList', 'NuseLoadingBar',
    'NuseMessage', 'NuseModal', 'NuseModalReactiveList', 'NuseNotification',
  ],
  arco: [],
}

const LIBS = {
  element: { use: (a) => a.use(ElementPlus), pf: 'el-', baseline: 83, total: 112 },
  antd: { use: (a) => a.use(Antd), pf: 'ant-', baseline: 98, total: 136 },
  naive: { use: (a) => a.use(naive), pf: 'n-', baseline: 111, total: 174 },
  arco: { use: (a) => a.use(ArcoVue, { componentPrefix: '' }), pf: 'arco-', baseline: 109, total: 129 },
}

const classes = (html) => {
  const out = new Set()
  for (const m of html.matchAll(/class="([^"]*)"/g)) {
    for (const c of m[1].split(/\s+/)) if (c) out.add(c)
  }
  return [...out]
}

const registryOf = (use) => {
  const app = createApp({})
  use(app)
  return app._context.components
}

for (const [lib, cfg] of Object.entries(LIBS)) {
  describe(`全量注册冒烟 · ${lib}`, () => {
    it(`${cfg.total} 个注册组件逐个渲染`, async () => {
      const reg = registryOf(cfg.use)
      const allKeys = Object.keys(reg)
      const junkFound = allKeys.filter((k) => JUNK[lib].includes(k))
      const names = allKeys.filter((k) => !JUNK[lib].includes(k))

      // 垃圾项名单必须精确匹配：库升级后多塞了东西就红
      expect(junkFound.sort()).toEqual([...JUNK[lib]].sort())

      const host = createApp({})
      host.use(ArcoBare).use(ElementPlus).use(Antd).use(naive).use(NativeTags)
      const ctx = host._context

      const foreign = []
      const errors = []
      let ok = 0

      for (const name of names) {
        const div = document.createElement('div')
        document.body.appendChild(div)
        try {
          const vnode = createVNode(reg[name])
          vnode.appContext = ctx
          vrender(vnode, div)
          await nextTick()
          const cls = classes(div.innerHTML)
          const others = cls.filter((c) => LIB_PREFIXES.some((p) => p !== cfg.pf && c.startsWith(p)))
          if (others.length) foreign.push(`${name} → ${others.slice(0, 2).join(',')}`)
          else if (cls.some((c) => c.startsWith(cfg.pf))) ok++
        } catch (e) {
          errors.push(`${name}: ${String(e.message).slice(0, 80)}`)
        } finally {
          try {
            vrender(null, div)
          } catch {}
          div.remove()
        }
      }

      // 1. 硬断言：不许串库
      expect(foreign).toEqual([])

      // 2. 报错必须在白名单内
      const unexpected = errors.filter((e) => !PARENT_REQUIRED[lib].includes(e.split(':')[0]))
      expect(unexpected).toEqual([])

      // 3. 基线：正常渲染数不许掉
      expect(ok).toBeGreaterThanOrEqual(cfg.baseline)
    }, 300000)
  })
}
