/**
 * 全局搜索：菜单和插件两段合并成一份结果。
 *
 * 只做筛选和打分，不碰路由也不碰 DOM —— 这样能单独测，
 * 「搜什么出来什么」这件事不该埋在组件里靠点界面验证。
 *
 * 不做拼音和模糊匹配：内置菜单四十来项、插件目前的量级，子串匹配够用，
 * 上模糊反而会出现"输什么都能搜到"的噪音。
 */
import { capabilityLabel, describeCapabilities } from '../plugins/capabilities'

/**
 * 菜单树拍平，保留所属分组。
 *
 * 跟 favorites.js 里的 flattenLeaves 不是同一个东西：那个只取叶子给收藏用，
 * 这个要多带一个分组名，因为搜索结果里要显示"它在哪个组下面"。
 *
 * @param {Array} items 菜单树
 * @param {string} groupTitle 当前所属分组的标题，递归时传下去
 */
export function flattenMenuWithGroup(items, groupTitle = '') {
  return items.flatMap((item) => {
    if (item.children?.length) {
      return flattenMenuWithGroup(item.children, groupTitle || item.title || '')
    }
    // isOk === false 的页面没做出来，搜到了也打不开，直接不参与
    if (item.isOk === false) return []
    return [{ ...item, group: groupTitle || item.title || '' }]
  })
}

/**
 * 给一段文本打分。命中的位置越靠前分越高。
 *
 * 分开写是因为 title 和 subtitle 的权重不一样：
 * 标题里命中一个字的可信度，远高于描述里命中。
 */
export function textScore(text, query) {
  if (!text || !query) return 0

  const haystack = String(text).toLowerCase()
  const needle = query.toLowerCase()

  if (haystack === needle) return 100
  if (haystack.startsWith(needle)) return 80
  if (haystack.includes(needle)) return 60

  // 「json 合并」这种带空格的，拆开后每段都在就算命中
  const parts = needle.split(/\s+/).filter(Boolean)
  if (parts.length > 1 && parts.every((part) => haystack.includes(part))) return 40

  return 0
}

/**
 * 搜。
 *
 * @param {object} options
 * @param {Array} options.menuLeaves 已拍平的菜单项（flattenMenuWithGroup 的结果）
 * @param {Array} options.plugins 插件清单
 * @param {string} options.query 输入
 * @param {number} options.limit 最多返回多少条
 * @returns {Array<{kind,key,title,subtitle,score,payload}>}
 */
export function searchAll({ menuLeaves = [], plugins = [], query = '', limit = 14 } = {}) {
  const q = String(query).trim()
  if (!q) return []

  const menuHits = menuLeaves.map((item) => {
    // 标题权重是副标题的三倍：搜「重命名」时，页面标题是重命名的那条
    // 应该排在描述里顺带提到重命名的前面
    const score = textScore(item.title, q) * 3 + textScore(item.name, q) + textScore(item.group, q)
    return {
      kind: 'menu',
      key: `menu:${item.name}`,
      title: item.title,
      subtitle: item.group && item.group !== item.title ? item.group : item.name,
      score,
      payload: item,
    }
  })

  const pluginHits = plugins.map((plugin) => {
    // 能力反查：插件的 manifest 声明了它要用哪些壳能力，把那些能力翻成中文再匹配一遍。
    // 这样搜「写入文件」能列出所有会写盘的插件 —— 插件能碰本机，用户有权先看清楚。
    const capabilities = plugin.capabilities || []
    const matchedCaps = capabilities.filter((name) => textScore(capabilityLabel(name), q) > 0)
    const capScore = capabilities.reduce((sum, name) => sum + textScore(capabilityLabel(name), q), 0)

    const nameScore = textScore(plugin.name, q) * 3 + textScore(plugin.id, q) * 2
    const score = nameScore + capScore * 2 + textScore(plugin.description, q)

    // 名字没命中、靠能力命中的，副标题要说清"是因为它要用这个能力"，
    // 否则用户看到一个牛头不对马嘴的插件会以为搜错了
    const byCapability = nameScore === 0 && matchedCaps.length > 0

    return {
      kind: 'plugin',
      key: `plugin:${plugin.id}`,
      title: plugin.name,
      subtitle: byCapability
        ? `会用到：${describeCapabilities(matchedCaps)}`
        : plugin.description || plugin.id,
      score,
      payload: plugin,
    }
  })

  return [...menuHits, ...pluginHits]
    .filter((hit) => hit.score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score
      // 同分时内置功能在前：用户找东西，先看本机能直接给的
      if (a.kind !== b.kind) return a.kind === 'menu' ? -1 : 1
      return 0
    })
    .slice(0, limit)
}

/**
 * 搜索框空着时展示什么。
 *
 * 收藏的菜单项在前（那是用户自己挑过的），插件在后（那是"还能加什么"）。
 * 两段各自有限制，不然收藏多了会把插件挤没。
 */
export function defaultEntries({ menuLeaves = [], plugins = [], favorites = [], menuLimit = 6 } = {}) {
  const picked = favorites
    .map((name) => menuLeaves.find((item) => item.name === name))
    .filter(Boolean)
    .slice(0, menuLimit)

  return [
    ...picked.map((item) => ({
      kind: 'menu',
      key: `menu:${item.name}`,
      title: item.title,
      subtitle: '收藏',
      score: 0,
      payload: item,
    })),
    ...plugins.map((plugin) => ({
      kind: 'plugin',
      key: `plugin:${plugin.id}`,
      title: plugin.name,
      subtitle: plugin.description || plugin.id,
      score: 0,
      payload: plugin,
    })),
  ]
}
