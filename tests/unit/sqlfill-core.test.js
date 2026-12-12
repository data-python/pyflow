import { describe, expect, it } from 'vitest'
import { describe as describeCapability, render, scan } from '../../src/core/sqlfill.js'
import { fillSql, scanSql } from '../../src/pages/sqlFill.js'
import { parseTemplate, renderSegments } from '../../src/pages/sqlDynamic.js'
import { MYBATIS_SAMPLES, BEETLSQL_SAMPLES } from '../../src/pages/sqlSamples.js'

const sample = (list, id) => list.find((item) => item.id === id)

describe('sqlfill public core：静态模板', () => {
  it('扫描参数并用页面同一套字面量生成 SQL', () => {
    const sql = sample(MYBATIS_SAMPLES, 'query').sql
    const result = scan({ mode: 'mybatis', sql })
    expect(result.ok).toBe(true)
    expect(result.dynamic).toBe(false)
    expect(result.params.map((item) => item.name)).toEqual(['tenantId', 'status', 'keyword'])

    const rendered = render({
      mode: 'mybatis',
      sql,
      values: {
        tenantId: { type: 'number', value: '1001' },
        status: { type: 'number', value: '1' },
        keyword: { type: 'string', value: '张' },
      },
    })
    expect(rendered.ok).toBe(true)
    expect(rendered.sql).toContain('tenant_id = 1001')
    expect(rendered.sql).toContain("CONCAT('%', '张', '%')")
  })


  it('静态结果与页面 fillSql 逐字符一致', () => {
    const sql = sample(MYBATIS_SAMPLES, 'query').sql
    const values = {
      tenantId: { type: 'number', value: '1001' },
      status: { type: 'number', value: '1' },
      keyword: { type: 'string', value: '张' },
    }
    const expected = fillSql(scanSql(sql, 'mybatis'), values)
    const actual = render({ mode: 'mybatis', sql, values })
    expect(actual.ok).toBe(true)
    expect(actual.sql).toBe(expected.sql)
  })

  it('include/property 片段原样展开，不把 ${} 当参数', () => {
    const item = sample(MYBATIS_SAMPLES, 'fragment')
    const result = render({
      mode: 'mybatis',
      sql: item.sql,
      values: { userName: { type: 'string', value: '张' }, limit: { type: 'number', value: '20' } },
    })
    expect(result.ok).toBe(true)
    expect(result.sql).toContain('u.id, u.user_name, u.enabled')
    expect(result.sql).not.toContain('<include')
    expect(result.sql).not.toContain('${')
  })

  it('BeetlSQL -- @where / -- @trim 走同一套渲染', () => {
    const item = sample(BEETLSQL_SAMPLES, 'trim')
    const result = render({ mode: 'beetlsql', sql: item.sql, values: item.values })
    expect(result.ok).toBe(true)
    expect(result.sql).toContain('SET name = \'李四\' WHERE id = 9')
    expect(result.sql).toContain('WHERE a.age >= 18')
  })

  it('模板里已不存在的旧 values 被忽略，不阻塞本次渲染', () => {
    const result = render({
      mode: 'mybatis',
      sql: 'SELECT * FROM t WHERE id = #{id}',
      values: {
        id: { type: 'number', value: '7' },
        stale: { type: 'date', value: 'not-a-date' },
      },
    })
    expect(result.ok).toBe(true)
    expect(result.sql).toBe('SELECT * FROM t WHERE id = 7')
  })

  it('反斜杠默认双写，明确关闭后保留单写', () => {
    const values = { path: { type: 'string', value: 'C:\\temp' } }
    const sql = 'SELECT #{path}'
    expect(render({ mode: 'mybatis', sql, values }).sql).toBe("SELECT 'C:\\\\temp'")
    expect(render({ mode: 'mybatis', sql, values, options: { escapeBackslash: false } }).sql).toBe("SELECT 'C:\\temp'")
  })

  it('日期与时间按字符串生成，不做时区推断', () => {
    const result = render({
      mode: 'mybatis',
      sql: 'SELECT * FROM t WHERE d = #{d} AND dt = #{dt}',
      values: {
        d: { type: 'date', value: '2026-12-09' },
        dt: { type: 'datetime', value: '2026-12-09 10:11:12' },
      },
    })
    expect(result.ok).toBe(true)
    expect(result.sql).toBe("SELECT * FROM t WHERE d = '2026-12-09' AND dt = '2026-12-09 10:11:12'")
  })

  it('日期格式错误命中 INVALID_VALUE，且没有半成品 SQL', () => {
    const result = render({
      mode: 'mybatis',
      sql: 'SELECT * FROM t WHERE d = #{d}',
      values: { d: { type: 'date', value: '2026/12/09' } },
    })
    expect(result.ok).toBe(false)
    expect(result.sql).toBeNull()
    expect(result.errors[0].code).toBe('INVALID_VALUE')
  })

  it('不存在的日期与 null 字符串被拒绝', () => {
    expect(render({ mode: 'mybatis', sql: 'SELECT #{d}', values: { d: { type: 'date', value: '2026-02-30' } } }).errors[0].code).toBe('INVALID_VALUE')
    expect(render({ mode: 'mybatis', sql: 'SELECT #{s}', values: { s: { type: 'string', value: null } } }).errors[0].code).toBe('INVALID_VALUE')
  })
})

