// Public headless interface for the SQL fill capability.
// No Vue, DOM, filesystem or database imports: this module is safe for MCP and other agents.
// The UI keeps its own state; callers pass a complete request in one call.

import { fillSql, scanSql } from '../pages/sqlFill.js'
import { parseTemplate, renderSegments } from '../pages/sqlDynamic.js'

export const TYPES = ['string', 'number', 'date', 'datetime', 'boolean', 'null', 'identifier']
export const MODES = ['mybatis', 'beetlsql']
export const LIMITS = {
  sqlChars: 256 * 1024,
  rowsPerLoop: 200,
  totalRows: 2000,
  timeoutMs: 5000,
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const DATETIME_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/

const isValidDateText = (text, withTime) => {
  const match = (withTime ? DATETIME_RE : DATE_RE).exec(text)
  if (!match) return false
  const [year, month, day] = text.slice(0, 10).split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return false
  if (!withTime) return true
  const [hour, minute, second] = text.slice(11).split(':').map(Number)
  return hour <= 23 && minute <= 59 && second <= 59
}
const LOOP_KINDS = new Set(['foreach', 'for'])
const CONDITION_KINDS = new Set(['if', 'choose'])

const lineOf = (source, offset) => source.slice(0, Math.max(0, offset || 0)).split('\n').length

const makeError = (code, message, offset = 0, source = '') => ({
  code,
  message,
  offset,
  line: lineOf(source, offset),
})

const walk = (nodes, visit) => {
  for (const node of nodes || []) {
    visit(node)
    walk(node.children, visit)
    walk(node.elseChildren || [], visit)
    for (const when of node.whens || []) walk(when.children, visit)
    if (node.otherwise) walk(node.otherwise.children, visit)
  }
}

const dynamicNodeCount = (parsed) => {
  let count = 0
  walk(parsed.program?.children, (node) => {
    if (node.kind !== 'text' && node.kind !== 'param') count += 1
  })
  return count
}

const stableKey = (node) => `${node.kind}@${node.offset}`

const collectParams = (parsed, values = {}) => {
  const byName = new Map()
  const visit = (nodes, insideLoop) => {
    for (const node of nodes || []) {
      if (node.kind === 'param' && !insideLoop) {
        if (!byName.has(node.name)) {
          byName.set(node.name, {
            name: node.name,
            spec: node.spec || '',
            count: 0,
            type: values[node.name]?.type || 'unknown',
          })
        }
        const entry = byName.get(node.name)
        entry.count += 1
        if (node.spec && !entry.spec) entry.spec = node.spec
      }
      if (LOOP_KINDS.has(node.kind)) {
        visit(node.children, true)
        continue
      }
      visit(node.children, insideLoop)
      visit(node.elseChildren || [], insideLoop)
      for (const when of node.whens || []) visit(when.children, insideLoop)
      if (node.otherwise) visit(node.otherwise.children, insideLoop)
    }
  }
  visit(parsed.program?.children, false)
  return [...byName.values()]
}

const collectConditions = (parsed) => {
  const source = parsed.source
  const list = []
  walk(parsed.program?.children, (node) => {
    if (!CONDITION_KINDS.has(node.kind)) return
    const item = {
      key: stableKey(node),
      kind: node.kind,
      test: node.test || 'choose',
      line: lineOf(source, node.offset),
    }
    if (node.kind === 'choose') {
      item.branches = (node.whens || []).map((when, index) => ({
        index,
        test: when.test,
        line: lineOf(source, when.offset),
      }))
      item.hasOtherwise = Boolean(node.otherwise)
    }
    list.push(item)
  })
  return list
}

const loopFields = (node) => {
  const fields = []
  walk(node.children, (child) => {
    if (child.kind !== 'param') return
    const parts = child.name.split('.')
    if (parts[0] !== node.item) return
    const field = parts.length > 1 ? parts.slice(1).join('.') : '__self'
    if (!fields.includes(field)) fields.push(field)
  })
  return fields
}

const collectLoops = (parsed) => {
  const source = parsed.source
  const list = []
  walk(parsed.program?.children, (node) => {
    if (!LOOP_KINDS.has(node.kind)) return
    list.push({
      key: stableKey(node),
      kind: node.kind,
      item: node.item,
      collection: node.collection || 'list',
      index: node.index || '',
      line: lineOf(source, node.offset),
      fields: loopFields(node),
    })
  })
  return list
}

const mapScanError = (error, source) => {
  if (error.kind === 'mode') return makeError('INVALID_MODE', error.message, error.offset || 0, source)
  if (error.kind === 'dynamic') {
    const code = error.message.includes('${') || error.message.includes('原样输出')
      ? 'UNSUPPORTED_PLACEHOLDER'
      : 'UNSUPPORTED_TAG'
    return makeError(code, error.message, error.offset || 0, source)
  }
  if (error.kind === 'placeholder') {
    return makeError('PARSE_ERROR', error.message, error.offset || 0, source)
  }
  if (error.kind === 'value') return makeError('INVALID_VALUE', error.message, error.offset || 0, source)
  return makeError('PARSE_ERROR', error.message, error.offset || 0, source)
}

const mapParseError = (error, source) => {
  if (error.kind === 'unsupported') return makeError('UNSUPPORTED_TAG', error.message, error.offset || 0, source)
  if (error.kind === 'dynamic' && (error.message.includes('${') || error.message.includes('原样输出'))) {
    return makeError('UNSUPPORTED_PLACEHOLDER', error.message, error.offset || 0, source)
  }
  return makeError('PARSE_ERROR', error.message, error.offset || 0, source)
}

// 真实 mapper 传进来的是 <select id="x">…</select> 整条语句，而解析器只认语句内部的
// if/where/foreach 标签。外壳在这里剥：只认单个、包裹全文的语句标签，剥完把外壳那段
// 等长替换成空白再解析，offset 与行号就仍然对着调用方给的原文，出错能指回原来的行。
const STATEMENT_TAGS = ['select', 'insert', 'update', 'delete', 'script']

const unwrapStatement = (sql) => {
  const opened = sql.match(/<(select|insert|update|delete|script)\b/gi) || []
  if (!opened.length) return { sql, statement: '', prefix: '' }
  if (opened.length > 1) {
    return { error: makeError('MULTI_STATEMENT', '一次只解析一条语句：请把 <sql> 片段或其余语句先内联/单独传入') }
  }

  const match = /^([\s\S]*?)<(select|insert|update|delete|script)\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*)<\/\2\s*>([\s\S]*)$/i.exec(sql)
  if (!match) {
    return { error: makeError('STATEMENT_WRAP_INVALID', '语句标签没有正确包裹整段 SQL：只允许 <select>/<insert>/<update>/<delete>/<script> 之一完整包住全部内容') }
  }
  const [, before, tag, , inner, after] = match
  if (before.trim() || after.trim()) {
    return { error: makeError('STATEMENT_WRAP_INVALID', `语句标签外还有内容（${before.trim() || after.trim()}），一次只解析一条完整语句`) }
  }
  // 外壳开头 + 开标签换成等长空白：长度不变，所以 offset 不变，换行数也不变，行号照旧
  const prefix = sql.slice(0, sql.length - inner.length - (`</${tag}>${after}`).length).replace(/[^\n]/g, ' ')
  return { sql: prefix + inner, statement: tag.toLowerCase(), prefix }
}

