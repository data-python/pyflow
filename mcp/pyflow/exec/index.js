// MCP 执行工具：两阶段显式确认。
// 第一次调用只建确认单并返回确认页地址；用户批准后，带 confirmId 再调一次才真正连库。

import { performance } from 'node:perf_hooks'
import { cell, classifySql, MAX_ROWS, MAX_SQL_CHARS } from './sql.js'
import { createConfirmStore } from './store.js'
import { createConfirmServer } from './server.js'
import { listProfiles, resolveProfile } from './profiles.js'

const MAX_SAMPLE_ROWS = 10
const SUMMARY_CHARS = 2600
const QUERY_TIMEOUT_MS = 30000
const CONNECT_TIMEOUT_MS = 5000

const fail = (code, message, extra = {}) => ({ ok: false, code, message, ...extra })

export function normalizeConnection(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const host = typeof raw.host === 'string' ? raw.host.trim() : ''
  if (!host || host.length > 255) return null
  const port = raw.port === undefined || raw.port === null ? 3306 : Number(raw.port)
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null
  const user = typeof raw.user === 'string' ? raw.user.trim() : ''
  if (!user || user.length > 100) return null
  const password = typeof raw.password === 'string' ? raw.password : ''
  if (password.length > 512) return null
  const database = typeof raw.database === 'string' ? raw.database.trim() : ''
  if (database.length > 64) return null
  return { host, port, user, password, database }
}

export function targetLabel(connection) {
  const c = connection || {}
  return `${c.user}@${c.host}:${c.port}${c.database ? `/${c.database}` : ''}`
}

const CONFIRM_ERRORS = {
  not_found: ['CONFIRM_NOT_FOUND', '确认单不存在，请重新发起'],
  bad_token: ['CONFIRM_NOT_FOUND', '确认单不存在，请重新发起'],
  pending: ['CONFIRM_PENDING', '确认页还没有批准，请让用户先完成确认'],
  denied: ['DECLINED', '用户拒绝了这次执行'],
  expired: ['CONFIRM_EXPIRED', '确认单已过期，请重新发起'],
  used: ['CONFIRM_USED', '确认单已经用过，不能重复执行'],
  mismatch: ['CONFIRM_MISMATCH', 'SQL 或连接与确认单不一致，本次不执行'],
  too_many: ['TOO_MANY_PENDING', '待确认的请求太多，请处理已有确认页'],
}

const MYSQL_ERRORS = {
  ER_ACCESS_DENIED_ERROR: 'AUTH_FAILED',
  ER_DBACCESS_DENIED_ERROR: 'AUTH_FAILED',
  ER_QUERY_TIMEOUT: 'TIMEOUT',
  ECONNREFUSED: 'CONNECT_FAILED',
  ENOTFOUND: 'CONNECT_FAILED',
  EAI_AGAIN: 'CONNECT_FAILED',
  EHOSTUNREACH: 'CONNECT_FAILED',
  ETIMEDOUT: 'TIMEOUT',
  PROTOCOL_SEQUENCE_TIMEOUT: 'TIMEOUT',
}

// mysql2 的 query timeout 只做 inactive 判定：服务器闷头跑 SLEEP(35) 时它不会提前返回，
// 结果回来才报超时。只读查询靠服务端 max_execution_time（5.7.8+）真正掐断。
const SESSION_LIMIT_SQL = `SET SESSION max_execution_time = ${QUERY_TIMEOUT_MS}`

function execOnce(conn, sql) {
  return new Promise((resolve, reject) => {
    conn.query(sql, (error, result) => (error ? reject(error) : resolve(result)))
  })
}

// 认证失败等 fatal 状态下 mysql2 的 end 回调不会回来，不兜底就会把工具调用挂死。
function closeQuietly(conn, timeoutMs = 1000) {
  return new Promise((resolve) => {
    let done = false
    let timer = null
    const finish = () => {
      if (done) return
      done = true
      if (timer) clearTimeout(timer)
      resolve()
    }
    timer = setTimeout(() => {
      try {
        conn.destroy()
      } catch {
        // 已经断开就什么也不做
      }
      finish()
    }, timeoutMs)
    try {
      conn.end(finish)
    } catch {
      finish()
    }
  })
}

