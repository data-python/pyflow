import { describe, expect, it } from 'vitest'
import { evaluateCondition, parseCondition, parseTemplate, renderSegments, renderTemplate } from '../../src/pages/sqlDynamic.js'

const v = (type, value) => ({ type, value })

const run = (sql, values = {}, options = {}, mode = 'mybatis') => {
  const parsed = parseTemplate(sql, mode)
  return { parsed, ...renderTemplate(parsed, { values, ...options }) }
}

describe('解析：MyBatis', () => {
  it('if / where / set / trim / choose 能正常嵌套', () => {
    const sql = `SELECT 1
<where>
  <if test="a != null">AND a = #{a}</if>
  <choose>
    <when test="b == 1">AND b = 1</when>
    <otherwise>AND b = 2</otherwise>
  </choose>
</where>`
    const parsed = parseTemplate(sql, 'mybatis')
    expect(parsed.ok).toBe(true)
    const kinds = parsed.program.children.filter((node) => node.kind !== 'text').map((node) => node.kind)
    expect(kinds).toEqual(['where'])
  })

  it('未闭合、多余闭合、错位闭合都报错并带位置', () => {
    expect(parseTemplate('<if test="a">x', 'mybatis').errors[0].message).toContain('没有闭合')
    expect(parseTemplate('x</if>', 'mybatis').errors[0].message).toContain('没有对应的开始标签')
    const mismatch = parseTemplate('<if test="a"></where>', 'mybatis').errors.map((item) => item.message).join('|')
    expect(mismatch).toContain('没有对应的开始标签')
    expect(mismatch).toContain('没有闭合')
  })

  it('缺 test 的 if 直接拒绝', () => {
    expect(parseTemplate('<if>x</if>', 'mybatis').errors[0].message).toContain('缺少 test')
  })

  it('bind 仍明确拒绝', () => {
    const parsed = parseTemplate('<bind name="x" value="1"/>', 'mybatis')
    expect(parsed.ok).toBe(false)
  })

  it('${} 与未知标签都拒绝', () => {
    expect(parseTemplate('SELECT ${t}', 'mybatis').errors[0].message).toContain('${}')
    expect(parseTemplate('<foo>x</foo>', 'mybatis').errors[0].message).toContain('不支持')
  })
})

describe('解析：BeetlSQL', () => {
  it('-- @if / -- @else / -- @} 结构与分支都正确', () => {
    const sql = 'SELECT 1\n-- @if(!isEmpty(name)){\n AND name = #{name}\n-- @else{\n AND name IS NULL\n-- @}'
    const parsed = parseTemplate(sql, 'beetlsql')
    expect(parsed.ok).toBe(true)
    const ifNode = parsed.program.children.find((node) => node.kind === 'if')
    expect(ifNode.test).toBe('!isEmpty(name)')
    expect(ifNode.children.length).toBeGreaterThan(0)
    expect(ifNode.elseChildren.length).toBeGreaterThan(0)
  })

  it('-- @if 带空格、-- @ } 都能识别', () => {
    const parsed = parseTemplate('-- @ if(a){\nX\n-- @ }', 'beetlsql')
    expect(parsed.ok).toBe(true)
  })

  it('-- @trim / -- @for 均可解析', () => {
    const trim = parseTemplate('-- @trim(){\n  X\n-- @}', 'beetlsql')
    expect(trim.ok).toBe(true)
    expect(run('-- @trim(){\n  X\n-- @}', {}, {}, 'beetlsql').sql).toBe('X')
    expect(parseTemplate('-- @for(item in list){\n  X\n-- @}', 'beetlsql').ok).toBe(true)
  })

  it('字符串里的 -- @ 不当指令', () => {
    const parsed = parseTemplate("SELECT '-- @if(x){' AS a\n-- @if(y){\n-- @}", 'beetlsql')
    expect(parsed.ok).toBe(true)
  })
})

