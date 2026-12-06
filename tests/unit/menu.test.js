import { describe, expect, it } from 'vitest'
import menu from '../../src/menu.js'

const flatten = (items) =>
  items.flatMap((item) => [item, ...(item.children ? flatten(item.children) : [])])

const allItems = flatten(menu)

describe('菜单表', () => {
  it('每项都带 name 与 title', () => {
    for (const item of allItems) {
      expect(typeof item.name).toBe('string')
      expect(item.name).not.toBe('')
      expect(typeof item.title).toBe('string')
      expect(item.title.trim()).not.toBe('')
    }
  })

  it('name 全局唯一，避免路由 / 菜单 key 撞车', () => {
    const names = allItems.map((item) => item.name)
    expect(new Set(names).size).toBe(names.length)
  })

  it('name 使用驼峰式，和 pages 下的组件名保持一致', () => {
    for (const item of allItems) {
      expect(item.name).toMatch(/^[A-Za-z][A-Za-z0-9]*$/)
    }
  })

  it('children 只要出现就必须是非空数组', () => {
    for (const item of allItems) {
      if ('children' in item) {
        expect(Array.isArray(item.children)).toBe(true)
        expect(item.children.length).toBeGreaterThan(0)
      }
    }
  })
})
