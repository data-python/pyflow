import { describe, expect, it } from 'vitest'
import { defaultEntries, flattenMenuWithGroup, searchAll, textScore } from '../../src/store/search'
import { CAPABILITY_LABELS, capabilityLabel, describeCapabilities } from '../../src/plugins/capabilities'
import { OPEN_CAPABILITIES } from '../../src/plugins/bridge'

/** 照着 menu.js 的形状造一小份，够覆盖分组/叶子/不可用三种情况 */
const menu = [
  {
    title: '效率工具',
    children: [
      { name: 'Rename', title: '[8-1]批量重命名', isOk: true },
      { name: 'QrCode', title: '[8-2]二维码', isOk: true },
      { name: 'JsonView', title: '[8-3]JSON 查看', isOk: true },
    ],
  },
  { name: 'PluginHost', title: '[10]插件', isOk: true },
  { name: 'Decode', title: '编解码', isOk: false },
]

const plugins = [
  { id: 'json-merge', name: 'JSON 合并', description: '挑几个 JSON 文件拼成一个数组' },
  { id: 'demo-json2csv', name: 'JSON 转 CSV', description: '转换全在插件里做' },
]

describe('flattenMenuWithGroup', () => {
  it('把分组里的叶子拍平，并带上分组名', () => {
    const leaves = flattenMenuWithGroup(menu)
    const rename = leaves.find((item) => item.name === 'Rename')
    expect(rename.group).toBe('效率工具')
  })

  it('顶层叶子归到自己名下', () => {
    const leaves = flattenMenuWithGroup(menu)
    expect(leaves.find((item) => item.name === 'PluginHost').group).toBe('[10]插件')
  })

  it('isOk 为 false 的不参与搜索', () => {
    const leaves = flattenMenuWithGroup(menu)
    expect(leaves.some((item) => item.name === 'Decode')).toBe(false)
  })

  it('叶子总数对得上', () => {
    expect(flattenMenuWithGroup(menu)).toHaveLength(4)
  })
})

describe('textScore', () => {
  it('完全相等最高', () => {
    expect(textScore('插件', '插件')).toBe(100)
  })

  it('前缀次之，包含再次', () => {
    expect(textScore('批量重命名', '批量')).toBe(80)
    expect(textScore('批量重命名', '重命名')).toBe(60)
  })

  it('字面连续按包含算，不连续时拆词全含才算命中', () => {
    expect(textScore('JSON 合并工具', 'json 合并')).toBe(80)
    expect(textScore('批量 JSON 合并', 'json 合并')).toBe(60)
    expect(textScore('合并 JSON 工具', 'json 合并')).toBe(40)
    expect(textScore('JSON 合并工具', 'json 拆分')).toBe(0)
  })

  it('空输入不命中任何东西', () => {
    expect(textScore('随便什么', '')).toBe(0)
    expect(textScore('', '词')).toBe(0)
  })

  it('大小写不敏感', () => {
    expect(textScore('JSON 合并', 'json')).toBe(80)
  })
})

describe('searchAll', () => {
  const leaves = flattenMenuWithGroup(menu)

  it('空查询返回空，交给调用方决定显示什么', () => {
    expect(searchAll({ menuLeaves: leaves, plugins, query: '   ' })).toEqual([])
  })

  it('菜单和插件都能搜到', () => {
    const hits = searchAll({ menuLeaves: leaves, plugins, query: 'j' })
    expect(hits.some((h) => h.kind === 'menu')).toBe(true)
    expect(hits.some((h) => h.kind === 'plugin')).toBe(true)
  })

  it('标题命中排在描述命中前面', () => {
    // "JSON 合并"是插件名，"JSON 转 CSV"的描述里也有 JSON
    const hits = searchAll({ menuLeaves: leaves, plugins, query: '合并' })
    expect(hits[0].title).toBe('JSON 合并')
  })

  it('同分时内置功能排在插件前面', () => {
    const hits = searchAll({
      menuLeaves: [{ name: 'JsonView', title: 'JSON 查看', group: '工具' }],
      plugins: [{ id: 'json-view', name: 'JSON 查看', description: '' }],
      query: 'JSON 查看',
    })
    // 标题完全相等，两边同分；菜单优先
    expect(hits[0].kind).toBe('menu')
  })

  it('结果有上限', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ id: `p${i}`, name: `测试插件${i}`, description: '' }))
    const hits = searchAll({ menuLeaves: [], plugins: many, query: '测试', limit: 5 })
    expect(hits).toHaveLength(5)
  })

  it('搜不到就是空数组，不硬凑', () => {
    expect(searchAll({ menuLeaves: leaves, plugins, query: '完全不存在的词' })).toEqual([])
  })

  it('每条结果都有可用的 key，便于列表渲染和去重', () => {
    const hits = searchAll({ menuLeaves: leaves, plugins, query: 'JSON' })
    const keys = hits.map((h) => h.key)
    expect(new Set(keys).size).toBe(keys.length)
  })
})

