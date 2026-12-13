// 动态模板 B1：只做 if / choose / where / set / trim。
// 条件表达式三值求值（true / false / unknown），unknown 一律交给调用方显式决定，
// 绝不按“看起来像”去猜。foreach / include / Beetl 的 for、trim 指令留到 B2。

import { literalOf } from './sqlFill.js'

const MY_TAGS = ['if', 'choose', 'when', 'otherwise', 'where', 'set', 'trim', 'foreach']
const MY_UNSUPPORTED = ['bind', 'selectKey']
const PLACEHOLDER_RE = /#\{([^{}]*)\}/g
const NAME_RE = /^[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*$/
const KEYWORDS = new Set(['and', 'or', 'not', 'true', 'false', 'null'])
const FUNCTIONS = new Set(['isempty', 'isblank', 'notempty', 'size'])

let seq = 0
const nextId = () => `n${++seq}`

const ENTITY_RE = /&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-fA-F]+);/g
const NAMED_ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }
// MyBatis 的 XML 片段里 < 与 & 必须转义；粘贴进来时按实体还原，输出才是用户想执行的 SQL
function decodeEntities(text) {
  return text.replace(ENTITY_RE, (all, key) => {
    if (NAMED_ENTITIES[key]) return NAMED_ENTITIES[key]
    const code = key[1] === 'x' || key[1] === 'X' ? parseInt(key.slice(2), 16) : parseInt(key.slice(1), 10)
    return Number.isFinite(code) ? String.fromCodePoint(code) : all
  })
}

function parseAttrs(raw) {
  const attrs = {}
  const re = /([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
  let match
  while ((match = re.exec(raw)) !== null) attrs[match[1]] = decodeEntities(match[2] ?? match[3])
  return attrs
}

// 裸文本里拆出 #{参数}，${} 直接拒绝（原样输出没有安全的填法）
function splitText(rawText, errors, offsetBase) {
  const text = decodeEntities(rawText)
  const nodes = []
  let cursor = 0
  PLACEHOLDER_RE.lastIndex = 0
  let match
  while ((match = PLACEHOLDER_RE.exec(text)) !== null) {
    if (match.index > cursor) nodes.push({ kind: 'text', text: text.slice(cursor, match.index) })
    const inner = match[1].trim()
    const name = inner.split(',')[0].trim()
    if (!NAME_RE.test(name)) {
      errors.push({ kind: 'placeholder', message: `参数名不合法：${match[0]}`, offset: offsetBase + match.index })
    } else {
      nodes.push({ kind: 'param', name, spec: inner.includes(',') ? inner.slice(inner.indexOf(',') + 1).trim() : '', raw: match[0] })
    }
    cursor = match.index + match[0].length
  }
  if (cursor < text.length) nodes.push({ kind: 'text', text: text.slice(cursor) })
  return nodes
}

function tokenizeMybatis(sql) {
  const tokens = []
  let index = 0
  let text = ''
  const flush = (at) => {
    if (text) tokens.push({ type: 'text', value: text, offset: at - text.length })
    text = ''
  }

  while (index < sql.length) {
    const ch = sql[index]
    // 字符串/反引号里的 < > 不是标签；注释整段跳过
    if (ch === "'" || ch === '"' || ch === '`') {
      const close = sql.indexOf(ch, index + 1)
      const end = close === -1 ? sql.length : close + 1
      text += sql.slice(index, end)
      index = end
      continue
    }
    if (ch === '-' && sql[index + 1] === '-') {
      const next = sql.indexOf('\n', index)
      const end = next === -1 ? sql.length : next + 1
      text += sql.slice(index, end)
      index = end
      continue
    }
    if (ch === '/' && sql[index + 1] === '*') {
      const close = sql.indexOf('*/', index + 2)
      const end = close === -1 ? sql.length : close + 2
      text += sql.slice(index, end)
      index = end
      continue
    }
    if (ch === '<' && sql.startsWith('<![CDATA[', index)) {
      const close = sql.indexOf(']]>', index + 9)
      const end = close === -1 ? sql.length : close
      // CDATA 里的 < > & 都是普通文本，不做标签解析；#{} 仍按占位处理
      text += sql.slice(index + 9, end)
      index = close === -1 ? sql.length : close + 3
      continue
    }
    if (ch === '<' && sql.startsWith('<!--', index)) {
      const close = sql.indexOf('-->', index + 4)
      index = close === -1 ? sql.length : close + 3
      continue
    }
    if (ch === '<') {
      const rest = sql.slice(index + 1, index + 12)
      const tagMatch = /^(\/?)([A-Za-z][\w-]*)/.exec(rest)
      if (tagMatch) {
        // 属性值里可能有 `>`（test="amount > 100"），不能在第一个 > 处截断
        let end = index + 1
        let quote = ''
        while (end < sql.length) {
          const current = sql[end]
          if (quote) {
            if (current === quote) quote = ''
          } else if (current === "'" || current === '"') {
            quote = current
          } else if (current === '>') {
            break
          }
          end += 1
        }
        if (end >= sql.length) end = sql.length - 1
        flush(index)
        tokens.push({
          type: 'tag', name: tagMatch[2].toLowerCase(), closing: tagMatch[1] === '/',
          raw: sql.slice(index, end + 1), offset: index,
        })
        index = end + 1
        continue
      }
    }
    text += ch
    index += 1
  }
  flush(sql.length)
  return tokens
}

const KNOWN_TAGS = ['if', 'choose', 'when', 'otherwise', 'where', 'set', 'trim', 'foreach', 'sql', 'include', 'property', 'script']

function editDistance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i += 1) {
    let prev = row[0]
    row[0] = i
    for (let j = 1; j <= b.length; j += 1) {
      const current = row[j]
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1))
      prev = current
    }
  }
  return row[b.length]
}