/**
 * Strip one statement shell (<select>/<insert>/<update>/<delete>/<script>) from a mapper
 * statement. Exposed for the desktop panel so it accepts what MCP accepts.
 * Returns { sql, statement, prefix } or { error }.
 */
export const unwrapSql = (sql) => unwrapStatement(String(sql ?? '').replace(/\r\n/g, '\n'))

const stripWrappedPrefix = (text, prefix) => {
  if (!prefix || typeof text !== 'string') return text
  const body = text.startsWith(prefix) ? text.slice(prefix.length) : text
  return body.replace(/^[ \t\r\n]+/, '')
}

const normalizeInput = (input = {}) => {
  const mode = input.mode
  if (!MODES.includes(mode)) {
    return { error: makeError('INVALID_MODE', `mode 只支持 ${MODES.join(' / ')}`, 0) }
  }
  if (typeof input.sql !== 'string' || !input.sql.trim()) {
    return { error: makeError('EMPTY_SQL', 'sql 不能为空') }
  }
  if (input.sql.length > LIMITS.sqlChars) {
    return { error: makeError('PAYLOAD_TOO_LARGE', `sql 超过 ${LIMITS.sqlChars} 字符`) }
  }
  const text = input.sql.replace(/\r\n/g, '\n')
  if (mode !== 'mybatis') return { mode, sql: text, statement: '', prefix: '' }
  const unwrapped = unwrapStatement(text)
  if (unwrapped.error) return { error: unwrapped.error }
  return { mode, sql: unwrapped.sql, statement: unwrapped.statement, prefix: unwrapped.prefix }
}

