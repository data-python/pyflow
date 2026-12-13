/**
 * 助手对话的持久化：内存里是真相，SQLite 是存档。
 *
 * 为什么不直接每次 push 就写库：一轮对话里 messages 会变好几次，
 * 每变一次都开库太浪费；这里合并成一次防抖写。
 *
 * 为什么存两份：
 * - messages 是给人看的（含「工具 · 已完成」这类状态条）；
 * - wire 是发给模型的原始消息（含 tool_calls 与工具返回），续聊必须靠它，
 *   只回放 messages 会导致模型看不到自己之前调过什么。
 */
import { watch } from 'vue'

const KEY = 'chat'
const SAVE_DELAY = 800
const MAX_MESSAGES = 200
// 历史超长时整条对话没法续聊，宁可早点在界面上提示清空
const MAX_ERROR_HINT = '对话太长了，没能存进本地库；清掉一部分再继续'

const apiOf = () => (typeof window === 'undefined' ? undefined : window.pywebview?.api)

/** 存档只留最近 MAX_MESSAGES 条展示消息，wire 同步裁到同样的轮次起点 */
function trimChat({ messages = [], wire = [] }) {
  const kept = messages.length > MAX_MESSAGES ? messages.slice(-MAX_MESSAGES) : messages
  if (kept.length === messages.length) return { messages: kept, wire }
  // 截断点要落在「用户发言」之后：从中途切会让首条变成孤立的助手消息
  const firstUser = kept.findIndex((item) => item.role === 'user')
  return { messages: firstUser > 0 ? kept.slice(firstUser) : kept, wire: [] }
}

/**
 * 读存档。返回 { messages, wire } 或 null（没存过 / 读不出来）。
 * 读失败一律当没存过：恢复历史不是关键路径，不能挡住开聊。
 */
export async function loadChat(api = apiOf()) {
  if (typeof api?.uiStateGet !== 'function') return null
  try {
    const res = await api.uiStateGet(KEY)
    if (!res?.ok || !res.value || typeof res.value !== 'object') return null
    const messages = Array.isArray(res.value.messages) ? res.value.messages : []
    const messagesOk = messages.every((item) => item && typeof item.role === 'string' && typeof item.content === 'string')
    if (!messagesOk) return null
    const wire = Array.isArray(res.value.wire) ? res.value.wire : []
    return { messages, wire, updatedAt: res.updatedAt || 0 }
  } catch {
    return null
  }
}

export async function saveChat(api, { messages, wire }) {
  if (typeof api?.uiStateSet !== 'function') return { ok: false, error: '当前环境不能保存对话' }
  const trimmed = trimChat({ messages, wire })
  try {
    const res = await api.uiStateSet(KEY, { messages: trimmed.messages, wire: trimmed.wire })
    if (!res?.ok) {
      return {
        ok: false,
        error: res?.errorCode === 'TOO_LARGE' ? MAX_ERROR_HINT : (res?.error || '保存对话失败'),
      }
    }
    return { ok: true }
  } catch (e) {
    return { ok: false, error: e?.message || String(e) }
  }
}

export async function clearChat(api = apiOf()) {
  if (typeof api?.uiStateClear !== 'function') return { ok: false }
  try {
    return await api.uiStateClear(KEY)
  } catch (e) {
    return { ok: false, error: e?.message || String(e) }
  }
}

/**
 * 挂到组件上：messages / wire 一变就排队保存，连点几次只写最后一次。
 * 返回 stop()，组件卸载时调，避免把定时器留着。
 */
export function watchChat(apiOfFn, getState, onError = () => {}) {
  let timer = 0
  let saving = false
  let dirty = false

  const flush = async () => {
    if (saving) {
      dirty = true
      return
    }
    saving = true
    const { messages, wire } = getState()
    const result = await saveChat(apiOfFn(), { messages, wire })
    saving = false
    if (!result.ok && result.error) onError(result.error)
    if (dirty) {
      dirty = false
      timer = setTimeout(flush, SAVE_DELAY)
    }
  }

  // 深监听：同样是 5 条消息，内容被改写（比如首条欢迎语换成能力列表）也要落盘
  const stop = watch(
    () => getState().messages,
    () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(flush, SAVE_DELAY)
    },
    { deep: true },
  )

  return {
    stop: () => {
      if (timer) clearTimeout(timer)
      stop()
    },
    /** 用户主动结束一轮时立刻写，躲开防抖窗口；关窗口前也走这里 */
    flushNow: () => {
      if (timer) clearTimeout(timer)
      return flush()
    },
  }
}
