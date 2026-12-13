// rename 能力的桌面端实现：模板与冲突校验都在 Python（p17_rename.plan），
// 这一层只做入参校验、把请求交给弹框、把结果收成模型能读的摘要。
// 键名必须与 pyapp/capabilities.py 的 actions 一致，tests/python/test_capabilities.py 会核对。

export const RENAME_ACTIONS = ['rename_collect', 'rename_apply']

// 预览最多回这么多条对照：整批几百个文件时，模型看前几条足够判断规则对不对。
const MAX_PREVIEW_ROWS = 12
// 摘要整体长度上限，超了先砍行再砍到 0 行，绝不把整批对照倒进上下文。
const MAX_SUMMARY_CHARS = 2600

const failure = (code, message, extra = {}) =>
  JSON.stringify({ ok: false, code, message, ...extra })

const row = (entry) => ({
  name: entry?.name || '',
  targetName: entry?.targetName || '',
  changed: Boolean(entry?.changed),
})

const build = (payload, limit) => {
  const entries = Array.isArray(payload?.entries) ? payload.entries : []
  const errors = Array.isArray(payload?.errors) ? payload.errors : []
  return {
    ok: Boolean(payload?.ok),
    planId: payload?.planId || '',
    total: entries.length,
    changed: Number(payload?.changed || 0),
    rows: entries.slice(0, limit).map(row),
    rowsOmitted: Math.max(entries.length - limit, 0),
    errors: errors.slice(0, 5).map((error) => ({
      kind: error?.kind || '',
      message: error?.message || '',
      path: error?.path || '',
    })),
    errorsOmitted: Math.max(errors.length - 5, 0),
  }
}

const summarizePlan = (payload) => {
  let limit = Math.min(MAX_PREVIEW_ROWS, (payload?.entries || []).length)
  let body = build(payload, limit)
  while (limit > 0 && JSON.stringify(body).length > MAX_SUMMARY_CHARS) {
    limit = Math.floor(limit / 2)
    body = build(payload, limit)
  }
  if (JSON.stringify(body).length > MAX_SUMMARY_CHARS) {
    body = { ...body, rows: [], rowsOmitted: (payload?.entries || []).length }
  }
  return JSON.stringify(body)
}

const summarizeApply = (payload) =>
  JSON.stringify({
    ok: Boolean(payload?.ok),
    batchId: payload?.batchId || '',
    total: Number(payload?.total || 0),
    empty: Boolean(payload?.empty),
    message: payload?.message || '',
    errors: (payload?.errors || []).slice(0, 5),
    errorsOmitted: Math.max((payload?.errors || []).length - 5, 0),
  })

/**
 * @param {{
 *   askRename?: (payload: {
 *     mode: 'preview' | 'apply',
 *     paths: string[],
 *     template: string,
 *     purpose: string,
 *     planId: string,
 *   }) => Promise<object|null>,
 * }} ui
 *   askRename：打开重命名弹框。preview 模式填模板看对照，apply 模式确认后落盘；
 *   用户取消或直接关掉返回 null。
 */
export function createRenameHandlers(ui = {}) {
  return {
    async rename_collect(args = {}) {
      const paths = Array.isArray(args.paths)
        ? args.paths.filter((item) => typeof item === 'string' && item.trim())
        : []
      if (!paths.length) {
        return { ok: false, content: failure('INVALID_INPUT', '需要要改名的文件绝对路径列表') }
      }
      if (typeof ui?.askRename !== 'function') {
        return { ok: false, content: failure('NO_UI', '当前环境没有重命名弹框（只在桌面端可用），未做任何改动') }
      }

      let outcome = null
      try {
        outcome = await ui.askRename({
          mode: 'preview',
          paths,
          template: typeof args.template === 'string' ? args.template : '',
          purpose: typeof args.purpose === 'string' ? args.purpose.slice(0, 200) : '',
          planId: '',
        })
      } catch (error) {
        return { ok: false, content: failure('UI_ERROR', String(error?.message || error)) }
      }
      if (!outcome) {
        return { ok: false, declined: true, content: failure('DECLINED', '用户在重命名弹窗里取消了，没有改动任何文件') }
      }
      return { ok: Boolean(outcome.ok), content: summarizePlan(outcome) }
    },

    async rename_apply(args = {}) {
      if (typeof ui?.askRename !== 'function') {
        return { ok: false, content: failure('NO_UI', '当前环境没有重命名弹框（只在桌面端可用），未做任何改动') }
      }

      let outcome = null
      try {
        outcome = await ui.askRename({
          mode: 'apply',
          paths: [],
          template: '',
          purpose: typeof args.purpose === 'string' ? args.purpose.slice(0, 200) : '',
          planId: typeof args.planId === 'string' ? args.planId : '',
        })
      } catch (error) {
        return { ok: false, content: failure('UI_ERROR', String(error?.message || error)) }
      }
      if (!outcome) {
        return { ok: false, declined: true, content: failure('DECLINED', '用户在确认弹窗里取消了，没有改动任何文件') }
      }
      if (outcome.needConfirm) {
        // 弹框没走完确认流程就回结果：一律不认，别让模型以为已经落盘
        return { ok: false, content: failure('NEED_CONFIRM', '改名还没经过用户确认，没有改动任何文件') }
      }
      return { ok: Boolean(outcome.ok), content: summarizeApply(outcome) }
    },
  }
}