// 拼错标签时给一个最接近的猜测，避免只报“不支持”让人自己找
function closestTag(name) {
  let best = ''
  let bestScore = 3
  for (const tag of KNOWN_TAGS) {
    if (Math.abs(tag.length - name.length) > 2) continue
    const score = editDistance(name, tag)
    if (score < bestScore) { best = tag; bestScore = score }
  }
  return best
}

// include 的 property 值可以再引用同一 include 里的其他 property（MyBatis PropertyParser 的变量替换）
function resolveIncludeProps(props) {
  const values = Object.create(null)
  const errors = []
  const visiting = new Set()
  const resolve = (key, depth) => {
    if (key in values) return values[key]
    if (depth > 16) {
      errors.push(`片段属性 ${key} 嵌套超过 16 层`)
      return ''
    }
    if (visiting.has(key)) {
      errors.push(`片段属性 ${key} 存在循环引用`)
      return ''
    }
    visiting.add(key)
    const raw = String(props[key] ?? '')
    const value = raw.replace(/\$\{([A-Za-z_$][\w$]*)\}/g, (all, ref) => {
      if (!Object.hasOwn(props, ref)) {
        errors.push(`片段属性 ${key} 引用的 \${${ref}} 没有对应 <property>`)
        return all
      }
      return resolve(ref, depth + 1)
    })
    visiting.delete(key)
    values[key] = value
    return value
  }
  for (const key of Object.keys(props || {})) resolve(key, 0)
  return { values, errors }
}

