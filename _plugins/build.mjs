/**
 * 插件站构建 —— 把 _plugins/ 打成能直接甩到 GitHub Pages 的静态站。
 *
 * 布局照着 coolma 的做法来：一个仓库挂多个站点，每包一个目录，首页和资源都在自己目录里。
 * 这样每个插件有自己的 origin 路径，互不干扰，新加插件不用改已有插件的地址。
 *
 *   pyflow-plugins/
 *   ├── index.json            # 市场索引，壳只拉这一个
 *   ├── sdk/pyflow.js         # 插件共用 SDK
 *   └── <id>/index.html …     # 一个插件一个目录
 *
 * 用法：
 *   node _plugins/build.mjs                                   # 本地预览，base 为空
 *   node _plugins/build.mjs --base /pyflow-plugins/           # 指定路径前缀
 *   node _plugins/build.mjs --out dist-plugins                # 改输出目录
 */
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = resolve(fileURLToPath(new URL('.', import.meta.url)))

const args = process.argv.slice(2)
const argOf = (name, fallback) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback
}

/** 末尾补斜杠，拼 `${base}${id}/` 时不会缺分隔符 */
const BASE = (() => {
  const raw = argOf('base', '')
  if (!raw) return ''
  return raw.endsWith('/') ? raw : `${raw}/`
})()

const OUT = resolve(argOf('out', join(HERE, 'dist')))

/** 不往产物里带的目录：依赖、构建缓存、编辑器临时文件 */
const SKIP = new Set(['node_modules', 'dist', '.git', '.cache', '.vscode'])

async function collectPlugins() {
  const entries = await readdir(HERE, { withFileTypes: true })
  const plugins = []

  for (const entry of entries) {
    if (!entry.isDirectory() || SKIP.has(entry.name) || entry.name.startsWith('.')) continue

    const dir = join(HERE, entry.name)
    const manifestPath = join(dir, 'manifest.json')
    const manifest = await readFile(manifestPath, 'utf8').then(JSON.parse).catch(() => null)

    // 没有 manifest 的目录（sdk、dist）不是插件，跳过
    if (!manifest) continue
    if (!manifest.id) throw new Error(`${entry.name}/manifest.json 缺 id`)
    if (manifest.id !== entry.name) {
      throw new Error(`${entry.name} 的目录名和 manifest.id (${manifest.id}) 不一致，发布后地址会错`)
    }

    plugins.push({ dir, manifest })
  }

  return plugins.sort((a, b) => a.manifest.id.localeCompare(b.manifest.id))
}

async function copyPlugin(src, id) {
  const dest = join(OUT, id)
  await cp(src, dest, {
    recursive: true,
    filter: (from) => {
      const name = from.slice(src.length + 1).split(/[\\/]/)[0]
      return !name || !SKIP.has(name)
    },
  })

  // 入口文件必须在，否则壳加载过去是一个 404 页面，报错信息看不出是缺文件
  const entry = await stat(join(dest, 'index.html')).catch(() => null)
  if (!entry?.isFile()) throw new Error(`${id} 缺 index.html`)
}

async function main() {
  await rm(OUT, { recursive: true, force: true })
  await mkdir(OUT, { recursive: true })

  const plugins = await collectPlugins()
  if (plugins.length === 0) throw new Error('_plugins/ 下一个插件都没找到')

  for (const { dir, manifest } of plugins) {
    await copyPlugin(dir, manifest.id)
    console.log(`  ${manifest.id.padEnd(18)} ${manifest.name}`)
  }

  // SDK 单独放一份，插件用 ../sdk/pyflow.js 引；改了 SDK 所有插件一起生效
  await cp(join(HERE, 'sdk'), join(OUT, 'sdk'), { recursive: true })

  /**
   * 索引只带壳需要的字段，url 由 base + id 拼出来。
   * 不把 url 写死在 manifest 里，是因为同一份插件既要能在 localhost 预览，
   * 也要能上 Pages —— 写死一次就得改两处。
   */
  const index = {
    version: 1,
    base: BASE || './',
    plugins: plugins.map(({ manifest }) => ({
      id: manifest.id,
      name: manifest.name,
      version: manifest.version || '0.0.0',
      description: manifest.description || '',
      trust: manifest.trust || 'community',
      capabilities: manifest.capabilities || [],
      minShell: manifest.minShell || '',
    })),
  }

  await writeFile(join(OUT, 'index.json'), `${JSON.stringify(index, null, 2)}\n`, 'utf8')

  /**
   * 站点首页。这不是给壳用的（壳只读 index.json），是给人看的：
   * 打开 Pages 地址至少能确认站是活的，还能点进单个插件。
   * 用内联样式，不引任何依赖 —— 这一页不该是另一个需要维护的构建产物。
   */
  const cards = index.plugins
    .map(
      (p) => `      <a class="card" href="./${p.id}/">
        <span class="name">${p.name}</span>
        <span class="meta">${p.id} · v${p.version} · ${p.trust === 'official' ? '官方' : '社区'}</span>
        <span class="desc">${p.description || ''}</span>
      </a>`,
    )
    .join('\n')

  await writeFile(
    join(OUT, 'index.html'),
    `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>PyFlow 插件站</title>
<style>
  :root { color-scheme: light dark; }
  body {
    margin: 0; padding: 40px 24px; max-width: 720px; margin-inline: auto;
    font: 14px/1.7 -apple-system, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif;
    color: #1d2129; background: #fff;
  }
  @media (prefers-color-scheme: dark) { body { color: #e5e6eb; background: #17171a; } }
  h1 { font-size: 20px; margin: 0 0 4px; }
  .lead { color: #86909c; font-size: 13px; margin: 0 0 24px; }
  .card {
    display: block; padding: 14px 16px; margin-bottom: 10px;
    border: 1px solid #e5e6eb; border-radius: 8px;
    text-decoration: none; color: inherit;
  }
  @media (prefers-color-scheme: dark) { .card { border-color: #2e2e32; } }
  .card:hover { border-color: #165dff; }
  .name { display: block; font-weight: 600; }
  .meta { display: block; color: #86909c; font-size: 12px; }
  .desc { display: block; color: #86909c; font-size: 12px; margin-top: 4px; }
  code { font-family: ui-monospace, Consolas, monospace; }
</style>
</head>
<body>
  <h1>PyFlow 插件站</h1>
  <p class="lead">
    壳从这里拉 <a href="./index.json">index.json</a> 拿插件清单。改插件只需重新发布这一站，不用重新打包壳。
  </p>
${cards}
</body>
</html>
`,
    'utf8',
  )

  // Pages 默认跑 Jekyll，下划线开头的文件会被吞掉；.nojekyll 直接关掉
  await writeFile(join(OUT, '.nojekyll'), '', 'utf8')

  console.log(`\n产物：${OUT}`)
  console.log(`插件 ${plugins.length} 个，base=${index.base}`)
}

main().catch((err) => {
  console.error(`构建失败：${err.message}`)
  process.exit(1)
})
