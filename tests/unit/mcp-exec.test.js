import { afterEach, describe, expect, it, vi } from 'vitest'
import { createCipheriv, randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createExecTool, defaultRun } from '../../mcp/pyflow/exec/index.js'
import { createConfirmStore } from '../../mcp/pyflow/exec/store.js'

const mysqlStub = vi.hoisted(() => ({ factory: null }))

vi.mock('mysql2', () => ({
  default: {
    createConnection: (options) => mysqlStub.factory(options),
  },
}))

const connection = {
  host: '127.0.0.1',
  port: 3306,
  user: 'deploy',
  password: 'secret-should-not-leak',
  database: 'ruoyicloud',
}

const opened = []
const makeTool = (options = {}) => {
  const tool = createExecTool(options)
  opened.push(tool)
  return tool
}

afterEach(async () => {
  await Promise.all(opened.splice(0).map((tool) => tool.close()))
})

const tokenOf = (html) => {
  const match = html.match(/name="token" value="([^"]+)"/)
  if (!match) throw new Error('页面没有 token')
  return match[1]
}

async function getPage(url) {
  const response = await fetch(url)
  return { status: response.status, html: await response.text() }
}

async function decide(url, decision) {
  const page = await getPage(url)
  const token = tokenOf(page.html)
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token, decision }),
  })
  return { status: response.status, html: await response.text() }
}

const readRunner = (rows = [[1, 'ok']]) => ({
  run: vi.fn(async () => ({
    ok: true,
    columns: ['id', 'name'],
    rows,
    rowCount: rows.length,
    truncated: false,
    applied: false,
    elapsedMs: 3,
  })),
})

const writeRunner = () => ({
  run: vi.fn(async () => ({
    ok: true,
    columns: [],
    rows: [],
    rowCount: 0,
    affectedRows: 1,
    changedRows: 1,
    applied: true,
    elapsedMs: 2,
  })),
})