function parseMybatis(sql) {
  const errors = []
  const program = { kind: 'program', children: [] }
  const stack = [program]
  const top = () => stack[stack.length - 1]

  for (const token of tokenizeMybatis(sql)) {
    if (token.type === 'text') {
      if (token.value.includes('${')) {
        const at = token.offset + token.value.indexOf('${')
        const whole = sql.slice(at, sql.indexOf('}', at) + 1)
        // 片段里的 ${name} 交给 <include><property> 替换；其余 ${} 仍拒绝
        const simple = /^\$\{[A-Za-z_$][\w$]*\}$/.test(whole)
        if (!(simple && top().kind === 'sql')) {
          errors.push({ kind: 'dynamic', message: `不支持 \${} 原样输出：${whole}`, offset: at })
        }
      }
      top().children.push(...splitText(token.value, errors, token.offset))
      continue
    }

    const { name, closing, raw, offset } = token
    if (closing) {
      if (!MY_TAGS.includes(name) && !['sql', 'include', 'script', 'property'].includes(name)) {
        errors.push({ kind: 'tag', message: `不支持的标签 </${name}>`, offset })
        continue
      }
      // 找到最近的同名节点并闭合，中间的未闭合块报错
      let depth = stack.length - 1
      while (depth > 0 && stack[depth].kind !== name) depth -= 1
      if (depth === 0) {
        const open = stack.length > 1 ? `，当前未闭合：<${stack[stack.length - 1].kind}>` : ''
        errors.push({ kind: 'tag', message: `闭合标签 </${name}> 没有对应的开始标签${open}`, offset })
        continue
      }
      while (stack.length - 1 > depth) {
        const unclosed = stack.pop()
        errors.push({ kind: 'tag', message: `标签 <${unclosed.kind}> 没有闭合`, offset: unclosed.offset })
      }
      stack.pop()
      continue
    }

    if (name === 'foreach') {
      const attrs = parseAttrs(raw)
      const node = {
        kind: 'foreach', id: nextId(), attrs, children: [], offset,
        item: attrs.item || 'item', collection: attrs.collection || '',
        index: attrs.index || '',
      }
      if (!attrs.collection) errors.push({ kind: 'tag', message: '<foreach> 缺少 collection 属性', offset })
      if (!attrs.item) errors.push({ kind: 'tag', message: '<foreach> 缺少 item 属性', offset })
      top().children.push(node)
      stack.push(node)
      continue
    }

    if (name === 'script') {
      const node = { kind: 'script', id: nextId(), children: [], offset }
      top().children.push(node)
      stack.push(node)
      continue
    }

    if (name === 'sql' || name === 'include') {
      const attrs = parseAttrs(raw)
      if (name === 'sql') {
        if (!attrs.id) errors.push({ kind: 'tag', message: '<sql> 缺少 id', offset })
        const node = { kind: 'sql', id: nextId(), fragmentId: attrs.id || '', attrs, children: [], offset }
        top().children.push(node)
        stack.push(node)
      } else {
        if (!attrs.refid) errors.push({ kind: 'tag', message: '<include> 缺少 refid', offset })
        const node = { kind: 'include', id: nextId(), refid: attrs.refid || '', attrs, props: {}, children: [], offset }
        top().children.push(node)
        // include 通常自闭合；写成成对标签时也接受
        if (!token.raw.trim().endsWith('/>')) stack.push(node)
      }
      continue
    }

    if (name === 'property') {
      const container = top()
      if (container.kind !== 'include') {
        errors.push({ kind: 'tag', message: '<property> 只能写在 <include> 里', offset })
        continue
      }
      const attrs = parseAttrs(raw)
      if (!attrs.name || attrs.value === undefined) {
        errors.push({ kind: 'tag', message: '<property> 需要 name 和 value', offset })
        continue
      }
      container.props[attrs.name] = attrs.value
      continue
    }

    if (MY_UNSUPPORTED.includes(name)) {
      errors.push({ kind: 'unsupported', message: `<${name}> 属于 B2 范围，当前只支持 if / choose / where / set / trim`, offset })
      continue
    }
    if (!MY_TAGS.includes(name)) {
      const guess = closestTag(name)
      errors.push({ kind: 'tag', message: `不支持的标签 <${name}>${guess ? `，是不是 <${guess}>？` : ''}`, offset })
      continue
    }

    const attrs = parseAttrs(raw)
    const node = { kind: name, id: nextId(), test: attrs.test || '', attrs, children: [], offset }
    if (name === 'choose') {
      node.whens = []
      node.otherwise = null
    }

    if (name === 'when' || name === 'otherwise') {
      const container = top()
      if (container.kind !== 'choose') {
        errors.push({ kind: 'tag', message: `<${name}> 只能出现在 <choose> 里`, offset })
        continue
      }
      if (name === 'when') container.whens.push(node)
      else container.otherwise = node
      stack.push(node)
      continue
    }

    if (name === 'if' && !node.test) {
      errors.push({ kind: 'tag', message: '<if> 缺少 test 属性', offset })
    }
    if ((name === 'when') && !node.test) {
      errors.push({ kind: 'tag', message: '<when> 缺少 test 属性', offset })
    }

    top().children.push(node)
    stack.push(node)
  }

  while (stack.length > 1) {
    const unclosed = stack.pop()
    errors.push({ kind: 'tag', message: `标签 <${unclosed.kind}> 没有闭合`, offset: unclosed.offset })
  }
  return { program, errors }
}

const BEETL_TRIM_KEYS = ['prefix', 'suffix', 'prefixOverrides', 'suffixOverrides']