describe('条件求值：白名单与三值', () => {
  it('null / 空串判断', () => {
    expect(evaluateCondition('a != null', { a: v('string', '') }).state).toBe('true')
    expect(evaluateCondition('a == null', { a: v('null', '') }).state).toBe('true')
    expect(evaluateCondition("a != ''", { a: v('string', 'x') }).state).toBe('true')
    expect(evaluateCondition("a == ''", { a: v('string', '') }).state).toBe('true')
  })

  it('数字比较与字符串比较', () => {
    expect(evaluateCondition('status == 1', { status: v('number', '1') }).state).toBe('true')
    expect(evaluateCondition('amount > 100', { amount: v('number', '101') }).state).toBe('true')
    expect(evaluateCondition("type == 'A'", { type: v('string', 'A') }).state).toBe('true')
    expect(evaluateCondition("type == 'A'", { type: v('string', 'B') }).state).toBe('false')
  })

  it('and / or / not 的三值短路', () => {
    const mixed = { a: v('number', '0') }
    // a == 1 为 false，b 未知：false and unknown -> false
    expect(evaluateCondition('a == 1 and b != null', mixed).state).toBe('false')
    // a == 0 为 true，or 直接为 true
    expect(evaluateCondition('a == 0 or b != null', mixed).state).toBe('true')
    expect(evaluateCondition('not (a == 1)', mixed).state).toBe('true')
  })

  it('白名单外的表达式一律 unknown', () => {
    for (const expr of ["name.startsWith('x')", 'a + 1 > 2', 'a == b == c', 'getStatus() == 1']) {
      expect(evaluateCondition(expr, {}).state).toBe('unknown')
    }
  })

  it('isEmpty / isBlank / notEmpty', () => {
    expect(evaluateCondition('isEmpty(a)', { a: v('string', '') }).state).toBe('true')
    expect(evaluateCondition('isBlank(a)', { a: v('null', '') }).state).toBe('true')
    expect(evaluateCondition('notEmpty(a)', { a: v('string', 'x') }).state).toBe('true')
  })

  it('集合 size 没有可建模的集合时是 unknown', () => {
    expect(evaluateCondition('list.size() > 0', {}).state).toBe('unknown')
  })

  it('parseCondition 对合法表达式给出 AST，对非法返回 null', () => {
    expect(parseCondition('a != null')).not.toBeNull()
    expect(parseCondition('a >= b and c')).not.toBeNull()
    expect(parseCondition('a = ')).toBeNull()
  })
})

describe('渲染：if / choose', () => {
  it('条件为 true 保留、false 删除、unknown 默认删除并记假设', () => {
    const sql = `<if test="a == 1">KEEP-A</if><if test="b != null">KEEP-B</if><if test="c == 1">KEEP-C</if>`
    const out = run(sql, { a: v('number', '1'), b: v('string', ''), c: v('number', '0') })
    // b != null 为 true；c 已知 false
    expect(out.sql).toBe('KEEP-A KEEP-B')
    expect(out.assumptions.map((item) => [item.test, item.action])).toEqual([
      ['a == 1', 'keep'], ['b != null', 'keep'], ['c == 1', 'drop'],
    ])
  })

  it('unknown 条件可以用 decisions 手动保留', () => {
    const parsed = parseTemplate('<if test="x.missing() == 1">KEEP</if>', 'mybatis')
    const conditionId = parsed.program.children.find((node) => node.kind === 'if').id
    const out = renderTemplate(parsed, { values: {}, decisions: { [conditionId]: true } })
    expect(out.sql).toBe('KEEP')
    expect(out.assumptions[0]).toMatchObject({ state: 'unknown', manual: true, action: 'keep' })
  })

  it('choose 取第一个成立的分支，否则走 otherwise', () => {
    const sql = `<choose>
<when test="a == 1">A</when>
<when test="b == 1">B</when>
<otherwise>C</otherwise>
</choose>`
    expect(run(sql, { a: v('number', '0'), b: v('number', '1') }).sql).toBe('B')
    expect(run(sql, { a: v('number', '0'), b: v('number', '0') }).sql).toBe('C')
  })

  it('choose 全部 unknown 时走 otherwise 并标注', () => {
    const sql = '<choose><when test="a.b() == 1">A</when><otherwise>C</otherwise></choose>'
    const out = run(sql, {})
    expect(out.sql).toBe('C')
    expect(out.assumptions[0]).toMatchObject({ state: 'unknown' })
  })
})

