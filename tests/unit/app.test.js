import { describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { render, screen } from '@testing-library/vue'
import { defineComponent, h, onMounted } from 'vue'
import userEvent from '@testing-library/user-event'
import { createMemoryHistory, createRouter } from 'vue-router'
import ArcoVue from '@arco-design/web-vue'
import App from '../../src/App.vue'

const makeRouter = async () => {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div>首页内容</div>' } },
      { path: '/Settings', component: { template: '<div>设置页</div>' } },
    ],
  })
  await router.push('/')
  await router.isReady()
  return router
}

const renderApp = async () => {
  const router = await makeRouter()
  render(App, {
    global: { plugins: [router, [ArcoVue, { componentPrefix: '' }]] },
  })
  return router
}

describe('App 外壳', () => {
  it('渲染侧栏操作按钮与路由出口', async () => {
    await renderApp()

    expect(screen.getByRole('button', { name: '功能库' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '腹黑模式' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '手动更新' })).toBeInTheDocument()
    expect(screen.getByText('首页内容')).toBeInTheDocument()
  })

  it('点击菜单项跳转到对应路由', async () => {
    const user = userEvent.setup()
    const router = await renderApp()

    // 侧栏只显示收藏项，默认收藏里带的是 [1-6]应用设置
    await user.click(screen.getByText('[1-6]应用设置'))

    expect(router.currentRoute.value.path).toBe('/Settings')
    expect(screen.getByText('设置页')).toBeInTheDocument()
  })

  it('腹黑模式在 body 上开关 arco-theme', async () => {
    const user = userEvent.setup()
    await renderApp()

    await user.click(screen.getByRole('button', { name: '腹黑模式' }))
    expect(document.body).toHaveAttribute('arco-theme', 'dark')

    await user.click(screen.getByRole('button', { name: '停止腹黑' }))
    expect(document.body).not.toHaveAttribute('arco-theme')
  })

  it('侧栏收起时只保留居中的主题切换图标', async () => {
    const user = userEvent.setup()
    await renderApp()

    await user.click(document.querySelector('.arco-layout-sider-trigger'))

    expect(screen.queryByRole('button', { name: '功能库' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '手动更新' })).not.toBeInTheDocument()
    const themeButton = screen.getByRole('button', { name: '腹黑模式' })
    expect(themeButton).toBeInTheDocument()
    expect(themeButton).toHaveClass('theme-toggle-collapsed')

    await user.click(themeButton)
    expect(document.body).toHaveAttribute('arco-theme', 'dark')
  })

  it('手动更新打开 releases 页面', async () => {
    const user = userEvent.setup()
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    await renderApp()

    await user.click(screen.getByRole('button', { name: '手动更新' }))

    expect(open).toHaveBeenCalledWith('https://github.com/data-python/pyflow-releases/releases')
    open.mockRestore()
  })
})

let probeMounts = 0
const ProbePage = defineComponent({
  name: 'ProbePage',
  setup() {
    onMounted(() => {
      probeMounts += 1
    })
    return () => h('div', '探针页')
  },
})

const makeProbeRouter = async () => {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div>首页内容</div>' } },
      { path: '/Probe', component: ProbePage },
    ],
  })
  await router.push('/')
  await router.isReady()
  return router
}

describe('App 外壳：配置目录切换', () => {
  it('切换配置目录后当前页面重新挂载', async () => {
    probeMounts = 0
    const router = await makeProbeRouter()
    render(App, { global: { plugins: [router, [ArcoVue, { componentPrefix: '' }]] } })

    await router.push('/Probe')
    await flushPromises()
    expect(probeMounts).toBe(1)

    window.dispatchEvent(new CustomEvent('pyflow:home-changed'))
    await flushPromises()
    expect(probeMounts).toBe(2)
  })
})
