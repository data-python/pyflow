import { h, ref } from 'vue'

/**
 * Arco 以裸名注册（componentPrefix: ''），占用了 Button / Input / Card 等通用名。
 * Element Plus 的 ElButton 内部是 `createBlock(resolveDynamicComponent(tag))`，tag 默认字符串 'button'。
 * resolveDynamicComponent('button') 找不到同名组件，会 camelize 成 'Button' 再查，正好命中 Arco。
 *
 * 解法：把「小写 button」注册成一个透传原生 <button> 的组件。
 * Vue 查注册表的顺序是 registry[name] → registry[camelize(name)] → registry[capitalize(camelize(name))]，
 * 所以 'button' 这一档先命中我们，ElButton 拿回原生壳；
 * 而模板里的 <Button> 走的是 registry['Button']，仍然归 Arco，互不影响。
 */
export const NativeButton = {
  name: 'NativeButton',
  // attrs 手动透传，避免和这里的展开重复
  inheritAttrs: false,
  setup(_, { attrs, slots, expose }) {
    const el = ref(null)
    // ElButton 把内部 ref 挂到渲染结果上，外部可能拿它调 focus/blur/click，得转发到真实 DOM
    expose({
      get el() {
        return el.value
      },
      get $el() {
        return el.value
      },
      focus: (opts) => el.value?.focus(opts),
      blur: () => el.value?.blur(),
      click: () => el.value?.click(),
      get disabled() {
        return el.value?.disabled
      },
      set disabled(v) {
        if (el.value) el.value.disabled = v
      },
    })
    return () => h('button', { ...attrs, ref: el }, slots.default ? slots.default() : [])
  },
}

export function registerNativeTags(app) {
  // 不用 app.component('button', ...)：Vue 会拦「内置标签名」并打
  // "Do not use built-in or reserved HTML elements as component id: button"。
  // 直接写注册表效果相同，且不污染开发控制台。_context.components 是 Vue 3 稳定的内部结构。
  app._context.components.button = NativeButton
}

/** 插件形态，给 main.js 用，也方便测试里塞进 plugins 数组 */
export const NativeTags = {
  install: registerNativeTags,
}
