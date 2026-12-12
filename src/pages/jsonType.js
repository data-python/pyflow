/**
 * JSON 样本 → 类型树 → TypeScript / JSON Schema。
 *
 * 只服务 16-JsonTypeGeneratePage：输入一份接口 JSON，输出能复制进项目的类型声明。
 * 不建通用 emitter 注册器，也不做 YAML/XML/十语言——那要等真实使用者。
 *
 * 三条硬规矩：
 * - 类型树只描述类型，不保存原值；`{"x":1}` 与 `{"x":2}` 得到同一棵树。
 * - 缺字段 → optional，显式 null → nullable，两者不能混成一种。
 * - 超限（5 MiB / 深度 64 / 节点 2000）直接报错，不产出“看起来完整”的半截结果。
 */

export const LIMITS = Object.freeze({ bytes: 5 * 1024 * 1024, depth: 64, nodes: 2000 })

export class JsonTypeError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'JsonTypeError'
    this.code = code
  }
}

const byteLength = (text) => new TextEncoder().encode(text).length

/** 解析文本；体积与语法问题在这里一次性拦掉 */
export function parseJson(text) {
  const raw = String(text ?? '')
  if (!raw.trim()) throw new JsonTypeError('EMPTY', '还没有内容：先粘贴一份 JSON 样本')
  const size = byteLength(raw)
  if (size > LIMITS.bytes) {
    throw new JsonTypeError('TOO_LARGE', `输入 ${(size / 1024 / 1024).toFixed(1)} MiB，超过 5 MiB 上限，拒绝推断`)
  }
  try {
    return JSON.parse(raw)
  } catch (ex) {
    throw new JsonTypeError('BAD_JSON', `不是合法 JSON：${ex.message}`)
  }
}

function flatten(node, out = []) {
  if (node.kind === 'union') node.types.forEach((item) => flatten(item, out))
  else out.push(node)
  return out
}

function unionOf(nodes) {
  const flat = nodes.flatMap((node) => flatten(node))
  const seen = new Map()
  for (const node of flat) {
    const key = node.kind === 'number' ? `number:${node.integer}` : node.kind
    const prev = seen.get(key)
    seen.set(key, prev ? merge(prev, node) : node)
  }
  // 按样本里出现的顺序排（同输入永远同输出），只有 null 固定放最后：
  // `number | null` 是大家习惯的写法，`null | number` 读起来别扭
  const types = [...seen.values()].sort((a, b) => (a.kind === 'null' ? 1 : 0) - (b.kind === 'null' ? 1 : 0))
  // 只要一个分支就不用 union，输出更干净
  return types.length === 1 ? types[0] : { kind: 'union', types }
}

/** 同一样本位可能承载多种形态：数组合并、null 与实体并存、异构元素都靠它收敛 */
export function merge(a, b) {
  if (!a) return b
  if (!b) return a
  if (a.kind === 'unknown') return b
  if (b.kind === 'unknown') return a

  if (a.kind === 'union' || b.kind === 'union') return unionOf([a, b])

  if (a.kind !== b.kind) return unionOf([a, b])

  if (a.kind === 'number') return { kind: 'number', integer: a.integer && b.integer }

  if (a.kind === 'array') {
    const item = merge(a.item, b.item)
    return { kind: 'array', item, empty: Boolean(a.empty && b.empty) }
  }

  if (a.kind === 'object') {
    const keys = []
    const index = new Map()
    for (const field of [...a.fields, ...b.fields]) {
      if (!index.has(field.key)) {
        index.set(field.key, { key: field.key, type: field.type, optional: field.optional })
        keys.push(field.key)
      }
    }
    const inA = new Set(a.fields.map((field) => field.key))
    const inB = new Set(b.fields.map((field) => field.key))
    const fields = keys.map((key) => {
      const left = a.fields.find((field) => field.key === key)
      const right = b.fields.find((field) => field.key === key)
      return {
        key,
        // 只在一边出现 → optional；两边都有但任一边被标过 → 也是 optional
        optional: Boolean(!inA.has(key) || !inB.has(key) || left?.optional || right?.optional),
        type: merge(left?.type, right?.type),
      }
    })
    return { kind: 'object', fields, open: fields.length === 0 }
  }

  return a
}

/** 从已解析的值推断类型树 */
export function inferType(value) {
  const state = { nodes: 0 }
  const walk = (node, depth) => {
    if (depth > LIMITS.depth) {
      throw new JsonTypeError('TOO_DEEP', `嵌套超过 ${LIMITS.depth} 层，拒绝推断`)
    }
    state.nodes += 1
    if (state.nodes > LIMITS.nodes) {
      throw new JsonTypeError('TOO_MANY_NODES', `节点数超过 ${LIMITS.nodes}，拒绝推断`)
    }

    if (node === null) return { kind: 'null' }
    if (Array.isArray(node)) {
      if (!node.length) return { kind: 'array', item: { kind: 'unknown' }, empty: true }
      let item = null
      for (const element of node) item = merge(item, walk(element, depth + 1))
      return { kind: 'array', item, empty: false }
    }
    if (typeof node === 'string') return { kind: 'string' }
    if (typeof node === 'boolean') return { kind: 'boolean' }
    if (typeof node === 'number') {
      if (!Number.isFinite(node)) throw new JsonTypeError('BAD_NUMBER', '样本里有 NaN/Infinity，不是合法 JSON')
      const integer = Number.isInteger(node)
      if (integer && !Number.isSafeInteger(node)) {
        throw new JsonTypeError('PRECISION', '数值超出安全整数范围，已经失真，拒绝生成')
      }
      return { kind: 'number', integer }
    }
    if (typeof node === 'object') {
      const fields = Object.entries(node).map(([key, child]) => ({
        key,
        type: walk(child, depth + 1),
        optional: false,
      }))
      return { kind: 'object', fields, open: fields.length === 0 }
    }
    return { kind: 'unknown' }
  }
  return walk(value, 1)
}

