// 弹框调用桥：把「打开弹框 → 等用户操作 → 拿结果」收口成一个 Promise。
// 每个弹框只持有一个挂起请求：新请求进来时，前一个一律按“取消”收口，避免两个 await 互等。
// 这是 core 里唯一依赖 vue 的模块：它的职责就是把弹框状态挂成响应式。

import { reactive } from 'vue'

/**
 * @param {{
 *   state?: object,          // 弹框初始字段（visible 由桥接管）
 *   onOpen?: () => void,     // 打开时回调，可用来改对话区文案
 *   onClose?: () => void,    // 收口时回调（确认或取消都会走）
 * }} options
 */
export function createDialogBridge({ state: initial = {}, onOpen = () => {}, onClose = () => {} } = {}) {
  const defaults = { ...initial }
  const state = reactive({ visible: false, ...defaults })
  let pending = null

  const reset = () => {
    for (const key of Object.keys(state)) {
      if (key !== 'visible') delete state[key]
    }
    Object.assign(state, defaults)
  }

  /**
   * 打开弹框并返回一个 Promise：用户确认给 value，取消给 null。
   * @param {object} payload 每次打开要写入 state 的字段
   */
  const ask = (payload = {}) =>
    new Promise((resolve) => {
      // 上一个请求还没收口：按取消结算，保证不会有悬空的 await
      if (pending) {
        const previous = pending
        pending = null
        previous(null)
      }
      pending = resolve
      reset()
      Object.assign(state, payload, { visible: true })
      onOpen()
    })

  /** 用户确认 / 弹框自行给出结果 */
  const settle = (value) => {
    const resolve = pending
    pending = null
    state.visible = false
    onClose()
    if (resolve) resolve(value)
  }

  /** 用户取消或直接关掉弹框 */
  const cancel = () => settle(null)

  /** 直接绑到 @update:visible：关掉即取消 */
  const onVisible = (visible) => {
    if (!visible) cancel()
  }

  return {
    state,
    ask,
    settle,
    cancel,
    onVisible,
    get pending() {
      return Boolean(pending)
    },
  }
}