const normalizeEntry = (entry, source, label) => {
  if (!entry || typeof entry !== 'object' || !TYPES.includes(entry.type)) {
    return { error: makeError('INVALID_VALUE', `${label} 缺少合法 type`, 0, source) }
  }
  if (entry.type === 'null') return { ok: true, entry: { type: 'null', value: '' } }
  if (entry.type === 'boolean') {
    const value = entry.value === true || entry.value === 'true' || entry.value === 'TRUE'
      ? 'true'
      : entry.value === false || entry.value === 'false' || entry.value === 'FALSE' ? 'false' : null
    if (value === null) return { error: makeError('INVALID_VALUE', `${label} 布尔值只能是 true / false`, 0, source) }
    return { ok: true, entry: { type: 'boolean', value } }
  }
  if (entry.type === 'number') {
    const text = String(entry.value ?? '').trim()
    if (!text) return { error: makeError('INVALID_VALUE', `${label} 还没填数字`, 0, source) }
    return { ok: true, entry: { type: 'number', value: text } }
  }
  if (entry.type === 'identifier') {
    const text = String(entry.value ?? '').trim()
    if (!text) return { error: makeError('INVALID_VALUE', `${label} 还没填标识符`, 0, source) }
    return { ok: true, entry: { type: 'identifier', value: text } }
  }
  if (entry.type === 'date' || entry.type === 'datetime') {
    const text = String(entry.value ?? '').trim()
    if (!isValidDateText(text, entry.type === 'datetime')) {
      return { error: makeError('INVALID_VALUE', `${label} 需要 ${entry.type === 'date' ? 'YYYY-MM-DD' : 'YYYY-MM-DD HH:MM:SS'}`, 0, source) }
    }
    // literalOf only has string/number/...; date values are validated here and emitted as strings.
    return { ok: true, entry: { type: 'string', value: text } }
  }
  if (typeof entry.value !== 'string') {
    return { error: makeError('INVALID_VALUE', `${label} 的 string 值必须是字符串`, 0, source) }
  }
  return { ok: true, entry: { type: 'string', value: entry.value } }
}

const normalizeValues = (values, source, allowedNames = null) => {
  if (values === undefined || values === null) return { ok: true, values: {} }
  if (typeof values !== 'object' || Array.isArray(values)) {
    return { ok: false, errors: [makeError('INVALID_VALUE', 'values 必须是对象', 0, source)] }
  }
  const out = {}
  const errors = []
  for (const [name, entry] of Object.entries(values)) {
    // 模板改过后旧 values 可能还在；不在当前模板里的键直接忽略，不阻塞本次渲染。
    if (allowedNames && !allowedNames.has(name)) continue
    const normalized = normalizeEntry(entry, source, `参数 ${name}`)
    if (normalized.error) errors.push(normalized.error)
    else out[name] = normalized.entry
  }
  return { ok: errors.length === 0, values: out, errors }
}

