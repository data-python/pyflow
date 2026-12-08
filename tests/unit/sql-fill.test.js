import { describe, expect, it } from 'vitest'
import { fillSql, literalOf, scanSql } from '../../src/pages/sqlFill.js'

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

  it('非法数字与控制字符被拒', () => {
    expect(literalOf('number', '1.2.3').ok).toBe(false)
    expect(literalOf('number', '1e10').ok).toBe(false)
    expect(literalOf('number', '').ok).toBe(false)
    expect(literalOf('string', 'a\u0000b').ok).toBe(false)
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
