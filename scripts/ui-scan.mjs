/**
 * 扫描 src 下所有源码，推断「这份代码实际用到了哪几套 UI 库」。
 *
 * 用途：dev 时四库全量注册（随便粘一个三方页面进来就能跑），
 * build 时只打包扫描到的库，没用到的不进产物。
 *
 * 约定（见 .agents/skills/ui-libs/SKILL.md）：
 *   <el-xxx  → element-plus
 *   <a-xxx   → ant-design-vue
 *   <n-xxx   → naive-ui
 *   裸名 <Button> <Card> 这类 PascalCase 标签 → Arco（主力库，拿不准就用它）
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

export const ALL_LIBS = ['arco', 'element', 'antd', 'naive']

export const PKG = {
  arco: '@arco-design/web-vue',
  element: 'element-plus',
  antd: 'ant-design-vue',
  naive: 'naive-ui',
}

// 只有这两套需要静态样式文件；antd / naive 走运行时注入
export const CSS = {
  arco: '@arco-design/web-vue/dist/arco.css',
  element: 'element-plus/dist/index.css',
}

const CODE_EXT = /\.(vue|js|ts|jsx|tsx|mjs)$/
const SKIP_DIR = new Set(['node_modules', 'dist', 'build', 'pyenv', 'coverage', 'tests'])

/** 纯函数：从一段源码判断用到哪些库，方便单测 */
export function detect(source) {
  const hits = new Set()
  if (/<el-[a-z]/.test(source) || /from\s+['"]element-plus['"]/.test(source)) hits.add('element')
  if (/<a-[a-z]/.test(source) || /from\s+['"]ant-design-vue['"]/.test(source)) hits.add('antd')
  if (/<n-[a-z]/.test(source) || /from\s+['"]naive-ui['"]/.test(source)) hits.add('naive')
  // 裸名 PascalCase 标签：排除三家前缀后剩下的都按 Arco 算
  const bareTag = /<(?!el-|a-|n-)([A-Z][A-Za-z0-9]*)/.exec(source)
  if (/from\s+['"]@arco-design\/web-vue['"]/.test(source) || bareTag) hits.add('arco')
  return hits
}

function walk(dir, out = []) {
  let entries
  try {
    entries = readdirSync(dir)
  } catch {
    return out
  }
  for (const name of entries) {
    const full = join(dir, name)
    let st
    try {
      st = statSync(full)
    } catch {
      continue
    }
    if (st.isDirectory()) {
      if (!SKIP_DIR.has(name)) walk(full, out)
    } else if (CODE_EXT.test(name)) {
      out.push(full)
    }
  }
  return out
}

/**
 * @param {string} root 项目根目录
 * @param {string} [srcDir] 相对 root 的源码目录，默认 src
 * @returns {string[]} 按 ALL_LIBS 顺序排列的库名
 */
export function scanUiLibs(root, srcDir = 'src') {
  const files = walk(join(root, srcDir))
  const hits = new Set()
  for (const file of files) {
    let text
    try {
      text = readFileSync(file, 'utf8')
    } catch {
      continue
    }
    for (const lib of detect(text)) hits.add(lib)
  }
  return ALL_LIBS.filter((lib) => hits.has(lib))
}

/**
 * 解析 UI_LIBS 环境变量，优先级高于扫描：
 *   UI_LIBS=all          四库全量（等效现在的开发态 / 旧行为）
 *   UI_LIBS=none         一个都不打（最小骨架）
 *   UI_LIBS=arco,element 只打这两个
 *   未设置               按源码扫描结果
 */
export function resolveUiLibs(root, env = process.env) {
  const raw = (env.UI_LIBS || '').trim().toLowerCase()
  if (raw === 'all') return [...ALL_LIBS]
  if (raw === 'none') return []
  if (raw) {
    const list = raw.split(/[\s,]+/).filter(Boolean)
    const unknown = list.filter((n) => !ALL_LIBS.includes(n))
    if (unknown.length) throw new Error(`UI_LIBS 里有未知库名: ${unknown.join(', ')}，可选: ${ALL_LIBS.join('/')}`)
    return ALL_LIBS.filter((lib) => list.includes(lib))
  }
  return scanUiLibs(root)
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const root = process.cwd()
  console.log(JSON.stringify(resolveUiLibs(root)))
}
