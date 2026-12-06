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
