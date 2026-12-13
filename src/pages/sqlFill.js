// 静态 SQL 占位填充：只处理 #{...}，不解释任何动态模板。
// 扫描是有限状态机，替换按扫描出的区间回填，绝不对全文做正则替换
// （`a < #{x} AND b > #{y}` 这种比较符会被全文正则吞掉）。

export const MODES = {
  mybatis: {
    label: 'MyBatis',
    // #{name} / #{name,jdbcType=VARCHAR}
    allowSpec: true,
  },
  beetlsql: {
    label: 'BeetlSQL',
    // 只认 #{name}
    allowSpec: false,
  },
}

const NAME_RE = /^[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*$/
const NUMBER_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/
const CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/
const IDENTIFIER_RE = /^[A-Za-z_][A-Za-z0-9_$]*(?:\.(?:[A-Za-z_][A-Za-z0-9_$]*|\*))*$/

const MYBATIS_TAGS = ['if', 'where', 'foreach', 'choose', 'when', 'otherwise', 'trim', 'set',
  'bind', 'include', 'sql', 'selectKey']
// BeetlSQL 的模板指令与表达式，出现即拒绝
const BEETL_DIRECTIVES = ['@if', '@for', '@while', '@else', '@end', '@trim', '@{', '@}']

function findDynamicTag(lower, index) {
  if (lower[index] !== '<') return ''
  let cursor = index + 1
  if (lower[cursor] === '/') cursor += 1
  const rest = lower.slice(cursor)
  for (const tag of MYBATIS_TAGS) {
    if (rest.startsWith(tag) && !/[a-z0-9_]/i.test(rest[tag.length] || '')) return `<${tag}>`
  }
  return ''
}

function readPlaceholder(sql, index, mode) {
  // index 指向 '#'
  if (sql[index + 1] !== '{') return null
  const close = sql.indexOf('}', index + 2)
  if (close === -1) return { error: '占位符没有闭合的 }' }
  const inner = sql.slice(index + 2, close).trim()
  const raw = sql.slice(index, close + 1)
  if (!inner) return { error: '占位符里没有参数名' }

  const comma = inner.indexOf(',')
  const spec = comma === -1 ? '' : inner.slice(comma + 1).trim()
  const name = (comma === -1 ? inner : inner.slice(0, comma)).trim()

  if (!NAME_RE.test(name)) {
    if (mode === 'beetlsql' && /[\(\["']/.test(inner)) {
      return { error: `BeetlSQL 占位里是函数或表达式，本工具只填 #{变量}：#{${inner}}` }
    }
    return { error: `参数名不合法：${inner}` }
  }
  if (spec && !MODES[mode].allowSpec) {
    return { error: `BeetlSQL 模式只支持 #{name}，不接受类型后缀：#{${inner}}` }
  }
  return { name, spec, raw, start: index, end: close + 1 }
}

/**
 * 扫一遍 SQL，返回占位符与会阻塞生成的问题。
 * 只认普通 SQL 区域里的 #{}；字符串、反引号、注释内的同形文本一律跳过。
 */
export function scanSql(sql, mode = 'mybatis') {
  const text = (sql || '').replace(/\r\n/g, '\n')
  const errors = []
  const occurrences = []
  const reportedTags = new Set()
  let index = 0

  if (!MODES[mode]) {
    return { ok: false, errors: [{ kind: 'mode', message: `未知模式：${mode}`, offset: 0 }], params: [] }
  }

  const pushError = (kind, message, offset) => {
    errors.push({ kind, message, offset })
  }

  while (index < text.length) {
    const ch = text[index]

    // 行注释 --
    if (ch === '-' && text[index + 1] === '-') {
      const next = text.indexOf('\n', index)
      // BeetlSQL 用 SQL 注释承载模板控制语句，不能当普通注释静默跳过。
      const line = text.slice(index, next === -1 ? text.length : next)
      const directive = mode === 'beetlsql'
        ? /^--\s*@\s*(?:(if|for|while|else|end|trim)\b|([{}]))/i.exec(line)
        : null
      if (directive) {
        const token = `-- @${directive[1] || directive[2]}`
        // 同一个指令的开闭各报一次即可，避免连刷同一条
        if (!reportedTags.has(token)) {
          reportedTags.add(token)
          pushError('dynamic', `不支持 BeetlSQL 模板指令 ${token}，只处理静态 SQL`, index)
        }
      }
      index = next === -1 ? text.length : next + 1
      continue
    }

    // '#{' 是占位符，单独的 '#' 才是 MySQL 行注释
    if (ch === '#') {
      // 单独的 '#' 是 MySQL 行注释；'#{' 才是占位符
      if (text[index + 1] !== '{') {
        // BeetlSQL2 用 #name# / #text(...)# 作占位，别当注释静默吞掉
        const oldStyle = /^#([A-Za-z_$][A-Za-z0-9_$.]*)\s*#/.exec(text.slice(index))
        if (oldStyle) {
          pushError('placeholder',
            `看起来是 BeetlSQL2 的 #${oldStyle[1]}# 占位；本工具只支持 BeetlSQL3 的 #{${oldStyle[1]}}`, index)
          index += oldStyle[0].length
          continue
        }
        const next = text.indexOf('\n', index)
        index = next === -1 ? text.length : next + 1
        continue
      }
      const item = readPlaceholder(text, index, mode)
      if (item.error) {
        pushError('placeholder', item.error, index)
        index += 1
        continue
      }
      occurrences.push(item)
      index = item.end
      continue
    }

    // 块注释
    if (ch === '/' && text[index + 1] === '*') {
      const close = text.indexOf('*/', index + 2)
      if (close === -1) {
        pushError('comment', '块注释没有闭合', index)
        break
      }
      index = close + 2
      continue
    }

    // 字符串与反引号：内部不认占位符，按各自的转义规则跳过
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch
      let cursor = index + 1
      let closed = false
      while (cursor < text.length) {
        if (text[cursor] === quote) {
          if (text[cursor + 1] === quote) {
            cursor += 2
            continue
          }
          closed = true
          cursor += 1
          break
        }
        cursor += 1
      }
      if (!closed) {
        const label = quote === '`' ? '反引号标识符' : '字符串'
        pushError('quote', `${label}没有闭合`, index)
        break
      }
      index = cursor
      continue
    }

    // 动态模板：MyBatis 的 XML 标签
    if (ch === '<') {
      const tag = findDynamicTag(text.toLowerCase(), index)
      if (tag) {
        // 同一个标签的开闭只报一次，避免 </if> 再刷一条同样的错误
        if (!reportedTags.has(tag)) {
          reportedTags.add(tag)
          pushError('dynamic', `不支持动态模板 ${tag}，只处理静态 SQL`, index)
        }
        // 跳过整个标签，继续收集后续问题
        const close = text.indexOf('>', index)
        index = close === -1 ? text.length : close + 1
        continue
      }
      index += 1
      continue
    }

    // ${}：MyBatis 是字符串替换，BeetlSQL 是"原样输出值"，两者都不能由本工具安全填入
    if (ch === '$' && text[index + 1] === '{') {
      const close = text.indexOf('}', index + 2)
      const raw = close === -1 ? '${' : text.slice(index, close + 1)
      const message = mode === 'beetlsql'
        ? `BeetlSQL 的 \${} 是原样输出（不生成 ?），本工具只填 #{}：${raw}`
        : `不支持 \${} 字符串替换：${raw}`
      pushError('dynamic', message, index)
      index = close === -1 ? text.length : close + 1
      continue
    }

    // BeetlSQL 的模板指令
    if (ch === '@') {
      const lower = text.toLowerCase()
      const hit = BEETL_DIRECTIVES.find((token) => lower.startsWith(token, index))
      if (hit) {
        pushError('dynamic', `不支持 BeetlSQL 模板语法 ${hit}…`, index)
        if (hit === '@{') {
          const close = text.indexOf('}', index + 2)
          index = close === -1 ? text.length : close + 1
          continue
        }
        // @if / @for 这类指令跳到行尾，避免重复报同一处
        const next = text.indexOf('\n', index)
        index = next === -1 ? text.length : next + 1
        continue
      }
    }

    index += 1
  }

  // 按参数名归并，同名多处出现共享一个值
  const params = []
  const byName = new Map()
  for (const item of occurrences) {
    if (!byName.has(item.name)) {
      const entry = { name: item.name, spec: item.spec, count: 0, occurrences: [] }
      byName.set(item.name, entry)
      params.push(entry)
    }
    const entry = byName.get(item.name)
    entry.count += 1
    entry.occurrences.push(item)
    if (item.spec && !entry.spec) entry.spec = item.spec
  }

  const dynamic = errors.some((item) => item.kind === 'dynamic')
  return { ok: errors.length === 0, errors, params, occurrences, source: text, hasDynamic: dynamic }
}

export function literalOf(type, value, options = {}) {
  if (type === 'null') return { ok: true, text: 'NULL' }
  if (type === 'boolean') {
    if (value === true || value === 'true' || value === 'TRUE') return { ok: true, text: 'TRUE' }
    if (value === false || value === 'false' || value === 'FALSE') return { ok: true, text: 'FALSE' }
    return { ok: false, message: '布尔值只能是 true 或 false' }
  }
  if (type === 'number') {
    const text = String(value ?? '').trim()
    if (!text) return { ok: false, message: '还没填值' }
    if (!NUMBER_RE.test(text)) return { ok: false, message: `不是合法十进制数字：${text}` }
    return { ok: true, text }
  }
  if (type === 'identifier') {
    // 原样插入的标识符：只允许字母开头的名字、下划线、$ 和点号分段，允许 u.*
    const text = String(value ?? '').trim()
    if (!text) return { ok: false, message: '还没填值' }
    if (!IDENTIFIER_RE.test(text)) return { ok: false, message: `不是合法标识符：${text}（只允许字母、数字、_、$ 与点号分段，不能含空格、引号、分号）` }
    return { ok: true, text }
  }
  if (type !== 'string') {
    return { ok: false, message: `未知类型：${type}` }
  }
  // string：空串是合法值，不当作"未填"
  const text = String(value ?? '')
  if (CONTROL_RE.test(text)) return { ok: false, message: '字符串里含控制字符' }
  // MySQL 默认模式反斜杠是转义符：先双写反斜杠，再双写单引号（两者互不影响）
  const escaped = options.escapeBackslash ? text.replaceAll('\\', '\\\\') : text
  return { ok: true, text: `'${escaped.replaceAll("'", "''")}'` }
}

/**
 * 按扫描结果回填字面量。values[name] = {type, value}
 * 有任何问题就返回 errors，不产出半成品 SQL。
 */
export function fillSql(scan, values, options = {}) {
  if (!scan || !scan.ok) {
    return { ok: false, errors: scan?.errors || [{ kind: 'scan', message: 'SQL 尚未扫描通过' }], sql: '' }
  }

  const errors = []
  const pairs = []
  for (const param of scan.params) {
    const value = values?.[param.name]
    if (!value) {
      errors.push({ kind: 'value', message: `参数 ${param.name} 还没选类型和填值` })
      continue
    }
    const literal = literalOf(value.type, value.value, options)
    if (!literal.ok) {
      errors.push({ kind: 'value', message: `参数 ${param.name}：${literal.message}` })
      continue
    }
    pairs.push({ literal: literal.text, occurrences: param.occurrences })
  }
  if (errors.length) return { ok: false, errors, sql: '' }

  // 按原文下标倒序替换，避免影响后续偏移
  const spans = []
  for (const pair of pairs) {
    for (const item of pair.occurrences) spans.push({ ...item, text: pair.literal })
  }
  spans.sort((a, b) => b.start - a.start)
  let output = scan.source
  for (const span of spans) {
    output = output.slice(0, span.start) + span.text + output.slice(span.end)
  }
  return { ok: true, errors: [], sql: output }
}
