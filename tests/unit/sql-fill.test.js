import { describe, expect, it } from 'vitest'
import { fillSql, literalOf, scanSql } from '../../src/pages/sqlFill.js'
import { parseTemplate } from '../../src/pages/sqlDynamic.js'
import { BEETLSQL_SAMPLE, BEETLSQL_SAMPLES, MYBATIS_SAMPLE, MYBATIS_SAMPLES } from '../../src/pages/sqlSamples.js'

const names = (sql, mode = 'mybatis') => scanSql(sql, mode).params.map((item) => item.name)

const run = (sql, values, mode = 'mybatis') => {
  const scan = scanSql(sql, mode)
  return fillSql(scan, values)
}

describe('scanSql 扫描边界', () => {
  it('比较符 < > 不被当成标签吞掉', () => {
    const sql = 'SELECT * FROM t WHERE a < #{x} AND b > #{y}'
    expect(names(sql)).toEqual(['x', 'y'])
    expect(run(sql, { x: { type: 'number', value: '1' }, y: { type: 'number', value: '2' } }).sql)
      .toBe('SELECT * FROM t WHERE a < 1 AND b > 2')
  })

  it('注释里的占位符不参与替换', () => {
    const sql = `-- 这里写 #{skip}
/* 块注释 #{skip2} */
# 井号注释 #{skip3}
SELECT id FROM t WHERE id = #{id}`
    expect(names(sql)).toEqual(['id'])
    const out = run(sql, { id: { type: 'number', value: '9' } }).sql
    expect(out).toContain('#{skip}')
    expect(out).toContain('#{skip2}')
    expect(out).toContain('#{skip3}')
    expect(out).toContain('id = 9')
  })

  it('字符串与反引号标识符里的 #{...} 保持原样', () => {
    const sql = "SELECT `col#{x}` FROM t WHERE note = '#{y}' AND v = #{v}"
    expect(names(sql)).toEqual(['v'])
  })

  it('单引号翻倍转义不误判字符串结束', () => {
    const sql = "SELECT 'it''s ok' AS a, #{b}"
    expect(names(sql)).toEqual(['b'])
  })

  it('同一参数多处出现只生成一条，各自替换', () => {
    const sql = 'SELECT * FROM t WHERE a = #{v} OR b = #{v}'
    const scan = scanSql(sql)
    expect(scan.params).toHaveLength(1)
    expect(scan.params[0].count).toBe(2)
    expect(run(sql, { v: { type: 'string', value: 'same' } }).sql)
      .toBe("SELECT * FROM t WHERE a = 'same' OR b = 'same'")
  })

  it('点号与下划线是两个参数，不互相吞并', () => {
    expect(names('SELECT #{user.id}, #{user_id}')).toEqual(['user.id', 'user_id'])
  })

  it('非法参数名直接报错', () => {
    const scan = scanSql('SELECT #{1abc}')
    expect(scan.ok).toBe(false)
    expect(scan.errors[0].kind).toBe('placeholder')
  })

  it('占位符没闭合要报错，而不是静默留原文', () => {
    const scan = scanSql('SELECT #{a')
    expect(scan.ok).toBe(false)
    expect(scan.errors[0].message).toContain('闭合')
  })

  it('字符串/注释未闭合要停在这一处并报错', () => {
    expect(scanSql("SELECT 'abc").errors[0].kind).toBe('quote')
    expect(scanSql('SELECT /* abc').errors[0].kind).toBe('comment')
  })
})

