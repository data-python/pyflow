import { describe, expect, it } from 'vitest'
import { defineComponent, h } from 'vue'
import { render } from '@testing-library/vue'
import ArcoVue from '@arco-design/web-vue'
import ElementPlus, { ElButton } from 'element-plus'
import { NativeTags } from '../../src/tag.js'

// 测试里没法给 plugin 传参，所以 Arco 的 componentPrefix 用一层壳带进去
const ArcoBare = { install: (app) => app.use(ArcoVue, { componentPrefix: '' }) }
const plugins = [ArcoBare, ElementPlus, NativeTags]

const makeComp = (vnode) =>
  defineComponent({
    name: 'Probe',
    setup() {
      return () => vnode
    },
  })

const ElButtonComp = makeComp(h(ElButton, { type: 'primary' }, () => '测试按钮'))
const ArcoButtonComp = makeComp(h(ArcoVue.Button, { type: 'primary' }, () => 'Arco 按钮'))

describe('ElButton 被 Arco 裸名劫持的修复', () => {
  it('el-button 渲染成 Element 按钮，不带 arco 类', () => {
    const { getByText } = render(ElButtonComp, { global: { plugins } })
    const btn = getByText('测试按钮').closest('button')
    expect(btn.tagName).toBe('BUTTON')
    expect(btn.className).toContain('el-button')
    expect(btn.className).not.toContain('arco-btn')
  })

  it('Arco 的 <Button> 仍然是 Arco 按钮，没被替换', () => {
    const { getByText } = render(ArcoButtonComp, { global: { plugins } })
    const btn = getByText('Arco 按钮').closest('button')
    expect(btn.className).toContain('arco-btn')
    expect(btn.className).not.toContain('el-button')
  })

  it('禁用态透传到原生 button 上', () => {
    const { container } = render(
      makeComp(h(ElButton, { disabled: true }, () => '禁用')),
      { global: { plugins } }
    )
    const btn = container.querySelector('button')
    expect(btn.disabled).toBe(true)
  })

  it('带 loading 时按钮拿不到点击、且渲染出 loading 图标', () => {
    const { container } = render(
      makeComp(h(ElButton, { loading: true }, () => '加载中')),
      { global: { plugins } }
    )
    const btn = container.querySelector('button')
    expect(btn.className).toContain('is-loading')
    expect(btn.disabled).toBe(true)
  })

  it('不注册 NativeTags 时 el-button 会被 Arco 接走（回归基准，证明测试有效）', () => {
    const { getByText } = render(ElButtonComp, { global: { plugins: [ArcoBare, ElementPlus] } })
    const btn = getByText('测试按钮').closest('button')
    expect(btn.className).toContain('arco-btn')
  })
})
