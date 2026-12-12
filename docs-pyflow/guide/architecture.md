# 架构与约定

## 四层

```
插件        _plugins/<id>/        远程页面，只能走能力桥
             ↓ invoke('fs.readFile')
薄壳        src/plugins/bridge.js 能力桥：白名单 + 声明校验 + 留痕
            src/pages/*.vue       页面
             ↓ window.pywebview.api.xxx()
能力层      pyapp/core/api_core.py     57 个方法：文件、配置、契约
            pyapp/samples/api_sample.py 32 个方法：每个对应一个功能页
             ↓
装配        pyapp/api.py           class API(ApiCore, ApiSample)，就这一行
```

前端调 `window.pywebview.api.listTable(...)`，pywebview 按方法名调到 Python，不用写路由、不用定协议。

`api.py` 现在只做装配，不再是四百多行的混合体。分成 `core/` 和 `samples/` 是为了让"底层能力"和"示例功能"分得开——把 `samples/` 整个删掉，应用照样启动，只是功能页少一批。

## 加东西该往哪加

| 你想做 | 改哪 | 要不要发版 |
| --- | --- | --- |
| 加一个插件 | `_plugins/` 下新建目录，push | 不用，这是插件 |
| 加一个内置功能页 | `src/pages/` 加页面 + `pyapp/samples/` 加方法 | 要 |
| 给插件开放一个新能力 | `pyapp/core/api_core.py` 加方法 + `src/plugins/bridge.js` 白名单加一行 | 要 |
| 改某个内置功能的逻辑 | `pyapp/samples/p<NN>_*.py` | 要 |

第三行是唯一需要动两处的地方。白名单是有意为之：能力能不能给外部插件用，决定权必须在壳里，不能让插件自己声明。

## 编号

功能页序号来自 `luo0412/note` 的 `idx` 目录：9 个一级大类 × 9 个二级小类，`[大类-小类]` 的两个数字直接拼成两位。一个序号同时决定三样东西：

| 位置 | 形式 | 例子 |
| --- | --- | --- |
| 页面文件 | `src/pages/<两位序号>-原名.vue` | `33-MybatisSqlFillPage.vue` |
| 后端模块 | `pyapp/samples/p<两位序号>_原名.py` | `p33_mysql_exec.py` |
| 菜单标题 | `[大类-小类]名称` | `[3-3]MyBatis参数填充` |

Python 文件名不能以数字开头，否则普通 `import` 会失效，所以统一加 `p` 前缀。序号固定两位，同一分类下的多个页面和脚本共用同一个序号，允许重复。台账在 `src/pages/README.md`，9×9 全表与归属判定在 `.agents/skills/num/SKILL.md`，改页面前先改那张表。

路由是自动生成的：`import.meta.glob('./pages/*.vue')` 扫文件，剥掉 `33-` 这样的前缀，URL 仍用原名（`/MybatisSqlFillPage`）。所以给页面改序号不会让旧链接失效。

`PluginHost.vue` 是框架入口，跟 `index.vue` / `404.vue` 一样不参与编号。

## 数据落在哪

`~/.pyflow` 下的 TinyDB 单文件库。路径统一走 `pyapp/p00_home.py` 的 `path()`——不要在别处手拼 `~`，切换配置目录后两边会读到不同的库。

SQL 连接密码不明文存：Windows 走 DPAPI，凭据与 `pyflow-settings-key-v1` 这个 entropy 绑定。相关实现在 `pyapp/p16_ai_settings.py`，用 ctypes 直接调系统接口，不依赖第三方库。

这两个文件留在 `pyapp/` 根目录，没有进 `core/`——`core/` 装的是"暴露给前端的 API 方法"，而它们是模块级的工具函数，被各处直接 import。

## 两种运行形态

| 形态 | 入口 | 用途 |
| --- | --- | --- |
| 桌面 | `pyapp/main.py` → pywebview 窗口 | 正常使用 |
| MCP | `pyapp/p30_mcp.py` → stdio | 给 MCP 客户端调用 |

两者共用同一批后端模块。`p30_mcp.py` 对 `samples/` 的导入是 try/except 降级——没带示例的构建里，它自己会少几个工具，不会启动失败。

唯一的例外是动态 SQL 解析引擎：它跑在浏览器里，MCP 侧通过 Node 子进程复用它，仓库里始终只有这一份实现。

## 提交与打包

- Python 测试：`./pyenv/bin/python -m pytest tests/python -q`（含 `test_layers.py` 的分层守卫）
- 前端测试：`npx vitest run <文件>`。全量跑会超时，`ui-parents.test.js` 特别慢
- 契约自检：`capabilities.validate()` 必须返回空列表
- 打包：`pyapp/spec/` 下四个 spec，Windows/macOS 单文件，Linux onedir

详细流程在仓库的 `AGENTS.md` 与 `.agents/skills/` 里。
