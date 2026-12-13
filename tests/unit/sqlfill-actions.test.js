import { describe, expect, it, vi } from 'vitest'
import { createDispatcher } from '../../src/core/capabilityAgent.js'
import { createSqlfillHandlers, SQLFILL_ACTIONS } from '../../src/core/sqlfillActions.js'
import { MYBATIS_SAMPLES } from '../../src/pages/sqlSamples.js'

const sample = (id) => MYBATIS_SAMPLES.find((item) => item.id === id)
const parse = (result) => JSON.parse(result.content)

describe('sqlfillActions：契约对齐', () => {
  it('handler 键名与 SQLFILL_ACTIONS 一致，且能被分派器命中', async () => {
    const handlers = createSqlfillHandlers({})
    expect(Object.keys(handlers)).toEqual(SQLFILL_ACTIONS)
    expect(SQLFILL_ACTIONS).toEqual(['sqlfill_collect', 'sqlfill_exec'])

    const dispatch = createDispatcher(handlers)
    const result = await dispatch('sqlfill_collect', { mode: 'mybatis', sql: 'SELECT 1 FROM t' })
    expect(result.ok).toBe(true)
  })
})

describe('sqlfillActions：sqlfill_collect', () => {
  it('缺少 mode 或 sql 时直接报 INVALID_INPUT', async () => {
    const handlers = createSqlfillHandlers({})
    expect(parse(await handlers.sqlfill_collect({})).code).toBe('INVALID_INPUT')
    expect(parse(await handlers.sqlfill_collect({ mode: 'mybatis' })).code).toBe('INVALID_INPUT')
    expect(parse(await handlers.sqlfill_collect({ mode: 'other', sql: 'select 1' })).ok).toBe(false)
  })

  it('模板扫描不通过时报 SCAN_FAILED，并且不打扰用户', async () => {
    const askCollect = vi.fn()
    const handlers = createSqlfillHandlers({ askCollect })
    const result = await handlers.sqlfill_collect({ mode: 'mybatis', sql: 'SELECT * FROM t WHERE id = #{' })

    expect(result.ok).toBe(false)
    const body = parse(result)
    expect(body.code).toBe('SCAN_FAILED')
    expect(body.errors.length).toBeGreaterThan(0)
    expect(askCollect).not.toHaveBeenCalled()
  })

  it('有参数时弹出收集框，用户确认后返回渲染好的 SQL', async () => {
    const source = sample('query').sql
    const askCollect = vi.fn(async () => ({
      values: {
        tenantId: { type: 'number', value: '1001' },
        status: { type: 'number', value: '1' },
        keyword: { type: 'string', value: '张' },
      },
      decisions: {},
      rows: {},
    }))
    const handlers = createSqlfillHandlers({ askCollect })
    const result = await handlers.sqlfill_collect({ mode: 'mybatis', sql: source })

    expect(askCollect).toHaveBeenCalledTimes(1)
    const payload = askCollect.mock.calls[0][0]
    expect(payload.mode).toBe('mybatis')
    expect(payload.schema.sections[0].fields.map((field) => field.id)).toEqual(['tenantId', 'status', 'keyword'])

    expect(result.ok).toBe(true)
    const body = parse(result)
    expect(body.ok).toBe(true)
    expect(body.sql).toContain('tenant_id = 1001')
    expect(body.sqlChars).toBeGreaterThan(0)
  })

  it('用户取消时返回 declined，并且不产出 SQL', async () => {
    const handlers = createSqlfillHandlers({ askCollect: async () => null })
    const result = await handlers.sqlfill_collect({ mode: 'mybatis', sql: sample('query').sql })

    expect(result.ok).toBe(false)
    expect(result.declined).toBe(true)
    expect(parse(result).code).toBe('DECLINED')
    expect(parse(result).sql).toBeUndefined()
  })

  it('弹框实现抛错时收口成 UI_ERROR，不让异常冒到界面', async () => {
    const handlers = createSqlfillHandlers({ askCollect: async () => { throw new Error('窗口崩了') } })
    const result = await handlers.sqlfill_collect({ mode: 'mybatis', sql: sample('query').sql })
    expect(result.ok).toBe(false)
    expect(parse(result).code).toBe('UI_ERROR')
    expect(parse(result).message).toContain('窗口崩了')
  })

  it('没有弹框实现时用默认值直接渲染，不阻塞对话', async () => {
    const handlers = createSqlfillHandlers({})
    const result = await handlers.sqlfill_collect({ mode: 'mybatis', sql: sample('query').sql })
    expect(result.ok).toBe(true)
    expect(parse(result).sql).toContain('tenant_id = ')
  })

  it('循环参数走 rows，默认一行空值也能渲染', async () => {
    const source = sample('foreach').sql
    const handlers = createSqlfillHandlers({})
    const result = await handlers.sqlfill_collect({ mode: 'mybatis', sql: source })
    const body = parse(result)
    expect(body.ok).toBe(true)
    expect(body.sql).toContain('sys_user')
  })

  it('超长 SQL 截断并标记 sqlTruncated', async () => {
    const sql = `SELECT ${'a'.repeat(3000)} FROM t`
    const handlers = createSqlfillHandlers({})
    const result = await handlers.sqlfill_collect({ mode: 'mybatis', sql })
    const body = parse(result)
    expect(body.sqlTruncated).toBe(true)
    expect(body.sqlChars).toBeGreaterThan(2400)
    expect(body.sql.length).toBe(2401)
  })

  it('用户漏填参数时渲染失败，带回错误码和参数名', async () => {
    const handlers = createSqlfillHandlers({ askCollect: async () => ({ values: {}, decisions: {}, rows: {} }) })
    const result = await handlers.sqlfill_collect({ mode: 'mybatis', sql: sample('query').sql })
    const body = parse(result)
    expect(body.ok).toBe(false)
    expect(body.sql).toBe('')
    expect(body.errors[0].code).toBe('INVALID_VALUE')
    expect(body.errors[0].message).toContain('tenantId')
  })
})