describe('动态模板一律拒绝', () => {
  it('BeetlSQL 的注释控制语句不按普通注释放过', () => {
    for (const directive of ['-- @ if(x){', '-- @trim(){for(item in list) {', '-- @ }', '@trim(){']) {
      const scan = scanSql(directive + String.fromCharCode(10) + 'SELECT #{a}', 'beetlsql')
      expect(scan.ok).toBe(false)
      expect(scan.hasDynamic).toBe(true)
    }
    expect(scanSql('-- 普通注释 #{skip}' + String.fromCharCode(10) + 'SELECT #{a}', 'beetlsql').ok).toBe(true)
  })
  it('MyBatis 的 if / where / foreach 标签', () => {
    for (const sql of [
      'SELECT * FROM t WHERE <if test="x">a=#{a}</if>',
      '<where> id = #{id} </where>',
      '<foreach collection="list" item="i">#{i}</foreach>',
    ]) {
      const scan = scanSql(sql)
      expect(scan.ok).toBe(false)
      expect(scan.hasDynamic).toBe(true)
      expect(scan.errors[0].message).toContain('动态模板')
    }
  })

  it('MyBatis 的 ${} 字符串替换', () => {
    const scan = scanSql('SELECT * FROM ${table}')
    expect(scan.hasDynamic).toBe(true)
    expect(scan.errors[0].message).toContain('${}')
  })

  it('BeetlSQL 的 @{ } 与 @if / @for', () => {
    for (const sql of ['SELECT * FROM t WHERE id = @{id}', '@if(x){ }', '@for(list){}']) {
      const scan = scanSql(sql, 'beetlsql')
      expect(scan.ok).toBe(false)
      expect(scan.hasDynamic).toBe(true)
    }
  })

  it('BeetlSQL 不接受类型后缀，MyBatis 接受并忽略', () => {
    expect(scanSql('SELECT #{a,jdbcType=VARCHAR}', 'beetlsql').ok).toBe(false)
    const mine = scanSql('SELECT #{a,jdbcType=VARCHAR}', 'mybatis')
    expect(mine.ok).toBe(true)
    expect(mine.params[0].name).toBe('a')
    expect(mine.params[0].spec).toBe('jdbcType=VARCHAR')
  })
})

describe('字面量生成', () => {
  it('字符串里的单引号翻倍', () => {
    expect(literalOf('string', "O'Reilly").text).toBe("'O''Reilly'")
  })

  it('空串、0、false、NULL 是四个不同结果', () => {
    expect(literalOf('string', '').text).toBe("''")
    expect(literalOf('number', '0').text).toBe('0')
    expect(literalOf('boolean', false).text).toBe('FALSE')
    expect(literalOf('null', null).text).toBe('NULL')
  })

  it('超长整数按文本保留，不先转 JS Number', () => {
    const big = '123456789012345678901234567890'
    expect(literalOf('number', big).text).toBe(big)
  })

  it('MySQL 默认模式把反斜杠双写，关闭时保持单个', () => {
    expect(literalOf('string', 'C:\\temp', { escapeBackslash: true }).text).toBe("'C:\\\\temp'")
    expect(literalOf('string', 'C:\\temp', { escapeBackslash: false }).text).toBe("'C:\\temp'")
    expect(literalOf('string', "C:\\O'Reilly", { escapeBackslash: true }).text).toBe("'C:\\\\O''Reilly'")
  })

  it('标识符按原文插入，非法字符被拒', () => {
    expect(literalOf('identifier', 'u.user_name').text).toBe('u.user_name')
    expect(literalOf('identifier', 'u.*').text).toBe('u.*')
    expect(literalOf('identifier', 't1.c').ok).toBe(true)
    expect(literalOf('identifier', 'u.id; DROP TABLE x').ok).toBe(false)
    expect(literalOf('identifier', 'u.user name').ok).toBe(false)
    expect(literalOf('identifier', '`u`.`id`').ok).toBe(false)
    expect(literalOf('identifier', '').ok).toBe(false)
  })

  it('非法数字与控制字符被拒', () => {
    expect(literalOf('number', '1.2.3').ok).toBe(false)
    expect(literalOf('number', '1e10').ok).toBe(false)
    expect(literalOf('number', '').ok).toBe(false)
    expect(literalOf('string', 'a\u0000b').ok).toBe(false)
  })
})

