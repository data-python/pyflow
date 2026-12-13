import { describe, expect, it } from 'vitest'
import { coerceValue, FIELD_TYPES, SECTION_KINDS, validateSchema } from '../../src/core/collect.js'

const fieldsSection = (id = 'params', fields) => ({ id, title: '参数', kind: 'fields', fields })

describe('collect 协议：schema 结构校验', () => {
  it('合法的 fields section 通过', () => {
    const schema = { sections: [fieldsSection('p', [{ id: 'a', label: 'A', type: 'text' }])] }
    expect(validateSchema(schema)).toEqual({ ok: true })
  })

  it('schema 必须是对象，sections 必须非空', () => {
    expect(validateSchema(null).ok).toBe(false)
    expect(validateSchema({}).ok).toBe(false)
    expect(validateSchema({ sections: [] }).ok).toBe(false)
  })

  it('section 缺少 id / title / 非法 kind 都拒绝', () => {
    expect(validateSchema({ sections: [{ title: '参数', kind: 'fields', fields: [{ id: 'a', label: 'A', type: 'text' }] }] }).ok).toBe(false)
    expect(validateSchema({ sections: [{ id: 'p', kind: 'fields', fields: [{ id: 'a', label: 'A', type: 'text' }] }] }).ok).toBe(false)
    expect(validateSchema({ sections: [{ id: 'p', title: '参数', kind: 'unknown', fields: [{ id: 'a', label: 'A', type: 'text' }] }] }).ok).toBe(false)
  })

  it('section.id 不允许重复', () => {
    const schema = {
      sections: [
        fieldsSection('p', [{ id: 'a', label: 'A', type: 'text' }]),
        fieldsSection('p', [{ id: 'b', label: 'B', type: 'text' }]),
      ],
    }
    expect(validateSchema(schema).ok).toBe(false)
  })

  it('fields section 里 field.id 重复或 select 缺 options 都拒绝', () => {
    const dup = { sections: [fieldsSection('p', [{ id: 'a', label: 'A', type: 'text' }, { id: 'a', label: 'B', type: 'text' }])] }
    expect(validateSchema(dup).ok).toBe(false)
    const select = { sections: [fieldsSection('p', [{ id: 'a', label: 'A', type: 'select' }])] }
    expect(validateSchema(select).ok).toBe(false)
  })

  it('conditions / loops section 需要 nodes，且 conditions node 只能是 if / choose', () => {
    expect(validateSchema({ sections: [{ id: 'c', title: '条件', kind: 'conditions' }] }).ok).toBe(false)
    expect(validateSchema({ sections: [{ id: 'c', title: '条件', kind: 'conditions', nodes: [{ id: 'n', label: 'x', kind: 'switch' }] }] }).ok).toBe(false)
    expect(validateSchema({ sections: [{ id: 'l', title: '循环', kind: 'loops', nodes: [{ id: 'n', label: 'x' }] }] }).ok).toBe(false)
  })

  it('能力可扩展新的渲染类型，不被白名单拦截', () => {
    const schema = { sections: [fieldsSection('p', [{ id: 'a', label: 'A', type: 'sqlparam' }])] }
    expect(validateSchema(schema)).toEqual({ ok: true })
  })

  it('FIELD_TYPES 与 SECTION_KINDS 保持稳定', () => {
    expect(FIELD_TYPES).toContain('text')
    expect(FIELD_TYPES).toContain('select')
    expect(SECTION_KINDS).toEqual(['fields', 'conditions', 'loops'])
  })
})

describe('collect 协议：标量收口', () => {
  it('boolean 只认 true / false 字符串', () => {
    const field = { id: 'a', label: 'A', type: 'boolean' }
    expect(coerceValue(field, true)).toBe(true)
    expect(coerceValue(field, 'true')).toBe(true)
    expect(coerceValue(field, 'false')).toBe(false)
  })

  it('number 非法值返回 null', () => {
    const field = { id: 'a', label: 'A', type: 'number' }
    expect(coerceValue(field, '12.5')).toBe(12.5)
    expect(coerceValue(field, '')).toBe(null)
    expect(coerceValue(field, 'abc')).toBe(null)
  })

  it('select 只接受 options 里的值', () => {
    const field = { id: 'a', label: 'A', type: 'select', options: [{ value: 'x', label: 'X' }] }
    expect(coerceValue(field, 'x')).toBe('x')
    expect(coerceValue(field, 'y')).toBe(null)
  })

  it('date / datetime 按格式校验', () => {
    expect(coerceValue({ id: 'a', label: 'A', type: 'date' }, '2026-12-10')).toBe('2026-12-10')
    expect(coerceValue({ id: 'a', label: 'A', type: 'date' }, '2026/12/10')).toBe(null)
    expect(coerceValue({ id: 'a', label: 'A', type: 'datetime' }, '2026-12-10 10:00:00')).toBe('2026-12-10 10:00:00')
    expect(coerceValue({ id: 'a', label: 'A', type: 'datetime' }, '2026-12-10')).toBe(null)
  })

  it('text 把 null 收成空串', () => {
    expect(coerceValue({ id: 'a', label: 'A', type: 'text' }, null)).toBe('')
  })
})
