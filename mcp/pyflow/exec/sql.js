// SQL 文本处理与结果收敛：与桌面端 p22_mysql_exec.py 的语义保持一致，
// 但 MCP 侧只需要分类、单元格转换和行数上限，不复制连接配置存储。

export const MAX_ROWS = 500
export const MAX_CELL_CHARS = 2000
export const MAX_SQL_CHARS = 200000

const READ_KEYWORDS = new Set(['select', 'show', 'desc', 'describe', 'explain', 'help'])

/**
 * 剥掉注释与字符串内容，只留结构字符，用于判首关键字和数语句条数。
 * 与 Python 版 _scan_sql 同一套规则，保证桌面和 MCP 对同一条 SQL 的分类一致。
 */
export function stripSql(sql) {
  const text = String(sql || '')
  const out = []
  let i = 0
  const n = text.length
  let quote = ''
  while (i < n) {
    const ch = text[i]
    if (quote) {
      if (ch === quote) {
        if (i + 1 < n && text[i + 1] === quote && (quote === "'" || quote === '"')) {
          i += 2
          continue
        }
        quote = ''
      } else if (ch === '\\' && (quote === "'" || quote === '"')) {
        i += 2
        continue
      }
      out.push(' ')
      i += 1
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch
      out.push(' ')
      i += 1
      continue
    }
    if (ch === '-' && i + 1 < n && text[i + 1] === '-' && (i + 2 >= n || /\s/.test(text[i + 2]))) {
      while (i < n && text[i] !== '\n') i += 1
      out.push(' ')
      continue
    }
    if (ch === '#') {
      while (i < n && text[i] !== '\n') i += 1
      out.push(' ')
      continue
    }
    if (ch === '/' && i + 1 < n && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      i = end < 0 ? n : end + 2
      out.push(' ')
      continue
    }
    if (ch === ';') {
      out.push(';')
      i += 1
      continue
    }
    out.push(ch)
    i += 1
  }
  return out.join('')
}

/**
 * @returns {{kind: 'read'|'write', keyword: string, statements: number}}
 */
export function classifySql(sql) {
  const sig = stripSql(sql)
  const statements = sig.split(';').filter((segment) => segment.trim()).length
  if (!statements) return { kind: 'read', keyword: '', statements: 0 }
  const body = sig.split(';')[0].trim()
  const match = body.match(/[A-Za-z]+/)
  const keyword = match ? match[0].toLowerCase() : ''
  let kind = 'write'
  if (READ_KEYWORDS.has(keyword)) {
    kind = 'read'
  } else if (keyword === 'with') {
    // CTE 后可能接 SELECT，也可能接 INSERT/UPDATE/DELETE，按主体里有没有写关键字定
    kind = /\b(insert|update|delete|replace|merge)\b/i.test(body) ? 'write' : 'read'
  }
  return { kind, keyword, statements }
}

/** 把 mysql2 返回值收敛成可 JSON 化的标量。 */
export function cell(value) {
  if (value === null || value === undefined) return null
  if (Buffer.isBuffer(value)) return `<binary ${value.length}B>`
  if (typeof value === 'bigint') return value.toString()
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? String(value) : value.toISOString().replace('T', ' ').slice(0, 19)
  }
  if (typeof value === 'string') {
    return value.length > MAX_CELL_CHARS ? `${value.slice(0, MAX_CELL_CHARS)}…` : value
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value
  if (Array.isArray(value)) return value.map(cell)
  try {
    const text = JSON.stringify(value)
    return text.length > MAX_CELL_CHARS ? `${text.slice(0, MAX_CELL_CHARS)}…` : text
  } catch {
    return String(value)
  }
}
