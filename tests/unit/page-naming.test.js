import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const pagesDir = path.join(process.cwd(), 'src/pages')
const vueFiles = fs.readdirSync(pagesDir).filter((name) => name.endsWith('.vue'))
const exempt = new Set(['index.vue', '404.vue'])

describe('功能页文件编号', () => {
  it('除首页和 404 外，所有页面都有数字前缀', () => {
    const missing = vueFiles.filter((name) => !exempt.has(name) && !/^\d+-/.test(name))
    expect(missing).toEqual([])
  })

  it('数字前缀不重复', () => {
    const prefixes = vueFiles
      .filter((name) => !exempt.has(name))
      .map((name) => name.match(/^(\d+)-/)?.[1])
      .filter(Boolean)
    expect(new Set(prefixes).size).toBe(prefixes.length)
  })
})