/**
 * Scan a template without rendering it.
 * @param {{mode: 'mybatis'|'beetlsql', sql: string}} input
 */
export function scan(input = {}) {
  const normalized = normalizeInput(input)
  if (normalized.error) {
    return { ok: false, dynamic: false, params: [], conditions: [], loops: [], errors: [normalized.error] }
  }
  const { mode, sql, statement } = normalized
  const parsed = parseTemplate(sql, mode)
  const dynamic = parsed.ok && dynamicNodeCount(parsed) > 0

  if (parsed.errors.length) {
    return {
      ok: false,
      dynamic,
      params: [],
      conditions: collectConditions(parsed),
      loops: collectLoops(parsed),
      errors: parsed.errors.map((error) => mapParseError(error, sql)),
      statement,
    }
  }

  if (dynamic) {
    return {
      ok: true,
      dynamic: true,
      params: collectParams(parsed),
      conditions: collectConditions(parsed),
      loops: collectLoops(parsed),
      errors: [],
      statement,
    }
  }

  const staticScan = scanSql(sql, mode)
  return {
    ok: staticScan.ok,
    dynamic: false,
    params: staticScan.params.map((param) => ({
      name: param.name,
      spec: param.spec || '',
      count: param.count,
      type: 'unknown',
    })),
    conditions: [],
    loops: [],
    errors: staticScan.ok ? [] : staticScan.errors.map((error) => mapScanError(error, sql)),
    source: staticScan.source,
    staticScan,
    statement,
  }
}

const normalizeDecisions = (parsed, decisions, source) => {
  const nodeByKey = new Map()
  const nodeById = new Map()
  walk(parsed.program?.children, (node) => {
    if (node.id) nodeById.set(node.id, node)
    if (CONDITION_KINDS.has(node.kind) || LOOP_KINDS.has(node.kind)) nodeByKey.set(stableKey(node), node)
  })
  const out = {}
  const errors = []
  if (decisions === undefined || decisions === null) return { ok: true, decisions: out, nodeByKey, nodeById, errors }
  if (typeof decisions !== 'object' || Array.isArray(decisions)) {
    return { ok: false, decisions: out, nodeByKey, nodeById, errors: [makeError('INVALID_VALUE', 'decisions 必须是对象', 0, source)] }
  }
  for (const [key, value] of Object.entries(decisions)) {
    const node = nodeByKey.get(key)
    if (!node || !CONDITION_KINDS.has(node.kind)) {
      errors.push(makeError('UNKNOWN_PARAM', `decisions 里的 key 不存在或不是条件：${key}`, 0, source))
      continue
    }
    if (node.kind === 'if') {
      if (typeof value !== 'boolean') {
        errors.push(makeError('INVALID_VALUE', `decisions[${key}] 必须是布尔值`, 0, source))
        continue
      }
      out[node.id] = value
      continue
    }
    const count = (node.whens || []).length
    if (value !== 'otherwise' && (!Number.isInteger(value) || value < 0 || value >= count)) {
      errors.push(makeError('INVALID_VALUE', `decisions[${key}] 只能是 0..${Math.max(count - 1, 0)} 或 otherwise`, 0, source))
      continue
    }
    out[node.id] = value
  }
  return { ok: errors.length === 0, decisions: out, nodeByKey, nodeById, errors }
}

