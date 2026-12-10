// 本地确认页 HTTP 服务：只绑 127.0.0.1，随机端口，随 MCP 服务关闭而关闭。
// 路由只有 GET /confirm/:id 和 POST /confirm/:id，没有静态资源和其他 API。

import { createServer } from 'node:http'
import { renderConfirmPage, renderNotFoundPage, renderStatusPage } from './page.js'

const MAX_BODY = 64 * 1024

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = ''
    req.setEncoding('utf8')
    req.on('data', (chunk) => {
      body += chunk
      if (body.length > MAX_BODY) {
        reject(new Error('body too large'))
        req.destroy()
      }
    })
    req.on('end', () => resolve(body))
    req.on('error', reject)
  })
}

function sendHtml(res, status, html) {
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'self'",
  })
  res.end(html)
}

export function createConfirmServer({ store, host = '127.0.0.1' } = {}) {
  let server = null
  let baseUrl = ''
  let starting = null

  async function handle(req, res) {
    const url = new URL(req.url || '/', baseUrl || `http://${host}`)
    const match = url.pathname.match(/^\/confirm\/([0-9a-f-]{36})$/)
    if (!match) {
      sendHtml(res, 404, renderNotFoundPage())
      return
    }
    const id = match[1]

    if (req.method === 'GET') {
      const token = url.searchParams.get('token') || ''
      const viewed = store.inspect(id, token)
      if (!viewed.ok) {
        sendHtml(res, viewed.reason === 'bad_token' ? 403 : 404, renderStatusPage(viewed.reason, { confirmId: id }))
        return
      }
      if (viewed.record.status === 'pending') {
        sendHtml(res, 200, renderConfirmPage(viewed.record))
      } else {
        sendHtml(res, 200, renderStatusPage(viewed.record.status, { confirmId: id }))
      }
      return
    }

    if (req.method === 'POST') {
      let form
      try {
        form = new URLSearchParams(await readBody(req))
      } catch {
        sendHtml(res, 413, renderStatusPage('not_found'))
        return
      }
      const token = form.get('token') || ''
      const decision = form.get('decision')
      if (decision !== 'approve' && decision !== 'deny') {
        sendHtml(res, 400, renderStatusPage('not_found'))
        return
      }
      const decided = store.decide(id, token, decision)
      if (!decided.ok) {
        const status = decided.reason === 'bad_token' ? 403 : 409
        sendHtml(res, status, renderStatusPage(decided.reason, { confirmId: id }))
        return
      }
      sendHtml(res, 200, renderStatusPage(decided.record.status, { confirmId: id }))
      return
    }

    res.writeHead(405, { allow: 'GET, POST' })
    res.end()
  }

  async function start() {
    try {
      server = createServer((req, res) => {
        handle(req, res).catch(() => {
          if (!res.headersSent) sendHtml(res, 500, renderStatusPage('not_found'))
          else res.end()
        })
      })
      await new Promise((resolve, reject) => {
        server.once('error', reject)
        server.listen(0, host, () => {
          server.off('error', reject)
          resolve()
        })
      })
      const port = server.address().port
      baseUrl = `http://${host}:${port}`
      return baseUrl
    } catch (error) {
      server = null
      starting = null
      throw error
    }
  }

  function ensure() {
    if (baseUrl) return Promise.resolve(baseUrl)
    if (!starting) starting = start()
    return starting
  }

  function urlFor(record) {
    if (!baseUrl) throw new Error('confirm server not started')
    return `${baseUrl}/confirm/${record.id}?token=${encodeURIComponent(record.token)}`
  }

  async function close() {
    if (!server) return
    const target = server
    server = null
    baseUrl = ''
    starting = null
    await new Promise((resolve) => target.close(resolve))
  }

  return { ensure, urlFor, close }
}