describe('渲染：where / set / trim 收敛', () => {
  it('where 去掉前导 AND/OR，全空则整段省略', () => {
    const sql = `SELECT 1 FROM t<where><if test="a == 1"> AND a = #{a}</if></where>`
    expect(run(sql, { a: v('number', '1') }).sql).toBe('SELECT 1 FROM t WHERE a = 1')
    expect(run(sql, { a: v('number', '2') }).sql).toBe('SELECT 1 FROM t')
  })

  it('where 里 OR 同样被去掉，且只去掉开头的', () => {
    const sql = `SELECT 1 FROM t<where> OR a = #{a} OR b = #{b}</where>`
    expect(run(sql, { a: v('number', '1'), b: v('number', '2') }).sql).toBe('SELECT 1 FROM t WHERE a = 1 OR b = 2')
  })

  it('set 去掉尾部逗号，空则省略', () => {
    const sql = 'UPDATE t<set><if test="a == 1">a = #{a},</if></set>'
    expect(run(sql, { a: v('number', '1') }).sql).toBe('UPDATE t SET a = 1')
    expect(run(sql, { a: v('number', '2') }).sql).toBe('UPDATE t')
  })

  it('trim 的 prefix / suffix / overrides', () => {
    const sql = `<trim prefix="WHERE" prefixOverrides="AND |OR "> AND a = #{a} AND b = #{b}</trim>`
    const out = run(sql, { a: v('number', '1'), b: v('number', '2') })
    expect(out.sql).toBe('WHERE a = 1 AND b = 2')

    const trailing = '<trim suffix=")" suffixOverrides=",">a, b,</trim>'
    expect(run(trailing, {}).sql).toBe('a, b)')
  })
})

describe('渲染：参数与错误', () => {
  it('参数按类型回填，字符串转义、数字保原文', () => {
    const sql = 'SELECT #{s}, #{n}'
    const out = run(sql, { s: v('string', "O'Reilly"), n: v('number', '123') })
    expect(out.sql).toBe("SELECT 'O''Reilly', 123")
  })

  it('缺参数时整体不出 SQL', () => {
    const out = run('SELECT #{a}, #{b}', { a: v('number', '1') })
    expect(out.ok).toBe(false)
    expect(out.sql).toBe('')
    expect(out.errors[0].message).toContain('b')
  })

  it('嵌套 if 与参数共存', () => {
    const sql = `<if test="a == 1"><if test="b == 1">#{a}-#{b}</if></if>`
    expect(run(sql, { a: v('number', '1'), b: v('number', '1') }).sql).toBe('1-1')
    expect(run(sql, { a: v('number', '1'), b: v('number', '2') }).sql).toBe('')
  })
})

describe('渲染：BeetlSQL', () => {
  it('if / else 按条件切换', () => {
    const sql = 'SELECT 1\n-- @if(!isEmpty(name)){\nAND name = #{name}\n-- @else{\nAND name IS NULL\n-- @}'
    const a = run(sql, { name: v('string', 'x') }, {}, 'beetlsql')
    const b = run(sql, { name: v('string', '') }, {}, 'beetlsql')
    expect(a.sql).toContain("AND name = 'x'")
    expect(a.sql).not.toContain('IS NULL')
    expect(b.sql).toContain('AND name IS NULL')
  })

  it('Beetl 未知条件同样走开关，不猜', () => {
    const sql = 'SELECT 1\n-- @if(user.dept() > 0){\nAND 1=1\n-- @}'
    const parsed = parseTemplate(sql, 'beetlsql')
    expect(parsed.ok).toBe(true)
    const out = renderTemplate(parsed, { values: {} })
    expect(out.sql).toBe('SELECT 1')
    expect(out.assumptions[0].state).toBe('unknown')
  })
})