// BeetlSQL 的 TrimTag 参数是一个 Map 字面量：-- @trim({prefix:"WHERE", prefixOverrides:"AND |OR "}){
// 不带参数时是旧写法 -- @trim(){，只删除标签体最后一个逗号。
function parseBeetlTagArgs(rest) {
  const argMatch = /^\(\s*\{([\s\S]*?)\}\s*\)\s*\{\s*$/.exec(rest)
  if (argMatch) {
    const body = argMatch[1]
    const attrs = {}
    const pairRe = /(\w+)\s*:\s*(?:"([^"]*)"|'([^']*)')/g
    let match
    let consumed = ''
    let bad = ''
    while ((match = pairRe.exec(body)) !== null) {
      consumed += match[0]
      if (!BEETL_TRIM_KEYS.includes(match[1])) { bad = match[1]; break }
      attrs[match[1]] = match[2] ?? match[3]
    }
    if (!bad && body.replace(pairRe, '').replace(/[\s,]/g, '')) bad = '未加引号的值'
    if (bad) return { error: `-- @trim 参数只支持 ${BEETL_TRIM_KEYS.join(' / ')} 的字符串值（${bad}）` }
    return { attrs, legacy: false }
  }
  if (/^\(\s*\)\s*\{\s*$/.test(rest) || rest === '{' || rest === '') return { attrs: {}, legacy: true }
  return { error: '-- @trim / -- @where 的写法应为 “(…){”' }
}

function parseBeetl(sql) {
  const errors = []
  const program = { kind: 'program', children: [] }
  const stack = [program]
  const top = () => stack[stack.length - 1]
  // 官方示例常把多个指令写在同一行（-- @ where(){ -- @ if(...){ / -- @} -- @}），
  // 按 "-- @" 出现的位置拆成虚拟行，逐段处理；换行只在原始行最后一段补回。
  const units = []
  let lineOffset = 0
  // 单引号/双引号字符串里的 "-- @" 是普通文本，只有引号外的才算指令
  const directiveHits = (line) => {
    const hits = []
    let quote = ''
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i]
      if (quote) {
        if (ch === quote) {
          if (quote === "'" && line[i + 1] === "'") i += 1
          else quote = ''
        }
        continue
      }
      if (ch === "'" || ch === '"') { quote = ch; continue }
      if (line.startsWith('-- @', i)) { hits.push(i); i += 3 }
    }
    return hits
  }
  for (const rawLine of sql.split('\n')) {
    const hits = directiveHits(rawLine)
    if (!hits.length) {
      if (rawLine.length) units.push({ line: rawLine, offsetAt: lineOffset, lineEnd: true })
    } else {
      let start = 0
      hits.forEach((hit, index) => {
        if (hit > start) units.push({ line: rawLine.slice(start, hit), offsetAt: lineOffset + start, lineEnd: false })
        const end = index + 1 < hits.length ? hits[index + 1] : rawLine.length
        units.push({ line: rawLine.slice(hit, end), offsetAt: lineOffset + hit, lineEnd: index + 1 === hits.length })
        start = end
      })
    }
    lineOffset += rawLine.length + 1
  }

  for (const { line, offsetAt, lineEnd } of units) {
    // -- @} 这种纯闭合行先处理，避免被当成普通注释
    if (/^\s*--\s*@\s*\}\s*$/.test(line)) {
      if (stack.length === 1) {
        errors.push({ kind: 'tag', message: '多余的 -- @}', offset: offsetAt })
      } else {
        const closed = stack.pop()
        if (closed.kind === 'else') stack.pop()
      }
      continue
    }

    const directive = /^\s*--\s*@\s*(if|else|for|trim|where)?\s*(.*?)\s*$/.exec(line)

    if (!directive || !directive[1]) {
      const trimLine = line
      if (trimLine.includes('${')) {
        const at = offsetAt + trimLine.indexOf('${')
        errors.push({ kind: 'dynamic', message: 'BeetlSQL 的 ${} 是原样输出，本工具只填 #{}', offset: at })
      }
      top().children.push(...splitText(trimLine + (lineEnd ? '\n' : ''), errors, offsetAt))
      continue
    }

    // 编辑器会自动补全成 "-- @if(x){}"，末尾的空 {} 视作块起始
    const [, keyword, rawRest] = directive
    const rest = rawRest.replace(/\{\s*\}\s*$/, '{')
    if (keyword === 'if') {
      const test = /^\((.*)\)\s*\{?\s*$/.exec(rest)
      const node = { kind: 'if', id: nextId(), test: test ? test[1].trim() : '', children: [], elseChildren: null, offset: offsetAt }
      if (!test) errors.push({ kind: 'tag', message: '-- @if 缺少括号条件', offset: offsetAt })
      top().children.push(node)
      stack.push(node)
      continue
    }
    if (keyword === 'else') {
      const node = top()
      if (node.kind !== 'if') {
        errors.push({ kind: 'tag', message: '-- @else 只能跟在 -- @if 后', offset: offsetAt })
        continue
      }
      node.elseChildren = []
      node.elseNode = { kind: 'else', id: nextId(), children: node.elseChildren, offset: offsetAt }
      stack.push(node.elseNode)
      continue
    }
    if (keyword === 'for') {
      const loop = /^\(?(\w+)\s+in\s+(\w+)\)?\s*\{\s*$/.exec(rest) || /^(\w+)\s+in\s+(\w+)$/.exec(rest)
      const node = {
        kind: 'for', id: nextId(), children: [], offset: offsetAt,
        item: loop ? loop[1] : 'item', collection: loop ? loop[2] : '', test: rest,
      }
      if (!loop) errors.push({ kind: 'tag', message: '-- @for 只支持 “item in list” 形式', offset: offsetAt })
      top().children.push(node)
      stack.push(node)
      continue
    }
    if (keyword === 'trim' || keyword === 'where') {
      const parsedArgs = parseBeetlTagArgs(rest)
      if (parsedArgs.error) errors.push({ kind: 'tag', message: parsedArgs.error, offset: offsetAt })
      const node = { kind: keyword, id: nextId(), attrs: parsedArgs.attrs || {}, legacy: parsedArgs.legacy, children: [], offset: offsetAt }
      top().children.push(node)
      stack.push(node)
      continue
    }

    errors.push({ kind: 'unsupported', message: `-- @${keyword} 暂不支持`, offset: offsetAt })
    let depth = 1
    while (depth > 0 && offset < sql.length) {
      const nextBreak = sql.indexOf('\n', offset)
      const segment = sql.slice(offset, nextBreak === -1 ? sql.length : nextBreak)
      if (/^\s*--\s*@\s*(for|trim|if)\b/.test(segment)) depth += 1
      if (/^\s*--\s*@\s*\}\s*$/.test(segment)) depth -= 1
      offset = nextBreak === -1 ? sql.length : nextBreak + 1
    }
  }

  while (stack.length > 1) {
    const unclosed = stack.pop()
    errors.push({ kind: 'tag', message: `-- @${unclosed.kind} 没有闭合`, offset: unclosed.offset })
  }
  return { program, errors }
}