describe('sqlfill public core：动态模板', () => {
  it('扫描条件和参数，并复现页面的默认展开结果', () => {
    const item = sample(MYBATIS_SAMPLES, 'dynamic')
    const result = scan({ mode: 'mybatis', sql: item.sql })
    expect(result.ok).toBe(true)
    expect(result.dynamic).toBe(true)
    expect(result.conditions.map((node) => node.kind)).toEqual(['if', 'choose', 'if', 'if'])
    expect(result.params.map((param) => param.name)).toEqual(expect.arrayContaining(['userName', 'orderStatus', 'displayName', 'enabled', 'userId']))

    const rendered = render({ mode: 'mybatis', sql: item.sql, values: item.values })
    const expected = renderSegments(parseTemplate(item.sql, 'mybatis'), { values: item.values, escapeBackslash: true })
    expect(rendered.ok).toBe(true)
    expect(rendered.sql).toBe(expected.sql)
    expect(rendered.assumptions.length).toBe(expected.assumptions.length)
    expect(rendered.assumptions.every((item) => /^[a-z]+@\d+$/.test(item.key))).toBe(true)
  })

  it('支持按稳定 key 覆盖 if 条件', () => {
    const item = sample(MYBATIS_SAMPLES, 'dynamic')
    const scanResult = scan({ mode: 'mybatis', sql: item.sql })
    const ifNode = scanResult.conditions.find((node) => node.kind === 'if' && node.test.includes('userName'))
    const result = render({
      mode: 'mybatis',
      sql: item.sql,
      values: item.values,
      decisions: { [ifNode.key]: false },
    })
    expect(result.ok).toBe(true)
    expect(result.sql).not.toContain("u.user_name LIKE CONCAT('%', '张', '%')")
    expect(result.assumptions.find((item) => item.key === ifNode.key)).toMatchObject({ manual: true, action: 'drop' })
  })

  it('拒绝不存在的 decision key', () => {
    const item = sample(MYBATIS_SAMPLES, 'dynamic')
    const result = render({ mode: 'mybatis', sql: item.sql, values: item.values, decisions: { 'if@99999': true } })
    expect(result.ok).toBe(false)
    expect(result.sql).toBeNull()
    expect(result.errors[0].code).toBe('UNKNOWN_PARAM')
  })

  it('foreach 行由调用方给，字段名与 scan 一致', () => {
    const item = sample(MYBATIS_SAMPLES, 'foreach')
    const scanResult = scan({ mode: 'mybatis', sql: item.sql })
    expect(scanResult.loops.map((loop) => loop.fields)).toEqual([['name', 'createTime'], ['__self']])
    const rows = {
      [scanResult.loops[0].key]: [
        { name: { type: 'string', value: '研发部' }, createTime: { type: 'string', value: '2026-12-09' } },
      ],
      [scanResult.loops[1].key]: [
        { __self: { type: 'number', value: '1' } },
        { __self: { type: 'number', value: '2' } },
      ],
    }
    const result = render({ mode: 'mybatis', sql: item.sql, rows })
    expect(result.ok).toBe(true)
    expect(result.sql).toContain('研发部')
    expect(result.sql).toContain('(1,2)')
  })

  it('BeetlSQL 的 -- @if/-- @else 同样走公共接口', () => {
    const item = sample(BEETLSQL_SAMPLES, 'dynamic')
    const result = render({ mode: 'beetlsql', sql: item.sql, values: item.values })
    expect(result.ok).toBe(true)
    expect(result.sql).toContain("user_name = '张'")
    expect(result.assumptions[0].key).toMatch(/^if@\d+$/)
  })

  it('缺少参数时 SQL 为 null，并给稳定错误码', () => {
    const result = render({ mode: 'mybatis', sql: 'SELECT * FROM t WHERE id = #{id}' })
    expect(result.ok).toBe(false)
    expect(result.sql).toBeNull()
    expect(result.errors[0].code).toBe('INVALID_VALUE')
  })
})