describe('标识符参与填充', () => {
  it('ORDER BY 的标识符原样输出、不加引号，非法值阻塞', () => {
    const scan = scanSql('SELECT id FROM sys_user ORDER BY #{sortColumn} DESC', 'mybatis')
    const ok = fillSql(scan, { sortColumn: { type: 'identifier', value: 'create_time' } })
    expect(ok.ok).toBe(true)
    expect(ok.sql).toBe('SELECT id FROM sys_user ORDER BY create_time DESC')
    const bad = fillSql(scan, { sortColumn: { type: 'identifier', value: 'id; DROP TABLE x' } })
    expect(bad.ok).toBe(false)
    expect(bad.errors[0].message).toContain('标识符')
    expect(bad.sql).toBe('')
  })
})

describe('fillSql 阻塞条件', () => {
  it('任一参数没填就整体不出 SQL', () => {
    const out = run('SELECT #{a}, #{b}', { a: { type: 'number', value: '1' } })
    expect(out.ok).toBe(false)
    expect(out.sql).toBe('')
    expect(out.errors[0].message).toContain('b')
  })

  it('布尔值写错也不出 SQL', () => {
    const out = run('SELECT #{flag}', { flag: { type: 'boolean', value: 'yes' } })
    expect(out.ok).toBe(false)
    expect(out.sql).toBe('')
  })

  it('扫描未通过时 fillSql 直接拒绝', () => {
    const out = fillSql(scanSql('SELECT <if test="1">'), {})
    expect(out.ok).toBe(false)
    expect(out.sql).toBe('')
  })

  it('未知模式报错', () => {
    expect(scanSql('SELECT #{a}', 'hibernate').ok).toBe(false)
  })
})

describe('真实场景串联', () => {
  it('MyBatis 带 jdbcType 的日志 SQL 能整段填出', () => {
    const sql = `SELECT id, user_name, create_time
FROM sys_user
WHERE tenant_id = #{tenantId,jdbcType=BIGINT}
  AND status = #{status,jdbcType=TINYINT}
  AND user_name LIKE CONCAT('%', #{keyword,jdbcType=VARCHAR}, '%')
ORDER BY id DESC LIMIT 20`
    const scan = scanSql(sql)
    expect(scan.ok).toBe(true)
    const out = fillSql(scan, {
      tenantId: { type: 'number', value: '1001' },
      status: { type: 'number', value: '1' },
      keyword: { type: 'string', value: '张' },
    })
    expect(out.ok).toBe(true)
    expect(out.sql).toContain('tenant_id = 1001')
    expect(out.sql).toContain("user_name LIKE CONCAT('%', '张', '%')")
    expect(out.sql).not.toContain('#{')
  })
})

