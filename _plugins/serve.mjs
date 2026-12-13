/**
 * 插件本地静态服务 —— 只给开发期用，生产走 GitHub Pages。
 *
 * 为什么不用 `python -m http.server`：
 * 1. Wujie 跨域加载子应用，要 fetch 它的 HTML，必须带 CORS 头；
 * 2. 主应用在 3000 / pywebview 的随机端口，和这里不同源，同源策略会拦。
 *
 * 用法：node _plugins/serve.mjs [端口]，默认 5180，根目录是 _plugins/，
 * 所以 demo-json2csv 的地址是 http://localhost:5180/demo-json2csv/
 */
import { createServer } from 'node:http'
import { readdir, readFile, stat } from 'node:fs/promises'
import { extname, join, normalize, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)))
const PORT = Number(process.argv[2] || 5180)

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
}

async function resolveFile(urlPath) {
  // normalize 之后再做前缀校验，防止 /../ 跳出 _plugins
  const safe = normalize(decodeURIComponent(urlPath.split('?')[0]))
  let target = join(ROOT, safe)

  if (!target.startsWith(ROOT)) return null

  const info = await stat(target).catch(() => null)
  if (info?.isDirectory()) target = join(target, 'index.html')

  const file = await stat(target).catch(() => null)
  return file?.isFile() ? target : null
}

/**
 * 动态索引：和 build.mjs 生成的 index.json 同结构，只是 base 指向本地。
 * 这样宿主页代码只有一套，dev 和线上走同一个解析逻辑。
 */
async function buildIndex() {
  const dirs = await readdir(ROOT, { withFileTypes: true })
  const plugins = []

  for (const d of dirs) {
    if (!d.isDirectory() || d.name.startsWith('.') || d.name === 'sdk') continue
    const manifest = await readFile(join(ROOT, d.name, 'manifest.json'), 'utf8')
      .then(JSON.parse)
      .catch(() => null)
    if (!manifest?.id) continue
    plugins.push({
      id: manifest.id,
      name: manifest.name,
      version: manifest.version || '0.0.0',
      description: manifest.description || '',
      trust: manifest.trust || 'community',
      capabilities: manifest.capabilities || [],
      minShell: manifest.minShell || '',
    })
  }

  return { version: 1, base: `http://localhost:${PORT}/`, plugins }
}

createServer(async (req, res) => {
  // 跨域是这条路的常态，不是例外：主应用和插件永远不同源。
  // 必须写在所有分支之前 —— index.json 那条也要带，否则壳连清单都拉不到。
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Headers', '*')
  res.setHeader('Cache-Control', 'no-store')

  if (req.method === 'OPTIONS') {
    res.writeHead(204).end()
    return
  }

  if ((req.url || '').split('?')[0] === '/index.json') {
    const body = JSON.stringify(await buildIndex(), null, 2)
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(body)
    return
  }

  const file = await resolveFile(req.url || '/')

  if (!file) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('404')
    return
  }

  const body = await readFile(file)
  res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream' })
  res.end(body)
}).listen(PORT, () => {
  console.log(`[plugins] http://localhost:${PORT}/  根目录 ${ROOT}`)
})
