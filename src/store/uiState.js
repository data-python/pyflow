/**
 * 界面状态的统一入口（落在 <配置目录>/ui_state.sqlite3）。
 *
 * 为什么不是各模块自己拼 window.pywebview.api.uiStateGet：
 * - pywebview 的 api 对象先挂上、方法后注入，App 一挂载就读会读空，要统一等待；
 * - 「读不到 / 读失败」的语义要一致：一律当没存过，让调用方走默认值，不冒错误；
 * - 白名单由后端把关（见 pyapp/p12_ui_state.py 的 KEYS），前端新增键得两边一起加。
 *
 * localStorage 只留作首帧同步初始化与后端不可用时的兜底，真身是这份库——
 * localStorage 落在 webview profile 里，「清除站点数据」和换 PYFLOW_HOME 都会抹掉它。
 */

export const apiOf = () => (typeof window === 'undefined' ? undefined : window.pywebview?.api)

/**
 * 等 pywebview 把方法注入进来。
 *
 * pywebview 6 的 api 对象先挂上、方法后注入，所以「api 存在」不等于「能调」。
 * 以 `pywebviewready` 事件为主（真实桌面端一注入就 resolve），
 * 再配 3×100ms 轮询兜底；等不到就按「没有后端」降级——界面永远不该被持久化卡住。
 *
 * @param {Function} ready 以 api 为参数，返回 true 表示可以用了
 */
export function waitApi(ready, { tries = 3, delay = 100 } = {}) {
  return new Promise((resolve) => {
    if (typeof window === 'undefined') return resolve(false)
    if (ready(apiOf())) return resolve(true)
    let left = tries
    const tick = () => {
      if (ready(apiOf())) return resolve(true)
      if (--left <= 0) return resolve(ready(apiOf()))
      setTimeout(tick, delay)
    }
    window.addEventListener('pywebviewready', () => resolve(ready(apiOf())), { once: true })
    tick()
  })
}

const canRead = (api) => typeof api?.uiStateGet === 'function'
const canWrite = (api) => typeof api?.uiStateSet === 'function'

/**
 * 读一条界面状态。
 * 返回 { ok, value, fresh }：
 * - fresh=true 表示后端确实没有记录（首次安装 / 刚升级），调用方可以把本地旧数据推上去做一次性迁移；
 * - ok=false 表示读不到（后端不在、方法没注入、库读坏了），前端应当直接走默认值。
 */
export async function loadUiState(key, api = apiOf(), { wait = true } = {}) {
  // wait=false 给「用户已经点开面板、桥早就注入好了」的路径用：
  // 这类调用不该为了一个可能永远不来的方法空等降级超时，读不到就用本地兜底。
  if (wait && !canRead(api)) await waitApi(canRead)
  const target = apiOf()
  if (!canRead(target)) return { ok: false, value: null, fresh: false }
  try {
    const res = await target.uiStateGet(key)
    if (!res?.ok) return { ok: false, value: null, fresh: false }
    return { ok: true, value: res.value, fresh: res.value === null }
  } catch {
    return { ok: false, value: null, fresh: false }
  }
}

/** 写一条；失败返回 false，不抛——界面偏好写失败不该打断主流程。 */
export function saveUiState(key, payload, api = apiOf()) {
  if (!canWrite(api)) return Promise.resolve(false)
  try {
    return Promise.resolve(api.uiStateSet(key, payload))
      .then((res) => Boolean(res?.ok))
      .catch(() => false)
  } catch {
    return Promise.resolve(false)
  }
}

/** 删一条；用于「清空后重启不该又回来」。 */
export function clearUiState(key, api = apiOf()) {
  if (typeof api?.uiStateClear !== 'function') return Promise.resolve(false)
  try {
    return Promise.resolve(api.uiStateClear(key))
      .then((res) => Boolean(res?.ok))
      .catch(() => false)
  } catch {
    return Promise.resolve(false)
  }
}
