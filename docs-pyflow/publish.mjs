/**
 * 构建文档站并推到 data-python/docs-pyflow 的 gh-pages。
 *
 * 产物库单独成库，只放 dist 的内容，源码留在主仓 —— 和插件站一个模式。
 *
 * 用法：
 *   node docs-pyflow/publish.mjs
 *
 * 两个必须注意的点：
 *   - 构建前 base 已经是最终域名（config.ts 里写死 /docs-pyflow/），
 *     不能先本地构建再改，否则站内链接全指向 localhost。
 *   - 必须有 .nojekyll，否则 Jekyll 会吞掉下划线开头的资源，线上白屏。
 */
import { execFileSync } from 'node:child_process'
import { writeFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const DIST = join(HERE, 'dist')
const REPO = 'https://github.com/data-python/docs-pyflow.git'

function run(cmd, args, cwd = HERE) {
  execFileSync(cmd, args, { cwd, stdio: 'inherit' })
}

console.log('[1/4] 构建')
run('npx', ['vitepress', 'build', '.'])

if (!existsSync(join(DIST, 'index.html'))) {
  console.error('构建后没有 index.html，停下')
  process.exit(1)
}

console.log('[2/4] 补 .nojekyll')
writeFileSync(join(DIST, '.nojekyll'), '')

// Vitepress 每次会清空 dist，旧的 .git 多半已经没了；没有就重新 init
console.log('[3/4] 提交')
if (!existsSync(join(DIST, '.git'))) {
  run('git', ['init', '-q'], DIST)
  run('git', ['remote', 'add', 'origin', REPO], DIST)
}

run('git', ['add', '-A'], DIST)

// 内容没变就不提交，避免空 commit
try {
  run('git', ['diff', '--cached', '--quiet'], DIST)
  console.log('  内容没有变化，跳过提交')
} catch {
  run('git', ['-c', 'user.name=luo0412', '-c', 'user.email=luo0412@users.noreply.github.com',
    'commit', '-q', '-m', `docs: 重新发布 ${new Date().toISOString().slice(0, 19).replace('T', ' ')}`], DIST)
}

console.log('[4/4] 推送')
run('git', ['push', '-q', '--force', 'origin', 'HEAD:gh-pages'], DIST)

console.log('\n推完了。等 1–3 分钟 Pages 构建，再看 https://data-python.github.io/docs-pyflow/')
console.log('查状态：gh api repos/data-python/docs-pyflow/pages --jq .status')