// ------------------------------------------------------------ 扫描器边界（第二批）
describe('扫描器细节', () => {
  it('占位符紧贴标点或彼此相邻时不串位', () => {
    expect(names('#{a},#{b}')).toEqual(['a', 'b'])
    expect(names('f(#{a})')).toEqual(['a'])
    const out = run('SELECT #{a}#{b}', {
      a: { type: 'number', value: '1' },
      b: { type: 'number', value: '2' },
    })
    expect(out.sql).toBe('SELECT 12')
  })

  it('占位符内部允许空白，参数名与后缀都 trim', () => {
    const scan = scanSql('SELECT #{ user.id , jdbcType=VARCHAR }')
    expect(scan.ok).toBe(true)
    expect(scan.params[0].name).toBe('user.id')
    expect(scan.params[0].spec).toBe('jdbcType=VARCHAR')
  })

  it('空占位、点号结尾、带空格的名字都报错', () => {
    expect(scanSql('SELECT #{}').errors[0].message).toContain('没有参数名')
    expect(scanSql('SELECT #{ }').errors[0].message).toContain('没有参数名')
    expect(scanSql('SELECT #{user.}').errors[0].message).toContain('不合法')
    expect(scanSql('SELECT #{a b}').errors[0].message).toContain('不合法')
  })

  it('行中的 # 当注释，行内的 #{...} 不计数', () => {
    const sql = 'SELECT 1 # note #{skip}\n, #{real}'
    expect(names(sql)).toEqual(['real'])
  })

  it('-- 注释到行尾结束，跨行后恢复扫描', () => {
    expect(names('SELECT 1 -- #{skip}\n, #{real}')).toEqual(['real'])
  })

  it('字符串里的标签/模板/占位一律不触发', () => {
    const sql = "SELECT '<if test=\"x\">' AS a, '${x}' AS b, '#{c}' AS c, #{real}"
    const scan = scanSql(sql)
    expect(scan.ok).toBe(true)
    expect(scan.hasDynamic).toBe(false)
    expect(scan.params.map((p) => p.name)).toEqual(['real'])
  })

  it('反引号标识符里的 #{} 不参与', () => {
    expect(names('SELECT `c#{x}` FROM t WHERE v = #{v}')).toEqual(['v'])
  })

  it('大小写标签与自闭合 include 都识别为动态', () => {
    expect(scanSql('SELECT <IF test="1">a</IF>').hasDynamic).toBe(true)
    expect(scanSql('SELECT <include refid="base"/>').errors[0].message).toContain('动态模板')
  })

  it('比较符与 SQL 运算符不被误判成标签', () => {
    for (const sql of ['a<b AND c>d', 'a <= #{x}', 'a <> #{y}', 'a<=b']) {
      const scan = scanSql(sql)
      expect(scan.errors.filter((e) => e.kind === 'dynamic')).toHaveLength(0)
    }
  })

  it('同一动态标签开闭只报一次，不同标签各报一次', () => {
    const one = scanSql('SELECT 1 <if test="x">a</if>')
    expect(one.errors.filter((e) => e.kind === 'dynamic')).toHaveLength(1)
    const two = scanSql('<where><if test="x">a</if></where>')
    expect(two.errors.filter((e) => e.kind === 'dynamic')).toHaveLength(2)
  })

  it('@{...} 报错后仍继续扫描后面的占位', () => {
    const scan = scanSql('SELECT @{x}, #{a}', 'beetlsql')
    expect(scan.hasDynamic).toBe(true)
    expect(scan.params.map((p) => p.name)).toEqual(['a'])
  })

  it('@if 跳过整行，下一行的占位照常统计', () => {
    const scan = scanSql('@if(x){\nSELECT #{a}\n}', 'beetlsql')
    expect(scan.params.map((p) => p.name)).toEqual(['a'])
    expect(scan.hasDynamic).toBe(true)
  })

  it('未闭合的占位/字符串/注释各自给出位置', () => {
    expect(scanSql('SELECT #{a').errors[0].offset).toBe(7)
    expect(scanSql("SELECT 'x").errors[0].offset).toBe(7)
    expect(scanSql('SELECT /* x').errors[0].offset).toBe(7)
  })

  it('CRLF 先归一化，报错偏移与 source 一致', () => {
    const scan = scanSql("SELECT 1\r\nSELECT 'x")
    expect(scan.source).not.toContain('\r')
    expect(scan.source.slice(scan.errors[0].offset)).toBe("'x")
  })
})

