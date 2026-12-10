/**
 * 收藏：决定侧栏显示哪几项。
 *
 * 为什么在菜单外面做过滤，而不是塞进 SideItem：
 * - SideItem 的职责是「把树渲染出来」，它不该知道用户收藏了什么；
 * - 过滤做成纯函数就能单测，组件测试也不用为了收藏去造 localStorage。
 *
 * 存储用 localStorage：收藏是纯前端的偏好，没必要落到 Python 配置里再跨进程读一遍。
 */
import { ref } from 'vue'

const STORAGE_KEY = 'pyflow:favorites'

/**
 * 首次打开预置三个，否则侧栏一片空白，用户不知道从哪进功能库。
 * 这三个都是"壳自己"的入口，不是示例功能。
 */
const DEFAULT_FAVORITES = ['Settings', 'DeskApi', 'PluginHost']

function readStored() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    // 从没存过才给默认值；存过空数组说明用户刻意清空了，要尊重
    if (raw === null) return [...DEFAULT_FAVORITES]
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : [...DEFAULT_FAVORITES]
  } catch {
    return [...DEFAULT_FAVORITES]
  }
}

const favorites = ref(readStored())

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(favorites.value))
  } catch {
    // 隐私模式下 localStorage 会抛，收藏失效但不该影响主流程
  }
}

/**
 * 按收藏过滤菜单树。
 *
 * 两条规则：
 * 1. 叶子项：收藏了才留；isOk === false 的无论如何不留（页还没做，收藏了也是 404）
 * 2. 分组：过滤后还有子项才留 —— 空分组挂在侧栏没有意义
 */
export function filterMenu(items, picked) {
  const set = new Set(picked)
  const result = []

  for (const item of items) {
    if (item.isOk === false) continue

    if (item.children?.length) {
      const children = filterMenu(item.children, picked)
      if (children.length) result.push({ ...item, children })
      continue
    }

    if (set.has(item.name)) result.push(item)
  }

  return result
}

/** 把菜单树拍平，功能库里要按组展示，这里只给"全部叶子"用 */
export function flattenLeaves(items) {
  return items.flatMap((item) => {
    if (item.children?.length) return flattenLeaves(item.children)
    return item.isOk === false ? [] : [item]
  })
}

export function useFavorites() {
  const isFavorite = (name) => favorites.value.includes(name)

  const toggle = (name) => {
    favorites.value = isFavorite(name)
      ? favorites.value.filter((item) => item !== name)
      : [...favorites.value, name]
    persist()
    return isFavorite(name)
  }

  const reset = () => {
    favorites.value = [...DEFAULT_FAVORITES]
    persist()
  }

  return { favorites, isFavorite, toggle, reset }
}
