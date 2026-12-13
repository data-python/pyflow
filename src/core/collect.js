// 通用收集弹框协议（Collect Protocol）。
// 能力通过 schema 声明「需要向用户收集什么」，前端据此渲染表单，
// 用户确认后回传 answer（answer 的结构与各能力 render 的入参对齐）。
// 本模块只定义形状约定与结构校验，无 DOM / 无能力实现，可扩展。

// 前端渲染控件的类型白名单；能力可扩展新类型，前端对未知类型回退为 text。
export const FIELD_TYPES = [
  'text',
  'textarea',
  'number',
  'boolean',
  'select',
  'date',
  'datetime',
  'password',
]

// 表单分区布局：普通字段区 / 条件开关区 / 循环行编辑区。
export const SECTION_KINDS = ['fields', 'conditions', 'loops']

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

const fail = (message) => ({ ok: false, error: message })

/**
 * 校验收集 schema 的结构，返回 { ok, error? }。
 * schema = { sections: Section[] }
 */
export function validateSchema(schema) {
  if (!isPlainObject(schema)) return fail('schema 必须是对象')
  if (!Array.isArray(schema.sections) || !schema.sections.length) {
    return fail('schema.sections 必须是非空数组')
  }
  const seen = new Set()
  for (const [index, section] of schema.sections.entries()) {
    if (!isPlainObject(section)) return fail(`sections[${index}] 必须是对象`)
    if (typeof section.id !== 'string' || !section.id.trim()) {
      return fail(`sections[${index}].id 必须是非空字符串`)
    }
    if (seen.has(section.id)) return fail(`section.id 重复：${section.id}`)
    seen.add(section.id)
    if (typeof section.title !== 'string' || !section.title.trim()) {
      return fail(`section ${section.id} 缺少 title`)
    }
    if (!SECTION_KINDS.includes(section.kind)) {
      return fail(`section ${section.id} 的 kind 只支持 ${SECTION_KINDS.join(' / ')}`)
    }
    if (section.kind === 'fields') {
      if (!Array.isArray(section.fields) || !section.fields.length) {
        return fail(`section ${section.id} 的 fields 必须是非空数组`)
      }
      const fieldIds = new Set()
      for (const [fieldIndex, field] of section.fields.entries()) {
        if (!isPlainObject(field)) return fail(`section ${section.id} fields[${fieldIndex}] 必须是对象`)
        if (typeof field.id !== 'string' || !field.id.trim()) {
          return fail(`section ${section.id} fields[${fieldIndex}] 缺少 id`)
        }
        if (fieldIds.has(field.id)) return fail(`section ${section.id} 里 field.id 重复：${field.id}`)
        fieldIds.add(field.id)
        if (typeof field.label !== 'string') return fail(`field ${field.id} 缺少 label`)
        if (typeof field.type !== 'string' || !field.type.trim()) {
          return fail(`field ${field.id} 缺少 type`)
        }
        if (field.type === 'select' && !Array.isArray(field.options)) {
          return fail(`field ${field.id} 是 select，必须有 options`)
        }
      }
      continue
    }
    if (!Array.isArray(section.nodes) || !section.nodes.length) {
      return fail(`section ${section.id} 的 nodes 必须是非空数组`)
    }
    for (const [nodeIndex, node] of section.nodes.entries()) {
      if (!isPlainObject(node)) return fail(`section ${section.id} nodes[${nodeIndex}] 必须是对象`)
      if (typeof node.id !== 'string' || !node.id.trim()) {
        return fail(`section ${section.id} nodes[${nodeIndex}] 缺少 id`)
      }
      if (typeof node.label !== 'string') return fail(`node ${node.id} 缺少 label`)
      if (section.kind === 'conditions' && !['if', 'choose'].includes(node.kind)) {
        return fail(`section ${section.id} node ${node.id} 的 kind 只支持 if / choose`)
      }
      if (section.kind === 'loops' && !Array.isArray(node.fields)) {
        return fail(`section ${section.id} node ${node.id} 缺少 fields`)
      }
    }
  }
  return { ok: true }
}

/**
 * 把用户填写的标量值按 field.type 收口，非法值返回 null（由能力/后端二次校验兜底）。
 * 仅覆盖通用标量类型；复合类型由各能力自行处理。
 */
export function coerceValue(field, raw) {
  if (field.type === 'boolean') return raw === true || raw === 'true'
  if (field.type === 'number') {
    if (raw === '' || raw === null || raw === undefined) return null
    const number = Number(raw)
    return Number.isFinite(number) ? number : null
  }
  if (field.type === 'select' && Array.isArray(field.options)) {
    const hit = field.options.some((option) => option.value === raw)
    return hit ? raw : null
  }
  if (field.type === 'date' || field.type === 'datetime') {
    const text = String(raw ?? '').trim()
    const pattern = field.type === 'date'
      ? /^\d{4}-\d{2}-\d{2}$/
      : /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/
    return pattern.test(text) ? text : null
  }
  return raw === null || raw === undefined ? '' : String(raw)
}