const normalizeRows = (parsed, rows, source) => {
  const nodeByKey = new Map()
  const loops = []
  walk(parsed.program?.children, (node) => {
    if (!LOOP_KINDS.has(node.kind)) return
    nodeByKey.set(stableKey(node), node)
    loops.push(node)
  })
  const out = {}
  const errors = []
  let total = 0
  if (rows !== undefined && rows !== null && (typeof rows !== 'object' || Array.isArray(rows))) {
    return { ok: false, rows: out, nodeByKey, errors: [makeError('INVALID_VALUE', 'rows 必须是对象', 0, source)] }
  }
  for (const node of loops) {
    const key = stableKey(node)
    const fields = loopFields(node)
    const supplied = rows?.[key]
    if (supplied === undefined) {
      // Match the UI: an untouched loop starts with one empty row.
      out[node.id] = [Object.fromEntries(fields.map((field) => [field, { type: 'string', value: '' }]))]
      total += 1
      continue
    }
    if (!Array.isArray(supplied)) {
      errors.push(makeError('INVALID_VALUE', `rows[${key}] 必须是数组`, 0, source))
      continue
    }
    if (supplied.length > LIMITS.rowsPerLoop) {
      errors.push(makeError('PAYLOAD_TOO_LARGE', `rows[${key}] 超过 ${LIMITS.rowsPerLoop} 行`, 0, source))
      continue
    }
    const normalizedRows = []
    for (const [index, row] of supplied.entries()) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        errors.push(makeError('INVALID_VALUE', `rows[${key}][${index}] 必须是对象`, 0, source))
        continue
      }
      const normalized = {}
      for (const field of fields) {
        const entry = row[field] ?? { type: 'string', value: '' }
        const result = normalizeEntry(entry, source, `rows[${key}][${index}].${field}`)
        if (result.error) errors.push(result.error)
        else normalized[field] = result.entry
      }
      for (const field of Object.keys(row)) {
        if (!fields.includes(field)) {
          errors.push(makeError('UNKNOWN_PARAM', `rows[${key}][${index}] 含未知字段 ${field}`, 0, source))
        }
      }
      normalizedRows.push(normalized)
    }
    total += normalizedRows.length
    out[node.id] = normalizedRows
  }
  if (total > LIMITS.totalRows) {
    errors.push(makeError('PAYLOAD_TOO_LARGE', `总行数超过 ${LIMITS.totalRows}`, 0, source))
  }
  for (const key of Object.keys(rows || {})) {
    if (!nodeByKey.has(key)) errors.push(makeError('UNKNOWN_PARAM', `rows 里的 key 不存在或不是循环：${key}`, 0, source))
  }
  return { ok: errors.length === 0, rows: out, nodeByKey, errors }
}

const mapRenderErrors = (errors, source) => errors.map((error) => {
  if (error.kind === 'include') return makeError('PARSE_ERROR', error.message, error.offset || 0, source)
  if (error.kind === 'value') return makeError('INVALID_VALUE', error.message, error.offset || 0, source)
  return makeError('PARSE_ERROR', error.message, error.offset || 0, source)
})


const renderDynamic = (parsed, input) => {
  const source = parsed.source
  const allowedNames = new Set(collectParams(parsed).map((param) => param.name))
  const values = normalizeValues(input.values, source, allowedNames)
  if (!values.ok) return { ok: false, sql: null, assumptions: [], params: [], conditions: [], loops: [], errors: values.errors }

  const decisions = normalizeDecisions(parsed, input.decisions, source)
  if (!decisions.ok) return { ok: false, sql: null, assumptions: [], params: [], conditions: [], loops: [], errors: decisions.errors }

  const rows = normalizeRows(parsed, input.rows, source)
  if (!rows.ok) return { ok: false, sql: null, assumptions: [], params: [], conditions: [], loops: [], errors: rows.errors }

  const params = collectParams(parsed, input.values || {})
  const result = renderSegments(parsed, {
    values: values.values,
    decisions: decisions.decisions,
    rows: rows.rows,
    escapeBackslash: input.options?.escapeBackslash !== false,
  })
  if (!result.ok) {
    return {
      ok: false,
      sql: null,
      assumptions: [],
      params,
      conditions: collectConditions(parsed),
      loops: collectLoops(parsed),
      errors: mapRenderErrors(result.errors, source),
    }
  }
  const nodeById = decisions.nodeById
  const assumptions = (result.assumptions || []).map((item) => {
    const node = nodeById.get(item.id)
    return {
      ...item,
      key: node ? stableKey(node) : item.id,
      kind: node?.kind || 'unknown',
      line: node ? lineOf(source, node.offset) : 0,
    }
  })
  return {
    ok: true,
    sql: result.sql,
    assumptions,
    params,
    conditions: collectConditions(parsed),
    loops: collectLoops(parsed),
    errors: [],
  }
}