describe('sqlfillActions：sqlfill_exec', () => {
  const okQuery = (extra = {}) => ({
    result: {
      ok: true, kind: 'read', keyword: 'select', applied: false,
      columns: [{ name: 'id' }, { name: 'user_name' }],
      rows: [[1, '张三'], [2, '李四']],
      rowCount: 2, affectedRows: 0, truncated: false, elapsedMs: 12,
      ...extra,
    },
    connection: { host: '127.0.0.1', database: 'demo' },
  })

  it('缺少 sql 时直接报 INVALID_INPUT，不开弹框', async () => {
    const askExec = vi.fn()
    const handlers = createSqlfillHandlers({ askExec })
    const body = parse(await handlers.sqlfill_exec({}))
    expect(body.code).toBe('INVALID_INPUT')
    expect(askExec).not.toHaveBeenCalled()
  })

  it('没有执行弹框的环境明确说没执行（NO_UI），不让模型误以为跑过了', async () => {
    const handlers = createSqlfillHandlers({})
    const body = parse(await handlers.sqlfill_exec({ sql: 'select 1' }))
    expect(body.ok).toBe(false)
    expect(body.code).toBe('NO_UI')
  })

  it('用户取消时返回 declined，且不带结果行', async () => {
    const handlers = createSqlfillHandlers({ askExec: async () => null })
    const result = await handlers.sqlfill_exec({ sql: 'select 1' })
    expect(result.ok).toBe(false)
    expect(result.declined).toBe(true)
    const body = parse(result)
    expect(body.code).toBe('DECLINED')
    expect(body.rows).toBeUndefined()
  })

  it('执行弹框抛错时收口成 UI_ERROR', async () => {
    const handlers = createSqlfillHandlers({ askExec: async () => { throw new Error('窗口崩了') } })
    const body = parse(await handlers.sqlfill_exec({ sql: 'select 1' }))
    expect(body.code).toBe('UI_ERROR')
    expect(body.message).toContain('窗口崩了')
  })

  it('查询成功时回列名、样本行和连接信息', async () => {
    const askExec = vi.fn(async () => okQuery())
    const handlers = createSqlfillHandlers({ askExec })
    const result = await handlers.sqlfill_exec({ sql: 'select id, user_name from sys_user', purpose: '看看用户' })

    expect(askExec).toHaveBeenCalledTimes(1)
    expect(askExec.mock.calls[0][0]).toEqual({ sql: 'select id, user_name from sys_user', purpose: '看看用户' })

    const body = parse(result)
    expect(body.ok).toBe(true)
    expect(body.kind).toBe('read')
    expect(body.columns).toEqual(['id', 'user_name'])
    expect(body.rows).toHaveLength(2)
    expect(body.rowCount).toBe(2)
    expect(body.rowsOmitted).toBe(0)
    expect(body.connection.host).toBe('127.0.0.1')
    expect(body.connection.database).toBe('demo')
  })

  it('结果行只回样本：超过 10 行时截到 10 行并交代省略了多少', async () => {
    const rows = Array.from({ length: 30 }, (_, index) => [index, `name${index}`])
    const handlers = createSqlfillHandlers({ askExec: async () => okQuery({ rows, rowCount: 30 }) })
    const body = parse(await handlers.sqlfill_exec({ sql: 'select * from sys_user' }))
    expect(body.rows).toHaveLength(10)
    expect(body.rowsOmitted).toBe(20)
    expect(body.rowCount).toBe(30)
  })

  it('单行内容很长时继续减行，保证 tool 结果不撑爆上下文', async () => {
    const rows = [[1, 'x'.repeat(1200)], [2, 'y'.repeat(1200)], [3, 'z'.repeat(1200)]]
    const handlers = createSqlfillHandlers({ askExec: async () => okQuery({ rows, rowCount: 3 }) })
    const body = parse(await handlers.sqlfill_exec({ sql: 'select * from t' }))
    expect(body.rows.length).toBeLessThan(3)
    expect(body.rowsOmitted).toBeGreaterThan(0)
    expect(JSON.stringify(body).length).toBeLessThanOrEqual(2600)
  })

  it('写语句没经过二次确认时坚决报 NEED_CONFIRM，不当成执行成功', async () => {
    const handlers = createSqlfillHandlers({
      askExec: async () => ({ result: { ok: false, needConfirm: true, kind: 'write', keyword: 'insert' } }),
    })
    const result = await handlers.sqlfill_exec({ sql: "insert into t values (1)" })
    const body = parse(result)
    expect(result.ok).toBe(false)
    expect(result.declined).toBeFalsy()
    expect(body.code).toBe('NEED_CONFIRM')
    expect(body.keyword).toBe('insert')
  })

  it('写语句执行成功后标记 applied，并把影响行数带回', async () => {
    const handlers = createSqlfillHandlers({
      askExec: async () => ({
        result: { ok: true, kind: 'write', keyword: 'update', applied: true, columns: [], rows: [], rowCount: 0, affectedRows: 3, elapsedMs: 20 },
        connection: { host: 'db.local', database: 'demo' },
      }),
    })
    const body = parse(await handlers.sqlfill_exec({ sql: 'update t set a = 1' }))
    expect(body.ok).toBe(true)
    expect(body.applied).toBe(true)
    expect(body.affectedRows).toBe(3)
  })

  it('后端执行失败时把错误码和一句话带回去', async () => {
    const handlers = createSqlfillHandlers({
      askExec: async () => ({ result: { ok: false, error: '认证失败：用户名或密码不对', errorCode: 'MYSQL' } }),
    })
    const body = parse(await handlers.sqlfill_exec({ sql: 'select 1' }))
    expect(body.ok).toBe(false)
    expect(body.error).toContain('认证失败')
    expect(body.errorCode).toBe('MYSQL')
  })
})

