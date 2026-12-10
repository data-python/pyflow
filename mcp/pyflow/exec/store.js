// 确认单存储：只放内存，不落盘。确认单绑定 SQL 与连接指纹，
// 一次批准只能消费一次，过期或已消费都不能重放。

import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'

export const DEFAULT_TTL_MS = 5 * 60 * 1000
export const DEFAULT_MAX_PENDING = 20

const sha256 = (text) => createHash('sha256').update(text).digest('hex')

function fingerprint(sql, connection) {
  const c = connection || {}
  const ssl = c.ssl || null
  const sslPrint = ssl
    ? createHash('sha256')
      .update(JSON.stringify({ ca: ssl.ca || '', rejectUnauthorized: Boolean(ssl.rejectUnauthorized) }))
      .digest('hex')
    : ''
  const conn = JSON.stringify({
    host: c.host || '',
    port: c.port || 3306,
    user: c.user || '',
    password: c.password || '',
    database: c.database || '',
    sslMode: c.sslMode || 'auto',
    sslPrint,
  })
  return sha256(`${String(sql).trim()}\n${conn}`)
}

function sameSecret(a, b) {
  const x = Buffer.from(String(a || ''))
  const y = Buffer.from(String(b || ''))
  return x.length === y.length && timingSafeEqual(x, y)
}

export function createConfirmStore({
  ttlMs = DEFAULT_TTL_MS,
  maxPending = DEFAULT_MAX_PENDING,
  now = Date.now,
} = {}) {
  const items = new Map()

  function sweep() {
    const stamp = now()
    for (const [id, record] of items) {
      if (record.status === 'pending' && stamp > record.expiresAt) record.status = 'expired'
      if (record.status !== 'pending' && stamp > record.expiresAt + ttlMs) items.delete(id)
    }
  }

  function pendingCount() {
    let count = 0
    for (const record of items.values()) if (record.status === 'pending') count += 1
    return count
  }

  return {
    create({ sql, connection, kind, keyword, purpose, profileLabel, probe }) {
      sweep()
      if (pendingCount() >= maxPending) return { ok: false, reason: 'too_many' }
      const id = randomUUID()
      const token = randomBytes(24).toString('base64url')
      const record = {
        id,
        token,
        sql,
        connection,
        kind,
        keyword,
        purpose: purpose || '',
        profileLabel: profileLabel || '',
        // 只留结论，不留连接；确认页据此提醒「这条本机连接上次探测连不上」
        probe: probe && !probe.ok ? { code: probe.code || 'CONNECT_FAILED', message: probe.message || '' } : null,
        status: 'pending',
        createdAt: now(),
        expiresAt: now() + ttlMs,
        decidedAt: null,
        usedAt: null,
      }
      items.set(id, record)
      return { ok: true, record }
    },

    inspect(id, token) {
      sweep()
      const record = items.get(id)
      if (!record) return { ok: false, reason: 'not_found' }
      if (token !== undefined && !sameSecret(token, record.token)) {
        return { ok: false, reason: 'bad_token' }
      }
      return { ok: true, record }
    },

    decide(id, token, decision) {
      const viewed = this.inspect(id, token)
      if (!viewed.ok) return viewed
      const record = viewed.record
      if (record.status !== 'pending') return { ok: false, reason: record.status }
      record.status = decision === 'approve' ? 'approved' : 'denied'
      record.decidedAt = now()
      return { ok: true, record }
    },

    consume(id, { sql, connection }) {
      const viewed = this.inspect(id)
      if (!viewed.ok) return viewed
      const record = viewed.record
      if (record.status !== 'approved') return { ok: false, reason: record.status }
      if (fingerprint(sql, connection) !== fingerprint(record.sql, record.connection)) {
        record.status = 'mismatch'
        return { ok: false, reason: 'mismatch' }
      }
      record.status = 'used'
      record.usedAt = now()
      return { ok: true, record }
    },

    get ttlMs() {
      return ttlMs
    },

    get size() {
      return items.size
    },
  }
}
