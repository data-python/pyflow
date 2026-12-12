import '../env.config.mjs'
import { defineConfig } from 'vitepress'

// head 里的 href 不会被 VitePress 自动补 base，子路径部署时必须自己拼。
// Pages 站固定挂在 /docs-pyflow/ 下，dev 与 build 用同一个值，避免本地好使、线上 404。
const base = process.env.VITEPRESS_BASE || '/docs-pyflow/'

export default defineConfig({
  vite: {
    esbuild: { legalComments: 'none' },
    server: { port: Number(process.env.DEV_PORT || 40210), strictPort: true },
    preview: { port: Number(process.env.PREVIEW_PORT || 40220), strictPort: true },
  },
  base,
  outDir: 'dist',
  // 资源目录不用默认的 assets：GitHub Pages 的 CDN 会把部署竞争期拿到的 404 缓存住，
  // 而 VitePress 运行时照 assets/ 拼 chunk 路径，改名只能走这个顶层选项，改目录名会炸。
  assetsDir: 'static',
  head: [
    ['link', { rel: 'icon', href: `${base}favicon.svg` }],
    ['meta', { name: 'theme-color', content: '#165dff' }],
  ],
  title: 'PyFlow',
  description: '桌面底座：Vue 3 写界面、Python 写脚本、插件放远程静态站。自带四十多个功能页当示例。',
  lang: 'zh-CN',
  appearance: 'dark',
  lastUpdated: true,
  cleanUrls: true,
  themeConfig: {
    logo: '/logo.svg',
    nav: [
      { text: 'Home · 首页', link: '/' },
      { text: 'Features · 功能', link: '/features/', activeMatch: '/features/' },
      { text: 'Guide · 指南', link: '/guide/introduction', activeMatch: '/guide/(introduction|install|architecture)' },
      { text: 'Plugins · 造工具', link: '/guide/plugins', activeMatch: '/guide/plugins' },
      { text: 'AI · MCP', link: '/guide/mcp', activeMatch: '/guide/(ai-capabilities|mcp)' },
      { text: 'GitHub', link: 'https://github.com/data-python/pyflow' },
    ],
    sidebar: [
      {
        text: '开始使用',
        items: [
          { text: '认识 PyFlow', link: '/guide/introduction' },
          { text: '安装与运行', link: '/guide/install' },
          { text: '架构与约定', link: '/guide/architecture' },
        ],
      },
      {
        text: '造自己的工具',
        items: [
          { text: '写一个自己的插件', link: '/guide/plugins' },
        ],
      },
      {
        text: 'AI 与 MCP',
        items: [
          { text: 'AI 能力契约', link: '/guide/ai-capabilities' },
          { text: '挂到 MCP 客户端', link: '/guide/mcp' },
        ],
      },
      {
        text: '功能',
        items: [
          { text: '功能总览', link: '/features/' },
          { text: '[1] 系统设置', link: '/features/settings' },
          { text: '[2] SQL 查询', link: '/features/sql' },
          { text: '[3] 信息安全', link: '/features/security' },
          { text: '[4] 语言翻译', link: '/features/translate' },
          { text: '[5] 新闻资讯', link: '/features/news' },
          { text: '[6] 设计素材', link: '/features/design' },
          { text: '[7] 代码执行器', link: '/features/code-runner' },
          { text: '[8] 效率工具', link: '/features/tools' },
          { text: '[9] 办公文档', link: '/features/office' },
          { text: '[10] 流程编排', link: '/features/flow' },
        ],
      },
    ],
    outline: { level: [2, 3], label: '本页目录' },
    docFooter: { prev: '上一篇', next: '下一篇' },
    lastUpdated: {
      text: '最后更新',
      formatOptions: { dateStyle: 'short', timeStyle: 'short' },
    },
    returnToTopLabel: '回到顶部',
    sidebarMenuLabel: '目录',
    darkModeSwitchLabel: '主题',
    langMenuLabel: '语言',
    footer: {
      message: 'pywebview + Vue 3 + Python，插件放在远程静态站上',
      copyright: 'AGPL-3.0 · data-python/pyflow',
    },
  },
})