describe('MCP 显式确认：两阶段执行', () => {
  it('第一次只返回确认页，不执行；批准后带 confirmId 才执行', async () => {
    const runner = readRunner()
    const tool = makeTool({ runner })
    const first = await tool.sqlfill_exec_confirm({ connection, sql: 'SELECT * FROM users', purpose: '巡检' })

    expect(first.ok).toBe(false)
    expect(first.code).toBe('NEED_CONFIRM')
    expect(first.confirmId).toMatch(/^[0-9a-f-]{36}$/)
    expect(first.confirmUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/confirm\//)
    expect(first.expiresInSec).toBe(300)
    expect(runner.run).not.toHaveBeenCalled()

    const page = await getPage(first.confirmUrl)
    expect(page.status).toBe(200)
    expect(page.html).toContain('确认执行 SQL')
    expect(page.html).toContain('deploy@127.0.0.1:3306/ruoyicloud')
    expect(page.html).toContain('SELECT * FROM users')
    expect(page.html).not.toContain(connection.password)
    expect(page.html).not.toContain('<script')
    expect(page.html).toContain("default-src 'none'")

    const approved = await decide(first.confirmUrl, 'approve')
    expect(approved.status).toBe(200)
    expect(approved.html).toContain('已批准')

    const second = await tool.sqlfill_exec_confirm({ connection, sql: 'SELECT * FROM users', confirmId: first.confirmId })
    expect(second.ok).toBe(true)
    expect(second.kind).toBe('read')
    expect(second.confirmId).toBe(first.confirmId)
    expect(second.rows).toEqual([[1, 'ok']])
    expect(second.rowCount).toBe(1)
    expect(second.rowsOmitted).toBe(0)
    expect(runner.run).toHaveBeenCalledTimes(1)
    expect(runner.run.mock.calls[0][0]).toMatchObject({ sql: 'SELECT * FROM users', kind: 'read' })
  })

  it('拒绝后不执行，第二次调用返回 DECLINED', async () => {
    const runner = writeRunner()
    const tool = makeTool({ runner })
    const first = await tool.sqlfill_exec_confirm({ connection, sql: 'UPDATE users SET name = 1 WHERE id = 1' })
    expect(first.kind).toBe('write')

    const denied = await decide(first.confirmUrl, 'deny')
    expect(denied.html).toContain('已拒绝')

    const second = await tool.sqlfill_exec_confirm({
      connection,
      sql: 'UPDATE users SET name = 1 WHERE id = 1',
      confirmId: first.confirmId,
    })
    expect(second.code).toBe('DECLINED')
    expect(runner.run).not.toHaveBeenCalled()
  })

  it('SQL 被改过时不执行，确认单作废', async () => {
    const runner = writeRunner()
    const tool = makeTool({ runner })
    const sql = 'UPDATE users SET name = 1'
    const first = await tool.sqlfill_exec_confirm({ connection, sql })
    await decide(first.confirmUrl, 'approve')

    const changed = await tool.sqlfill_exec_confirm({ connection, sql: `${sql} WHERE id = 2`, confirmId: first.confirmId })
    expect(changed.code).toBe('CONFIRM_MISMATCH')
    expect(runner.run).not.toHaveBeenCalled()

    const replay = await tool.sqlfill_exec_confirm({ connection, sql, confirmId: first.confirmId })
    expect(replay.code).toBe('CONFIRM_MISMATCH')
  })

  it('同一确认单不能执行两次', async () => {
    const tool = makeTool({ runner: readRunner() })
    const args = { connection, sql: 'SELECT 1' }
    const first = await tool.sqlfill_exec_confirm(args)
    await decide(first.confirmUrl, 'approve')
    const done = await tool.sqlfill_exec_confirm({ ...args, confirmId: first.confirmId })
    expect(done.ok).toBe(true)

    const again = await tool.sqlfill_exec_confirm({ ...args, confirmId: first.confirmId })
    expect(again.code).toBe('CONFIRM_USED')
  })

  it('确认单过期后不能批准也不能执行', async () => {
    let stamp = 1_000_000
    const store = createConfirmStore({ ttlMs: 1000, now: () => stamp })
    const tool = makeTool({ store })
    const first = await tool.sqlfill_exec_confirm({ connection, sql: 'SELECT 1' })
    stamp += 2000

    const expiredPage = await getPage(first.confirmUrl)
    expect(expiredPage.status).toBe(200)
    expect(expiredPage.html).toContain('已过期')
    const token = new URL(first.confirmUrl).searchParams.get('token')
    const expiredPost = await fetch(first.confirmUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token, decision: 'approve' }),
    })
    expect(expiredPost.status).toBe(409)

    const second = await tool.sqlfill_exec_confirm({ connection, sql: 'SELECT 1', confirmId: first.confirmId })
    expect(second.code).toBe('CONFIRM_EXPIRED')
  })

  it('确认页令牌不匹配时 403，且不暴露确认单内容', async () => {
    const tool = makeTool({ runner: readRunner() })
    const first = await tool.sqlfill_exec_confirm({ connection, sql: 'SELECT 1' })
    const bad = first.confirmUrl.replace(/token=[^&]+/, 'token=bad')
    const page = await getPage(bad)
    expect(page.status).toBe(403)
    expect(page.html).toContain('链接无效')
    expect(page.html).not.toContain('SELECT 1')
  })
})