async function applySessionLimit(conn) {
  try {
    await execOnce(conn, SESSION_LIMIT_SQL)
  } catch (error) {
    // 老版本没有这个变量，退回到客户端超时
    if (error?.code !== 'ER_UNKNOWN_SYSTEM_VARIABLE') throw error
  }
}

export async function defaultRun({ connection, sql, kind }) {
  const started = performance.now()
  let conn = null
  let connectionError = null
  try {
    const { default: mysql } = await import('mysql2')
    conn = mysql.createConnection({
      host: connection.host,
      port: connection.port,
      user: connection.user,
      password: connection.password,
      database: connection.database || undefined,
      ...(connection.ssl ? { ssl: connection.ssl } : {}),
      connectTimeout: CONNECT_TIMEOUT_MS,
      multipleStatements: false,
      rowsAsArray: true,
      dateStrings: true,
      supportBigNumbers: true,
    })
    // mysql2 的连接级错误是 EventEmitter 的 'error'，不接住会直接把进程打崩；
    // 同时把它转成拒绝，避免只发 error 事件时 query 的 Promise 永远不落地。
    conn.on('error', (error) => {
      connectionError = error
    })
    let rejectFatal
    const fatal = new Promise((_, reject) => {
      rejectFatal = reject
    })
    const onFatal = (error) => rejectFatal(error)
    conn.once('error', onFatal)
    try {
      const outcome = (async () => {
        await applySessionLimit(conn)
        return kind === 'read' ? runRead(conn, sql, started) : runWrite(conn, sql, started)
      })()
      return await Promise.race([outcome, fatal])
    } finally {
      conn.removeListener('error', onFatal)
    }
  } catch (error) {
    const cause = error || connectionError
    const code = MYSQL_ERRORS[cause?.code] || 'MYSQL_ERROR'
    const raw = String(cause?.message || cause || 'MySQL 执行失败').slice(0, 300)
    // 建连超时和查询超时都会落到 ETIMEDOUT/TIMEOUT，文案要分开，否则「5 秒没连上」被说成「查询跑了 30 秒」
    let message = raw
    if (cause?.code === 'ER_QUERY_TIMEOUT') {
      message = `查询超过 ${QUERY_TIMEOUT_MS / 1000} 秒，已被终止`
    } else if (cause?.code === 'ETIMEDOUT') {
      message = `连库超时（${CONNECT_TIMEOUT_MS / 1000} 秒）：${connection.host}:${connection.port}`
    }
    return fail(code, message)
  } finally {
    if (conn) await closeQuietly(conn)
  }
}

// 读查询用流式 result 事件，凑满 MAX_ROWS 就销毁查询，避免 SELECT 大表把内存打爆。
function runRead(conn, sql, started) {
  return new Promise((resolve, reject) => {
    const rows = []
    const columns = []
    let settled = false
    let destroyed = false

    const finish = (payload) => {
      if (settled) return
      settled = true
      resolve({ ok: true, ...payload, applied: false, elapsedMs: Math.round(performance.now() - started) })
    }
    const fail = (error) => {
      if (settled) return
      settled = true
      reject(error)
    }

    let stream
    try {
      stream = conn.query({ sql, rowsAsArray: true, timeout: QUERY_TIMEOUT_MS }).stream()
    } catch (error) {
      fail(error)
      return
    }

    stream.on('fields', (fields) => {
      columns.splice(0, columns.length, ...fields.map((field) => field.name))
    })
    stream.on('data', (row) => {
      if (rows.length < MAX_ROWS) {
        rows.push(Array.isArray(row) ? row.map(cell) : [cell(row)])
        return
      }
      destroyed = true
      stream.destroy()
      finish({ columns, rows, rowCount: rows.length, truncated: true })
    })
    stream.on('end', () => finish({ columns, rows, rowCount: rows.length, truncated: false }))
    stream.on('error', (error) => {
      if (destroyed) return
      fail(error)
    })
  })
}

