import { reactive } from 'vue'

import { loadUiState, saveUiState } from './uiState.js'

/**
 * 助手外壳的形态：浮在右边，还是常驻成布局的一列。
 *
 * 状态放全局有两个原因：
 * 1. App 负责布局、ChatPanel 负责面板按钮，两边都要知道自己现在是什么形态；
 * 2. 常驻与否、拖出来的宽度要跨重启记住——用户把它固定住，就是想让它一直在那儿。
 *
 * 注意 `open` 不持久化：重启后助手默认是从关闭状态开始，但 "常驻 + 宽度" 保留。
 *
 * 持久化双写：localStorage 供模块顶层同步初始化（组件一挂载就要拿到宽度，等不了异步），
 * SQLite（<配置目录>/ui_state.sqlite3，key=assistantHost）才是真身——
 * localStorage 落在 webview profile 里，「清除站点数据」和换 PYFLOW_HOME 都会抹掉。
 * App 启动后调 hydrateHost() 用后端值覆盖本地缓存。
 */

const KEY = 'pyflow.assistant.host'

export const MIN_WIDTH = 320
export const MAX_RATIO = 0.7
export const DEFAULT_WIDTH = 420

const read = () => {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}')
    return raw && typeof raw === 'object' ? raw : {}
  } catch {
    return {}
  }
}

const saved = read()
const savedWidth = Number(saved.width)

export const host = reactive({
  // 常驻状态是跨重启记住的，那就默认开着——固定住还看不见等于没固定
  open: Boolean(saved.pinned),
  pinned: Boolean(saved.pinned),
  width: savedWidth > 0 ? savedWidth : DEFAULT_WIDTH,
  // 抽屉形态下「放大」把面板撑满窗口；常驻形态靠自己拖宽，不用这个标记
  wide: false,
})

const snapshot = () => ({ pinned: host.pinned, width: host.width })

const persist = () => {
  try {
    localStorage.setItem(KEY, JSON.stringify(snapshot()))
  } catch {
    // 存不下就按默认宽度开，不影响使用
  }
  // 写失败不提示：本地这份已经存下，下次启动 hydrate 还会再试一次
  saveUiState('assistantHost', snapshot())
}

/**
 * 从 SQLite 读回「常驻 + 宽度」，覆盖内存与本地缓存。
 * 库里没存过（首次安装 / 升级）就把本地这份推上去做一次性迁移。
 */
export async function hydrateHost() {
  const saved = await loadUiState('assistantHost')
  if (!saved.ok) return host
  if (saved.fresh) {
    saveUiState('assistantHost', snapshot())
    return host
  }
  const value = saved.value
  if (!value || typeof value !== 'object') return host
  const width = Number(value.width)
  host.pinned = Boolean(value.pinned)
  host.open = host.pinned
  if (width > 0) host.width = clampWidth(width)
  // 本地缓存跟着对齐，下次模块顶层同步初始化读到的就是库里的值
  try {
    localStorage.setItem(KEY, JSON.stringify(snapshot()))
  } catch {
    // 缓存写不进就算了，内存里已经对了
  }
  return host
}

export const clampWidth = (value) => {
  const limit = Math.max(MIN_WIDTH, Math.round(window.innerWidth * MAX_RATIO))
  return Math.min(Math.max(Math.round(Number(value) || 0), MIN_WIDTH), limit)
}

export const openHost = () => {
  host.open = true
}

export const closeHost = () => {
  host.open = false
  host.wide = false
}

/** 在「浮层」和「常驻侧栏」之间切换 */
export const togglePin = () => {
  host.pinned = !host.pinned
  if (host.pinned) host.wide = false
  persist()
}

export const setHostWidth = (value) => {
  host.width = clampWidth(value)
  persist()
}