describe('defaultEntries', () => {
  const leaves = flattenMenuWithGroup(menu)

  it('收藏的菜单项在前，插件在后', () => {
    const entries = defaultEntries({ menuLeaves: leaves, plugins, favorites: ['Rename'] })
    expect(entries[0].title).toBe('[8-1]批量重命名')
    expect(entries[0].subtitle).toBe('收藏')
    expect(entries.at(-1).kind).toBe('plugin')
  })

  it('收藏了不存在的项就跳过，不留空位', () => {
    const entries = defaultEntries({ menuLeaves: leaves, plugins, favorites: ['NotExist'] })
    expect(entries.every((entry) => entry.kind === 'plugin')).toBe(true)
  })

  it('收藏太多时截断，别把插件挤没', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ name: `P${i}`, title: `页面${i}`, isOk: true }))
    const all = flattenMenuWithGroup(many)
    const entries = defaultEntries({
      menuLeaves: all,
      plugins,
      favorites: all.map((item) => item.name),
      menuLimit: 3,
    })
    expect(entries.filter((e) => e.kind === 'menu')).toHaveLength(3)
    expect(entries.filter((e) => e.kind === 'plugin')).toHaveLength(2)
  })
})


describe('能力反查', () => {
  const leaves = flattenMenuWithGroup(menu)
  const withCaps = [
    {
      id: 'json-merge',
      name: 'JSON 合并',
      description: '拼成一个数组',
      capabilities: ['fs.pickFiles', 'fs.readFile', 'fs.saveFile', 'fs.writeFile'],
    },
    {
      id: 'demo-json2csv',
      name: 'JSON 转 CSV',
      description: '表格化',
      capabilities: ['fs.saveFile', 'fs.writeFile'],
    },
    { id: 'plain', name: '什么也不碰', description: '纯前端' },
  ]

  it('搜能力中文名能列出用到它的插件', () => {
    const hits = searchAll({ menuLeaves: leaves, plugins: withCaps, query: '写入文件' })
    const ids = hits.filter((h) => h.kind === 'plugin').map((h) => h.payload.id)
    expect(ids).toContain('json-merge')
    expect(ids).toContain('demo-json2csv')
  })

  it('只声明了读取的不会被「写入」带出来', () => {
    const onlyRead = [{ id: 'r', name: '只读', description: '', capabilities: ['fs.readFile'] }]
    const hits = searchAll({ menuLeaves: [], plugins: onlyRead, query: '写入文件' })
    expect(hits).toHaveLength(0)
  })

  it('靠能力命中时，副标题说明原因', () => {
    const hits = searchAll({ menuLeaves: [], plugins: withCaps, query: '读取文件' })
    const hit = hits.find((h) => h.payload.id === 'json-merge')
    expect(hit.subtitle).toBe('会用到：读取文件')
  })

  it('名字命中时副标题还是原来的描述，不被能力覆盖', () => {
    const hits = searchAll({ menuLeaves: [], plugins: withCaps, query: 'JSON 合并' })
    const hit = hits.find((h) => h.payload.id === 'json-merge')
    expect(hit.subtitle).toBe('拼成一个数组')
  })

  it('没有 capabilities 字段也不炸', () => {
    const hits = searchAll({ menuLeaves: [], plugins: [{ id: 'x', name: '无声明' }], query: '无声明' })
    expect(hits).toHaveLength(1)
  })

  it('词典覆盖了壳开放的全部能力', () => {
    const missing = OPEN_CAPABILITIES.filter((name) => !(name in CAPABILITY_LABELS))
    expect(missing).toEqual([])
  })

  it('不认识的能力退回标识符，不会变空串', () => {
    expect(capabilityLabel('fs.somethingNew')).toBe('fs.somethingNew')
  })

  it('describeCapabilities 用顿号连起来', () => {
    expect(describeCapabilities(['fs.readFile', 'fs.writeFile'])).toBe('读取文件、写入文件')
  })
})