// ------------------------------------------------------------ 字面量第二批
describe('字面量细节', () => {
  it('number 保留文本形态，只做合法性检查', () => {
    for (const text of ['-0', '0.50', '1.50', ' -12 ']) {
      const out = literalOf('number', text)
      expect(out.ok).toBe(true)
      expect(out.text).toBe(text.trim())
    }
  })

  it('number 拒绝加号、省略整数位、科学计数与千分位', () => {
    // 前导零在 MySQL 里可能被当八进制，按"不合法"处理，宁可不生成
    for (const text of ['+1', '.5', '1.', '1e3', '1,000', '007']) {
      expect(literalOf('number', text).ok).toBe(false)
    }
  })

  it('多行字符串保留换行；制表符放行，NUL 与其它控制字符拒绝', () => {
    expect(literalOf('string', 'a\nb').text).toBe("'a\nb'")
    expect(literalOf('string', 'a\tb').ok).toBe(true)
    expect(literalOf('string', 'a\u0000b').ok).toBe(false)
    expect(literalOf('string', 'a\u001fb').ok).toBe(false)
  })

  it('反斜杠原样保留（NO_BACKSLASH_ESCAPES 会话下不是转义符）', () => {
    expect(literalOf('string', 'C:\\tmp\\x').text).toBe("'C:\\tmp\\x'")
  })

  it('多处单引号全部翻倍', () => {
    expect(literalOf('string', "it's 'ok'").text).toBe("'it''s ''ok'''")
  })

  it('boolean 只认 true/false 的大小写变体', () => {
    expect(literalOf('boolean', 'TRUE').text).toBe('TRUE')
    expect(literalOf('boolean', 'false').text).toBe('FALSE')
    expect(literalOf('boolean', 'True').ok).toBe(false)
  })

  it('null 忽略传入值，始终输出 NULL', () => {
    expect(literalOf('null', 'ignored').text).toBe('NULL')
  })

  it('未知类型拒绝', () => {
    expect(literalOf('date', '2026-01-01').ok).toBe(false)
  })
})

// ------------------------------------------------------------ fillSql 第二批
describe('fillSql 细节', () => {
  it('未填参数一次报全，不abort到第一个就停', () => {
    const out = run('SELECT #{a}, #{b}, #{c}', {})
    expect(out.errors).toHaveLength(3)
    expect(out.sql).toBe('')
  })

  it('多余的值键不影响生成', () => {
    const out = run('SELECT #{a}', {
      a: { type: 'number', value: '1' },
      unused: { type: 'string', value: 'x' },
    })
    expect(out.ok).toBe(true)
  })

  it('只出现在注释里的同名参数不替换', () => {
    const out = run('-- #{a}\nSELECT #{a}', { a: { type: 'number', value: '7' } })
    expect(out.sql).toBe('-- #{a}\nSELECT 7')
  })

  it('select 与 where 复用同一参数', () => {
    const out = run('SELECT #{v} AS x FROM t WHERE y = #{v}', { v: { type: 'string', value: 'q' } })
    expect(out.sql).toBe("SELECT 'q' AS x FROM t WHERE y = 'q'")
  })

  it('scan 为空时给出明确错误', () => {
    expect(fillSql(null, {}).ok).toBe(false)
    expect(fillSql(undefined, {}).sql).toBe('')
  })
})

