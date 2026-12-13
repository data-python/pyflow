import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { resolveUiLibs, PKG, CSS } from './scripts/ui-scan.mjs'

/**
 * 虚拟模块 virtual:ui-libs：决定这次构建注册哪几套 UI 库。
 *
 *   dev（vite serve）：四库全量。三方页面随手粘进来就能预览，不用改配置。
 *   build：按 UI_LIBS 环境变量，未设置则扫描 src 源码推断。
 *
 * 关键点：build 时没被选中的库**根本不进模块图**，所以不会打进产物。
 * 只做 `if (import.meta.env.DEV)` 判断是不够的——静态 import 照样会被打包。
 */
const VAR = { arco: 'ArcoVue', element: 'ElementPlus', antd: 'Antd', naive: 'Naive' }
const OPTS = { arco: "{ componentPrefix: '' }", element: 'undefined', antd: 'undefined', naive: 'undefined' }

function uiLibsPlugin() {
  let isBuild = false
  return {
    name: 'pyflow:ui-libs',
    configResolved(cfg) {
      isBuild = cfg.command === 'build'
    },
    resolveId(id) {
      if (id === 'virtual:ui-libs') return '\0virtual:ui-libs'
    },
    load(id) {
      if (id !== '\0virtual:ui-libs') return
      const libs = isBuild ? resolveUiLibs(process.cwd()) : ['arco', 'element', 'antd', 'naive']
      const lines = []
      for (const lib of libs) {
        lines.push(`import ${VAR[lib]} from '${PKG[lib]}'`)
        if (CSS[lib]) lines.push(`import '${CSS[lib]}'`)
      }
      lines.push(`export const uiLibs = [${libs.map((l) => `[${VAR[l]}, ${OPTS[l]}]`).join(', ')}]`)
      // 构建时把实际打进产物的库名带出去，方便页面/日志自查
      lines.push(`export const uiLibNames = ${JSON.stringify(libs)}`)
      console.log(`[ui-libs] ${isBuild ? 'build' : 'dev'} 注册: ${libs.join(', ') || '(无)'}`)
      return lines.join('\n')
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  // 相对路径，方便 pywebview 以本地 http_server / file 方式加载
  base: './',
  plugins: [
    vue(),
    uiLibsPlugin(),
  ],
  server: {
    port: 3000,
    strictPort: true,
    // build/ 里是 pyinstaller 产物（PySide6 自带几万个 qml 文件），不忽略会把 inotify 句柄耗尽，
    // 报 ENOSPC 后 dev server 直接卡住不编译
    watch: {
      ignored: ['**/build/**', '**/pyenv/**', '**/dist/**'],
    },
  },
  build: {
    outDir: './dist',
    // monaco 体积较大，放宽告警阈值
    chunkSizeWarningLimit: 4000,
    rollupOptions: {
      output: {
        // 每套 UI 库单独成块：产物里一眼能看出有没有被打进来
        manualChunks(id) {
          if (id.includes('@arco-design')) return 'ui-arco'
          if (id.includes('element-plus')) return 'ui-element'
          if (id.includes('ant-design-vue') || id.includes('@ant-design')) return 'ui-antd'
          if (id.includes('naive-ui') || id.includes('css-render') || id.includes('vueuc')) return 'ui-naive'
        },
      },
    },
  },
})
