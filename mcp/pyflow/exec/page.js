// 确认页：纯 HTML + 内联 CSS，无脚本、无外链，CSP 只允许内联样式。
// 页面只做“看 SQL + 点批准/拒绝”，不接收密码，也不引入 Vue / element-plus-x。

const STATUS_TEXT = {
  approved: ['已批准', '请回到对话，带确认单 ID 继续调用；执行完成后本链接自动作废。'],
  denied: ['已拒绝', '这条 SQL 不会执行。'],
  used: ['已执行', '这张确认单已经用过了，不能再次执行。'],
  mismatch: ['已作废', 'SQL 或连接与确认单不一致，这张确认单已作废。'],
  expired: ['已过期', '确认单超过有效期，请重新发起。'],
  not_found: ['链接无效', '确认单不存在，可能已被清理，请重新发起。'],
  bad_token: ['链接无效', '确认令牌不匹配。'],
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

export function targetLabel(connection) {
  const c = connection || {}
  const db = c.database ? `/${c.database}` : ''
  return `${c.user || ''}@${c.host || ''}:${c.port || 3306}${db}`
}

function layout(title, body) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'self'">
<title>${escapeHtml(title)} · PyFlow</title>
<style>
:root { color-scheme: light dark; --bg:#f5f6f8; --card:#ffffff; --text:#1f2329; --muted:#646a73; --line:#e5e6eb; --brand:#2563eb; --danger:#d1242f; --ok:#1a7f37; }
@media (prefers-color-scheme: dark) { :root { --bg:#141414; --card:#1f1f1f; --text:#e8e8e8; --muted:#a0a0a0; --line:#333; --brand:#60a5fa; --danger:#ff7b72; --ok:#3fb950; } }
* { box-sizing: border-box; }
body { margin:0; padding:24px; background:var(--bg); color:var(--text); font:15px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif; }
main { max-width:760px; margin:0 auto; background:var(--card); border:1px solid var(--line); border-radius:14px; padding:28px; }
.brand { display:flex; justify-content:space-between; align-items:center; gap:12px; margin-bottom:18px; }
.brand b { font-size:14px; letter-spacing:.08em; color:var(--muted); font-weight:600; }
.badge { display:inline-block; padding:3px 10px; border-radius:999px; font-size:13px; font-weight:600; }
.badge.read { background:rgba(37,99,235,.12); color:var(--brand); }
.badge.write { background:rgba(209,36,47,.12); color:var(--danger); }
h1 { font-size:22px; margin:0 0 6px; }
.sub { color:var(--muted); margin:0 0 20px; }
dl { display:grid; grid-template-columns:96px 1fr; gap:8px 12px; margin:0 0 18px; font-size:14px; }
dt { color:var(--muted); }
dd { margin:0; word-break:break-all; }
h2 { font-size:14px; margin:0 0 8px; color:var(--muted); font-weight:600; }
pre { margin:0 0 18px; padding:14px; background:var(--bg); border:1px solid var(--line); border-radius:10px; overflow:auto; font:13px/1.55 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; white-space:pre-wrap; word-break:break-word; max-height:340px; }
.warn { padding:12px 14px; border-radius:10px; background:rgba(209,36,47,.09); color:var(--danger); font-size:14px; margin-bottom:18px; }
.actions { display:flex; gap:12px; flex-wrap:wrap; margin-top:8px; }
button { appearance:none; border:1px solid transparent; border-radius:10px; padding:10px 20px; font-size:15px; font-weight:600; cursor:pointer; }
button.primary { background:var(--brand); color:#fff; }
button.ghost { background:transparent; color:var(--muted); border-color:var(--line); }
button.deny { background:transparent; color:var(--danger); border-color:var(--danger); }
.foot { margin-top:20px; color:var(--muted); font-size:12px; }
.state { padding:14px 16px; border-radius:10px; font-size:14px; margin:16px 0; }
.state.ok { background:rgba(26,127,55,.1); color:var(--ok); }
.state.bad { background:rgba(209,36,47,.1); color:var(--danger); }
code { font:13px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; }
</style>
</head>
<body><main>${body}</main></body>
</html>`
}

const kindLabel = (kind) => (kind === 'write' ? '写操作' : '查询')

export function renderConfirmPage(record) {
  const sql = String(record.sql || '')
  const shown = sql.length > 8000 ? `${sql.slice(0, 8000)}\n…（已截断，共 ${sql.length} 字符）` : sql
  const write = record.kind === 'write'
  const expires = new Date(record.expiresAt).toISOString().replace('T', ' ').slice(0, 19)
  return layout('确认执行 SQL', `
<div class="brand"><b>PYFLOW · MCP</b><span class="badge ${write ? 'write' : 'read'}">${kindLabel(record.kind)}</span></div>
<h1>确认执行 SQL</h1>
<p class="sub">MCP 客户端发起了这次执行。请在看清目标库和语句后决定。</p>
<dl>
  <dt>目标</dt><dd>${escapeHtml(targetLabel(record.connection))}</dd>
  ${record.profileLabel ? `<dt>来源</dt><dd>本机连接「${escapeHtml(record.profileLabel)}」</dd>` : ''}
  ${record.probe ? `<dt>探测</dt><dd class="warn">连不上（${escapeHtml(record.probe.code)}）：${escapeHtml(record.probe.message)}</dd>` : ''}
  <dt>用途</dt><dd>${escapeHtml(record.purpose || '未填写')}</dd>
  <dt>语句类型</dt><dd>${escapeHtml((record.keyword || '').toUpperCase())} · ${kindLabel(record.kind)}</dd>
  <dt>确认单</dt><dd><code>${escapeHtml(record.id)}</code></dd>
</dl>
<h2>SQL</h2>
<pre>${escapeHtml(shown)}</pre>
${write ? '<div class="warn">这是写操作：执行后会立即提交，无法在 PyFlow 里回滚。</div>' : ''}
<form method="post" action="/confirm/${escapeHtml(record.id)}">
  <input type="hidden" name="token" value="${escapeHtml(record.token)}">
  <div class="actions">
    <button class="primary" type="submit" name="decision" value="approve">${write ? '批准并执行' : '批准查询'}</button>
    <button class="deny" type="submit" name="decision" value="deny">拒绝</button>
  </div>
</form>
<p class="foot">一次性链接，有效期至 ${escapeHtml(expires)} UTC。页面不会保存密码。</p>`)
}

export function renderStatusPage(reason, extra = {}) {
  const [title, text] = STATUS_TEXT[reason] || STATUS_TEXT.not_found
  const bad = ['denied', 'expired', 'not_found', 'bad_token'].includes(reason)
  return layout(title, `
<div class="brand"><b>PYFLOW · MCP</b></div>
<h1>${escapeHtml(title)}</h1>
<div class="state ${bad ? 'bad' : 'ok'}">${escapeHtml(text)}</div>
${extra.confirmId ? `<p class="sub">确认单 ID：<code>${escapeHtml(extra.confirmId)}</code></p>` : ''}
<p class="foot">可以直接关闭本页。</p>`)
}

export function renderNotFoundPage() {
  return renderStatusPage('not_found')
}
