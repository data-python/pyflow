// 语义对照 MyBatis 3 的 DynamicSqlSourceTest / XMLScriptBuilderTest（Apache-2.0）。
// SQL 文本按本工具归一化后的结果断言：空白折叠、参数已填成字面量，但 where/set/trim 的收敛规则必须一致。
import { describe, expect, it } from 'vitest'
import { parseTemplate, renderSegments } from '../../src/pages/sqlDynamic.js'

const v = (type, value) => ({ type, value })
const run = (sql, values = {}, options = {}) => renderSegments(parseTemplate(sql, 'mybatis'), { values, ...options })
const foreachId = sql => parseTemplate(sql, 'mybatis').program.children.find(node => node.kind === 'foreach').id

describe('MyBatis 对照：where / set / trim', () => {
  it('where 去掉首个 AND / OR，后续条件保留', () => {
    const sql = 'SELECT * FROM BLOG <where><if test="a == 1"> AND a = #{a}</if><if test="b == 1"> OR b = #{b}</if></where>'
    expect(run(sql, { a: v('number', '1'), b: v('number', '0') }).sql).toBe('SELECT * FROM BLOG WHERE a = 1')
    expect(run(sql, { a: v('number', '0'), b: v('number', '1') }).sql).toBe('SELECT * FROM BLOG WHERE b = 1')
  })

  it('where 内条件全是 false 时不留下 WHERE', () => {
    const sql = 'SELECT * FROM BLOG <where><if test="a == 1"> AND a = #{a}</if><if test="b == 1"> OR b = #{b}</if></where>'
    expect(run(sql, { a: v('number', '0'), b: v('number', '0') }).sql).toBe('SELECT * FROM BLOG')
  })

  it('where 的 AND 后跟换行、制表符同样被去掉', () => {
    const sql = 'SELECT * FROM BLOG <where><if test="a == 1"> AND\n\ta = #{a}</if></where>'
    expect(run(sql, { a: v('number', '1') }).sql).toBe('SELECT * FROM BLOG WHERE a = 1')
  })

  it('set 去掉尾逗号；首个条件为 false 时去掉前导逗号', () => {
    const sql = 'UPDATE BLOG <set><if test="a == 1"> id = #{a},</if><if test="b == 2"> name = #{b},</if></set>'
    expect(run(sql, { a: v('number', '1'), b: v('number', '2') }).sql).toBe('UPDATE BLOG SET id = 1, name = 2')
    expect(run(sql, { a: v('number', '0'), b: v('number', '2') }).sql).toBe('UPDATE BLOG SET name = 2')
  })

  it('set 内条件全是 false 时不留下 SET', () => {
    const sql = 'UPDATE BLOG <set><if test="a == 1"> id = #{a},</if></set>'
    expect(run(sql, { a: v('number', '0') }).sql).toBe('UPDATE BLOG')
  })

  it('trim 的 prefix / suffix / prefixOverrides 同时生效，且不粘连关键字', () => {
    const sql = 'SELECT * FROM t <trim prefix="WHERE" prefixOverrides="AND |OR " suffix="ORDER BY id"> AND a = #{a} </trim>'
    expect(run(sql, { a: v('number', '1') }).sql).toBe('SELECT * FROM t WHERE a = 1 ORDER BY id')
  })

  it('trim 的 suffixOverrides 去掉尾部多余逗号', () => {
    const sql = 'SELECT * FROM t <trim prefix="(" suffix=")" suffixOverrides=","> a, b, </trim>'
    expect(run(sql).sql).toBe('SELECT * FROM t (a, b)')
  })
})

