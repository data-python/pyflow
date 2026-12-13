import { describe, expect, it } from 'vitest'
import { resolveUiLibs, scanUiLibs, detect, ALL_LIBS } from '../../scripts/ui-scan.mjs'

/**
 * 扫描器是「dev 全量、build 按需」的唯一判据，算错就会把库漏掉或白打进去。
 * 这里只测纯函数和仓库实况，不碰 UI 库，所以跑得很快。
 */

describe('detect 前缀识别', () => {
  it('el- 归 Element Plus', () => {
    expect([...detect('<el-button type="primary" />')]).toEqual(['element'])
    expect([...detect('<el-table :data="rows" />')]).toEqual(['element'])
  })

  it('a- 归 Ant Design Vue', () => {
    expect([...detect('<a-input v-model:value="v" />')]).toEqual(['antd'])
    expect([...detect('<a-table :data-source="rows" />')]).toEqual(['antd'])
  })

  it('n- 归 Naive UI', () => {
    expect([...detect('<n-button type="primary" />')]).toEqual(['naive'])
  })

  it('裸名 PascalCase 归 Arco', () => {
    expect([...detect('<Button type="primary" />')]).toEqual(['arco'])
    expect([...detect('<Card><Input /></Card>')]).toEqual(['arco'])
  })

  it('原生 a 标签不算 antd', () => {
    // <a href> 是小写开头，不能误判成 <a-input>
    expect([...detect('<a href="/x">链接</a>')]).toEqual([])
    expect([...detect('<button>原生</button>')]).toEqual([])
  })

  it('直接 import 也能认出来', () => {
    expect([...detect("import { Message } from '@arco-design/web-vue'")]).toEqual(['arco'])
    expect([...detect("import { ElButton } from 'element-plus'")]).toEqual(['element'])
    expect([...detect("import { NButton } from 'naive-ui'")]).toEqual(['naive'])
    expect([...detect("import { Button } from 'ant-design-vue'")]).toEqual(['antd'])
  })

  it('一份源码能同时命中多库', () => {
    const hits = detect('<Button /><el-input /><n-tag />')
    expect([...hits].sort()).toEqual(['arco', 'element', 'naive'])
  })
})

describe('resolveUiLibs 环境变量覆盖', () => {
  const root = process.cwd()

  it('未设置时按扫描结果', () => {
    const libs = resolveUiLibs(root, {})
    expect(libs.length).toBeGreaterThan(0)
    expect(libs).toEqual(ALL_LIBS.filter((l) => libs.includes(l)))
  })

  it('all 强制四库', () => {
    expect(resolveUiLibs(root, { UI_LIBS: 'all' })).toEqual(ALL_LIBS)
  })

  it('none 强制清空', () => {
    expect(resolveUiLibs(root, { UI_LIBS: 'none' })).toEqual([])
  })

  it('逗号列表按声明顺序归位', () => {
    expect(resolveUiLibs(root, { UI_LIBS: 'naive,arco' })).toEqual(['arco', 'naive'])
  })

  it('未知库名直接报错，不静默忽略', () => {
    expect(() => resolveUiLibs(root, { UI_LIBS: 'arco,bootstrap' })).toThrow(/bootstrap/)
  })
})

describe('仓库实况', () => {
  it('现状是只用 Arco（裸名标签 + 直接 import Message/Icon）', () => {
    const libs = scanUiLibs(process.cwd())
    expect(libs).toContain('arco')
  })
})
