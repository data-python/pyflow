// pdf 能力的桌面端实现：合并 / 拆分 / 旋转都落到 pdfOp（pyapp/samples/p17_pdf_tools.py），
// 落盘前要用户挑输出位置并确认，这一层只管校验入参、开面板、把结果收成人话。
// 键名必须与 pyapp/capabilities.py 的 actions 一致，tests/python/test_capabilities.py 会核对。

export const PDF_ACTIONS = ['pdf_estimate', 'pdf_merge', 'pdf_split', 'pdf_rotate']

const failure = (code, message, extra = {}) =>
  JSON.stringify({ ok: false, code, message, ...extra })

const getApi = () => window.pywebview?.api
const hasApi = () => typeof getApi()?.pdfOp === 'function'

// 后端错误形状不统一（字符串 / {kind,message}），收口成一句人话
const errorText = (outcome) => {
  const raw = outcome?.error
  if (typeof raw === 'string' && raw.trim()) return raw
  if (raw && typeof raw === 'object') return String(raw.message || raw.kind || 'PDF 操作失败')
  return 'PDF 操作失败'
}

const pathsOf = (value) =>
  Array.isArray(value) ? value.filter((item) => typeof item === 'string' && item.trim()) : []

const summarizeWrite = (outcome) =>
  JSON.stringify({
    ok: Boolean(outcome?.ok),
    output: outcome?.output || '',
    pages: Number(outcome?.pagesTotal || outcome?.pages || 0),
    message: outcome?.message || (outcome?.ok ? '' : errorText(outcome)),
  })

/**
 * @param {{
 *   askPdf?: (payload: {
 *     op: 'merge'|'split'|'rotate',
 *     files: string[],
 *     file: string,
 *     ranges: string,
 *     angle: number|null,
 *     output: string,
 *     purpose: string,
 *   }) => Promise<object|null>,
 * }} ui
 *   askPdf：打开 PDF 操作面板，用户选输出并确认后返回后端结果；取消或直接收起返回 null。
 */
export function createPdfHandlers(ui = {}) {
  const write = async (op, payload, purpose) => {
    if (typeof ui?.askPdf !== 'function') {
      return { ok: false, content: failure('NO_UI', '当前环境没有 PDF 操作面板（只在桌面端可用），没有写任何文件') }
    }
    let outcome = null
    try {
      outcome = await ui.askPdf({ op, purpose, ...payload })
    } catch (error) {
      return { ok: false, content: failure('UI_ERROR', String(error?.message || error)) }
    }
    if (!outcome) {
      return { ok: false, declined: true, content: failure('DECLINED', '用户在 PDF 面板里取消了，没有写任何文件') }
    }
    if (outcome.needConfirm) {
      // 面板没走完确认就回结果：一律不认，别让模型以为已经落盘
      return { ok: false, content: failure('NEED_CONFIRM', '还没经过用户确认，没有写任何文件') }
    }
    return { ok: Boolean(outcome.ok), content: summarizeWrite(outcome) }
  }

  return {
    async pdf_estimate(args = {}) {
      const files = pathsOf(args.files)
      if (!files.length) {
        return { ok: false, content: failure('INVALID_INPUT', '需要要看的 PDF 绝对路径数组') }
      }
      if (!hasApi()) {
        return { ok: false, content: failure('NO_UI', '当前环境没有桌面接口（只在桌面端可用），没有读文件') }
      }
      let res = null
      try {
        res = await getApi().pdfOp('estimate', { files })
      } catch (error) {
        return { ok: false, content: failure('UI_ERROR', String(error?.message || error)) }
      }
      if (!res?.ok) {
        return { ok: false, content: failure('PDF_FAILED', errorText(res)) }
      }
      return {
        ok: true,
        content: JSON.stringify({ ok: true, totalPages: res.totalPages, files: res.files || [] }),
      }
    },

    async pdf_merge(args = {}) {
      const files = pathsOf(args.files)
      if (files.length < 2) {
        return { ok: false, content: failure('INVALID_INPUT', '合并至少要两份 PDF') }
      }
      return write('merge', {
        files,
        file: '',
        ranges: '',
        angle: null,
        output: typeof args.output === 'string' ? args.output.trim() : '',
      }, typeof args.purpose === 'string' ? args.purpose.slice(0, 200) : '')
    },

    async pdf_split(args = {}) {
      const file = typeof args.file === 'string' ? args.file.trim() : ''
      if (!file) {
        return { ok: false, content: failure('INVALID_INPUT', '需要源 PDF 的绝对路径') }
      }
      const ranges = typeof args.ranges === 'string' ? args.ranges.trim() : ''
      if (!ranges) {
        return { ok: false, content: failure('INVALID_INPUT', '需要页码范围，如 1-3,5') }
      }
      return write('split', {
        files: [],
        file,
        ranges,
        angle: null,
        output: typeof args.output === 'string' ? args.output.trim() : '',
      }, typeof args.purpose === 'string' ? args.purpose.slice(0, 200) : '')
    },

    async pdf_rotate(args = {}) {
      const file = typeof args.file === 'string' ? args.file.trim() : ''
      if (!file) {
        return { ok: false, content: failure('INVALID_INPUT', '需要源 PDF 的绝对路径') }
      }
      const angle = Number(args.angle)
      if (!Number.isInteger(angle) || angle === 0 || angle % 90 !== 0 || Math.abs(angle) > 360) {
        return { ok: false, content: failure('INVALID_INPUT', '旋转角只能是 90 的整数倍（-360～360，且不为 0）') }
      }
      return write('rotate', {
        files: [],
        file,
        ranges: typeof args.ranges === 'string' ? args.ranges.trim() : '',
        angle,
        output: typeof args.output === 'string' ? args.output.trim() : '',
      }, typeof args.purpose === 'string' ? args.purpose.slice(0, 200) : '')
    },
  }
}