const renderStatic = (input) => {
  const source = input.sql
  const staticScan = scanSql(source, input.mode)
  if (!staticScan.ok) {
    return { ok: false, sql: null, assumptions: [], params: [], conditions: [], loops: [], errors: staticScan.errors.map((error) => mapScanError(error, source)) }
  }
  const allowedNames = new Set(staticScan.params.map((param) => param.name))
  const values = normalizeValues(input.values, source, allowedNames)
  if (!values.ok) return { ok: false, sql: null, assumptions: [], params: [], conditions: [], loops: [], errors: values.errors }
  const result = fillSql(staticScan, values.values, { escapeBackslash: input.options?.escapeBackslash !== false })
  const params = staticScan.params.map((param) => ({
    name: param.name,
    spec: param.spec || '',
    count: param.count,
    type: input.values?.[param.name]?.type || 'unknown',
  }))
  if (!result.ok) {
    return {
      ok: false,
      sql: null,
      assumptions: [],
      params,
      conditions: [],
      loops: [],
      errors: result.errors.map((error) => mapScanError(error, source)),
    }
  }
  return { ok: true, sql: result.sql, assumptions: [], params, conditions: [], loops: [], errors: [] }
}

/**
 * Render a template into executable SQL. This never executes or opens a database.
 * @param {{mode: 'mybatis'|'beetlsql', sql: string, values?: object, decisions?: object, rows?: object, options?: {escapeBackslash?: boolean}}} input
 */
export function render(input = {}) {
  const normalized = normalizeInput(input)
  if (normalized.error) {
    return { ok: false, sql: null, assumptions: [], params: [], conditions: [], loops: [], errors: [normalized.error] }
  }
  const startedAt = Date.now()
  const parsed = parseTemplate(normalized.sql, normalized.mode)
  if (parsed.errors.length) {
    return {
      ok: false,
      sql: null,
      assumptions: [],
      params: [],
      conditions: collectConditions(parsed),
      loops: collectLoops(parsed),
      errors: parsed.errors.map((error) => mapParseError(error, normalized.sql)),
    }
  }
  const dynamic = dynamicNodeCount(parsed) > 0
  const result = dynamic ? renderDynamic(parsed, { ...input, mode: normalized.mode, sql: normalized.sql }) : renderStatic({ ...input, mode: normalized.mode, sql: normalized.sql })
  if (Date.now() - startedAt > LIMITS.timeoutMs) {
    return { ok: false, sql: null, assumptions: result.assumptions || [], params: result.params || [], conditions: result.conditions || [], loops: result.loops || [], errors: [makeError('RENDER_TIMEOUT', `渲染超过 ${LIMITS.timeoutMs}ms`, 0, normalized.sql)], statement: normalized.statement }
  }
  // 剥掉外壳时注入的等长空白前缀，调用方拿到的是可执行 SQL
  if (result.ok) result.sql = stripWrappedPrefix(result.sql, normalized.prefix)
  return { ...result, statement: normalized.statement }
}

/**
 * Build a collect schema for the UI: describe which values / conditions / loops
 * the user must fill in before rendering. The returned `defaults` is the initial
 * answer; the caller edits it and passes `{ mode, sql, ...answer }` back to render().
 * This never executes or opens a database.
 * @param {{mode: 'mybatis'|'beetlsql', sql: string}} input
 */
