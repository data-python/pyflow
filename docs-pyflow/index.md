---
layout: home

hero:
  name: PyFlow
  text: 一个窗口装下常用的办公与数据工具
  tagline: pywebview + Vue 3 + Python。SQL 参数填充、批量重命名、Excel 汇总、Python 执行器，外加一套能被 AI 助手和 MCP 客户端调用的能力契约。Windows 单文件 43MB，用户不用装 Python。
  image:
    src: /logo.svg
    alt: PyFlow
  actions:
    - theme: brand
      text: 看有哪些功能
      link: /features/
    - theme: alt
      text: 安装与运行
      link: /guide/install
    - theme: alt
      text: 挂到 MCP 客户端
      link: /guide/mcp

features:
  - title: 本地优先
    details: 配置与数据落在 ~/.pyflow 的 TinyDB 单文件库，SQL 密码用 Windows DPAPI 加密；没有服务端，没有账号，文件读写都在本机。
    link: /guide/architecture
  - title: SQL 参数填充
    details: MyBatis 与 BeetlSQL 的动态 SQL 解析，if / choose / where / set / trim / foreach / include 都认，输入即预览，执行前先确认。
    link: /features/sql
  - title: 写操作分两拍
    details: 批量重命名先出原名到新名的对照计划，SQL 写操作先探后提交，MCP 侧走浏览器确认页——都不允许一步到位。
    link: /guide/ai-capabilities
  - title: AI 能真的动手
    details: DeepSeek function calling 接 5 个桌面工具，参数由弹框收集、执行前人工确认，不是只会聊天的面板。
    link: /guide/ai-capabilities
  - title: MCP 只有一份实现
    details: Python 官方 SDK 起的 stdio 服务，6 个工具；动态 SQL 解析复用前端同一份引擎，不复制第二套。
    link: /guide/mcp
  - title: 单文件分发
    details: Windows 43MB 的 exe，macOS 47MB 的 zip，Linux 250MB 的 tar.gz（自带 Qt）。三端都不要求用户先装 Python。
    link: /guide/install
---
