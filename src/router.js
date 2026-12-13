import { createRouter, createWebHashHistory } from 'vue-router'

// 从 import.meta.glob('./pages/*.vue') 的 key 生成路由表。
// 抽成纯函数是为了能脱离 vite 直接单测：入参只需 { './pages/Xxx.vue': loader }。
// 注意：别把返回的 routes 丢给 console.log，pywebview 的 debug 模式会把 loader
// 函数深度序列化，直接递归到 RecursionError。
export function buildRoutes(pages) {
  const routes = Object.keys(pages).map((path) => {
    let name = path.match(/\/pages(.*)\.vue$/)[1]
    // 文件名前的 11- / 95- 只是两位定位编号，路由仍用原名，避免旧链接失效
    name = name.replace(/^\/\d+-/, '/')
    if (name.substring(name.length - 5) === 'index') {
      name = name.slice(0, -5)
    }

    return {
      // 根页面 name 会是空串，补成 index，避免有名路由拿到空名字
      name: name.replace('/', '') || 'index',
      path: name === '/index' ? '/' : name,
      component: pages[path],
    }
  })

  routes.push({
    path: '/:pathMatch(.*)*',
    name: 'notFound',
    component: () => import('./pages/404.vue'),
  })

  return routes
}

export function createAppRouter(pages) {
  return createRouter({
    // 内部提供了 history 模式的实现。为了简单起见，我们在这里使用 hash 模式。
    history: createWebHashHistory(),
    routes: buildRoutes(pages),
  })
}
