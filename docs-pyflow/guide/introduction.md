# 认识 PyFlow

PyFlow 是一个跑在本机的桌面工具箱：外壳是 pywebview 开的窗口，界面是 Vue 3 + Arco Design，底下是 Python。

它要解决的是「一堆零散小工具，每个都要开浏览器、登录、上传文件」这件事——把常用的数据处理、文件批处理、文本转换收进一个应用，数据不出本机。

## 它是什么

| 维度 | 实现 |
| --- | --- |
| 界面 | Vue 3 + Vite + Arco Design Vue，跑在 pywebview 里 |
| 后端 | Python 3.11+（开发用 3.14），方法经 `window.pywebview.api` 暴露 |
| 存储 | TinyDB 单文件库，落在 `~/.pyflow` |
| 分发 | PyInstaller 单文件（Windows / macOS）与 onedir（Linux，自带 Qt） |
| 许可 | AGPL-3.0 |

## 它不是什么

**不是 Web 应用。** 没有服务端，没有账号体系，所有文件读写都在你本机完成。

**不是四十八个自研功能。** 功能页里，约十八个是内置实现——有 Python 后端、有状态、有边界校验；其余是常用外部工具的入口卡片，点开跳浏览器，应用内不处理数据。文档里两类分开标，不会把外链说成自研。

**不是 AI 客户端。** 窗口里的 AI 助手只是其中一个面板，能做什么由 `pyapp/capabilities.py` 的契约约束；MCP 是另一条独立通道，跑在单独的进程里。

## 从哪开始

- 想装上用：看 [安装与运行](/guide/install)
- 想知道它内部怎么搭的：看 [架构与约定](/guide/architecture)
- 想让 Claude Desktop 之类调它：看 [挂到 MCP 客户端](/guide/mcp)
- 想知道具体有哪些工具：看 [功能总览](/features/)
