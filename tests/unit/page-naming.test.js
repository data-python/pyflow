import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const pagesDir = path.join(process.cwd(), 'src/pages')
const vueFiles = fs.readdirSync(pagesDir).filter((name) => name.endsWith('.vue'))
const exempt = new Set(['index.vue', '404.vue'])
const numberedPages = vueFiles.filter((name) => !exempt.has(name))
const readme = fs.readFileSync(path.join(pagesDir, 'README.md'), 'utf8')

describe('功能页文件编号', () => {
  it('除首页和 404 外，所有页面都有数字前缀', () => {
    const missing = numberedPages.filter((name) => !/^\d+-/.test(name))
    expect(missing).toEqual([])
  })

  it('数字前缀不重复', () => {
    const prefixes = numberedPages
      .map((name) => name.match(/^(\d+)-/)?.[1])
      .filter(Boolean)
    expect(new Set(prefixes).size).toBe(prefixes.length)
  })

  it('README 登记全部编号页面', () => {
    const documented = new Set(
      [...readme.matchAll(/`(\d+-[^`]+\.vue)`/g)].map((match) => match[1]),
    )
    expect(documented).toEqual(new Set(numberedPages))
  })

  it('README 里的 Python 场景模块都真实存在', () => {
    const pyRoots = ['pyapp', 'pyapp/utils']
    const pyFiles = new Set(
      pyRoots.flatMap((dir) =>
        fs.readdirSync(path.join(process.cwd(), dir)).filter((name) => name.endsWith('.py')),
      ),
    )
    const documented = [...readme.matchAll(/`(p\d+_[^`]+\.py)`/g)].map((match) => match[1])
    const missing = documented.filter((name) => !pyFiles.has(name))
    expect(missing).toEqual([])
  })
})