describe('边界：不误伤、可回溯', () => {
  it('引号里的 <if> 只是文本，不参与解析', () => {
    const parsed = parseTemplate("SELECT '<if test=\"x\">' AS s\n<if test=\"a == 1\">AND a = #{a}</if>", 'mybatis')
    expect(parsed.ok).toBe(true)
  })

  it('比较符后面直接跟字母会被当成标签并报错（宁可报错不猜）', () => {
    const parsed = parseTemplate('SELECT a<b FROM t', 'mybatis')
    expect(parsed.ok).toBe(false)
  })

  it('比较符后带空格能正常保留', () => {
    expect(run('SELECT a < #{b}', { b: v('number', '3') }).sql).toBe('SELECT a < 3')
  })

  it('带点的参数名按原名回填，不改写', () => {
    const out = run('SELECT #{user.id}', { 'user.id': v('number', '7') })
    expect(out.sql).toBe('SELECT 7')
  })

  it('choose 可以按 decisions 指定分支索引或 otherwise', () => {
    const sql = '<choose><when test="a.b() == 1">A</when><otherwise>C</otherwise></choose>'
    const parsed = parseTemplate(sql, 'mybatis')
    const id = parsed.program.children.find((node) => node.kind === 'choose').id
    expect(renderTemplate(parsed, { values: {}, decisions: { [id]: 'otherwise' } }).sql).toBe('C')
    expect(renderTemplate(parsed, { values: {}, decisions: { [id]: 0 } }).sql).toBe('A')
  })

  it('where 连续多个 AND 只吞开头的，保留正文里的', () => {
    const sql = 'SELECT 1<where> AND a = #{a} AND b = #{b}</where>'
    expect(run(sql, { a: v('number', '1'), b: v('number', '2') }).sql).toBe('SELECT 1 WHERE a = 1 AND b = 2')
  })

  it('trim 内容为空时整体省略，不输出孤儿 prefix', () => {
    const sql = '<trim prefix="WHERE" prefixOverrides="AND "><if test="a == 1">AND a = #{a}</if></trim>'
    expect(run(sql, { a: v('number', '2') }).sql).toBe('')
  })

  it('布尔类型参与条件求值', () => {
    expect(evaluateCondition('enabled == true', { enabled: v('boolean', 'true') }).state).toBe('true')
    expect(evaluateCondition('enabled != true', { enabled: v('boolean', 'false') }).state).toBe('true')
  })

  it('Beetl 文本里的 ${} 报错而不是原样输出', () => {
    const parsed = parseTemplate('SELECT ${col}\n-- @if(a == 1){\nAND 1=1\n-- @}', 'beetlsql')
    expect(parsed.ok).toBe(false)
    expect(parsed.errors[0].message).toContain('原样输出')
  })

  it('假设清单覆盖每个条件节点，manual 标记可区分', () => {
    const sql = '<if test="a == 1">A</if><if test="b.c() == 1">B</if>'
    const parsed = parseTemplate(sql, 'mybatis')
    const ids = parsed.program.children.filter((node) => node.kind === 'if').map((node) => node.id)
    const out = renderTemplate(parsed, { values: { a: v('number', '1') }, decisions: { [ids[1]]: true } })
    expect(out.assumptions).toHaveLength(2)
    expect(out.assumptions[0].manual).toBe(false)
    expect(out.assumptions[1].manual).toBe(true)
  })
})

