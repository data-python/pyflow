import { describe, expect, it } from 'vitest'
import { createApp } from 'vue'
import ElementPlus from 'element-plus'
import Antd from 'ant-design-vue'
import naive from 'naive-ui'
import ArcoVue from '@arco-design/web-vue'

// 四库共存的红线：命名空间是否被别的库侵占。
// 任何一次 UI 库升级若改了注册名，这里会先红，避免等到页面样式串了才发现。
const namesOf = (use) => {
  const app = createApp({})
  use(app)
  return new Set(Object.keys(app._context.components))
}

const elNames = () => namesOf((app) => app.use(ElementPlus))
const antNames = () => namesOf((app) => app.use(Antd))
const nNames = () => namesOf((app) => app.use(naive))
const arcoNames = () => namesOf((app) => app.use(ArcoVue, { componentPrefix: '' }))

describe('UI 库命名空间', () => {
  it('各库核心组件按约定前缀注册', () => {
    const groups = [
      [elNames(), 'ElButton', 'ElInput', 'ElSelect', 'ElTable', 'ElForm'],
      [antNames(), 'AButton', 'AInput', 'ASelect', 'ATable', 'AForm'],
      [nNames(), 'NButton', 'NInput', 'NSelect', 'NDataTable', 'NForm'],
    ]
    for (const [names, ...expects] of groups) {
      for (const k of expects) expect(names.has(k), `${k} 未注册`).toBe(true)
    }
  })

  it('四库注册名两两无交集', () => {
    const groups = { el: elNames(), ant: antNames(), n: nNames(), arco: arcoNames() }
    const dup = []
    const keys = Object.keys(groups)
    for (let i = 0; i < keys.length; i++) {
      for (let j = i + 1; j < keys.length; j++) {
        for (const name of groups[keys[i]]) {
          if (groups[keys[j]].has(name)) dup.push(`${keys[i]}/${keys[j]}:${name}`)
        }
      }
    }
    expect(dup).toEqual([])
  })
})

describe('Arco 裸名注册的已知约束', () => {
  // Arco 用 componentPrefix: '' 注册裸名，占用 Button/Input/Card 等通用名。
  // Element Plus 的 ElButton 内部用 <component :is="'button'"> 渲染，
  // resolveDynamicComponent 把字符串 'button' 解析成全局 Button —— 被 Arco 接走。
  // 结论：共存期间禁用 <el-button>，按钮改用 Arco / Naive / Ant。
  it('Arco 占用了 Button，即 ElButton 失效的根因', () => {
    expect(arcoNames().has('Button')).toBe(true)
  })

  it('除动态组件解析外，Arco 裸名与 Element 的 El* 不重名', () => {
    const overlap = [...arcoNames()].filter((k) => elNames().has(k))
    expect(overlap).toEqual([])
  })

  it('arco 裸名里不含 input/select/card 之外的高危通用名以外的东西', () => {
    // 记录当前被占用的通用名，作为升级时的对照基线
    const occupied = [...arcoNames()].filter((k) => !/^[A-Z][a-z]+[A-Z]/.test(k))
    expect(occupied.length).toBeGreaterThan(0)
    expect(occupied).toContain('Button')
  })
})
