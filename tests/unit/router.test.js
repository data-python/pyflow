import { describe, expect, it } from 'vitest'
import { buildRoutes } from '../../src/router.js'

const stub = (name) => ({ name, template: '<div />' })

describe('buildRoutes', () => {
  it('把 glob key 转成路由，index 映射到根路径', () => {
    const routes = buildRoutes({
      './pages/index.vue': stub('index'),
      './pages/12-SysInfo.vue': stub('SysInfo'),
      './pages/111-JSON2CSV.vue': stub('JSON2CSV'),
    })

    expect(routes.map((route) => route.path)).toEqual([
      '/',
      '/SysInfo',
      '/JSON2CSV',
      '/:pathMatch(.*)*',
    ])
    expect(routes.map((route) => route.name)).toEqual([
      'index',
      'SysInfo',
      'JSON2CSV',
      'notFound',
    ])
  })

  it('每条路由都带 component，兜底路由始终排在最后', () => {
    const routes = buildRoutes({ './pages/index.vue': stub('index') })

    expect(routes).toHaveLength(2)
    expect(routes.every((route) => typeof route.component !== 'undefined')).toBe(true)
    expect(routes.at(-1).name).toBe('notFound')
    expect(routes.at(-1).path).toBe('/:pathMatch(.*)*')
  })
})