// ------------------------------------------------------------ 两个示例的整段结果
describe('两个页面示例的整段生成', () => {
  const mybatisExpected = `SELECT id, user_name, create_time
FROM sys_user
WHERE tenant_id = 1001
  AND status = 1
  AND user_name LIKE CONCAT('%', '张', '%')
ORDER BY id DESC LIMIT 20`

  const beetlExpected = `SELECT id, user_name, mobile, create_time
FROM sys_user
WHERE tenant_id = 1001
  AND status = 1
  AND create_time >= '2026-01-01 00:00:00'
  AND user_name LIKE '%张%'
ORDER BY create_time DESC
LIMIT 50`

  it('MyBatis 示例：参数名、顺序与忽略 jdbcType 后缀', () => {
    const scan = scanSql(MYBATIS_SAMPLE)
    expect(scan.ok).toBe(true)
    expect(scan.params.map((p) => p.name)).toEqual(['tenantId', 'status', 'keyword'])
    expect(scan.params.map((p) => p.spec)).toEqual(['jdbcType=BIGINT', 'jdbcType=TINYINT', 'jdbcType=VARCHAR'])
  })

  it('MyBatis 示例：整段结果逐字符一致', () => {
    const out = run(MYBATIS_SAMPLE, {
      tenantId: { type: 'number', value: '1001' },
      status: { type: 'number', value: '1' },
      keyword: { type: 'string', value: '张' },
    })
    expect(out.ok).toBe(true)
    expect(out.sql).toBe(mybatisExpected)
  })

  it('BeetlSQL 示例：五个参数、无类型后缀', () => {
    const scan = scanSql(BEETLSQL_SAMPLE, 'beetlsql')
    expect(scan.ok).toBe(true)
    expect(scan.params.map((p) => p.name)).toEqual(['tenantId', 'status', 'startTime', 'keyword', 'limit'])
    expect(scan.params.every((p) => p.spec === '')).toBe(true)
  })

  it('BeetlSQL 示例：整段结果逐字符一致', () => {
    const out = run(BEETLSQL_SAMPLE, {
      tenantId: { type: 'number', value: '1001' },
      status: { type: 'number', value: '1' },
      startTime: { type: 'string', value: '2026-01-01 00:00:00' },
      keyword: { type: 'string', value: '%张%' },
      limit: { type: 'number', value: '50' },
    }, 'beetlsql')
    expect(out.ok).toBe(true)
    expect(out.sql).toBe(beetlExpected)
  })

  it('两个示例互换模式时的差异只体现在规则上', () => {
    // MyBatis 示例拿去 BeetlSQL 模式：带 jdbcType 的三处直接拒绝
    const wrong = scanSql(MYBATIS_SAMPLE, 'beetlsql')
    expect(wrong.ok).toBe(false)
    expect(wrong.errors.filter((e) => e.kind === 'placeholder')).toHaveLength(3)

    // BeetlSQL 示例拿去 MyBatis 模式：本来就合法，扫出来一样
    const plain = scanSql(BEETLSQL_SAMPLE, 'mybatis')
    expect(plain.ok).toBe(true)
    expect(plain.params).toHaveLength(5)
  })

  it('示例生成后不再残留任何 #{}', () => {
    for (const [sql, values, mode] of [
      [MYBATIS_SAMPLE, { tenantId: { type: 'number', value: '1' }, status: { type: 'null', value: '' }, keyword: { type: 'string', value: '' } }, 'mybatis'],
      [BEETLSQL_SAMPLE, {
        tenantId: { type: 'number', value: '1' }, status: { type: 'number', value: '0' },
        startTime: { type: 'string', value: '' }, keyword: { type: 'string', value: '' },
        limit: { type: 'number', value: '10' },
      }, 'beetlsql'],
    ]) {
      const out = run(sql, values, mode)
      expect(out.ok).toBe(true)
      expect(out.sql).not.toContain('#{')
      expect(out.sql).not.toContain('<')
    }
  })
})

