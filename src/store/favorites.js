/**
 * 收藏：决定侧栏显示哪几项。
 *
 * 为什么在菜单外面做过滤，而不是塞进 SideItem：
 * - SideItem 的职责是「把树渲染出来」，它不该知道用户收藏了什么；
 * - 过滤做成纯函数就能单测，组件测试也不用为了收藏去造 localStorage。
 *
 * 存储双写：localStorage 供同步初始化用（首帧不用等后端），
 * SQLite（<配置目录>/ui_state.sqlite3）才是真身——localStorage 落在 webview profile 里，
 * 「清除站点数据」、换 PYFLOW_HOME 都会把它抹掉，装新包也可能换一套 profile。
 * 启动后 hydrateFavorites() 用后端的值覆盖本地缓存，后端没存过时把本地值推上去做一次迁移。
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

const apiOf = () => (typeof window === 'undefined' ? undefined : window.pywebview?.api)

function writeLocal() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(favorites.value))
  } catch {
    // 隐私模式下 localStorage 会抛，收藏失效但不该影响主流程
  }
}

function persist() {
  writeLocal()
  const api = apiOf()
  if (typeof api?.uiStateSet !== 'function') return
  // 界面偏好写失败不该弹错：本地已经存下了，下次 hydrate 还会再试一次
  Promise.resolve(api.uiStateSet('favorites', favorites.value)).catch(() => {})
}

/**
 * 从 SQLite 拉一次收藏，覆盖本地缓存。
 * 后端 value=null 表示从没存过（首次安装 / 刚升级）：把本地这份推上去，
 * 用户以前在 localStorage 里的勾选不至于白丢。
 */
// pywebview 的 api 对象先挂上、方法后注入：App 一挂载就来读会读空，
// 这里等一小会儿，别把「方法还没到」当成「没有后端」。
const waitUiState = (api) =>
  new Promise((resolve) => {
    if (typeof api?.uiStateGet === 'function') return resolve(true)
    let tries = 0
    const tick = () => {
      if (typeof apiOf()?.uiStateGet === 'function') return resolve(true)
      if (++tries > 30) return resolve(false)
      setTimeout(tick, 100)
    }
    tick()
  })

export async function hydrateFavorites(api = apiOf()) {
  if (typeof api?.uiStateGet !== 'function') {
    await waitUiState(api)
    api = apiOf()
  }
  if (typeof api?.uiStateGet !== 'function') return favorites.value
  try {
    const res = await api.uiStateGet('favorites')
    if (!res?.ok) return favorites.value
    if (Array.isArray(res.value)) {
      favorites.value = res.value.filter((item) => typeof item === 'string')
      writeLocal()
    } else if (res.value === null && typeof api.uiStateSet === 'function') {
      await api.uiStateSet('favorites', favorites.value)
    }
  } catch {
    // 读不到就用本地缓存兜住，收藏不是关键路径
  }
  return favorites.value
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