describe('sqlfill public core：错误与边界', () => {
  it('scan 也返回同样稳定错误码', () => {
    expect(scan({ mode: 'beetl', sql: 'SELECT 1' }).errors[0].code).toBe('INVALID_MODE')
    expect(scan({ mode: 'mybatis', sql: '<bind name="x" value="1"/>' }).errors[0].code).toBe('UNSUPPORTED_TAG')
    expect(scan({ mode: 'mybatis', sql: '   ' }).errors[0].code).toBe('EMPTY_SQL')
  })

  it('${} 与不支持的标签分别报 UNSUPPORTED_PLACEHOLDER / UNSUPPORTED_TAG', () => {
    expect(render({ mode: 'mybatis', sql: 'SELECT ${t}' }).errors[0].code).toBe('UNSUPPORTED_PLACEHOLDER')
    expect(render({ mode: 'mybatis', sql: '<bind name="x" value="1"/>' }).errors[0].code).toBe('UNSUPPORTED_TAG')
  })

  it('非法 identifier 命 INVALID_VALUE', () => {
    const result = render({
      mode: 'mybatis',
      sql: 'SELECT * FROM t ORDER BY #{column}',
      values: { column: { type: 'identifier', value: 'a;drop' } },
    })
    expect(result.ok).toBe(false)
    expect(result.errors[0].code).toBe('INVALID_VALUE')
  })

  it('超过 SQL 上限直接 PAYLOAD_TOO_LARGE', () => {
    const result = render({ mode: 'mybatis', sql: `-- ${'x'.repeat(300 * 1024)}\nSELECT 1` })
    expect(result.ok).toBe(false)
    expect(result.errors[0].code).toBe('PAYLOAD_TOO_LARGE')
  })

  it('describe 返回协议层能力清单', () => {
    const info = describeCapability()
    expect(info.modes).toEqual(['mybatis', 'beetlsql'])
    expect(info.types).toContain('identifier')
    expect(info.limits.rowsPerLoop).toBe(200)
  })
})

describe('sqlfill public core：整条 mapper 语句', () => {
  const mapper = `<select id="pageQuery" resultType="map">
  select * from t_user
  <where>
    <if test="id != null">and id = #{id}</if>
    <if test="name != null">and name like concat('%', #{name}, '%')</if>
    <foreach collection="ids" item="x" open="and x in (" close=")" separator=",">#{x}</foreach>
  </where>
  order by id
</select>`

  it('扫描整条语句时剥掉外壳，行号仍对回原文', () => {
    const result = scan({ mode: 'mybatis', sql: mapper })
    expect(result.ok).toBe(true)
    expect(result.statement).toBe('select')
    // foreach 里的 #{x} 属于循环字段，不算顶层参数；顶层只有 id / name
    expect(result.params.map((item) => item.name)).toEqual(['id', 'name'])
    expect(result.conditions.map((item) => item.line)).toEqual([4, 5])
    expect(result.loops[0].line).toBe(6)
    expect(result.loops[0].item).toBe('x')
    expect(result.loops[0].fields).toEqual(['__self'])
  })

  it('渲染整条语句得到可执行 SQL，不带 XML 残留', () => {
    const loopKey = scan({ mode: 'mybatis', sql: mapper }).loops[0].key
    const result = render({
      mode: 'mybatis',
      sql: mapper,
      values: { id: { type: 'number', value: '42' } },
      rows: { [loopKey]: [{ __self: { type: 'number', value: '1' } }, { __self: { type: 'number', value: '2' } }] },
    })
    expect(result.ok).toBe(true)
    expect(result.statement).toBe('select')
    expect(result.sql.startsWith('select * from t_user')).toBe(true)
    expect(result.sql).not.toContain('<')
    expect(result.sql).toContain('id = 42')
  })

  it('<insert> / <update> / <delete> / <script> 同样只剥一层', () => {
    for (const [tag, body] of [
      ['insert', 'insert into t(a) values (#{a})'],
      ['update', 'update t set a = #{a} where id = #{id}'],
      ['delete', 'delete from t where id = #{id}'],
      ['script', 'select * from t where id = #{id}'],
    ]) {
      const sql = `<${tag} id="s">${body}</${tag}>`
      const result = scan({ mode: 'mybatis', sql })
      expect(result.ok, tag).toBe(true)
      expect(result.statement, tag).toBe(tag)
      expect(result.params.map((item) => item.name), tag).toEqual(tag === 'update' ? ['a', 'id'] : tag === 'insert' ? ['a'] : ['id'])
    }
  })

  it('多条语句与残缺外壳分别拒绝，不猜着解析第一条', () => {
    const multi = scan({ mode: 'mybatis', sql: '<select id="a">select 1</select><select id="b">select 2</select>' })
    expect(multi.ok).toBe(false)
    expect(multi.errors[0].code).toBe('MULTI_STATEMENT')

    const broken = scan({ mode: 'mybatis', sql: '<select id="a">select 1' })
    expect(broken.ok).toBe(false)
    expect(broken.errors[0].code).toBe('STATEMENT_WRAP_INVALID')

    const trailing = scan({ mode: 'mybatis', sql: '<select id="a">select 1</select> -- 注释' })
    expect(trailing.ok).toBe(false)
    expect(trailing.errors[0].code).toBe('STATEMENT_WRAP_INVALID')
  })

  it('BeetlSQL 与裸片段不受剥壳影响', () => {
    const beetlSql = `select * from t where 1 = 1
-- @if(!isEmpty(id)){
and id = #{id}
-- @}`
    const beetl = render({ mode: 'beetlsql', sql: beetlSql, values: { id: { type: 'number', value: '7' } } })
    expect(beetl.ok).toBe(true)
    expect(beetl.statement).toBe('')
    expect(beetl.sql).toContain('id = 7')

    const plain = scan({ mode: 'mybatis', sql: 'select * from t where id = #{id}' })
    expect(plain.ok).toBe(true)
    expect(plain.statement).toBe('')
  })
})
