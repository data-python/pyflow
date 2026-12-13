import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 收藏的过滤逻辑是纯函数，这里直接测它，不碰组件和 localStorage。
 * localStorage 那部分的行为（默认值、清空后不再补默认）用一个最小 stub 验。
 */

const store = new Map()
vi.stubGlobal('localStorage', {
  getItem: (key) => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: (key) => store.delete(key),
})

const { filterMenu, flattenLeaves, useFavorites } = await import('../../src/store/favorites')

const menu = [
  { name: 'Settings', title: '应用设置' },
  { name: 'SysInfo', title: '系统信息' },
  { name: 'Broken', title: '还没做', isOk: false },
  {
    name: 'Office',
    title: '办公文档',
    children: [
      { name: 'Rename', title: '批量重命名' },
      { name: 'ExcelMerge', title: 'Excel 汇总' },
      {
        name: 'Pdf',
        title: 'Pdf',
        children: [{ name: 'PdfOutline', title: '生成目录' }],
      },
    ],
  },
]

describe('filterMenu', () => {
  it('只保留收藏的叶子', () => {
    const result = filterMenu(menu, ['Settings', 'Rename'])
    expect(result.map((item) => item.name)).toEqual(['Settings', 'Office'])
    expect(result[1].children.map((item) => item.name)).toEqual(['Rename'])
  })

  it('分组里一个都没收藏时整组不出现', () => {
    const result = filterMenu(menu, ['Settings'])
    expect(result.map((item) => item.name)).toEqual(['Settings'])
  })

  it('嵌套子组按同样规则递归', () => {
    const result = filterMenu(menu, ['PdfOutline'])
    expect(result).toHaveLength(1)
    expect(result[0].children).toHaveLength(1)
    expect(result[0].children[0].children.map((item) => item.name)).toEqual(['PdfOutline'])
  })

  it('isOk: false 的项就算收藏了也不出现（页还没做，点进去是 404）', () => {
    const result = filterMenu(menu, ['Broken'])
    expect(result).toHaveLength(0)
  })

  it('空收藏返回空数组，不抛错', () => {
    expect(filterMenu(menu, [])).toEqual([])
  })

  it('不修改传进来的菜单树', () => {
    const snapshot = JSON.stringify(menu)
    filterMenu(menu, ['Settings'])
    expect(JSON.stringify(menu)).toBe(snapshot)
  })
})

describe('flattenLeaves', () => {
  it('拍平后只留叶子，跳过 isOk: false', () => {
    const names = flattenLeaves(menu).map((item) => item.name)
    expect(names).toEqual(['Settings', 'SysInfo', 'Rename', 'ExcelMerge', 'PdfOutline'])
  })
})

describe('useFavorites', () => {
  beforeEach(() => store.clear())

  it('没存过时给默认值', async () => {
    vi.resetModules()
    const fresh = await import('../../src/store/favorites')
    expect(fresh.useFavorites().favorites.value).toEqual(['Settings', 'DeskApi', 'PluginHost'])
  })

  it('toggle 会写进 localStorage，再 toggle 能取消', () => {
    const { favorites, isFavorite, toggle } = useFavorites()

    toggle('Rename')
    expect(isFavorite('Rename')).toBe(true)
    expect(JSON.parse(store.get('pyflow:favorites'))).toContain('Rename')

    toggle('Rename')
    expect(isFavorite('Rename')).toBe(false)
    expect(JSON.parse(store.get('pyflow:favorites'))).not.toContain('Rename')
  })

  it('存过空数组就尊重它，不再补默认值', async () => {
    store.set('pyflow:favorites', '[]')
    vi.resetModules()
    const fresh = await import('../../src/store/favorites')
    expect(fresh.useFavorites().favorites.value).toEqual([])
  })
})
