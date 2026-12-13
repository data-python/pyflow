// excel2csv 能力的桌面端实现：一个 xlsx 里可能有好几个 sheet，先预检让用户挑，
// 再把选中的 sheet 逐个写成 CSV（pyapp/samples/p17_excel_csv.py）。
// 写盘前必须选输出目录并确认，这一层只管校验入参、开面板、把结果收成人话。
// 键名必须与 pyapp/core/capabilities.py 的 actions 一致，tests/python/test_capabilities.py 会核对。

export const EXCELCSV_ACTIONS = ['excel2csv_estimate', 'excel2csv_convert']

const failure = (code, message, extra = {}) =>
  JSON.stringify({ ok: false, code, message, ...extra })

const getApi = () => window.pywebview?.api
const hasApi = () => typeof getApi()?.excelCsv === 'function'

// 后端错误是 {kind, message, path?, sheet?, coord?}，按「消息（位置）」收成一句
const errorText = (outcome) => {
  const detail = outcome?.error
  if (!detail) return '转换失败'
  if (typeof detail === 'string') return detail
  const where = [detail.path, detail.sheet, detail.coord].filter(Boolean).join(' / ')
  const message = String(detail.message || detail.kind || '转换失败')
  return where ? `${message}（${where}）` : message
}

const pathsOf = (value) =>
  Array.isArray(value) ? value.filter((item) => typeof item === 'string' && item.trim()) : []

const sheetsOf = (item) =>
  Array.isArray(item?.sheets)
    ? item.sheets.map((sheet) => ({
        name: String(sheet?.name || ''),
        visible: Boolean(sheet?.visible),
        rows: Number(sheet?.rows || 0),
        cols: Number(sheet?.cols || 0),
      }))
    : []

const summarizeConvert = (outcome) => {
  const outputs = Array.isArray(outcome?.outputs) ? outcome.outputs : []
  return JSON.stringify({
    ok: Boolean(outcome?.ok),
    files: outputs.length,
    outputs,
    sheets: Number(outcome?.totalSheets || 0),
    rows: Number(outcome?.processedRows || 0),
    message: outcome?.ok ? '' : errorText(outcome),
  })
}

/**
 * @param {{
 *   askExcelCsv?: (payload: { paths: string[], purpose: string }) => Promise<object|null>,
 * }} ui
 *   askExcelCsv：打开转换面板，用户挑 sheet 与输出目录、确认后返回后端结果；取消返回 null。
 */
export function createExcelCsvHandlers(ui = {}) {
  return {
    async excel2csv_estimate(args = {}) {
      const paths = pathsOf(args.paths)
      if (!paths.length) {
        return { ok: false, content: failure('INVALID_INPUT', '需要要转换的 xlsx 绝对路径数组') }
      }
      if (!hasApi()) {
        return { ok: false, content: failure('NO_UI', '当前环境没有桌面接口（只在桌面端可用），没有读文件') }
      }
      let res = null
      try {
        res = await getApi().excelCsv('preview', { paths })
      } catch (error) {
        return { ok: false, content: failure('UI_ERROR', String(error?.message || error)) }
      }
      if (!res?.ok) {
        return { ok: false, content: failure('EXCEL2CSV_FAILED', errorText(res)) }
      }
      return {
        ok: true,
        content: JSON.stringify({
          ok: true,
          files: (res.files || []).map((item) => ({ path: item.path, sheets: sheetsOf(item) })),
          totalSheets: Number(res.totalSheets || (res.defaults || []).length),
        }),
      }
    },

    async excel2csv_convert(args = {}) {
      const paths = pathsOf(args.paths)
      if (!paths.length) {
        return { ok: false, content: failure('INVALID_INPUT', '需要要转换的 xlsx 绝对路径数组') }
      }
      if (typeof ui?.askExcelCsv !== 'function') {
        return { ok: false, content: failure('NO_UI', '当前环境没有转换面板（只在桌面端可用），没有写任何文件') }
      }

      let outcome = null
      try {
        outcome = await ui.askExcelCsv({
          paths,
          purpose: typeof args.purpose === 'string' ? args.purpose.slice(0, 200) : '',
        })
      } catch (error) {
        return { ok: false, content: failure('UI_ERROR', String(error?.message || error)) }
      }
      if (!outcome) {
        return { ok: false, declined: true, content: failure('DECLINED', '用户在转换面板里取消了，没有写任何文件') }
      }
      if (outcome.needConfirm) {
        // 面板没走完确认就回结果：一律不认，别让模型以为已经落盘
        return { ok: false, content: failure('NEED_CONFIRM', '还没经过用户确认，没有写任何文件') }
      }
      return { ok: Boolean(outcome.ok), content: summarizeConvert(outcome) }
    },
  }
}