describe('MCP 显式确认：输入与结果边界', () => {
  it('多语句直接拒绝，不生成确认页', async () => {
    const tool = makeTool({ runner: readRunner() })
    const result = await tool.sqlfill_exec_confirm({ connection, sql: 'SELECT 1; DELETE FROM users' })
    expect(result.code).toBe('MULTI_STATEMENT')
    expect(result.confirmId).toBeUndefined()
  })

  it('空 SQL、超长 SQL、坏连接都返回稳定错误码', async () => {
    const tool = makeTool({ runner: readRunner() })
    expect((await tool.sqlfill_exec_confirm({ connection, sql: '  ' })).code).toBe('EMPTY_SQL')
    expect((await tool.sqlfill_exec_confirm({ connection, sql: `SELECT '${'a'.repeat(200001)}'` })).code).toBe('SQL_TOO_LARGE')
    expect((await tool.sqlfill_exec_confirm({ connection: { host: 'h', port: 70000, user: 'u' }, sql: 'SELECT 1' })).code).toBe('INVALID_CONNECTION')
    expect((await tool.sqlfill_exec_confirm({ connection: null, sql: 'SELECT 1' })).code).toBe('INVALID_CONNECTION')
  })

  it('查询结果最多回 10 行样本，其余只报数量', async () => {
    const rows = Array.from({ length: 500 }, (_, index) => [index, `name-${index}`])
    const tool = makeTool({ runner: readRunner(rows) })
    const first = await tool.sqlfill_exec_confirm({ connection, sql: 'SELECT * FROM big_table' })
    await decide(first.confirmUrl, 'approve')
    const result = await tool.sqlfill_exec_confirm({ connection, sql: 'SELECT * FROM big_table', confirmId: first.confirmId })
    expect(result.rows).toHaveLength(10)
    expect(result.rowCount).toBe(500)
    expect(result.rowsOmitted).toBe(490)
    expect(result.truncated).toBe(true)
  })

  it('写操作返回 affectedRows，并标记 applied', async () => {
    const runner = writeRunner()
    const tool = makeTool({ runner })
    const sql = 'UPDATE users SET name = 2'
    const first = await tool.sqlfill_exec_confirm({ connection, sql })
    await decide(first.confirmUrl, 'approve')
    const result = await tool.sqlfill_exec_confirm({ connection, sql, confirmId: first.confirmId })
    expect(result).toMatchObject({ ok: true, kind: 'write', affectedRows: 1, changedRows: 1, applied: true, rows: [] })
  })

  it('runner 失败时返回 MYSQL_ERROR，不泄露密码', async () => {
    const runner = { run: vi.fn(async () => ({ ok: false, code: 'MYSQL_ERROR', message: 'Table does not exist' })) }
    const tool = makeTool({ runner })
    const sql = 'UPDATE missing_table SET a = 1'
    const first = await tool.sqlfill_exec_confirm({ connection, sql })
    await decide(first.confirmUrl, 'approve')
    const result = await tool.sqlfill_exec_confirm({ connection, sql, confirmId: first.confirmId })
    expect(result.ok).toBe(false)
    expect(result.code).toBe('MYSQL_ERROR')
    expect(JSON.stringify(result)).not.toContain(connection.password)
  })

  it('确认页对 purpose 与 SQL 做 HTML 转义，不执行注入', async () => {
    const tool = makeTool({ runner: readRunner() })
    const sql = `SELECT '<script>alert(1)</script>'`
    const purpose = '<img src=x onerror=alert(2)>'
    const first = await tool.sqlfill_exec_confirm({ connection, sql, purpose })
    const page = await getPage(first.confirmUrl)
    expect(page.html).not.toContain('<script>alert(1)</script>')
    expect(page.html).not.toContain('<img src=x')
    expect(page.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(page.html).toContain('&lt;img src=x onerror=alert(2)&gt;')
  })

  it('两个请求同时首次调用时只启动一个确认页服务', async () => {
    const tool = makeTool({ runner: readRunner() })
    const [first, second] = await Promise.all([
      tool.sqlfill_exec_confirm({ connection, sql: 'SELECT 1' }),
      tool.sqlfill_exec_confirm({ connection, sql: 'SELECT 2' }),
    ])
    expect(first.code).toBe('NEED_CONFIRM')
    expect(second.code).toBe('NEED_CONFIRM')
    expect(new URL(first.confirmUrl).port).toBe(new URL(second.confirmUrl).port)
    expect((await getPage(first.confirmUrl)).status).toBe(200)
    expect((await getPage(second.confirmUrl)).status).toBe(200)
  })

  it('待确认请求超过上限时返回 TOO_MANY_PENDING', async () => {
    const store = createConfirmStore({ maxPending: 2 })
    const tool = makeTool({ runner: readRunner(), store })
    const args = { connection, sql: 'SELECT 1' }
    expect((await tool.sqlfill_exec_confirm(args)).code).toBe('NEED_CONFIRM')
    expect((await tool.sqlfill_exec_confirm(args)).code).toBe('NEED_CONFIRM')
    expect((await tool.sqlfill_exec_confirm(args)).code).toBe('TOO_MANY_PENDING')
  })
})

describe('defaultRun 的服务端超时', () => {
  const localConnection = { host: '127.0.0.1', port: 3306, user: 'u', password: 'p', database: 'd' }

  const makeConn = (handler) => {
    const conn = new EventEmitter()
    conn.calls = []
    conn.end = (cb) => cb()
    conn.query = (arg, cb) => {
      if (typeof arg === 'string') {
        conn.calls.push(arg)
        handler.exec(arg, cb)
        return undefined
      }
      conn.calls.push(arg.sql)
      return { stream: () => handler.stream(arg) }
    }
    mysqlStub.factory = () => conn
    return conn
  }

  it('只读查询前先设 max_execution_time，再走流式读取', async () => {
    const stream = new EventEmitter()
    const conn = makeConn({
      exec: (sql, cb) => cb(null, { affectedRows: 0 }),
      stream: () => {
        process.nextTick(() => {
          stream.emit('fields', [{ name: 'a' }])
          stream.emit('data', [1])
          stream.emit('end')
        })
        return stream
      },
    })

    const result = await defaultRun({ connection: localConnection, sql: 'SELECT 1 AS a', kind: 'read' })

    expect(result.ok).toBe(true)
    expect(result.rows).toEqual([[1]])
    expect(conn.calls[0]).toBe('SET SESSION max_execution_time = 30000')
    expect(conn.calls[1]).toBe('SELECT 1 AS a')
  })

  it('老版本没有 max_execution_time 时降级，不阻断执行', async () => {
    const conn = makeConn({
      exec: (sql, cb) => {
        const error = new Error('Unknown system variable max_execution_time')
        error.code = 'ER_UNKNOWN_SYSTEM_VARIABLE'
        cb(error)
      },
      stream: () => {
        throw new Error('不该走到流式读取')
      },
    })
    conn.query = (arg, cb) => {
      if (typeof arg === 'string') {
        conn.calls.push(arg)
        const error = new Error('Unknown system variable max_execution_time')
        error.code = 'ER_UNKNOWN_SYSTEM_VARIABLE'
        cb(error)
        return undefined
      }
      conn.calls.push(arg.sql)
      cb(null, { affectedRows: 3, changedRows: 2 })
      return undefined
    }

    const result = await defaultRun({ connection: localConnection, sql: 'UPDATE t SET a=1', kind: 'write' })

    expect(result.ok).toBe(true)
    expect(result.affectedRows).toBe(3)
    expect(conn.calls).toHaveLength(2)
  })

  it('服务端掐断查询时映射为 TIMEOUT', async () => {
    const stream = new EventEmitter()
    stream.destroy = () => {}
    makeConn({
      exec: (sql, cb) => cb(null, { affectedRows: 0 }),
      stream: () => {
        process.nextTick(() => {
          const error = new Error('Query execution was interrupted, maximum statement execution time exceeded')
          error.code = 'ER_QUERY_TIMEOUT'
          stream.emit('error', error)
        })
        return stream
      },
    })

    const result = await defaultRun({ connection: localConnection, sql: 'SELECT SLEEP(35)', kind: 'read' })

    expect(result.ok).toBe(false)
    expect(result.code).toBe('TIMEOUT')
  })
})

describe('MCP 显式确认：README 承诺的边界', () => {
  it('带不存在的 confirmId 返回 CONFIRM_NOT_FOUND', async () => {
    const tool = makeTool({ runner: readRunner() })
    const result = await tool.sqlfill_exec_confirm({ connection, sql: 'SELECT 1', confirmId: 'no-such-id' })
    expect(result.ok).toBe(false)
    expect(result.code).toBe('CONFIRM_NOT_FOUND')
  })

  it('确认页还没批准就带 confirmId 调用返回 CONFIRM_PENDING', async () => {
    const runner = readRunner()
    const tool = makeTool({ runner })
    const first = await tool.sqlfill_exec_confirm({ connection, sql: 'SELECT 1' })
    expect((await getPage(first.confirmUrl)).status).toBe(200)

    const early = await tool.sqlfill_exec_confirm({ connection, sql: 'SELECT 1', confirmId: first.confirmId })
    expect(early.code).toBe('CONFIRM_PENDING')
    expect(runner.run).not.toHaveBeenCalled()
  })

  it('确认页把超过 8000 字的 SQL 截断展示', async () => {
    const tool = makeTool({ runner: readRunner() })
    const sql = `SELECT '${'a'.repeat(9000)}' /* TAIL-MARK */`
    const first = await tool.sqlfill_exec_confirm({ connection, sql })
    expect(first.code).toBe('NEED_CONFIRM')
    const page = await getPage(first.confirmUrl)
    expect(page.status).toBe(200)
    expect(page.html).toContain('已截断')
    expect(page.html).not.toContain('TAIL-MARK')
    expect(page.html.length).toBeLessThan(20000)
  })

  it('POST 只接受 approve / deny，缺 decision 回 400', async () => {
    const tool = makeTool({ runner: readRunner() })
    const first = await tool.sqlfill_exec_confirm({ connection, sql: 'SELECT 1' })
    const token = new URL(first.confirmUrl).searchParams.get('token')

    const missing = await fetch(first.confirmUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token }),
    })
    expect(missing.status).toBe(400)

    const bogus = await fetch(first.confirmUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token, decision: 'yes' }),
    })
    expect(bogus.status).toBe(400)

    const stillPending = await tool.sqlfill_exec_confirm({ connection, sql: 'SELECT 1', confirmId: first.confirmId })
    expect(stillPending.code).toBe('CONFIRM_PENDING')
  })

  it('宽表大格时把结果压到摘要上限，列截 30、样本清空', async () => {
    const wideRunner = {
      run: async () => ({
        ok: true,
        columns: Array.from({ length: 40 }, (_, index) => `col_${index}`),
        rows: Array.from({ length: 10 }, () => Array.from({ length: 40 }, () => 'x'.repeat(200))),
        rowCount: 10,
        truncated: false,
        applied: false,
        affectedRows: 0,
        changedRows: 0,
        elapsedMs: 4,
      }),
    }
    const tool = makeTool({ runner: wideRunner })
    const first = await tool.sqlfill_exec_confirm({ connection, sql: 'SELECT * FROM wide' })
    await decide(first.confirmUrl, 'approve')
    const out = await tool.sqlfill_exec_confirm({ connection, sql: 'SELECT * FROM wide', confirmId: first.confirmId })

    expect(out.ok).toBe(true)
    expect(out.rows).toEqual([])
    expect(out.truncated).toBe(true)
    expect(out.rowsOmitted).toBe(10)
    expect(JSON.stringify(out).length).toBeLessThanOrEqual(2800)
  })

  it('列名本身就超长时连列名也截到 30 个', async () => {
    const longNameRunner = {
      run: async () => ({
        ok: true,
        columns: Array.from({ length: 40 }, (_, index) => `col_${index}_${'n'.repeat(100)}`),
        rows: [],
        rowCount: 0,
        truncated: false,
        applied: false,
        affectedRows: 0,
        changedRows: 0,
        elapsedMs: 2,
      }),
    }
    const tool = makeTool({ runner: longNameRunner })
    const first = await tool.sqlfill_exec_confirm({ connection, sql: 'SELECT * FROM long_names' })
    await decide(first.confirmUrl, 'approve')
    const out = await tool.sqlfill_exec_confirm({
      connection,
      sql: 'SELECT * FROM long_names',
      confirmId: first.confirmId,
    })

    expect(out.columns.length).toBeLessThanOrEqual(30)
    expect(out.columns.length).toBeGreaterThan(0)
    expect(JSON.stringify(out).length).toBeLessThanOrEqual(2800)
  })
})