describe('分段渲染：给内联挖空用', () => {
  it('文本与参数段分开，sql 仍按字面量拼接', () => {
    const parsed = parseTemplate('SELECT #{a}, #{b}', 'mybatis')
    const out = renderSegments(parsed, { values: { a: v('number', '1'), b: v('string', 'x') } })
    expect(out.segments.map(item => item.kind === 'param'
      ? { kind: 'param', name: item.name, raw: item.raw }
      : { kind: 'text', text: item.text })).toEqual([
      { kind: 'text', text: 'SELECT ' },
      { kind: 'param', name: 'a', raw: '#{a}' },
      { kind: 'text', text: ', ' },
      { kind: 'param', name: 'b', raw: '#{b}' },
    ])
    expect(out.sql).toBe("SELECT 1, 'x'")
  })

  it('where 收敛后的文本段仍带 WHERE，参数段位置不变', () => {
    const parsed = parseTemplate('SELECT 1<where><if test="a == 1"> AND a = #{a}</if></where>', 'mybatis')
    const out = renderSegments(parsed, { values: { a: v('number', '1') } })
    expect(out.segments[0].text).toBe('SELECT 1 WHERE a = ')
    expect(out.segments[1]).toMatchObject({ kind: 'param', name: 'a' })
  })

  it('被条件挡掉的分支不产生参数段', () => {
    const parsed = parseTemplate('<if test="a == 1">#{x}</if>#{y}', 'mybatis')
    const out = renderSegments(parsed, { values: { a: v('number', '2'), y: v('string', '') } })
    expect(out.segments.filter(item => item.kind === 'param').map(item => item.name)).toEqual(['y'])
  })

  it('缺值时仍给出参数段，但整体不出 SQL', () => {
    const parsed = parseTemplate('SELECT #{a}', 'mybatis')
    const out = renderSegments(parsed, { values: {} })
    expect(out.ok).toBe(false)
    expect(out.segments[1]).toMatchObject({ kind: 'param', name: 'a' })
    expect(out.sql).toBe('')
  })

  it('手动关掉条件后对应参数段一起消失', () => {
    const parsed = parseTemplate('<if test="a == 1">#{x}</if>', 'mybatis')
    const id = parsed.program.children.find((node) => node.kind === 'if').id
    const out = renderSegments(parsed, { values: { a: v('number', '1'), x: v('string', '') }, decisions: { [id]: false } })
    expect(out.segments.filter(item => item.kind === 'param')).toHaveLength(0)
  })
})

describe('属性里的比较符', () => {
  it('test="amount > 100" 不会在第一个 > 处截断标签', () => {
    const parsed = parseTemplate('<if test="amount > 100">A</if>', 'mybatis')
    expect(parsed.ok).toBe(true)
    const node = parsed.program.children.find((item) => item.kind === 'if')
    expect(node.test).toBe('amount > 100')
  })

  it('test 里的 and / >= 组合照常求值', () => {
    const parsed = parseTemplate('<if test="a >= 1 and b != null">X</if>', 'mybatis')
    expect(parsed.ok).toBe(true)
    expect(renderTemplate(parsed, { values: { a: v('number', '2'), b: v('string', '') } }).sql).toBe('X')
  })
})

