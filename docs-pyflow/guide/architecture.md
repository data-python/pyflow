# 架构与约定

## 三层

```
Vue 页面  src/pages/*.vue
    ↓ window.pywebview.api.xxx()
桥        pyapp/api.py           暴露给前端的 Python 方法
    ↓
后端      pyapp/p<NN>_*.py       按功能编号的模块
```

`pyapp/api.py` 是唯一的桥。前端调 `window.pywebview.api.listTable(...)`，pywebview 按方法名调到 Python；加接口就是在这个文件里加一个同名方法，不用写路由、不用定协议。

## 编号

功能页用两位序号，一个序号同时决定三样东西：

| 位置 | 形式 | 例子 |
| --- | --- | --- |
| 页面文件 | `src/pages/<组><页>-原名.vue` | `22-MybatisSqlFillPage.vue` |
| 后端模块 | `pyapp/p<组><页>_原名.py` | `p22_mysql_exec.py` |
| 菜单标题 | `[组-页]名称` | `[2-2]MyBatis参数填充` |

Python 文件名不能以数字开头，否则普通 `import` 会失效，所以统一加 `p` 前缀。一个功能号可以对应多个脚本，序号允许重复、删页留空号不复用。台账在 `src/pages/README.md`，改页面前先改那张表。

路由是自动生成的：`import.meta.glob('./pages/*.vue')` 扫文件，剥掉 `22-` 这样的前缀，URL 仍用原名（`/MybatisSqlFillPage`）。所以给页面改序号不会让旧链接失效。

## 数据落在哪

`~/.pyflow` 下的 TinyDB 单文件库。路径统一走 `pyapp/p00_home.py` 的 `path()`——不要在别处手拼 `~`，切换配置目录后两边会读到不同的库。

SQL 连接密码不明文存：Windows 走 DPAPI，凭据与 `pyflow-settings-key-v1` 这个 entropy 绑定。相关实现在 `p11_ai_settings.py`，用 ctypes 直接调系统接口，不依赖第三方库。

## 两种运行形态

| 形态 | 入口 | 用途 |
| --- | --- | --- |
| 桌面 | `pyapp/main.py` → pywebview 窗口 | 正常使用 |
| MCP | `pyapp/p30_mcp.py` → stdio | 给 MCP 客户端调用 |

两者共用同一批后端模块。唯一的例外是动态 SQL 解析引擎：它跑在浏览器里，MCP 侧通过 Node 子进程复用它，仓库里始终只有这一份实现。

## 提交与打包

- 前端全量测试：`npx vitest run --reporter=dot`（37 个文件）
- Python 测试：`./pyenv/bin/python -m pytest tests/python -q`
- 契约自检：`capabilities.validate()` 必须返回空列表
- 打包：`pyapp/spec/` 下四个 spec，Windows/macOS 单文件，Linux onedir

详细流程在仓库的 `AGENTS.md` 与 `.agents/skills/` 里。
