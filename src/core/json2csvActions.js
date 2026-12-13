// json2csv 能力的桌面端实现：纯转换、无弹框、无副作用，模型可以直接拿到 CSV。
// 键名必须与 pyapp/capabilities.py 的 actions 一致。

import { jsonToCsv } from './json2csv.js'

export const JSON2CSV_ACTIONS = ['json2csv_convert']

// CSV 可能很长，回给模型时限量：超出就只给前若干行，并说明截断，避免把上下文打爆。
const MAX_CSV_CHARS = 2400

const summarize = (result) => {
  const truncated = result.csv.length > MAX_CSV_CHARS
  return {
    ok: result.ok,
    csv: truncated ? `${result.csv.slice(0, MAX_CSV_CHARS)}…` : result.csv,
    csvTruncated: truncated,
    csvChars: result.csv.length,
    columns: result.columns,
    rowCount: result.rowCount,
    total: result.total,
    truncated: result.truncated,
    delimiter: result.delimiter,
    errors: (result.errors || []).map((error) => ({ code: error.code, message: error.message })),
  }
}

/**
 * @param {{}} ui 预留：转换不需要用户输入，这里不消费任何弹框
 */
export function createJson2csvHandlers(ui = {}) {
  void ui
  return {
    async json2csv_convert(args = {}) {
      const json = typeof args.json === 'string' ? args.json : ''
      if (!json.trim()) {
        return { ok: false, content: JSON.stringify({ ok: false, code: 'INVALID_INPUT', message: '需要一段 JSON 原文（对象或对象数组）' }) }
      }
      const delimiter = typeof args.delimiter === 'string' ? args.delimiter : ''
      if (delimiter && !['\\t', '\t', ';'].includes(delimiter)) {
        return {
          ok: false,
          content: JSON.stringify({ ok: false, code: 'INVALID_INPUT', message: 'delimiter 只支持逗号（默认）、\\t 或 ;' }),
        }
      }
      const result = jsonToCsv(json, { delimiter: delimiter === '\\t' ? '\t' : delimiter })
      return { ok: result.ok, content: JSON.stringify(summarize(result)) }
    },
  }
}