describe('sqlfillActions：边界与契约细节', () => {
  it('sql 只有空白时按 INVALID_INPUT 处理', async () => {
    const handlers = createSqlfillHandlers({})
    expect(parse(await handlers.sqlfill_collect({ mode: 'mybatis', sql: '   ' })).code).toBe('INVALID_INPUT')
    expect(parse(await handlers.sqlfill_exec({ sql: '\n\t ' })).code).toBe('INVALID_INPUT')
  })

  it('弹框返回 undefined 按用户取消处理（不产出 SQL）', async () => {
    const handlers = createSqlfillHandlers({ askCollect: async () => undefined })
    const result = await handlers.sqlfill_collect({ mode: 'mybatis', sql: sample('query').sql })
    expect(result.declined).toBe(true)
    expect(parse(result).code).toBe('DECLINED')
  })

  it('执行弹框返回空对象时不当成成功，error 字段如实带回', async () => {
    const handlers = createSqlfillHandlers({ askExec: async () => ({}) })
    const body = parse(await handlers.sqlfill_exec({ sql: 'select 1' }))
    expect(body.ok).toBe(false)
    expect(body.error).toBe('执行失败')
  })

  it('执行结果经分派器回给模型时也受 3000 字截断保护', async () => {
    const rows = [[1, 'x'.repeat(2500)]]
    const handlers = createSqlfillHandlers({ askExec: async () => ({ result: { ok: true, columns: [{ name: 'a' }, { name: 'b' }], rows, rowCount: 1 } }) })
    const result = await createDispatcher(handlers)('sqlfill_exec', { sql: 'select 1' })
    expect(result.content.length).toBeLessThanOrEqual(3001)
    expect(JSON.parse(result.content.replace(/…$/u, '')).ok).toBe(true)
  })

  it('exec 的 purpose 超长时截到 200 字，不把整段贴进弹框', async () => {
    const askExec = vi.fn(async () => null)
    const handlers = createSqlfillHandlers({ askExec })
    await handlers.sqlfill_exec({ sql: 'select 1', purpose: 'p'.repeat(500) })
    expect(askExec.mock.calls[0][0].purpose.length).toBe(200)
  })

  it('collect 不把用户填的类型当字符串拼：number 值原样进 SQL', async () => {
    const handlers = createSqlfillHandlers({
      askCollect: async () => ({
        values: { tenantId: { type: 'number', value: '1001' }, status: { type: 'number', value: '1' }, keyword: { type: 'string', value: '张' } },
        decisions: {}, rows: {},
      }),
    })
    const body = parse(await handlers.sqlfill_collect({ mode: 'mybatis', sql: sample('query').sql }))
    expect(body.sql).toContain('tenant_id = 1001')
    expect(body.sql).toContain("CONCAT('%', '张', '%')")
  })
})