describe('循环展开：MyBatis foreach', () => {
  const batch = `INSERT INTO t (a, b) VALUES
<foreach collection="rows" item="it" separator=",">
  (#{it.a}, #{it.b})
</foreach>`
  const rowsOf = (parsed, rows) => {
    const node = parsed.program.children.find(item => item.kind === 'foreach')
    return { [node.id]: rows }
  }

  it('解析 item / collection / separator / open / close / index', () => {
    const parsed = parseTemplate('<foreach collection="ids" item="id" index="i" open="(" close=")" separator=",">#{id}</foreach>', 'mybatis')
    expect(parsed.ok).toBe(true)
    const node = parsed.program.children.find(item => item.kind === 'foreach')
    expect(node).toMatchObject({ item: 'id', collection: 'ids', index: 'i' })
    expect(node.attrs).toMatchObject({ open: '(', close: ')', separator: ',' })
  })

  it('缺 collection / item 直接报错', () => {
    expect(parseTemplate('<foreach>X</foreach>', 'mybatis').errors.map(item => item.message).join('|')).toContain('collection')
    expect(parseTemplate('<foreach collection="l">X</foreach>', 'mybatis').errors.map(item => item.message).join('|')).toContain('item')
  })

  it('两行按 separator 展开，字段各自独立', () => {
    const parsed = parseTemplate(batch, 'mybatis')
    const out = renderSegments(parsed, { rows: rowsOf(parsed, [
      { a: v('number', '1'), b: v('string', 'x') },
      { a: v('number', '2'), b: v('string', 'y') },
    ]) })
    expect(out.sql).toBe("INSERT INTO t (a, b) VALUES\n(1, 'x'),(2, 'y')")
  })

  it('空行集合输出空串，并在假设里标 0 行', () => {
    const parsed = parseTemplate('A<foreach collection="rows" item="it">#{it.x}</foreach>B', 'mybatis')
    const out = renderSegments(parsed, { rows: rowsOf(parsed, []) })
    expect(out.sql).toBe('A B')
    expect(out.assumptions.find(item => item.state === 'rows')).toMatchObject({ action: '0' })
  })

  it('标量 item 与 index 都能取到', () => {
    const parsed = parseTemplate('<foreach collection="ids" item="id" index="i" separator="|">#{i}:#{id}</foreach>', 'mybatis')
    const node = parsed.program.children.find(item => item.kind === 'foreach')
    const out = renderSegments(parsed, { rows: { [node.id]: [
      { __self: v('number', '7') }, { __self: v('number', '8') },
    ] } })
    expect(out.sql).toBe('1:7|2:8')
  })

  it('某一行字段缺值时不产出 SQL，并指出字段', () => {
    const parsed = parseTemplate(batch, 'mybatis')
    const out = renderSegments(parsed, { rows: rowsOf(parsed, [
      { a: v('number', '1'), b: v('string', 'x') },
      {},
    ]) })
    expect(out.ok).toBe(false)
    expect(out.errors.map(item => item.message).join('|')).toContain('it.a')
  })

  it('where 里的循环片段保留 AND 语义、只吞开头', () => {
    const parsed = parseTemplate('SELECT 1<where><foreach collection="ids" item="id" separator=",">AND id = #{id}</foreach></where>', 'mybatis')
    const node = parsed.program.children.find(item => item.kind === 'where').children.find(item => item.kind === 'foreach')
    const out = renderSegments(parsed, { rows: { [node.id]: [{ __self: v('number', '1') }, { __self: v('number', '2') }] } })
    expect(out.sql).toBe('SELECT 1 WHERE id = 1,AND id = 2')
  })

  it('list.size() 跟着行数求值：有行成立、无行不成立', () => {
    const parsed = parseTemplate('<if test="ids.size() > 0">A<foreach collection="ids" item="id">#{id}</foreach></if>', 'mybatis')
    const node = parsed.program.children.find(item => item.kind === 'if').children.find(item => item.kind === 'foreach')
    expect(renderSegments(parsed, { rows: { [node.id]: [{ __self: v('number', '1') }] } }).sql).toBe('A1')
    expect(renderSegments(parsed, { rows: { [node.id]: [] } }).sql).toBe('')
  })

  it('open / close 包住整段展开结果', () => {
    const parsed = parseTemplate('IN <foreach collection="ids" item="id" open="(" close=")" separator=",">#{id}</foreach>', 'mybatis')
    const node = parsed.program.children.find(item => item.kind === 'foreach')
    expect(renderSegments(parsed, { rows: { [node.id]: [{ __self: v('number', '1') }, { __self: v('number', '2') }] } }).sql).toBe('IN (1,2)')
  })
})

describe('循环展开：BeetlSQL -- @for', () => {
  it('按行重复整段，两行出两条 INSERT', () => {
    const sql = '-- @for(it in rows){\nINSERT INTO t (a) VALUES (#{it.a});\n-- @}'
    const parsed = parseTemplate(sql, 'beetlsql')
    expect(parsed.ok).toBe(true)
    const node = parsed.program.children.find(item => item.kind === 'for')
    const out = renderSegments(parsed, { rows: { [node.id]: [{ a: v('number', '1') }, { a: v('number', '2') }] } })
    expect(out.sql).toBe('INSERT INTO t (a) VALUES (1);\nINSERT INTO t (a) VALUES (2);')
  })

  it('-- @for 语法错误只认 item in list', () => {
    const parsed = parseTemplate('-- @for(x){\nX\n-- @}', 'beetlsql')
    expect(parsed.ok).toBe(false)
  })
})