function runWrite(conn, sql, started) {
  return new Promise((resolve, reject) => {
    conn.query({ sql, timeout: QUERY_TIMEOUT_MS }, (error, result) => {
      if (error) {
        reject(error)
        return
      }
      resolve({
        ok: true,
        columns: [],
        rows: [],
        rowCount: 0,
        affectedRows: Number(result?.affectedRows || 0),
        changedRows: Number(result?.changedRows || 0),
        applied: true,
        elapsedMs: Math.round(performance.now() - started),
      })
    })
  })
}

function summarize(result) {
  const all = Array.isArray(result.rows) ? result.rows : []
  let take = Math.min(all.length, MAX_SAMPLE_ROWS)
  const build = (count) => ({
    columns: result.columns || [],
    rows: all.slice(0, count),
    rowCount: result.rowCount ?? all.length,
    rowsOmitted: Math.max(0, all.length - count),
    truncated: Boolean(result.truncated) || all.length > count,
    affectedRows: result.affectedRows ?? 0,
    changedRows: result.changedRows ?? 0,
    applied: Boolean(result.applied),
    elapsedMs: result.elapsedMs ?? 0,
  })
  let body = build(take)
  while (take > 0 && JSON.stringify(body).length > SUMMARY_CHARS) {
    take = Math.floor(take / 2)
    body = build(take)
  }
  if (JSON.stringify(body).length > SUMMARY_CHARS) {
    // 列名本身可能很长，30 个也能超上限，逐级再砍到 10、0
    body = { ...body, rows: [], rowsOmitted: all.length, truncated: true }
    for (const limit of [30, 10, 0]) {
      body = { ...body, columns: body.columns.slice(0, limit) }
      if (JSON.stringify(body).length <= SUMMARY_CHARS) break
    }
  }
  return body
}

// 探测 profile 是否连得上：借 defaultRun 跑一条 SELECT 1，
// 这样错误码（AUTH_FAILED / CONNECT_FAILED / TIMEOUT）与真实执行完全一致。
export async function probeProfile(runner, connection) {
  const result = await runner.run({ connection, sql: 'SELECT 1', kind: 'read' })
  if (result?.ok) return { ok: true }
  return {
    ok: false,
    code: result?.code || 'CONNECT_FAILED',
    message: String(result?.message || '连不上 MySQL').slice(0, 200),
  }
}