export function parseTemplate(sql, mode = 'mybatis') {
  seq = 0
  const text = (sql || '').replace(/\r\n/g, '\n')
  const result = mode === 'beetlsql' ? parseBeetl(text) : parseMybatis(text)
  const defs = Object.create(null)
  const walk = (nodes) => {
    for (const node of nodes || []) {
      if (node.kind === 'sql' && node.fragmentId) defs[node.fragmentId] = node
      walk(node.children)
      walk(node.elseChildren || [])
      for (const when of node.whens || []) walk(when.children)
      if (node.otherwise) walk(node.otherwise.children)
    }
  }
  walk(result.program?.children)
  return { ok: result.errors.length === 0, program: result.program, defs, errors: result.errors, mode, source: text }
}

// ------------------------------------------------------------ 条件求值

function tokenizeExpr(expr) {
  const tokens = []
  const re = /\s*(?:(\d+(?:\.\d+)?)|('(?:''|[^'])*')|("(?:""|[^"])*")|(==|!=|>=|<=|&&|\|\||[<>!(),.])|([A-Za-z_$][\w$]*))/g
  let match
  let last = 0
  while ((match = re.exec(expr)) !== null) {
    if (match.index !== last && expr.slice(last, match.index).trim()) return null
    last = match.index + match[0].length
    if (match[1]) tokens.push({ type: 'num', value: match[1] })
    else if (match[2] || match[3]) tokens.push({ type: 'str', value: match[2] ? match[2].slice(1, -1).replaceAll("''", "'") : match[3].slice(1, -1).replaceAll('""', '"') })
    else if (match[4]) tokens.push({ type: 'op', value: match[4] })
    else if (match[5]) tokens.push({ type: 'word', value: match[5] })
  }
  if (expr.slice(last).trim()) return null
  return tokens
}

// 仅白名单语法可求值；其余返回 null 表示"看不懂"，调用方按 unknown 处理
function parseExpr(expr) {
  const tokens = tokenizeExpr(expr)
  if (!tokens || !tokens.length) return null
  let pos = 0
  const peek = () => tokens[pos]
  const eat = (value) => {
    if (peek() && peek().value.toLowerCase() === value) {
      pos += 1
      return true
    }
    return false
  }
  const parseOr = () => {
    let left = parseAnd()
    if (!left) return null
    while (peek() && (peek().value === '||' || peek().value.toLowerCase() === 'or')) {
      pos += 1
      const right = parseAnd()
      if (!right) return null
      left = { type: 'or', left, right }
    }
    return left
  }
  const parseAnd = () => {
    let left = parseUnary()
    if (!left) return null
    while (peek() && (peek().value === '&&' || peek().value.toLowerCase() === 'and')) {
      pos += 1
      const right = parseUnary()
      if (!right) return null
      left = { type: 'and', left, right }
    }
    return left
  }
  const parseUnary = () => {
    if (peek() && (peek().value === '!' || peek().value.toLowerCase() === 'not')) {
      pos += 1
      const inner = parseUnary()
      return inner ? { type: 'not', inner } : null
    }
    if (peek() && peek().value === '(') {
      pos += 1
      const inner = parseOr()
      if (!inner || !eat(')')) return null
      return inner
    }
    return parseComparison()
  }
  const parseComparison = () => {
    const left = parseOperand()
    if (!left) return null
    if (peek() && peek().type === 'op' && ['==', '!=', '>', '<', '>=', '<='].includes(peek().value)) {
      const op = peek().value
      pos += 1
      const right = parseOperand()
      if (!right) return null
      return { type: 'cmp', op, left, right }
    }
    return left
  }
  const parseOperand = () => {
    const token = peek()
    if (!token) return null
    if (token.type === 'str') { pos += 1; return { type: 'lit', value: token.value } }
    if (token.type === 'num') { pos += 1; return { type: 'lit', value: Number(token.value) } }
    if (token.type === 'word') {
      const word = token.value
      if (['null'].includes(word.toLowerCase())) { pos += 1; return { type: 'lit', value: null } }
      if (['true', 'false'].includes(word.toLowerCase())) { pos += 1; return { type: 'lit', value: word.toLowerCase() === 'true' } }
      pos += 1
      if (peek() && peek().value === '(') {
        if (!FUNCTIONS.has(word.toLowerCase())) return null
        pos += 1
        const args = []
        if (peek() && peek().value !== ')') {
          const arg = parseOr()
          if (!arg) return null
          args.push(arg)
        }
        if (!eat(')')) return null
        return { type: 'call', name: word.toLowerCase(), args }
      }
      // a.b() 形式（List.size() 之类）
      let path = word
      while (peek() && peek().value === '.') {
        pos += 1
        const prop = peek()
        if (!prop || prop.type !== 'word') return null
        pos += 1
        path += `.${prop.value}`
      }
      if (peek() && peek().value === '(') {
        if (!path.toLowerCase().endsWith('.size') && !path.toLowerCase().endsWith('.length')) return null
        pos += 1
        if (!eat(')')) return null
        return { type: 'call', name: 'size', args: [{ type: 'path', path: path.replace(/\.(size|length)$/i, '') }] }
      }
      return { type: 'path', path }
    }
    return null
  }

  const ast = parseOr()
  if (!ast || pos !== tokens.length) return null
  return ast
}

