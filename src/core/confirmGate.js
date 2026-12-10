// 危险动作的两段式确认：先探测（probe），需要确认就停住，用户点头后再执行（commit）。
// 只认后端返回的 needConfirm，绝不在代码里“自动重发一次”——落库这类动作必须由人点。
// 状态机：idle → running → confirming → running → done（任意阶段出错回到 idle 并带 error）

import { reactive } from 'vue'

/**
 * @param {{
 *   probe: () => Promise<object>,        // 第一次尝试（如 confirmWrite=false）
 *   commit: () => Promise<object>,       // 用户确认后的第二次（如 confirmWrite=true）
 *   needConfirm: (result: object) => boolean,  // 判定是否要二次确认，默认读 result.needConfirm
 *   keyword: (result: object) => string,       // 二次确认条上展示的动作关键字
 * }} options
 */
export function createConfirmGate({ probe, commit, needConfirm, keyword } = {}) {
  const state = reactive({ phase: 'idle', keyword: '', error: '', result: null })

  const wantsConfirm = needConfirm || ((result) => Boolean(result?.needConfirm))
  const keywordOf = keyword || ((result) => String(result?.keyword || ''))

  const fail = (error) => {
    state.error = String(error?.message || error)
    state.phase = 'idle'
    return { ok: false, error: state.error }
  }

  /** 第一步：探测。需要确认就停在 confirming，等用户点 accept()。 */
  async function start() {
    if (state.phase === 'running') return null
    state.phase = 'running'
    state.error = ''
    state.result = null
    state.keyword = ''
    try {
      const first = await probe()
      if (wantsConfirm(first)) {
        state.phase = 'confirming'
        state.keyword = keywordOf(first)
        return { needConfirm: true, keyword: state.keyword }
      }
      state.result = first
      state.phase = 'done'
      return first
    } catch (error) {
      return fail(error)
    }
  }

  /** 第二步：用户点了“确认并提交”才走这里。 */
  async function accept() {
    if (state.phase !== 'confirming') return null
    state.phase = 'running'
    try {
      const result = await commit()
      state.result = result
      state.keyword = ''
      state.phase = 'done'
      return result
    } catch (error) {
      return fail(error)
    }
  }

  /** 用户点“再想想”：退回到确认前，什么都不执行。 */
  function decline() {
    if (state.phase !== 'confirming') return
    state.phase = 'idle'
    state.keyword = ''
  }

  /** 关掉弹框 / 换一条 SQL 时重置 */
  function reset() {
    state.phase = 'idle'
    state.keyword = ''
    state.error = ''
    state.result = null
  }

  return { state, start, accept, decline, reset }
}
