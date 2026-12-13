# 安装与运行

## 下载

三个平台都发在 `data-python/pyflow-releases` 仓库的 release 里，版本号按日期编号（如 `20261210-1`）。

| 平台 | 资产 | 大小 | 形态 |
| --- | --- | --- | --- |
| Windows | `pyflow-<版本>.exe` | 43.4 MB | 单文件，双击即用 |
| Windows（MCP） | `pyflow-mcp-<版本>.exe` | 24.4 MB | 单文件，命令行入口 |
| macOS | `pyflow-macos.zip` | 47.1 MB | 解压得到 `PyFlow.app` |
| Linux | `pyflow-linux.tar.gz` | 250.8 MB | 解压即用的目录，自带 Qt |

体积是 2026-12 实测。Linux 大是因为整套 Qt + QtWebEngine 都打进了包，属于预期。

## Windows

需要 Edge WebView2 运行时。Win11 自带，Win10 多数已随 Edge 装上；缺了应用会直接提示，去微软官网装即可——**不要为了这个回退到 CEF**，兼容模式已经移除了。

首次运行 SmartScreen 会拦一下，这是未签名单文件的正常现象。

## macOS

解压后把 `PyFlow.app` 拖进「应用程序」。首次打开会被 Gatekeeper 拦，去「系统设置 → 隐私与安全性」放行一次就行，包没有签名。

## Linux

```bash
tar -xzf pyflow-linux.tar.gz
./pyflow-<版本>/pyflow-<版本>
```

要求 glibc ≥ 2.34，也就是 Ubuntu 22.04 / Debian 12 / RHEL 9 及以上。`libxcb-cursor` 已随包附带，不要另外装。Qt 绑定是 PySide6（LGPLv3），许可全文与 Qt 库替换说明在包内 `_internal/LICENSES/`。

## 从源码跑

```bash
pnpm install
pnpm init      # 建 pyenv 并装 Python 依赖
pnpm dev       # 前端热更新
```

`pnpm dev` 起来的是浏览器预览模式，没有 pywebview 桥——涉及本机文件、数据库、桌面能力的页面在这上面用不了，会明确提示而不是静默失败。要完整体验就跑打包版或 `pyenv/bin/python pyapp/main.py`。

## 数据放在哪

`~/.pyflow`。删掉这个目录等于恢复出厂设置，所有连接配置、上传记录、任务列表都在这。

Windows 上 SQL 连接密码用 DPAPI 加密，和当前用户账户绑定，把库拷到别的机器解不开——这是设计，不是 bug。
