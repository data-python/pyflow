// JSON 数组 → CSV 文本（纯函数，不读文件、不写文件），供 AI 助手与页面共用。
// 口径：顶层是对象数组；单个对象当成一行；标量数组按 value 一列；
// 字段按出现顺序做表头（不同对象字段不一致也能对齐），嵌套值转成 JSON 字符串。
// 单元格一律按 RFC 4180 转义：含分隔符、引号、换行就加引号并把引号翻倍。

export const MAX_ROWS = 5000

const DELIMITERS = { ',': ',', '\t': '\t', ';': ';' }

const cellText = (value) => {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return JSON.stringify(value)
}

const escapeCell = (text, delimiter) => {
  if (text === '') return ''
  const needsQuote = text.includes('"') || text.includes('\n') || text.includes('\r') || text.includes(delimiter)
  return needsQuote ? `"${text.replace(/"/g, '""')}"` : text
}

const fail = (code, message) => ({ ok: false, csv: '', columns: [], rowCount: 0, truncated: false, errors: [{ code, message }] })

/**
 * @param {string} text JSON 原文
 * @param {{delimiter?: string, withBom?: boolean}} options delimiter 支持 , / \t / ;；withBom 给 Excel 用
 */
export function jsonToCsv(text, options = {}) {
  const raw = typeof text === 'string' ? text.trim() : ''
  if (!raw) return fail('EMPTY', '需要一段 JSON 原文')

  const delimiter = DELIMITERS[options.delimiter] || ','
  let data
  try {
    data = JSON.parse(raw)
  } catch (error) {
    return fail('INVALID_JSON', `JSON 解析失败：${error.message}`)
  }

  if (data === null || data === undefined) return fail('EMPTY', 'JSON 是 null，没有可转换的数据')
  const rowsRaw = Array.isArray(data) ? data : [data]
  if (!rowsRaw.length) return fail('EMPTY_ARRAY', 'JSON 数组是空的，没有可转换的数据')

  // 标量数组（[1, 2, 3]）当作一列 value；对象数组按字段名展开
  const isScalar = (item) => item === null || typeof item !== 'object'
  const columns = []
  const records = rowsRaw.map((item) => {
    if (isScalar(item)) {
      if (!columns.length) columns.push('value')
      return { value: item }
    }
    const record = {}
    for (const key of Object.keys(item)) {
      if (!columns.includes(key)) columns.push(key)
      record[key] = item[key]
    }
    return record
  })

  if (!columns.length) return fail('NO_COLUMNS', '没解析出任何字段，检查 JSON 结构')

  const truncated = records.length > MAX_ROWS
  const useRecords = truncated ? records.slice(0, MAX_ROWS) : records

  const lines = [columns.map((column) => escapeCell(column, delimiter)).join(delimiter)]
  for (const record of useRecords) {
    lines.push(columns.map((column) => escapeCell(cellText(record[column]), delimiter)).join(delimiter))
  }

  const csv = `${options.withBom ? '\uFEFF' : ''}${lines.join('\r\n')}`
  return {
    ok: true,
    csv,
    columns,
    rowCount: useRecords.length,
    total: records.length,
    truncated,
    maxRows: MAX_ROWS,
    delimiter,
    errors: [],
  }
}
