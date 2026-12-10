/**
 * 一键发布插件站到 GitHub Pages。
 *
 * 做的事：构建 → 在临时目录建一个只含产物的仓库 → 强推 gh-pages。
 * 为什么强推：这是产物库，历史没有价值，留着反而让克隆变慢；
 * 每次发布都是一份完整快照，旧文件不该残留（删掉的插件得跟着消失）。
 *
 * 用法：node _plugins/publish.mjs
 */
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = resolve(fileURLToPath(new URL('.', import.meta.url)))
const REPO = 'https://github.com/data-python/pyflow-plugins.git'
const BASE = 'https://data-python.github.io/pyflow-plugins/'

const run = (cmd, args, cwd) =>
  execFileSync(cmd, args, { cwd, stdio: 'inherit', env: { ...process.env } })

const out = await mkdtemp(join(tmpdir(), 'pyflow-plugins-'))

try {
  console.log('[1/4] 构建')
  run(process.execPath, [join(HERE, 'build.mjs'), '--base', BASE, '--out', out])

  console.log('[2/4] 提交')
  run('git', ['init', '-q', '-b', 'gh-pages'], out)
  run('git', ['add', '-A'], out)
  run(
    'git',
    ['-c', 'user.name=pyflow', '-c', 'user.email=pyflow@users.noreply.github.com', 'commit', '-q', '-m', `发布 ${new Date().toISOString()}`],
    out,
  )

  console.log('[3/4] 推送')
  run('git', ['remote', 'add', 'origin', REPO], out)
  run('git', ['push', '-q', '--force', 'origin', 'gh-pages'], out)

  console.log(`[4/4] 完成，等 Pages 构建（首次 1–3 分钟）`)
  console.log(`  ${BASE}index.json`)
  console.log(`\n别在构建完之前反复访问站点，访问不到会往 CDN 里写 404 缓存。`)
} finally {
  await rm(out, { recursive: true, force: true })
}
