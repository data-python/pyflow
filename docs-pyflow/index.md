---
layout: home

hero:
  name: PyFlow
  text: 一块能长出你自己工具的桌面底座
  tagline: 外壳 pywebview，界面 Vue 3，脚本 Python，插件放在远程静态站上。仓库自带四十多个功能页当示例——不是为了让你直接用，是让你照着写自己的那个。
  image:
    src: /logo.svg
    alt: PyFlow
  actions:
    - theme: brand
      text: 写一个自己的插件
      link: /guide/plugins
    - theme: alt
      text: 看内置功能
      link: /features/
    - theme: alt
      text: 安装与运行
      link: /guide/install

features:
  - title: 插件不发版
    details: 插件是远程网页，改完 push 一次，用户重开就是新版。安装包留在原地不动——这是分三层唯一的意义。
    link: /guide/plugins
  - title: Web 写界面，Python 写脚本
    details: 前端 Vue 3，后端 Python。批量重命名、Excel 汇总、PDF 拆解这类活交给 Python，界面照常用前端那套改。
    link: /guide/architecture
  - title: 插件碰不到本机
    details: 读写文件、弹目录框都要向壳申请，声明过才给。每张能调用什么，白名单在壳里，插件说了不算。
    link: /guide/plugins
  - title: 本地优先
    details: 没有服务端，没有账号。配置落在 ~/.pyflow 的 TinyDB 单文件库，SQL 密码用系统凭据加密，文件读写都在本机。
    link: /guide/architecture
  - title: 能被 AI 调
    details: 一套能力契约同时喂给窗口里的助手和 MCP 客户端。Claude Desktop 之类可以直接调到十个工具，写操作走浏览器确认页，不会闷头改你的文件。
    link: /guide/mcp
  - title: 单文件分发
    details: Windows 43MB 的 exe，macOS 47MB 的 zip，Linux 250MB 的 tar.gz（自带 Qt）。三端都不要求用户先装 Python。
    link: /guide/install
---
