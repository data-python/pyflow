import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// https://vite.dev/config/
export default defineConfig({
  // 相对路径，方便 pywebview 以本地 http_server / file 方式加载
  base: './',
  plugins: [
    vue()
  ],
  server: {
    port: 3000,
    strictPort: true,
  },
  build: {
    outDir: './dist',
    // monaco 体积较大，放宽告警阈值
    chunkSizeWarningLimit: 4000,
  }
})