describe('MyBatis XML 兼容：CDATA / 注释 / 实体', () => {
  it('CDATA 里的比较符原样输出，不当作标签', () => {
    const parsed = parseTemplate('SELECT * FROM t WHERE <![CDATA[ a < b AND c > d ]]>', 'mybatis')
    expect(parsed.ok).toBe(true)
    expect(renderSegments(parsed, {}).sql).toBe('SELECT * FROM t WHERE  a < b AND c > d')
  })

  it('CDATA 里的 #{} 仍然是一个参数槽', () => {
    const parsed = parseTemplate('SELECT <![CDATA[ a < #{x} ]]> FROM t', 'mybatis')
    const out = renderSegments(parsed, { values: { x: v('number', '3') } })
    expect(out.sql).toBe('SELECT  a < 3  FROM t')
    expect(out.segments.filter(item => item.kind === 'param')).toHaveLength(1)
  })

  it('XML 注释被去掉，不进结果', () => {
    const parsed = parseTemplate('SELECT 1 <!-- 说明 --> FROM t', 'mybatis')
    expect(parsed.ok).toBe(true)
    expect(renderSegments(parsed, {}).sql).toBe('SELECT 1  FROM t')
  })

  it('文本里的 &lt; &gt; &amp; 还原成字符', () => {
    const parsed = parseTemplate('SELECT * FROM t WHERE a &lt; 5 AND b &gt; 1 AND c = &amp;x', 'mybatis')
    expect(parsed.ok).toBe(true)
    expect(renderSegments(parsed, {}).sql).toBe('SELECT * FROM t WHERE a < 5 AND b > 1 AND c = &x')
  })

  it('test 属性里的 &gt; 不影响条件求值', () => {
    const parsed = parseTemplate('<if test="a &gt; 1">BIG</if>', 'mybatis')
    expect(parsed.ok).toBe(true)
    expect(renderSegments(parsed, { values: { a: v('number', '2') } }).sql).toBe('BIG')
    expect(renderSegments(parsed, { values: { a: v('number', '1') } }).sql).toBe('')
  })
})

describe('BeetlSQL trim / where 标签（对齐 TrimTag / WhereTag）', () => {
  it('trim 带 prefix 与 suffixOverrides：去尾逗号后加 SET', () => {
    const sql = `UPDATE t
-- @trim({prefix:"SET", suffixOverrides:","}){
-- @if(!isEmpty(a)){
a = #{a},
-- @}
-- @}
`
    expect(run(sql, { a: v('number', '1') }, {}, 'beetlsql').sql).toBe('UPDATE t\nSET a = 1')
  })

  it('trim 旧写法不带参数，只删标签体最后一个逗号', () => {
    const sql = 'UPDATE t\n-- @trim(){\na = #{a},\n-- @}'
    expect(run(sql, { a: v('number', '1') }, {}, 'beetlsql').sql).toBe('UPDATE t\na = 1')
  })

  it('where 有值时去掉首个 AND，全空则不输出 WHERE', () => {
    const sql = `SELECT * FROM t
-- @where(){
-- @if(!isEmpty(a)){
AND a = #{a}
-- @}
-- @}`
    expect(run(sql, { a: v('number', '1') }, {}, 'beetlsql').sql).toBe('SELECT * FROM t\nWHERE a = 1')
    expect(run(sql, { a: v('string', '') }, {}, 'beetlsql').sql).toBe('SELECT * FROM t')
  })

  it('同一行多个指令与连续 -- @} -- @} 也能闭合', () => {
    const sql = 'SELECT * FROM t\n-- @ where(){ -- @ if(!isEmpty(a)){\nAND a = #{a}\n-- @} -- @}'
    expect(run(sql, { a: v('number', '1') }, {}, 'beetlsql').sql).toBe('SELECT * FROM t\nWHERE a = 1')
  })

  it('编辑器自动补全的空 {} 不影响指令解析', () => {
    expect(parseTemplate('-- @if(x){}\nSELECT #{a}\n-- @}', 'beetlsql').ok).toBe(true)
    expect(parseTemplate('-- @where(){}\nAND a = 1\n-- @}', 'beetlsql').ok).toBe(true)
    expect(parseTemplate('-- @trim(){}\nX\n-- @}', 'beetlsql').ok).toBe(true)
  })

  it('trim 参数只认字符串值，写错直接报错', () => {
    const parsed = parseTemplate('-- @trim({prefix:WHERE}){\nX\n-- @}', 'beetlsql')
    expect(parsed.ok).toBe(false)
    expect(parsed.errors[0].message).toContain('prefix')
  })
})