describe('MyBatis 对照：choose / if', () => {
  const sql = 'SELECT * FROM BLOG <choose><when test="a == 1">WHERE a = #{a}</when><when test="b == 1">WHERE b = #{b}</when><otherwise>WHERE 1 = 0</otherwise></choose>'

  it('第一个成立的分支生效', () => {
    expect(run(sql, { a: v('number', '1'), b: v('number', '1') }).sql).toBe('SELECT * FROM BLOG WHERE a = 1')
  })

  it('第二个成立的分支生效', () => {
    expect(run(sql, { a: v('number', '0'), b: v('number', '1') }).sql).toBe('SELECT * FROM BLOG WHERE b = 1')
  })

  it('都不成立落到 otherwise', () => {
    expect(run(sql, { a: v('number', '0'), b: v('number', '0') }).sql).toBe('SELECT * FROM BLOG WHERE 1 = 0')
  })
})

describe('MyBatis 对照：foreach', () => {
  const sql = 'SELECT * FROM BLOG WHERE id IN <foreach collection="rows" item="it" open="(" close=")" separator=",">#{it}</foreach>'

  it('按行展开，open/close/separator 生效', () => {
    const id = foreachId(sql)
    const rows = [{ __self: { type: 'number', value: '1' } }, { __self: { type: 'number', value: '2' } }]
    expect(run(sql, {}, { rows: { [id]: rows } }).sql).toBe('SELECT * FROM BLOG WHERE id IN (1,2)')
  })

  it('没有行时整个 foreach 不输出，不能只剩空括号', () => {
    const id = foreachId(sql)
    expect(run(sql, {}, { rows: { [id]: [] } }).sql).toBe('SELECT * FROM BLOG WHERE id IN')
  })
})


describe('MyBatis 对照：XMLScriptBuilder 报错与空白', () => {
  it('where 后相邻 if 之间补空格，不粘成 id = 1and', () => {
    const sql = `<script>select * from user
<where><if test="1 == 1">and id = 1</if><if test="1 == 1">and id > 0</if></where>
<if test="1 == 1">and id = 1</if><if test="1 == 1">and id > 0</if>
</script>`
    const out = run(sql).sql
    expect(out).not.toContain('<script>')
    expect(out).toMatch(/WHERE\s+id = 1\s+and id > 0\s+and id = 1\s+and id > 0/)
  })

  it('拼错 otherwize 时提示是不是 otherwise', () => {
    const parsed = parseTemplate('<choose><when test="1 == 1">x</when><otherwize>y</otherwize></choose>', 'mybatis')
    expect(parsed.ok).toBe(false)
    const message = parsed.errors.map(item => item.message).join(' | ')
    expect(message).toContain('<otherwize>')
    expect(message).toContain('<otherwise>')
  })
})


describe('MyBatis 对照：include property 嵌套', () => {
  it('property 值里的 ${x} 继续解析同一 include 的其他 property', () => {
    const sql = '<sql id="cols">${a}.id, ${a}.name</sql>SELECT <include refid="cols"><property name="a" value="${b}"/><property name="b" value="u"/></include> FROM t'
    expect(run(sql).sql).toBe('SELECT u.id, u.name FROM t')
  })

  it('引用了没定义的 property 时明确报错', () => {
    const sql = '<sql id="cols">${a}.id</sql>SELECT <include refid="cols"><property name="a" value="${missing}"/></include> FROM t'
    const out = run(sql)
    expect(out.ok).toBe(false)
    expect(out.errors[0].message).toContain('missing')
  })

  it('property 之间循环引用报错而不是死循环', () => {
    const sql = '<sql id="cols">${a}</sql>SELECT <include refid="cols"><property name="a" value="${b}"/><property name="b" value="${a}"/></include>'
    const out = run(sql)
    expect(out.ok).toBe(false)
    expect(out.errors.some(item => item.message.includes('循环'))).toBe(true)
  })
})


describe('MySQL 反斜杠模式：动态参数同样生效', () => {
  it('escapeBackslash 开启时动态槽的字面量也双写反斜杠', () => {
    const parsed = parseTemplate('SELECT #{p}', 'mybatis')
    const values = { p: v('string', 'C:\\temp') }
    expect(renderSegments(parsed, { values }).sql).toBe("SELECT 'C:\\temp'")
    expect(renderSegments(parsed, { values, escapeBackslash: true }).sql).toBe("SELECT 'C:\\\\temp'")
  })
})
