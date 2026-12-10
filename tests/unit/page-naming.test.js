import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const pagesDir = path.join(process.cwd(), 'src/pages')
const vueFiles = fs.readdirSync(pagesDir).filter((name) => name.endsWith('.vue'))
// 框架入口不参与功能页编号：首页、404，以及插件宿主页（它装的是远程插件，
// 本身不是功能页，插件也不进 pages 目录）
const exempt = new Set(['index.vue', '404.vue', 'PluginHost.vue'])
const numberedPages = vueFiles.filter((name) => !exempt.has(name))
const readme = fs.readFileSync(path.join(pagesDir, 'README.md'), 'utf8')

describe('功能页文件编号', () => {
  it('除首页和 404 外，所有页面前缀固定两位', () => {
    const missing = numberedPages.filter((name) => !/^\d{2}-/.test(name))
    expect(missing).toEqual([])
  })

  it('README 登记全部编号页面', () => {
    const documented = new Set(
      [...readme.matchAll(/`(\d{2}-[^`]+\.vue)`/g)].map((match) => match[1]),
    )
    expect(documented).toEqual(new Set(numberedPages))
  })

  it('README 里的 Python 场景模块都真实存在', () => {
    const pyRoots = ['pyapp', 'pyapp/utils', 'pyapp/samples']
    const pyFiles = new Set(
      pyRoots.flatMap((dir) =>
        fs.readdirSync(path.join(process.cwd(), dir)).filter((name) => name.endsWith('.py')),
      ),
    )
    const documented = [...readme.matchAll(/`(p\d{2}_[^`]+\.py)`/g)].map((match) => match[1])
    const missing = documented.filter((name) => !pyFiles.has(name))
    expect(missing).toEqual([])
  })
})
