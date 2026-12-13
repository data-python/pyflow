// excelmerge 能力的桌面端实现：预检直连桌面接口，落盘交给弹窗（选输出 + 确认），
// 这一层只做入参校验与结果摘要，合并规则全在 Python（pyapp/p17_excel_merge.py）。
// 键名必须与 pyapp/capabilities.py 的 actions 一致，tests/python/test_capabilities.py 会核对。

export const EXCELMERGE_ACTIONS = ['excelmerge_preview', 'excelmerge_merge']

// 文件清单只回前几条：50 个文件全列出来既费上下文也没必要，用 filesOmitted 交代。
const MAX_FILES = 8
const MAX_PROBLEMS = 5
const MAX_SUMMARY_CHARS = 2600

const failure = (code, message, extra = {}) =>
  JSON.stringify({ ok: false, code, message, ...extra })

const getApi = () => window.pywebview?.api
const hasApi = () => typeof getApi()?.excelMerge === 'function'

const brief = (file) => ({
  path: file?.path || '',
  sheet: file?.sheet || '',
  columns: Number(file?.columns || 0),
  rows: Number(file?.rows || 0),
  problems: (file?.problems || []).length,
})

const problem = (item) => ({
  kind: item?.kind || '',
  path: item?.path || '',
  sheet: item?.sheet || '',
  coord: item?.coord || '',
  message: item?.message || '',
})

const buildPreview = (payload, limit) => {
  const files = Array.isArray(payload?.files) ? payload.files : []
  const problems = Array.isArray(payload?.problems) ? payload.problems : []
  return {
    ok: Boolean(payload?.ok),
    planId: payload?.planId || '',
    columns: payload?.columns || [],
    totalRows: Number(payload?.totalRows || 0),
    files: files.slice(0, limit).map(brief),
    filesOmitted: Math.max(files.length - limit, 0),
    problems: problems.slice(0, MAX_PROBLEMS).map(problem),
    problemsOmitted: Math.max(problems.length - MAX_PROBLEMS, 0),
    next: payload?.ok ? '预检通过，可以让用户确认输出位置后汇总' : '先修掉 problems 再重试',
  }
}

const summarizePreview = (payload) => {
  let limit = Math.min(MAX_FILES, (payload?.files || []).length)
  let body = buildPreview(payload, limit)
  while (limit > 0 && JSON.stringify(body).length > MAX_SUMMARY_CHARS) {
    limit = Math.floor(limit / 2)
    body = buildPreview(payload, limit)
  }
  if (JSON.stringify(body).length > MAX_SUMMARY_CHARS) {
    body = { ...body, files: [], filesOmitted: (payload?.files || []).length }
  }
  return JSON.stringify(body)
}

// 后端错误形状不统一（字符串 / {message}），这里收口成一句人话，别把对象甩给模型
const errorText = (outcome) => {
  const raw = outcome?.error
  if (typeof raw === 'string' && raw.trim()) return raw
  if (raw && typeof raw === 'object') return String(raw.message || raw.kind || '汇总失败')
  return '汇总失败'
}

const summarizeMerge = (outcome) =>
  JSON.stringify({
    ok: Boolean(outcome?.ok),
    output: outcome?.output || '',
    rows: Number(outcome?.rows || 0),
    columns: Number(outcome?.columns || 0),
    elapsedMs: outcome?.elapsedMs,
    message: outcome?.message || (outcome?.ok ? '' : errorText(outcome)),
    error: outcome?.ok ? undefined : errorText(outcome),
  })

/**
 * @param {{
 *   askExcelMerge?: (payload: {
 *     planId: string,
 *     output: string,
 *     purpose: string,
 *     columns: string[],
 *     totalRows: number,
 *     files: number,
 *   }) => Promise<object|null>,
 * }} ui
 *   askExcelMerge：打开汇总弹窗，用户挑输出位置并确认后返回后端结果；取消或直接关掉返回 null。
 */
export function createExcelmergeHandlers(ui = {}) {
  return {
    async excelmerge_preview(args = {}) {
      const files = Array.isArray(args.files)
        ? args.files.filter((item) => typeof item === 'string' && item.trim())
        : []
      if (!files.length) {
        return { ok: false, content: failure('INVALID_INPUT', '需要要合并的 .xlsx 绝对路径数组') }
      }
      const sheets = args.sheets && typeof args.sheets === 'object' && !Array.isArray(args.sheets)
        ? args.sheets
        : {}
      if (!hasApi()) {
        return { ok: false, content: failure('NO_UI', '当前环境没有桌面接口（只在桌面端可用），没有做预检') }
      }
      let payload = null
      try {
        payload = await getApi().excelMerge('preview', { files, sheets })
      } catch (error) {
        return { ok: false, content: failure('UI_ERROR', String(error?.message || error)) }
      }
      return { ok: Boolean(payload?.ok), content: summarizePreview(payload) }
    },

    async excelmerge_merge(args = {}) {
      const planId = typeof args.planId === 'string' ? args.planId.trim() : ''
      if (!planId) {
        return { ok: false, content: failure('INVALID_INPUT', '需要 excelmerge_preview 返回的 planId') }
      }
      if (typeof ui?.askExcelMerge !== 'function') {
        return { ok: false, content: failure('NO_UI', '当前环境没有汇总弹窗（只在桌面端可用），没有写任何文件') }
      }

      // 先把计划读回来再开弹窗：计划过期/不存在时不必打扰用户
      let plan = null
      try {
        plan = await getApi().excelMerge('inspect', { planId })
      } catch (error) {
        return { ok: false, content: failure('UI_ERROR', String(error?.message || error)) }
      }
      if (!plan?.ok) {
        return {
          ok: false,
          content: failure('PLAN_EXPIRED', plan?.error?.message || '计划不存在或已过期，请重新预检', { planId }),
        }
      }

      let outcome = null
      try {
        outcome = await ui.askExcelMerge({
          planId,
          output: typeof args.output === 'string' ? args.output : '',
          purpose: typeof args.purpose === 'string' ? args.purpose.slice(0, 200) : '',
          columns: Array.isArray(plan.columns) ? plan.columns : [],
          totalRows: Number(plan.totalRows || 0),
          files: (plan.files || []).length,
        })
      } catch (error) {
        return { ok: false, content: failure('UI_ERROR', String(error?.message || error)) }
      }
      if (!outcome) {
        return { ok: false, declined: true, content: failure('DECLINED', '用户在汇总弹窗里取消了，没有写任何文件') }
      }
      if (outcome.needConfirm) {
        // 弹窗没走完确认就回结果：一律不认，别让模型以为已经落盘
        return { ok: false, content: failure('NEED_CONFIRM', '汇总还没经过用户确认，没有写任何文件') }
      }
      return { ok: Boolean(outcome.ok), content: summarizeMerge(outcome) }
    },
  }
}
