import { createCipheriv, randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { listProfiles, pyflowHome, readMasterKey, resolveProfile } from '../../mcp/pyflow/exec/profiles.js'

const KEY = Buffer.alloc(32, 7)
const AAD = 'pyflow.ai.settings.v1'
const homes = []

const seal = (text, key = KEY) => {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  cipher.setAAD(Buffer.from(AAD))
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
  return `v1:${Buffer.concat([nonce, body, cipher.getAuthTag()]).toString('base64')}`
}

const makeHome = () => {
  const home = mkdtempSync(path.join(tmpdir(), 'pyflow-home-'))
  homes.push(home)
  writeFileSync(path.join(home, 'settings.key'), Buffer.concat([Buffer.from('RAW1\n'), KEY]))
  return home
}

// node:sqlite 在 jsdom 环境下会被 vite 当成待打包模块，改成子进程建库
const writeDb = (home, rows) => {
  const file = path.join(home, 'sqlfill.sqlite3')
  const script = `
const { DatabaseSync } = require('node:sqlite')
const [file, rowsJson] = process.argv.slice(1)
const rows = JSON.parse(rowsJson)
const db = new DatabaseSync(file)
db.exec("CREATE TABLE mysql_conns (id TEXT PRIMARY KEY, name TEXT NOT NULL, host TEXT NOT NULL, port INTEGER NOT NULL, user TEXT NOT NULL, password TEXT NOT NULL, database TEXT NOT NULL DEFAULT '', ssl_mode TEXT NOT NULL DEFAULT 'auto', ssl_ca TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)")
const insert = db.prepare('INSERT INTO mysql_conns VALUES (?,?,?,?,?,?,?,?,?,?,?)')
rows.forEach((row, index) => {
  insert.run(row.id, row.name, row.host || '127.0.0.1', row.port || 3306, row.user || 'deploy', row.password, row.database || 'ruoyicloud', row.sslMode || 'auto', row.sslCa || '', 1, 1000 - index)
})
db.close()
`
  const prepared = rows.map((row) => ({ ...row, password: row.password === undefined ? seal('secret-pass') : row.password }))
  execFileSync(process.execPath, ['-e', script, file, JSON.stringify(prepared)], { stdio: 'pipe' })
}

afterEach(() => {
  homes.splice(0)
})

describe('本机连接复用：主密钥', () => {
  it('RAW1 前缀直接拿到 32 字节密钥', () => {
    const home = makeHome()
    const result = readMasterKey(home)
    expect(result.ok).toBe(true)
    expect(result.key).toHaveLength(32)
  })

  it('没有 key 文件时报 PROFILE_UNREADABLE', () => {
    const home = mkdtempSync(path.join(tmpdir(), 'pyflow-home-'))
    homes.push(home)
    expect(readMasterKey(home).code).toBe('PROFILE_UNREADABLE')
  })

  it('DPAPI 前缀在非 Windows 环境明确报错，不静默降级', () => {
    const home = mkdtempSync(path.join(tmpdir(), 'pyflow-home-'))
    homes.push(home)
    writeFileSync(path.join(home, 'settings.key'), Buffer.from('DPAPI1\nxxxx'))
    const result = readMasterKey(home)
    expect(result.ok).toBe(false)
    expect(result.code).toBe('PROFILE_UNREADABLE')
    expect(result.message).toContain('DPAPI')
  })

  it('Windows 上手上有 DPAPI 能力时能解出主密钥', () => {
    const home = mkdtempSync(path.join(tmpdir(), 'pyflow-home-'))
    homes.push(home)
    writeFileSync(path.join(home, 'settings.key'), Buffer.concat([Buffer.from('DPAPI1\n'), Buffer.alloc(80, 3)]))
    const seen = []
    const result = readMasterKey(home, {
      dpapi: (blob) => {
        seen.push(blob.length)
        return Buffer.alloc(32, 11)
      },
    })
    expect(result.ok).toBe(true)
    expect(result.key.length).toBe(32)
    expect(seen).toEqual([80])
  })

  it('DPAPI 解出来的长度不对时报错', () => {
    const home = mkdtempSync(path.join(tmpdir(), 'pyflow-home-'))
    homes.push(home)
    writeFileSync(path.join(home, 'settings.key'), Buffer.concat([Buffer.from('DPAPI1\n'), Buffer.alloc(64, 4)]))
    const result = readMasterKey(home, { dpapi: () => Buffer.alloc(16, 1) })
    expect(result.code).toBe('PROFILE_UNREADABLE')
    expect(result.message).toContain('长度')
  })

  it('DPAPI 解密抛错时降级成明确报错，不抛出', () => {
    const home = mkdtempSync(path.join(tmpdir(), 'pyflow-home-'))
    homes.push(home)
    writeFileSync(path.join(home, 'settings.key'), Buffer.concat([Buffer.from('DPAPI1\n'), Buffer.alloc(72, 6)]))
    const result = readMasterKey(home, {
      dpapi: () => {
        throw new Error('ProtectedData 拒绝访问')
      },
    })
    expect(result.ok).toBe(false)
    expect(result.code).toBe('PROFILE_UNREADABLE')
    expect(result.message).toContain('DPAPI')
  })

  it('解出来的密钥会缓存，同一个密文不再起第二次进程', () => {
    const home = mkdtempSync(path.join(tmpdir(), 'pyflow-home-'))
    homes.push(home)
    writeFileSync(path.join(home, 'settings.key'), Buffer.concat([Buffer.from('DPAPI1\n'), Buffer.alloc(56, 8)]))
    let calls = 0
    const dpapi = () => {
      calls += 1
      return Buffer.alloc(32, 2)
    }
    expect(readMasterKey(home, { dpapi }).ok).toBe(true)
    expect(readMasterKey(home, { dpapi }).ok).toBe(true)
    expect(calls).toBe(1)
  })

  it('密钥长度不对时报错', () => {
    const home = mkdtempSync(path.join(tmpdir(), 'pyflow-home-'))
    homes.push(home)
    writeFileSync(path.join(home, 'settings.key'), Buffer.concat([Buffer.from('RAW1\n'), Buffer.alloc(16)]))
    expect(readMasterKey(home).code).toBe('PROFILE_UNREADABLE')
  })
})

describe('本机连接复用：解析 profile', () => {
  it('按名字取到连接，密码能解出来', async () => {
    const home = makeHome()
    await writeDb(home, [{ id: 'p1', name: '本地验证库', password: seal('Probe#2026Local') }])

    const result = await resolveProfile('本地验证库', home)
    expect(result.ok).toBe(true)
    expect(result.profile.name).toBe('本地验证库')
    expect(result.connection).toMatchObject({
      host: '127.0.0.1',
      port: 3306,
      user: 'deploy',
      password: 'Probe#2026Local',
      database: 'ruoyicloud',
      sslMode: 'auto',
      ssl: null,
    })
  })

  it('按 id 取连接', async () => {
    const home = makeHome()
    await writeDb(home, [{ id: 'abc123', name: '本地验证库' }])
    const result = await resolveProfile('abc123', home)
    expect(result.ok).toBe(true)
    expect(result.profile.id).toBe('abc123')
  })

  it('找不到时报 PROFILE_NOT_FOUND', async () => {
    const home = makeHome()
    await writeDb(home, [{ id: 'p1', name: '本地验证库' }])
    const result = await resolveProfile('不存在的库', home)
    expect(result.code).toBe('PROFILE_NOT_FOUND')
  })

  it('同名多条时报 PROFILE_AMBIGUOUS 并给出候选', async () => {
    const home = makeHome()
    await writeDb(home, [
      { id: 'a', name: '重复名' },
      { id: 'b', name: '重复名' },
    ])
    const result = await resolveProfile('重复名', home)
    expect(result.code).toBe('PROFILE_AMBIGUOUS')
    expect(result.candidates.map((item) => item.id)).toEqual(['a', 'b'])
  })

  it('主密钥换过时密码解不开，报 PROFILE_UNREADABLE', async () => {
    const home = makeHome()
    await writeDb(home, [{ id: 'p1', name: '旧连接', password: seal('old-pass', Buffer.alloc(32, 9)) }])
    const result = await resolveProfile('旧连接', home)
    expect(result.code).toBe('PROFILE_UNREADABLE')
    expect(result.message).toContain('主密钥')
  })

  it('profile 表不存在时报 PROFILE_NOT_FOUND，不抛异常', async () => {
    const home = makeHome()
    const result = await resolveProfile('任意', home)
    expect(result.code).toBe('PROFILE_NOT_FOUND')
  })

  it('sslMode=require 时要求 TLS 但不校验', async () => {
    const home = makeHome()
    await writeDb(home, [{ id: 'p1', name: '要 TLS', sslMode: 'require' }])
    const result = await resolveProfile('要 TLS', home)
    expect(result.ok).toBe(true)
    expect(result.connection.ssl).toEqual({ rejectUnauthorized: false })
  })

  it('sslMode=verify 缺 CA 时报错，不降级成明文', async () => {
    const home = makeHome()
    await writeDb(home, [{ id: 'p1', name: '要校验', sslMode: 'verify', sslCa: '/no/such/ca.pem' }])
    const result = await resolveProfile('要校验', home)
    expect(result.ok).toBe(false)
    expect(result.code).toBe('PROFILE_UNREADABLE')
  })

  it('listProfiles 不回密码', async () => {
    const home = makeHome()
    await writeDb(home, [{ id: 'p1', name: '本地验证库' }])
    const result = await listProfiles(home)
    expect(result.ok).toBe(true)
    expect(result.profiles[0]).toMatchObject({ id: 'p1', name: '本地验证库', host: '127.0.0.1' })
    expect(JSON.stringify(result)).not.toContain('secret-pass')
    expect(JSON.stringify(result)).not.toContain('v1:')
  })
})

describe('配置目录指针', () => {
  const makeBase = () => {
    const base = mkdtempSync(path.join(tmpdir(), 'pyflow-pointer-'))
    homes.push(base)
    return base
  }
  const withoutEnv = (fn) => {
    const previous = process.env.PYFLOW_HOME
    delete process.env.PYFLOW_HOME
    try {
      return fn()
    } finally {
      if (previous !== undefined) process.env.PYFLOW_HOME = previous
    }
  }

  it('没有指针时用 ~/.pyflow', () => {
    withoutEnv(() => {
      const base = makeBase()
      expect(pyflowHome(base)).toBe(path.join(base, '.pyflow'))
    })
  })

  it('读桌面写的指针，跟着切目录', () => {
    withoutEnv(() => {
      const base = makeBase()
      const target = path.join(base, 'alt')
      writeFileSync(path.join(base, '.pyflow-current'), `${target}\n`)
      expect(pyflowHome(base)).toBe(target)
    })
  })

  it('PYFLOW_HOME 优先于指针', () => {
    const base = makeBase()
    writeFileSync(path.join(base, '.pyflow-current'), path.join(base, 'alt'))
    const previous = process.env.PYFLOW_HOME
    process.env.PYFLOW_HOME = path.join(base, 'env-home')
    try {
      expect(pyflowHome(base)).toBe(path.join(base, 'env-home'))
    } finally {
      if (previous === undefined) delete process.env.PYFLOW_HOME
      else process.env.PYFLOW_HOME = previous
    }
  })

  it('指针是相对路径时当没有', () => {
    withoutEnv(() => {
      const base = makeBase()
      writeFileSync(path.join(base, '.pyflow-current'), 'relative/x\n')
      expect(pyflowHome(base)).toBe(path.join(base, '.pyflow'))
    })
  })
})