export function createExecTool({
  runner = { run: defaultRun },
  store = createConfirmStore(),
  confirmServer,
  probeProfiles = true,
  probeTtlMs = 60000,
} = {}) {
  const server = confirmServer || createConfirmServer({ store })
  // 死了的 profile 每次都等满超时太亏，按 id 缓存一小会儿
  const probeCache = new Map()

  async function cachedProbe(profileId, connection) {
    if (!probeProfiles) return null
    const hit = probeCache.get(profileId)
    if (hit && Date.now() - hit.at < probeTtlMs) return hit.result
    const result = await probeProfile(runner, connection)
    probeCache.set(profileId, { at: Date.now(), result })
    return result
  }

  async function resolveConnectionFromArgs(args) {
    const ref = typeof args.profile === 'string' ? args.profile.trim() : ''
    const given = args.connection !== undefined && args.connection !== null
    if (ref && given) {
      return { ok: false, code: 'INVALID_CONNECTION', message: 'profile 与 connection 只能给一个' }
    }
    if (ref) {
      const found = await resolveProfile(ref)
      if (!found.ok) return found
      const probe = await cachedProbe(found.profile.id, found.connection)
      return {
        ok: true,
        connection: found.connection,
        profileLabel: found.profile.name || found.profile.id,
        probe,
      }
    }
    const connection = normalizeConnection(args.connection)
    if (!connection) {
      return {
        ok: false,
        code: 'INVALID_CONNECTION',
        message: '需要 profile 或 connection（host、port(1-65535)、user、password、database）',
      }
    }
    return { ok: true, connection, profileLabel: '' }
  }

  async function sqlfill_profiles(args = {}) {
    const wantProbe = args.probe === true
    const listed = await listProfiles()
    // 还没存过任何连接时不算错：回空列表，模型据此提示用户去桌面加一条
    if (!listed.ok) {
      if (listed.code === 'PROFILE_NOT_FOUND') return { ok: true, count: 0, profiles: [] }
      return fail(listed.code, listed.message)
    }

    // 不探的时候是毫秒级；传 probe=true 会并发建连，死连接要等满建连超时
    const withState = wantProbe
      ? await Promise.all(listed.profiles.map(async (item) => {
          const found = await resolveProfile(item.id)
          if (!found.ok) return { ...item, probe: { code: found.code, message: found.message } }
          const probe = await cachedProbe(item.id, found.connection)
          return { ...item, probe: probe && !probe.ok ? { code: probe.code, message: probe.message } : null }
        }))
      : listed.profiles

    return { ok: true, count: withState.length, profiles: withState }
  }

  async function sqlfill_exec_confirm(args = {}) {
    const resolved = await resolveConnectionFromArgs(args)
    if (!resolved.ok) return fail(resolved.code, resolved.message, resolved.candidates ? { candidates: resolved.candidates } : {})
    const { connection, profileLabel } = resolved
    const sql = typeof args.sql === 'string' ? args.sql : ''
    if (!sql.trim()) return fail('EMPTY_SQL', 'sql 不能为空')
    if (sql.length > MAX_SQL_CHARS) return fail('SQL_TOO_LARGE', `SQL 超过 ${MAX_SQL_CHARS} 字符上限`)
    const purpose = typeof args.purpose === 'string' ? args.purpose.trim().slice(0, 200) : ''

    const info = classifySql(sql)
    if (info.statements > 1) return fail('MULTI_STATEMENT', '一次只能执行一条语句，禁止多语句')
    if (!info.statements) return fail('EMPTY_SQL', 'sql 里没有可执行的语句')

    const confirmId = typeof args.confirmId === 'string' ? args.confirmId.trim() : ''

    if (!confirmId) {
      const created = store.create({
        sql, connection, kind: info.kind, keyword: info.keyword, purpose, profileLabel,
        probe: resolved.probe,
      })
      if (!created.ok) {
        const [code, message] = CONFIRM_ERRORS[created.reason] || CONFIRM_ERRORS.too_many
        return fail(code, message)
      }
      await server.ensure()
      const confirmUrl = server.urlFor(created.record)
      return fail('NEED_CONFIRM', '已生成确认页，请用户批准后再带 confirmId 调用', {
        confirmId: created.record.id,
        confirmUrl,
        kind: info.kind,
        keyword: info.keyword,
        target: targetLabel(connection),
        ...(profileLabel ? { profile: profileLabel } : {}),
        ...(resolved.probe && !resolved.probe.ok
          ? { reachable: false, probe: { code: resolved.probe.code, message: resolved.probe.message } }
          : {}),
        sqlPreview: sql.length > 400 ? `${sql.slice(0, 400)}…` : sql,
        expiresInSec: Math.round(store.ttlMs / 1000),
      })
    }

    const consumed = store.consume(confirmId, { sql, connection })
    if (!consumed.ok) {
      const [code, message] = CONFIRM_ERRORS[consumed.reason] || CONFIRM_ERRORS.not_found
      return fail(code, message, { confirmId })
    }

    const result = await runner.run({ connection, sql, kind: info.kind })
    if (!result?.ok) {
      return fail(result?.code || 'MYSQL_ERROR', result?.message || 'MySQL 执行失败', {
        kind: info.kind,
        keyword: info.keyword,
        confirmId,
      })
    }
    return {
      ok: true,
      kind: info.kind,
      keyword: info.keyword,
      confirmId,
      target: targetLabel(connection),
      ...(profileLabel ? { profile: profileLabel } : {}),
      ...summarize(result),
    }
  }

  async function close() {
    await server.close()
  }

  return { sqlfill_profiles, sqlfill_exec_confirm, close }
}
