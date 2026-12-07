import { defineConfig, mergeConfig } from 'vitest/config'
import viteConfig from './vite.config.js'

// 单测复用 vite 的 vue 插件与路径别名，只额外补 test 字段
export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: 'jsdom',
      globals: true,
      setupFiles: ['./tests/setup.js'],
      include: ['tests/unit/**/*.test.js'],
      // 四个 UI 库每个测试文件都要全量加载一次，隔离模式下 7 个文件串起来要 7 分半；
      // 关掉隔离让同一 worker 复用模块缓存。setup.js 已做 cleanup，未见状态串味。
      isolate: false,
      // 默认 forks 每个测试文件新开进程，模块缓存没法复用；线程池 + 不隔离才能真正共享
      pool: 'threads',
      coverage: {
        provider: 'v8',
        reporter: ['text', 'html', 'lcov'],
        reportsDirectory: './coverage',
        include: ['src/**/*.{js,vue}'],
        exclude: ['src/main.js', 'src/pages/**'],
      },
    },
  })
)
