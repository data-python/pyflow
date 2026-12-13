import { describe, expect, it } from 'vitest'
import { collect, render } from '../../src/core/sqlfill.js'
import { MYBATIS_SAMPLES } from '../../src/pages/sqlSamples.js'

const sample = (id) => MYBATIS_SAMPLES.find((item) => item.id === id)
const sectionsOf = (result) => (result.schema?.sections || []).reduce((acc, section) => ({ ...acc, [section.id]: section }), {})

describe('sqlfill collect：scan 结果转收集 schema', () => {
  it('静态模板只有参数区，默认值按 string 初始化', () => {
    const sql = sample('query').sql
    const result = collect({ mode: 'mybatis', sql })

    expect(result.ok).toBe(true)
    expect(result.dynamic).toBe(false)
    expect(result.schema.sections.map((section) => section.id)).toEqual(['params'])
    expect(result.schema.sections[0].fields.map((field) => field.id)).toEqual(['tenantId', 'status', 'keyword'])
    expect(result.defaults.values).toEqual({
      tenantId: { type: 'string', value: '' },
      status: { type: 'string', value: '' },
      keyword: { type: 'string', value: '' },
    })
    expect(result.defaults.decisions).toEqual({})
    expect(result.defaults.rows).toEqual({})
  })

  it('参数字段是 sqlparam 复合控件，携带类型选项和 jdbcType 提示', () => {
    const result = collect({ mode: 'mybatis', sql: sample('query').sql })
    const tenant = result.schema.sections[0].fields[0]
    expect(tenant.type).toBe('sqlparam')
    expect(tenant.valueTypes).toContain('string')
    expect(tenant.valueTypes).toContain('identifier')
    expect(tenant.hint).toContain('jdbcType=BIGINT')
  })

  it('动态模板生成参数 + 循环区，循环默认一行', () => {
    const result = collect({ mode: 'mybatis', sql: sample('foreach').sql })
    expect(result.ok).toBe(true)
    expect(result.dynamic).toBe(true)

    const sections = sectionsOf(result)
    // foreach 示例的参数全在循环体里（it.name / id），只进 loops 的 fields，不进顶层 params
    expect(Object.keys(sections).sort()).toEqual(['loops'])
    expect(sections.loops.kind).toBe('loops')
    expect(sections.loops.nodes.length).toBe(2)
    expect(sections.loops.nodes[0].fields.map((field) => field.id)).toEqual(['name', 'createTime'])

    const loopKey = sections.loops.nodes[0].id
    expect(result.defaults.rows[loopKey]).toEqual([
      { name: { type: 'string', value: '' }, createTime: { type: 'string', value: '' } },
    ])
  })

  it('动态模板生成条件区，if 默认关、choose 默认不写入 decisions', () => {
    const result = collect({ mode: 'mybatis', sql: sample('dynamic').sql })
    expect(result.ok).toBe(true)

    const sections = sectionsOf(result)
    expect(sections.conditions.kind).toBe('conditions')
    const ifNode = sections.conditions.nodes.find((node) => node.kind === 'if')
    const chooseNode = sections.conditions.nodes.find((node) => node.kind === 'choose')
    expect(ifNode).toBeTruthy()
    expect(chooseNode).toBeTruthy()
    expect(ifNode.default).toBe(false)
    expect(chooseNode.branches.map((branch) => branch.label)).toContain('otherwise')

    // if 有明确开关，进 defaults；choose 未选，不进 defaults，交给 render 走自动判定
    expect(result.defaults.decisions[ifNode.id]).toBe(false)
    expect(Object.hasOwn(result.defaults.decisions, chooseNode.id)).toBe(false)
  })

  it('collect 的默认 answer 回喂 render 能渲染出合法 SQL', () => {
    const result = collect({ mode: 'mybatis', sql: sample('query').sql })
    const rendered = render({ mode: 'mybatis', sql: result.sql, ...result.defaults })
    expect(rendered.ok).toBe(true)
    expect(rendered.sql).toContain('tenant_id = ')
  })

  it('用户填完的 answer 回喂 render 生成期望 SQL', () => {
    const source = sample('query').sql
    const result = collect({ mode: 'mybatis', sql: source })
    const answer = {
      values: {
        tenantId: { type: 'number', value: '1001' },
        status: { type: 'number', value: '1' },
        keyword: { type: 'string', value: '张' },
      },
      decisions: {},
      rows: {},
    }
    const rendered = render({ mode: 'mybatis', sql: source, ...answer })
    expect(rendered.ok).toBe(true)
    expect(rendered.sql).toContain('tenant_id = 1001')
  })

  it('扫描失败时不产出 schema，直接带回错误', () => {
    const result = collect({ mode: 'mybatis', sql: 'SELECT * FROM t WHERE id = #{' })
    expect(result.ok).toBe(false)
    expect(result.schema).toBe(null)
    expect(result.defaults).toBe(null)
    expect(result.errors.length).toBeGreaterThan(0)
  })

  it('非法 mode 时拒绝收集', () => {
    const result = collect({ mode: 'nope', sql: 'SELECT 1' })
    expect(result.ok).toBe(false)
    expect(result.schema).toBe(null)
  })
})