const UNKNOWN = { state: 'unknown' }
const known = (value) => ({ state: 'known', value })

function resolvePath(path, ctx) {
  const base = path.split('.')[0]
  const entry = ctx.values?.[base]
  // 参数没填就没有可信取值，一律 unknown，不拿 null 冒充
  if (!entry) return UNKNOWN
  if (entry.type === 'null') return path.includes('.') ? UNKNOWN : known(null)
  if (path.includes('.')) return UNKNOWN
  if (entry.type === 'number') {
    const num = Number(entry.value)
    return Number.isFinite(num) ? known(num) : UNKNOWN
  }
  if (entry.type === 'boolean') {
    return known(entry.value === 'true' || entry.value === 'TRUE' || entry.value === true)
  }
  return known(String(entry.value ?? ''))
}

function evalNode(node, ctx) {
  switch (node.type) {
    case 'lit':
      return known(node.value)
    case 'path':
      return resolvePath(node.path, ctx)
    case 'call': {
      const name = node.name
      if (name === 'size') {
        const first = node.args[0]
        if (first.type === 'path' && ctx.collections && Object.hasOwn(ctx.collections, first.path)) {
          return known(ctx.collections[first.path])
        }
        const inner = evalNode(first, ctx)
        if (inner.state !== 'known') return UNKNOWN
        const value = inner.value
        if (typeof value === 'string') return known(value.length)
        if (Array.isArray(value)) return known(value.length)
        return value === null ? known(0) : UNKNOWN
      }
      const inner = evalNode(node.args[0], ctx)
      if (inner.state !== 'known') return UNKNOWN
      const value = inner.value
      const empty = value === null || value === undefined || value === ''
      if (name === 'isempty' || name === 'isblank') return known(empty)
      if (name === 'notempty') return known(!empty)
      return UNKNOWN
    }
    case 'not': {
      const inner = evalNode(node.inner, ctx)
      if (inner.state !== 'known') return UNKNOWN
      return known(!inner.value)
    }
    case 'and': {
      const left = evalNode(node.left, ctx)
      if (left.state === 'known' && !left.value) return known(false)
      const right = evalNode(node.right, ctx)
      if (right.state === 'known' && !right.value) return known(false)
      if (left.state === 'known' && right.state === 'known') return known(true)
      return UNKNOWN
    }
    case 'or': {
      const left = evalNode(node.left, ctx)
      if (left.state === 'known' && left.value) return known(true)
      const right = evalNode(node.right, ctx)
      if (right.state === 'known' && right.value) return known(true)
      if (left.state === 'known' && right.state === 'known') return known(false)
      return UNKNOWN
    }
    case 'cmp': {
      const left = evalNode(node.left, ctx)
      const right = evalNode(node.right, ctx)
      if (left.state !== 'known' || right.state !== 'known') return UNKNOWN
      const a = left.value
      const b = right.value
      switch (node.op) {
        case '==': return known(a === b)
        case '!=': return known(a !== b)
        case '>': return known(a > b)
        case '<': return known(a < b)
        case '>=': return known(a >= b)
        case '<=': return known(a <= b)
        default: return UNKNOWN
      }
    }
    default:
      return UNKNOWN
  }
}

export function evaluateCondition(test, values, collections = {}) {
  const ast = parseExpr((test || '').trim())
  if (!ast) return { state: 'unknown', reason: '表达式不在白名单内' }
  const result = evalNode(ast, { values, collections })
  return result.state === 'known'
    ? { state: result.value ? 'true' : 'false', reason: '按已填参数求值' }
    : { state: 'unknown', reason: '含未填参数或无法判定' }
}

export { parseExpr as parseCondition }

// ------------------------------------------------------------ 渲染

function stripLeading(text, pattern) {
  let result = text.replace(/^\s+/, '')
  let guard = 0
  while (pattern.test(result) && guard < 20) {
    result = result.replace(pattern, '')
    result = result.replace(/^\s+/, '')
    guard += 1
  }
  return result
}

