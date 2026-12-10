// 复用桌面端「SQL 填充」页保存的 MySQL 连接：读 ~/.pyflow/sqlfill.sqlite3，
// 用同一把主密钥（~/.pyflow/settings.key）解出密码。只读打开，不写回、不外传。

import { createDecipheriv, createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import path from 'node:path'

// 与 pyapp/p11_ai_settings.py 保持一致
const AAD = Buffer.from('pyflow.ai.settings.v1')
const KEY_FILE = 'settings.key'
// 与 pyapp/p11_ai_settings.py 的 DPAPI entropy 保持一致，少一字节都解不开
const DPAPI_ENTROPY = 'pyflow-settings-key-v1'
const DB_FILE = 'sqlfill.sqlite3'
const TABLE = 'mysql_conns'
// node:sqlite 是 Node 内置模块，用 createRequire 拿，避免被 Vite/Vitest 当依赖内联
const nativeRequire = createRequire(import.meta.url)

// 桌面切换配置目录时写这个指针（位置本身不随 home 变），MCP 靠它跟过去
const POINTER_FILE = '.pyflow-current'
const MAX_POINTER_CHARS = 4096


function readPointer(base) {
  try {
    const raw = readFileSync(path.join(base, POINTER_FILE), 'utf8').slice(0, MAX_POINTER_CHARS).trim()
    if (!raw || !path.isAbsolute(raw)) return ''
    return raw
  } catch {
    return ''
  }
}


export function pyflowHome(base = homedir()) {
  const env = process.env.PYFLOW_HOME
  if (env) return env
  return readPointer(base) || path.join(base, '.pyflow')
}

function unreadable(message) {
  return { ok: false, code: 'PROFILE_UNREADABLE', message }
}

// DPAPI 解一次要起一个 PowerShell，按密文摘要缓存，别每次查连接都等半秒
const dpapiCache = new Map()

function dpapiScript(payload) {
  return [
    `$entropy = [Text.Encoding]::UTF8.GetBytes('${DPAPI_ENTROPY}')`,
    `$blob = [Convert]::FromBase64String('${payload}')`,
    "$plain = [Security.Cryptography.ProtectedData]::Unprotect($blob, $entropy, 'CurrentUser')",
    '[Convert]::ToBase64String($plain)',
  ].join('; ')
}

// Windows 上主密钥是 CryptProtectData 保护的，只有同一个用户能解。
// 桌面用 ctypes 调 crypt32，这里借 PowerShell 走同一个 API，不再需要桌面先导出明文。
function unprotectViaPowerShell(blob) {
  if (process.platform !== 'win32') return null
  const output = execFileSync(
    'powershell.exe',
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', dpapiScript(blob.toString('base64'))],
    { encoding: 'utf8', timeout: 15000, windowsHide: true },
  )
  const text = String(output || '').trim()
  if (!text) return null
  return Buffer.from(text, 'base64')
}

export function readMasterKey(home = pyflowHome(), options = {}) {
  const file = path.join(home, KEY_FILE)
  if (!existsSync(file)) return unreadable('本机没有 settings.key，读不到连接密码')

  let blob = null
  try {
    blob = readFileSync(file)
  } catch {
    return unreadable('settings.key 读不了')
  }
  if (blob.subarray(0, 5).toString('latin1') === 'RAW1\n') {
    const raw = blob.subarray(5)
    if (raw.length !== 32) return unreadable('本机主密钥长度不对')
    return { ok: true, key: raw }
  }
  if (blob.subarray(0, 7).toString('latin1') === 'DPAPI1\n') {
    const sealed = blob.subarray(7)
    const digest = createHash('sha256').update(sealed).digest('hex')
    const cached = dpapiCache.get(digest)
    if (cached) return { ok: true, key: cached }

    const unprotect = options.dpapi || unprotectViaPowerShell
    let key = null
    try {
      key = unprotect(sealed)
    } catch {
      key = null
    }
    if (!key) {
      return unreadable('Windows 主密钥受 DPAPI 保护，只有同一个 Windows 用户能解；解不开就改传 connection')
    }
    if (key.length !== 32) return unreadable('本机主密钥长度不对')
    dpapiCache.set(digest, key)
    return { ok: true, key }
  }
  return unreadable('本机主密钥格式无法识别')
}

export function decryptSecret(value, key) {
  if (typeof value !== 'string' || !value.startsWith('v1:')) throw new Error('密文格式无法识别')
  const payload = Buffer.from(value.slice(3), 'base64')
  if (payload.length < 12 + 16) throw new Error('密文长度不对')
  const nonce = payload.subarray(0, 12)
  const body = payload.subarray(12)
  const tag = body.subarray(body.length - 16)
  const data = body.subarray(0, body.length - 16)
  const decipher = createDecipheriv('aes-256-gcm', key, nonce)
  decipher.setAAD(AAD)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8')
}

function openDb(home) {
  const file = path.join(home, DB_FILE)
  if (!existsSync(file)) return null
  let sqlite = null
  try {
    sqlite = nativeRequire('node:sqlite')
  } catch {
    return null
  }
  try {
    return new sqlite.DatabaseSync(file, { readOnly: true })
  } catch {
    return null
  }
}

// 桌面的三档：auto 交给驱动、require 强 TLS 不校验、verify 校验证书链
function sslOptions(sslMode, sslCa, home) {
  const mode = String(sslMode || 'auto').toLowerCase()
  if (mode === 'auto') return { ok: true, ssl: null }
  if (mode !== 'require' && mode !== 'verify') {
    return { ok: false, code: 'PROFILE_UNREADABLE', message: `不认识的 sslMode：${mode}` }
  }
  if (mode === 'require') return { ok: true, ssl: { rejectUnauthorized: false } }

  const caPath = String(sslCa || '').trim()
  const resolved = caPath ? path.resolve(caPath.startsWith('~') ? path.join(homedir(), caPath.slice(1)) : caPath) : ''
  if (!resolved || !existsSync(resolved)) {
    return { ok: false, code: 'PROFILE_UNREADABLE', message: '这个连接要求校验证书链，但找不到 CA 文件' }
  }
  try {
    return { ok: true, ssl: { ca: readFileSync(resolved, 'utf8'), rejectUnauthorized: true } }
  } catch {
    return { ok: false, code: 'PROFILE_UNREADABLE', message: 'CA 文件读不了' }
  }
}

function toConnection(row, key, home) {
  const host = String(row.host || '').trim()
  const user = String(row.user || '').trim()
  if (!host || !user) return unreadable('这条连接缺少 host 或 user')
  const port = Number(row.port)
  if (!Number.isInteger(port) || port < 1 || port > 65535) return unreadable('这条连接的端口不对')

  let password = ''
  try {
    password = decryptSecret(row.password, key)
  } catch {
    return unreadable('连接密码解不开，可能主密钥变过；请在桌面端重新保存这条连接')
  }

  const mode = String(row.ssl_mode || 'auto').toLowerCase()
  const ssl = sslOptions(mode, row.ssl_ca, home)
  if (!ssl.ok) return ssl

  return {
    ok: true,
    profile: { id: String(row.id), name: String(row.name || ''), sslMode: mode },
    connection: {
      host,
      port,
      user,
      password,
      database: String(row.database || ''),
      sslMode: mode,
      ssl: ssl.ssl,
    },
  }
}

export async function listProfiles(home = pyflowHome()) {
  const db = await openDb(home)
  if (!db) return { ok: false, code: 'PROFILE_NOT_FOUND', message: '本机没有可读的连接表' }
  try {
    const rows = db
      .prepare(`SELECT id, name, host, port, user, database, ssl_mode FROM ${TABLE} ORDER BY updated_at DESC`)
      .all()
    return {
      ok: true,
      profiles: rows.map((row) => ({
        id: String(row.id),
        name: String(row.name || ''),
        host: String(row.host || ''),
        port: Number(row.port),
        user: String(row.user || ''),
        database: String(row.database || ''),
        sslMode: String(row.ssl_mode || 'auto'),
      })),
    }
  } catch {
    return { ok: false, code: 'PROFILE_NOT_FOUND', message: '连接表结构不对' }
  } finally {
    db.close()
  }
}

export async function resolveProfile(ref, home = pyflowHome()) {
  const wanted = typeof ref === 'string' ? ref.trim() : ''
  if (!wanted) return { ok: false, code: 'PROFILE_NOT_FOUND', message: 'profile 不能为空' }

  const key = readMasterKey(home)
  if (!key.ok) return key

  const db = await openDb(home)
  if (!db) return { ok: false, code: 'PROFILE_NOT_FOUND', message: '本机没有可读的连接表' }

  try {
    const byId = db.prepare(`SELECT * FROM ${TABLE} WHERE id = ?`).get(wanted)
    if (byId) return toConnection(byId, key.key, home)

    const byName = db.prepare(`SELECT * FROM ${TABLE} WHERE name = ?`).all(wanted)
    if (byName.length === 1) return toConnection(byName[0], key.key, home)
    if (byName.length > 1) {
      return {
        ok: false,
        code: 'PROFILE_AMBIGUOUS',
        message: `有 ${byName.length} 条同名连接，请改用 id`,
        candidates: byName.map((row) => ({ id: String(row.id), name: String(row.name || '') })),
      }
    }
    return { ok: false, code: 'PROFILE_NOT_FOUND', message: `找不到名为「${wanted}」的本机连接` }
  } catch {
    return { ok: false, code: 'PROFILE_NOT_FOUND', message: '连接表读取失败' }
  } finally {
    db.close()
  }
}