describe('片段复用：<sql> 与 <include>', () => {
  it('定义不输出，include 按 refid 展开', () => {
    const parsed = parseTemplate('<sql id="cols">id, name</sql>SELECT <include refid="cols"/> FROM t', 'mybatis')
    expect(parsed.ok).toBe(true)
    expect(Object.keys(parsed.defs)).toEqual(['cols'])
    expect(renderSegments(parsed, {}).sql).toBe('SELECT id, name FROM t')
  })

  it('片段里的参数照常填值，且只出现一份槽', () => {
    const parsed = parseTemplate('<sql id="hit">name = #{name}</sql>SELECT 1 WHERE <include refid="hit"/>', 'mybatis')
    const out = renderSegments(parsed, { values: { name: v('string', 'x') } })
    expect(out.sql).toBe("SELECT 1 WHERE name = 'x'")
    expect(out.segments.filter(item => item.kind === 'param')).toHaveLength(1)
  })

  it('include 在 if 里，条件不成立时不展开', () => {
    const parsed = parseTemplate('<sql id="hit">AND a = #{a}</sql><if test="a == 1"><include refid="hit"/></if>', 'mybatis')
    expect(renderSegments(parsed, { values: { a: v('number', '2') } }).sql).toBe('')
    expect(renderSegments(parsed, { values: { a: v('number', '1') } }).sql).toBe('AND a = 1')
  })

  it('refid 找不到时明确报错，不静默输出残缺 SQL', () => {
    const parsed = parseTemplate('SELECT <include refid="missing"/>', 'mybatis')
    expect(parsed.ok).toBe(true)
    const out = renderSegments(parsed, {})
    expect(out.ok).toBe(false)
    expect(out.errors[0].message).toContain('找不到')
  })

  it('include 里的 <property> 替换片段中的 ${name}，不产生参数槽', () => {
    const parsed = parseTemplate('<sql id="cols">${p}.id, ${p}.name</sql>SELECT <include refid="cols"><property name="p" value="u"/></include> FROM t', 'mybatis')
    expect(parsed.ok).toBe(true)
    const out = renderSegments(parsed, {})
    expect(out.sql).toBe('SELECT u.id, u.name FROM t')
    expect(out.segments.filter(item => item.kind === 'param')).toHaveLength(0)
  })

  it('片段里的 ${name} 没有对应 property 时报错并保留原文', () => {
    const parsed = parseTemplate('<sql id="cols">${p}.id</sql>SELECT <include refid="cols"/> FROM t', 'mybatis')
    const out = renderSegments(parsed, {})
    expect(out.ok).toBe(false)
    expect(out.errors[0].message).toContain('property')
  })

  it('<property> 只在 include 内合法，片段外的 ${} 仍拒绝', () => {
    expect(parseTemplate('<sql id="a">x</sql><property name="p" value="1"/>', 'mybatis').errors.some(e => e.message.includes('include'))).toBe(true)
    expect(parseTemplate('SELECT ${x} FROM t', 'mybatis').ok).toBe(false)
  })

  it('缺 id / 缺 refid 在解析期就报', () => {
    expect(parseTemplate('<sql>X</sql>', 'mybatis').errors[0].message).toContain('id')
    expect(parseTemplate('<include/>', 'mybatis').errors[0].message).toContain('refid')
  })

  it('循环引用有深度上限，不会栈溢出', () => {
    const parsed = parseTemplate('<sql id="a">A<include refid="b"/></sql><sql id="b">B<include refid="a"/></sql><include refid="a"/>', 'mybatis')
    const out = renderSegments(parsed, {})
    expect(out.ok).toBe(false)
    expect(out.errors[0].message).toContain('嵌套过深')
  })

  it('成对写法的 include 也能闭合', () => {
    const parsed = parseTemplate('<sql id="x">X</sql>SELECT <include refid="x"></include>', 'mybatis')
    expect(parsed.ok).toBe(true)
    expect(renderSegments(parsed, {}).sql).toBe('SELECT X')
  })
})