function renderAst(parsed, options = {}) {
  const ctx = {
    values: options.values || {},
    decisions: options.decisions || {},
    rows: options.rows || {},
    escapeBackslash: Boolean(options.escapeBackslash),
    mode: parsed.mode,
    params: [],
    scope: null,
    collections: {},
  }
  const nodeMap = {}
  const walk = (nodes) => {
    for (const node of nodes || []) {
      if (node.id) nodeMap[node.id] = node
      walk(node.children)
      walk(node.elseChildren || [])
      for (const when of node.whens || []) walk(when.children)
      if (node.otherwise) walk(node.otherwise.children)
    }
  }
  walk(parsed.program?.children)
  for (const [nodeId, rows] of Object.entries(ctx.rows)) {
    const node = nodeMap[nodeId]
    if (node?.collection) ctx.collections[node.collection] = rows.length
  }
  const errors = []
  const assumptions = []

  const joinPieces = (pieces) => {
    let out = ''
    for (const piece of pieces) {
      if (!piece) continue
      // 相邻标签渲染结果都以词字符开头/结尾时补一个空格，避免 `id = 1and id > 0`
      if (/(?:[\w,)'"]|\u0000)$/.test(out) && /^[\w(\['"]/.test(piece)) out += ' '
      out += piece
    }
    return out
  }
  const renderChildren = (children) => joinPieces((children || []).map(renderNode))
  const renderJoined = renderChildren

  const entryOf = (name) => {
    const parts = name.split('.')
    if (ctx.scope && parts[0] === ctx.scope.item) {
      const field = parts.length > 1 ? parts.slice(1).join('.') : '__self'
      return ctx.scope.fields[field]
    }
    if (ctx.scope && ctx.scope.indexName && parts[0] === ctx.scope.indexName) return ctx.scope.index
    return ctx.values[name]
  }

  let includeDepth = 0
  let propScope = null

  function renderNode(node) {
    if (node.kind === 'script') return renderChildren(node.children)
    if (node.kind === 'text') {
      let text = node.text
      if (propScope && text.includes('${')) {
        text = text.replace(/\$\{([A-Za-z_$][\w$]*)\}/g, (all, key) => {
          if (Object.hasOwn(propScope, key)) return propScope[key]
          errors.push({ kind: 'include', message: `片段里的 \${${key}} 没有对应的 <property>` })
          return all
        })
      }
      return text
    }
    if (node.kind === 'sql') return ''
    if (node.kind === 'include') {
      const fragment = parsed.defs?.[node.refid]
      if (!node.refid || !fragment) {
        errors.push({ kind: 'include', message: `找不到 <sql id="${node.refid}">` })
        return ''
      }
      if (includeDepth > 8) {
        errors.push({ kind: 'include', message: `include 嵌套过深：${node.refid}` })
        return ''
      }
      includeDepth += 1
      const prevProps = propScope
      const resolved = resolveIncludeProps(node.props || {})
      for (const message of resolved.errors) errors.push({ kind: 'include', message })
      propScope = resolved.values
      // 片段定义通常以换行开头，去掉开头换行避免展开后多出空行
      const body = renderChildren(fragment.children).replace(/^\n+/, '')
      propScope = prevProps
      includeDepth -= 1
      return body
    }
    if (node.kind === 'param') {
      const index = ctx.params.length
      const parts = node.name.split('.')
      const field = parts.length > 1 ? parts.slice(1).join('.') : '__self'
      const row = ctx.scope && parts[0] === ctx.scope.item
        ? { nodeId: ctx.scope.nodeId, rowIndex: ctx.scope.rowIndex, field }
        : null
      ctx.params.push({ name: node.name, raw: node.raw, entry: entryOf(node.name), row })
      // 用哨兵占位，结构收敛（去 AND、去尾逗号）之后再拆回参数段
      return `\u0000#${index}\u0000`
    }

    if (node.kind === 'if') {
      const verdict = evaluateCondition(node.test, ctx.values, ctx.collections)
      let keep
      if (Object.hasOwn(ctx.decisions, node.id)) {
        keep = Boolean(ctx.decisions[node.id])
        assumptions.push({ id: node.id, test: node.test, state: verdict.state, action: keep ? 'keep' : 'drop', manual: true })
      } else if (verdict.state === 'unknown') {
        keep = false
        assumptions.push({ id: node.id, test: node.test, state: 'unknown', action: 'drop', manual: false })
      } else {
        keep = verdict.state === 'true'
        assumptions.push({ id: node.id, test: node.test, state: verdict.state, action: keep ? 'keep' : 'drop', manual: false })
      }
      return keep ? renderChildren(node.children) : renderChildren(node.elseChildren || [])
    }

    if (node.kind === 'choose') {
      const whens = node.whens || []
      let selected = null
      let unknownSeen = false
      for (const when of whens) {
        const verdict = evaluateCondition(when.test, ctx.values, ctx.collections)
        if (verdict.state === 'true') { selected = when; break }
        if (verdict.state === 'unknown') unknownSeen = true
      }
      if (!selected) {
        if (Object.hasOwn(ctx.decisions, node.id)) {
          const index = ctx.decisions[node.id]
          selected = index === 'otherwise' ? node.otherwise : whens[index]
          assumptions.push({ id: node.id, test: 'choose', state: 'unknown', action: String(index), manual: true })
        } else {
          if (unknownSeen) {
            assumptions.push({ id: node.id, test: 'choose', state: 'unknown', action: 'otherwise', manual: false })
          }
          selected = node.otherwise
        }
      }
      if (!selected) {
        assumptions.push({ id: node.id, test: 'choose', state: 'none', action: 'drop', manual: false })
        return ''
      }
      return renderChildren(selected.children)
    }

    if (node.kind === 'foreach' || node.kind === 'for') {
      const rows = ctx.rows[node.id] || []
      const indexName = node.attrs?.index || node.index || ''
      ctx.collections[node.collection] = rows.length
      assumptions.push({
        id: node.id, test: `${node.item} in ${node.collection || 'list'}`, state: 'rows',
        action: String(rows.length), manual: false,
      })
      if (!rows.length) return ''
      const saved = ctx.scope
      const pieces = rows.map((fields, rowIndex) => {
        ctx.scope = {
          item: node.item, fields, indexName,
          nodeId: node.id, rowIndex,
          index: { type: 'number', value: String(rowIndex + 1) },
        }
        const body = renderChildren(node.children).trim()
        ctx.scope = saved
        return body
      })
      const separator = node.attrs?.separator ?? (node.kind === 'for' ? '\n' : '')
      const open = node.attrs?.open ?? ''
      const close = node.attrs?.close ?? ''
      // 与 MyBatis ForEachSqlNode 一致：没有一行时 open/close 也不输出，不能只剩一对空括号
      if (!pieces.length) return ''
      return `${open}${pieces.join(separator)}${close}`
    }

    if (node.kind === 'where') {
      const inner = stripLeading(renderJoined(node.children), /^(and|or)\b\s*/i).trim()
      if (!inner) return ''
      return `WHERE ${inner}`
    }

    if (node.kind === 'set') {
      const inner = renderJoined(node.children).trim().replace(/,\s*$/, '')
      if (!inner) return ''
      return `SET ${inner}`
    }

    if (node.kind === 'trim') {
      if (node.legacy) {
        // 旧写法 -- @trim(){：只删标签体最后一个逗号，不加 prefix/suffix
        const body = renderJoined(node.children).trim()
        return body ? body.replace(/,$/, '') : ''
      }
      let inner = renderJoined(node.children)
      const prefixOverrides = (node.attrs?.prefixOverrides || node.attrs?.prefixoverrides || '').split('|').filter(Boolean)
      for (const token of prefixOverrides) {
        const re = new RegExp(`^\\s*${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i')
        inner = inner.replace(re, '')
      }
      const suffixOverrides = (node.attrs?.suffixOverrides || node.attrs?.suffixoverrides || '').split('|').filter(Boolean)
      for (const token of suffixOverrides) {
        const re = new RegExp(`${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'i')
        inner = inner.replace(re, '')
      }
      inner = inner.trim()
      if (!inner) return ''
      const prefix = node.attrs?.prefix || ''
      const suffix = node.attrs?.suffix || ''
      const gap = prefix && /[A-Za-z0-9_]$/.test(prefix) && !/^\s/.test(inner) ? ' ' : ''
      const tail = suffix && /^[A-Za-z0-9_]/i.test(suffix) && !/\s$/.test(inner) ? ' ' : ''
      return `${prefix}${gap}${inner}${tail}${suffix}`
    }

    if (node.kind === 'when' || node.kind === 'otherwise') {
      return renderChildren(node.children)
    }

    return ''
  }

  const raw = renderChildren(parsed.program?.children || []).trim()
  const segments = []
  let cursor = 0
  for (const match of raw.matchAll(/\u0000#(\d+)\u0000/g)) {
    if (match.index > cursor) segments.push({ kind: 'text', text: raw.slice(cursor, match.index) })
    const param = ctx.params[Number(match[1])]
    segments.push({ kind: 'param', name: param.name, raw: param.raw, entry: param.entry, row: param.row })
    cursor = match.index + match[0].length
  }
  if (cursor < raw.length) segments.push({ kind: 'text', text: raw.slice(cursor) })

  const parts = []
  for (const segment of segments) {
    if (segment.kind === 'text') { parts.push(segment.text); continue }
    const entry = segment.entry
    if (!entry) {
      errors.push({ kind: 'value', message: `参数 ${segment.name} 还没选类型和填值` })
      parts.push(segment.raw)
      continue
    }
    const literal = literalOf(entry.type, entry.value, { escapeBackslash: ctx.escapeBackslash })
    if (!literal.ok) {
      errors.push({ kind: 'value', message: `参数 ${segment.name}：${literal.message}` })
      parts.push(segment.raw)
      continue
    }
    parts.push(literal.text)
  }

  return {
    ok: errors.length === 0,
    sql: errors.length ? '' : parts.join(''),
    segments,
    errors,
    assumptions,
    conditions: assumptions.map((item) => ({ ...item })),
  }
}

export function renderTemplate(parsed, options = {}) {
  const { ok, sql, errors, assumptions, conditions } = renderAst(parsed, options)
  return { ok, sql, errors, assumptions, conditions }
}

export function renderSegments(parsed, options = {}) {
  return renderAst(parsed, options)
}