describe('defaultRun 的连接收尾', () => {
  it('认证失败且 end 不回调时仍返回 AUTH_FAILED，不挂死', async () => {
    const conn = new EventEmitter()
    conn.end = () => {}
    conn.destroy = () => {
      conn.destroyed = true
    }
    conn.query = (arg, cb) => {
      if (typeof arg === 'string') {
        const error = new Error("Access denied for user 'u'@'localhost'")
        error.code = 'ER_ACCESS_DENIED_ERROR'
        cb(error)
        return undefined
      }
      throw new Error('不该走到流式读取')
    }
    mysqlStub.factory = () => conn

    const startedAt = Date.now()
    const result = await defaultRun({
      connection: { host: '127.0.0.1', port: 3306, user: 'u', password: 'bad', database: 'd' },
      sql: 'SELECT 1',
      kind: 'read',
    })

    expect(result.ok).toBe(false)
    expect(result.code).toBe('AUTH_FAILED')
    expect(Date.now() - startedAt).toBeLessThan(2500)
    expect(conn.destroyed).toBe(true)
  })
})

describe('MCP 显式确认：复用本机连接', () => {
  const PROFILE_KEY = Buffer.alloc(32, 5)

  const sealForProfile = (text) => {
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', PROFILE_KEY, nonce)
    cipher.setAAD(Buffer.from('pyflow.ai.settings.v1'))
    const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
    return `v1:${Buffer.concat([nonce, body, cipher.getAuthTag()]).toString('base64')}`
  }

  const makeProfileHome = () => {
    const home = mkdtempSync(path.join(tmpdir(), 'pyflow-exec-home-'))
    writeFileSync(path.join(home, 'settings.key'), Buffer.concat([Buffer.from('RAW1\n'), PROFILE_KEY]))
    const script = `
const { DatabaseSync } = require('node:sqlite')
const [file, name, secret] = process.argv.slice(1)
const db = new DatabaseSync(file)
db.exec("CREATE TABLE mysql_conns (id TEXT PRIMARY KEY, name TEXT NOT NULL, host TEXT NOT NULL, port INTEGER NOT NULL, user TEXT NOT NULL, password TEXT NOT NULL, database TEXT NOT NULL DEFAULT '', ssl_mode TEXT NOT NULL DEFAULT 'auto', ssl_ca TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)")
db.prepare('INSERT INTO mysql_conns VALUES (?,?,?,?,?,?,?,?,?,?,?)').run('pid-1', name, '127.0.0.1', 3306, 'deploy', secret, 'ruoyicloud', 'auto', '', 1, 1)
db.close()
`
    execFileSync(process.execPath, ['-e', script, path.join(home, 'sqlfill.sqlite3'), '本机验证库', sealForProfile('local-pass')])
    return home
  }

  const withHome = async (home, fn) => {
    const previous = process.env.PYFLOW_HOME
    process.env.PYFLOW_HOME = home
    try {
      return await fn()
    } finally {
      if (previous === undefined) delete process.env.PYFLOW_HOME
      else process.env.PYFLOW_HOME = previous
    }
  }

  it('profile 与 connection 同时给时直接拒绝', async () => {
    const tool = makeTool({ runner: readRunner() })
    const result = await tool.sqlfill_exec_confirm({ profile: '本机验证库', connection, sql: 'SELECT 1' })
    expect(result.ok).toBe(false)
    expect(result.code).toBe('INVALID_CONNECTION')
  })

  it('只给 profile 就能走完两阶段，确认页标出来源', async () => {
    const home = makeProfileHome()
    const runner = readRunner()
    const tool = makeTool({ runner })

    await withHome(home, async () => {
      const first = await tool.sqlfill_exec_confirm({ profile: '本机验证库', sql: 'SELECT 1' })
      expect(first.code).toBe('NEED_CONFIRM')
      expect(first.profile).toBe('本机验证库')
      expect(first.target).toBe('deploy@127.0.0.1:3306/ruoyicloud')

      const page = await getPage(first.confirmUrl)
      expect(page.html).toContain('本机连接「本机验证库」')
      expect(page.html).not.toContain('local-pass')

      await decide(first.confirmUrl, 'approve')
      const done = await tool.sqlfill_exec_confirm({ profile: '本机验证库', sql: 'SELECT 1', confirmId: first.confirmId })
      expect(done.ok).toBe(true)
      expect(runner.run.mock.calls.at(-1)[0].connection).toMatchObject({ user: 'deploy', password: 'local-pass' })
    })
  })

  it('profile 不存在时报 PROFILE_NOT_FOUND，不生成确认页', async () => {
    const home = makeProfileHome()
    const tool = makeTool({ runner: readRunner() })
    await withHome(home, async () => {
      const result = await tool.sqlfill_exec_confirm({ profile: '没有这个库', sql: 'SELECT 1' })
      expect(result.code).toBe('PROFILE_NOT_FOUND')
      expect(result.confirmId).toBeUndefined()
    })
  })

  it('profile 指向的连接被改过密码时，确认单按指纹作废', async () => {
    const home = makeProfileHome()
    const tool = makeTool({ runner: readRunner() })
    await withHome(home, async () => {
      const first = await tool.sqlfill_exec_confirm({ profile: '本机验证库', sql: 'SELECT 1' })
      await decide(first.confirmUrl, 'approve')

      const script = `
const { DatabaseSync } = require('node:sqlite')
const db = new DatabaseSync(process.argv[1])
db.prepare('UPDATE mysql_conns SET password = ? WHERE id = ?').run(process.argv[2], 'pid-1')
db.close()
`
      execFileSync(process.execPath, ['-e', script, path.join(home, 'sqlfill.sqlite3'), sealForProfile('changed-pass')])

      const out = await tool.sqlfill_exec_confirm({ profile: '本机验证库', sql: 'SELECT 1', confirmId: first.confirmId })
      expect(out.code).toBe('CONFIRM_MISMATCH')
    })
  })

  it('profile 连不上时首次调用就标出来，确认页也提醒', async () => {
    const home = makeProfileHome()
    const runner = { run: vi.fn(async () => ({ ok: false, code: 'CONNECT_FAILED', message: '连不上 127.0.0.1:3306' })) }
    const tool = makeTool({ runner })

    await withHome(home, async () => {
      const first = await tool.sqlfill_exec_confirm({ profile: '本机验证库', sql: 'SELECT 1' })
      expect(first.code).toBe('NEED_CONFIRM')
      expect(first.reachable).toBe(false)
      expect(first.probe.code).toBe('CONNECT_FAILED')

      const page = await getPage(first.confirmUrl)
      expect(page.html).toContain('连不上（CONNECT_FAILED）')
      expect(page.html).not.toContain('local-pass')
    })
  })

  it('探测结果按 profile 缓存，短时间内不重复连库', async () => {
    const home = makeProfileHome()
    const runner = readRunner()
    const tool = makeTool({ runner })

    await withHome(home, async () => {
      await tool.sqlfill_exec_confirm({ profile: '本机验证库', sql: 'SELECT 1' })
      await tool.sqlfill_exec_confirm({ profile: '本机验证库', sql: 'SELECT 2' })
      expect(runner.run).toHaveBeenCalledTimes(1)
    })
  })

  it('关闭探测时 profile 路径不多连一次', async () => {
    const home = makeProfileHome()
    const runner = readRunner()
    const tool = makeTool({ runner, probeProfiles: false })

    await withHome(home, async () => {
      const first = await tool.sqlfill_exec_confirm({ profile: '本机验证库', sql: 'SELECT 1' })
      expect(first.reachable).toBeUndefined()
      expect(runner.run).not.toHaveBeenCalled()
    })
  })

  it('建连超时报「连库超时」，不能说成「查询超过 30 秒」', async () => {
    mysqlStub.factory = () => {
      throw Object.assign(new Error('connect ETIMEDOUT 82.156.212.243:3306'), { code: 'ETIMEDOUT' })
    }
    const result = await defaultRun({ connection, sql: 'SELECT 1', kind: 'read' })
    expect(result.ok).toBe(false)
    expect(result.code).toBe('TIMEOUT')
    expect(result.message).toContain('连库超时')
    expect(result.message).toContain(`${connection.host}:${connection.port}`)
    expect(result.message).not.toContain('查询超过')
  })

  it('服务端掐断的查询超时仍说「查询超过 30 秒」', async () => {
    mysqlStub.factory = () => {
      throw Object.assign(new Error('Query execution was interrupted'), { code: 'ER_QUERY_TIMEOUT' })
    }
    const result = await defaultRun({ connection, sql: 'SELECT SLEEP(35)', kind: 'read' })
    expect(result.code).toBe('TIMEOUT')
    expect(result.message).toBe('查询超过 30 秒，已被终止')
  })

  it('sqlfill_profiles 不探测时只回元信息，不建连', async () => {
    const home = makeProfileHome()
    const runner = readRunner()
    const tool = makeTool({ runner })

    await withHome(home, async () => {
      const listed = await tool.sqlfill_profiles({})
      expect(listed.ok).toBe(true)
      expect(listed.count).toBe(1)
      expect(listed.profiles[0]).toMatchObject({ name: '本机验证库', host: '127.0.0.1', user: 'deploy', database: 'ruoyicloud' })
      expect(listed.profiles[0].probe).toBeUndefined()
      expect(JSON.stringify(listed)).not.toContain('local-pass')
      expect(runner.run).not.toHaveBeenCalled()
    })
  })

  it('sqlfill_profiles 传 probe=true 时并发探一遍，死连接标出来', async () => {
    const home = makeProfileHome()
    const runner = { run: vi.fn(async () => ({ ok: false, code: 'CONNECT_FAILED', message: '连不上' })) }
    const tool = makeTool({ runner })

    await withHome(home, async () => {
      const listed = await tool.sqlfill_profiles({ probe: true })
      expect(listed.ok).toBe(true)
      expect(listed.profiles[0].probe).toMatchObject({ code: 'CONNECT_FAILED' })
      expect(runner.run).toHaveBeenCalledTimes(1)
    })
  })

  it('一条连接都没有时回空列表，不当错误', async () => {
    const home = mkdtempSync(path.join(tmpdir(), 'pyflow-empty-home-'))
    const tool = makeTool({ runner: readRunner() })
    await withHome(home, async () => {
      const listed = await tool.sqlfill_profiles({})
      expect(listed).toMatchObject({ ok: true, count: 0, profiles: [] })
    })
  })
})
