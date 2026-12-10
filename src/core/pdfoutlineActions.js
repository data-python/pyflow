// pdfoutline 能力的桌面端实现：读 PDF 书签（只读），解析与层级还原都在 Python
// （pyapp/utils/p93_pdf_outline_utils.py）。这里只做入参校验与结果摘要。
// 键名必须与 pyapp/capabilities.py 的 actions 一致，tests/python/test_capabilities.py 会核对。

export const PDFOUTLINE_ACTIONS = ['pdfoutline_read']

const MAX_SUMMARY_CHARS = 2600
const MAX_LINES = 200

const failure = (code, message, extra = {}) =>
  JSON.stringify({ ok: false, code, message, ...extra })

const getApi = () => window.pywebview?.api
const hasApi = () => typeof getApi()?.pdfOutlines === 'function'

// 大纲按行裁：整本书的书签动辄上千行，全塞进上下文既费 token 也没用。
const summarize = (text) => {
  const raw = typeof text === 'string' ? text : ''
  const lines = raw ? raw.split('\n').filter((line) => line.trim()) : []
  let kept = lines.slice(0, MAX_LINES)
  let body = {
    ok: true,
    count: lines.length,
    outline: kept.join('\n'),
    omitted: Math.max(lines.length - kept.length, 0),
  }
  while (kept.length > 1 && JSON.stringify(body).length > MAX_SUMMARY_CHARS) {
    kept = kept.slice(0, Math.floor(kept.length / 2))
    body = {
      ok: true,
      count: lines.length,
      outline: kept.join('\n'),
      omitted: Math.max(lines.length - kept.length, 0),
    }
  }
  return JSON.stringify(body)
}

/**
 * @param {{}} _ui 该能力不需要弹框，参数保留是为了和注册表工厂签名一致。
 */
export function createPdfoutlineHandlers(_ui = {}) {
  return {
    async pdfoutline_read(args = {}) {
      const pdfPath = typeof args.pdfPath === 'string' ? args.pdfPath.trim() : ''
      if (!pdfPath) {
        return { ok: false, content: failure('INVALID_INPUT', '需要 PDF 的绝对路径') }
      }
      if (!hasApi()) {
        return { ok: false, content: failure('NO_UI', '当前环境没有桌面接口（只在桌面端可用），没有读 PDF') }
      }
      let text = ''
      try {
        text = await getApi().pdfOutlines(pdfPath)
      } catch (error) {
        return { ok: false, content: failure('READ_FAILED', String(error?.message || error)) }
      }
      if (typeof text !== 'string') {
        return {
          ok: false,
          content: failure('READ_FAILED', text?.error?.message || '读不出这份 PDF 的书签'),
        }
      }
      return { ok: true, content: summarize(text) }
    },
  }
}