// ------------------------------------------------------------ 上游 BeetlSQL 语法差异
describe('BeetlSQL 上游语法', () => {
  it('${} 在 BeetlSQL 是原样输出，说明与 MyBatis 不同', () => {
    const beetl = scanSql('SELECT * FROM t ORDER BY ${orderColumn}', 'beetlsql')
    expect(beetl.ok).toBe(false)
    expect(beetl.hasDynamic).toBe(true)
    expect(beetl.errors[0].message).toContain('原样输出')

    const mybatis = scanSql('SELECT * FROM t ORDER BY ${orderColumn}', 'mybatis')
    expect(mybatis.errors[0].message).toContain('字符串替换')
  })

  it('BeetlSQL2 的 #name# 占位不被当成注释吞掉', () => {
    for (const mode of ['beetlsql', 'mybatis']) {
      const scan = scanSql('SELECT * FROM t WHERE id = #id#', mode)
      expect(scan.ok).toBe(false)
      expect(scan.errors[0].kind).toBe('placeholder')
      expect(scan.errors[0].message).toContain('BeetlSQL2')
      expect(scan.errors[0].message).toContain('#{id}')
    }
  })

  it('BeetlSQL3 注释里的模板指令 -- @if / -- @} 必须拦下', () => {
    const sql = `SELECT * FROM t WHERE 1=1
-- @if(!isEmpty(name)){
  AND name = #{name}
-- @}
ORDER BY id`
    const scan = scanSql(sql, 'beetlsql')
    expect(scan.hasDynamic).toBe(true)
    expect(scan.errors.some((e) => e.message.includes('-- @if'))).toBe(true)
    expect(scan.errors.filter((e) => e.message.includes('-- @if'))).toHaveLength(1)
    // 静止占位仍被识别，方便用户看到"这条 SQL 本来有哪些参数"
    expect(scan.params.map((p) => p.name)).toEqual(['name'])
    expect(scan.ok).toBe(false)
  })

  it('-- @if 放在 MyBatis 模式里只是普通注释，不误报', () => {
    const sql = '-- @if(x) 这是注释\nSELECT * FROM t WHERE id = #{id}'
    const scan = scanSql(sql, 'mybatis')
    expect(scan.ok).toBe(true)
    expect(scan.params.map((p) => p.name)).toEqual(['id'])
  })

  it('裸 @} / @else 也按模板指令拒绝', () => {
    expect(scanSql('SELECT 1 @}', 'beetlsql').hasDynamic).toBe(true)
    expect(scanSql('@else\nSELECT 1', 'beetlsql').hasDynamic).toBe(true)
  })

  it('#{} 里写函数或表达式给出专属提示', () => {
    const scan = scanSql('INSERT INTO log_#{text("log_" + getMonth(date()))} VALUES (1)', 'beetlsql')
    expect(scan.ok).toBe(false)
    expect(scan.errors[0].message).toContain('函数或表达式')
  })

  it('字符串里的 ${} 与 #name# 在 BeetlSQL 模式仍不触发', () => {
    const scan = scanSql("SELECT '${x}' AS a, '#tag#' AS b, #{real}", 'beetlsql')
    expect(scan.ok).toBe(true)
    expect(scan.params.map((p) => p.name)).toEqual(['real'])
  })

  it('BeetlSQL 的 #{user.name} 与 MyBatis 一样保留点号', () => {
    const scan = scanSql('SELECT #{user.name}, #{user_name}', 'beetlsql')
    expect(scan.ok).toBe(true)
    expect(scan.params.map((p) => p.name)).toEqual(['user.name', 'user_name'])
  })
})

// ------------------------------------------------------------ 上游示例的边界样例
describe('示例库里的动态模板样例', () => {
  it('MyBatis 动态样例能解析，且示例里不再混入 ${} 和循环', () => {
    const sample = MYBATIS_SAMPLES.find((item) => item.id === 'dynamic')
    const parsed = parseTemplate(sample.sql, 'mybatis')
    expect(parsed.ok).toBe(true)
    const text = JSON.stringify(parsed.program)
    expect(text).toContain('"kind":"if"')
    expect(text).toContain('"kind":"choose"')
    expect(sample.sql).not.toContain('${')
    expect(sample.sql).not.toContain('<foreach')
  })

  it('BeetlSQL 动态样例能解析，else 分支和参数都在', () => {
    const sample = BEETLSQL_SAMPLES.find((item) => item.id === 'dynamic')
    const parsed = parseTemplate(sample.sql, 'beetlsql')
    expect(parsed.ok).toBe(true)
    const ifNode = parsed.program.children.find((node) => node.kind === 'if')
    expect(ifNode.elseChildren.length).toBeGreaterThan(0)
    expect(sample.sql).not.toContain('${')
    expect(sample.sql).not.toContain('-- @for')
    expect(scanSql(sample.sql, 'beetlsql').params.map((p) => p.name)).toContain('userName')
  })
})