const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/

const pascal = (text) => {
  const cleaned = String(text || '').replace(/[^A-Za-z0-9]+(.)?/g, (_, chr) => (chr ? chr.toUpperCase() : ' ')).trim()
  const name = cleaned.replace(/\s+/g, '')
  return name ? name[0].toUpperCase() + name.slice(1) : ''
}

class TsEmitter {
  constructor() {
    this.blocks = []
    this.used = new Set()
    this.done = new WeakMap()
  }

  nameFor(node, hint) {
    if (this.done.has(node)) return this.done.get(node)
    const base = pascal(hint) || 'Item'
    let name = base
    let index = 2
    while (this.used.has(name)) {
      name = `${base}${index}`
      index += 1
    }
    this.used.add(name)
    this.done.set(node, name)
    return name
  }

  /** 返回类型表达式；遇到对象就排一个 interface 进队列 */
  typeOf(node, hint) {
    switch (node.kind) {
      case 'null': return 'null'
      case 'boolean': return 'boolean'
      case 'number': return 'number'
      case 'string': return 'string'
      case 'unknown': return 'unknown'
      case 'union':
        return node.types.map((item) => this.typeOf(item, hint)).join(' | ')
      case 'array': {
        const inner = this.typeOf(node.item, `${hint}Item`)
        // `A | B[]` 会被读成 A 或 B[]，先套括号
        return node.item.kind === 'union' ? `(${inner})[]` : `${inner}[]`
      }
      case 'object': {
        if (node.open) return 'Record<string, unknown>'
        const name = this.nameFor(node, hint)
        // 先把壳排进去，再填字段：嵌套接口排在后面，输出顺序稳定
        const block = { name, body: null }
        this.blocks.push(block)
        block.body = node.fields.map((field) => {
          const key = IDENT.test(field.key) ? field.key : JSON.stringify(field.key)
          return `  ${key}${field.optional ? '?' : ''}: ${this.typeOf(field.type, field.key)}`
        })
        return name
      }
      default: return 'unknown'
    }
  }

  blockOf(name) {
    const block = this.blocks.find((item) => item.name === name)
    return block ? block.body : []
  }
}

/** TypeScript：根对象出 interface，其余形态出 type 别名 */
export function toTypeScript(node, options = {}) {
  const rootName = options.name || 'Root'
  const emitter = new TsEmitter()
  const type = emitter.typeOf(node, rootName)
  const lines = []
  if (node.kind === 'object' && !node.open) {
    lines.push(`export interface ${type} {`, ...emitter.blockOf(type), '}')
  } else {
    lines.push(`export type ${pascal(rootName) || 'Root'} = ${type}`)
  }
  for (const block of emitter.blocks) {
    if (block.name === type) continue
    lines.push('', `export interface ${block.name} {`, ...block.body, '}')
  }
  return `${lines.join('\n')}\n`
}

/** JSON Schema（draft-07）：required 只列样本里每次都出现的字段 */
export function toJsonSchema(node, options = {}) {
  const convert = (current) => {
    switch (current.kind) {
      case 'null': return { type: 'null' }
      case 'boolean': return { type: 'boolean' }
      case 'number': return { type: current.integer ? 'integer' : 'number' }
      case 'string': return { type: 'string' }
      case 'unknown': return {}
      case 'union': return { anyOf: current.types.map(convert) }
      case 'array': return { type: 'array', items: convert(current.item) }
      case 'object': {
        if (current.open) return { type: 'object' }
        const properties = {}
        const required = []
        for (const field of current.fields) {
          properties[field.key] = convert(field.type)
          if (!field.optional) required.push(field.key)
        }
        const schema = { type: 'object', properties }
        if (required.length) schema.required = required
        // 不擅自把样本里没出现的字段一律禁止：接口可能还有可选字段
        return schema
      }
      default: return {}
    }
  }
  const schema = { $schema: 'http://json-schema.org/draft-07/schema#', ...convert(node) }
  if (options.title) schema.title = options.title
  return schema
}

/** 页面和测试都走这一条：文本进来，两种目标出去 */
export function generate(text, target = 'ts', options = {}) {
  const value = parseJson(text)
  const node = inferType(value)
  if (target === 'schema') {
    return { ok: true, output: `${JSON.stringify(toJsonSchema(node, options), null, 2)}\n`, node }
  }
  return { ok: true, output: toTypeScript(node, options), node }
}