export function collect(input = {}) {
  const scanned = scan(input)
  if (!scanned.ok && scanned.errors.length) {
    // 扫描不过就无从收集：把错误原样交给调用方展示。
    return { ok: false, dynamic: scanned.dynamic, mode: input.mode, sql: input.sql, schema: null, defaults: null, errors: scanned.errors }
  }
  const params = scanned.params || []
  const conditions = scanned.conditions || []
  const loops = scanned.loops || []

  const sections = []
  if (params.length) {
    sections.push({
      id: 'params',
      title: '参数',
      kind: 'fields',
      fields: params.map((param) => ({
        id: param.name,
        label: param.name,
        type: 'sqlparam',
        valueTypes: [...TYPES],
        hint: [param.spec || '', param.count > 1 ? `${param.count} 处` : ''].filter(Boolean).join(' · ') || undefined,
        default: { type: 'string', value: '' },
      })),
    })
  }
  if (conditions.length) {
    sections.push({
      id: 'conditions',
      title: '条件',
      kind: 'conditions',
      nodes: conditions.map((condition) => condition.kind === 'choose'
        ? {
            id: condition.key,
            kind: 'choose',
            label: 'choose',
            default: '',
            branches: [
              ...(condition.branches || []).map((branch, index) => ({ value: index, label: branch.test })),
              ...(condition.hasOtherwise ? [{ value: 'otherwise', label: 'otherwise' }] : []),
            ],
            hint: `第 ${condition.line} 行`,
          }
        : {
            id: condition.key,
            kind: 'if',
            label: condition.test,
            default: false,
            hint: `第 ${condition.line} 行`,
          }),
    })
  }
  if (loops.length) {
    sections.push({
      id: 'loops',
      title: '循环',
      kind: 'loops',
      nodes: loops.map((loop) => ({
        id: loop.key,
        label: `${loop.item} in ${loop.collection || 'list'}`,
        fields: loop.fields.map((field) => ({ id: field, label: field === '__self' ? loop.item : field })),
        minRows: 1,
        hint: `第 ${loop.line} 行`,
      })),
    })
  }

  const values = {}
  for (const param of params) values[param.name] = { type: 'string', value: '' }
  const decisions = {}
  for (const condition of conditions) if (condition.kind === 'if') decisions[condition.key] = false
  const rows = {}
  for (const loop of loops) {
    rows[loop.key] = [Object.fromEntries(loop.fields.map((field) => [field, { type: 'string', value: '' }]))]
  }

  return {
    ok: true,
    dynamic: scanned.dynamic,
    mode: input.mode,
    sql: input.sql,
    schema: { sections },
    defaults: { values, decisions, rows },
    errors: [],
  }
}

/** Static capability description for MCP tool metadata and callers. */
export function describe() {
  return {
    modes: [...MODES],
    types: [...TYPES],
    tags: {
      mybatis: ['if', 'choose', 'when', 'otherwise', 'where', 'set', 'trim', 'foreach', 'sql', 'include', 'property', 'script'],
      beetlsql: ['-- @if', '-- @else', '-- @for', '-- @where', '-- @trim'],
    },
    limits: { ...LIMITS },
    notes: [
      '只读：不连数据库、不执行 SQL、不读文件、不读页签状态',
      'sql 可以是一整条 <select>/<insert>/<update>/<delete>/<script> 语句：只剥一层外壳，返回的 sql 不含 XML 标签，line 仍对回原文；一次只接受一条语句',
      '动态条件判不了时默认关闭，并在 assumptions 里列出；调用方可用 decisions 显式覆盖',
      'foreach / -- @for 的行数由调用方给，不替调用方造集合',
      'mode 只接受 mybatis / beetlsql',
      'identifier 原样插入、不加引号；调用方自行保证来源可信',
    ],
  }
}
