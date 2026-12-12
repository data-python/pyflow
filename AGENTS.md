# AGENTS.md — 仓库协作约定

本文件是 pyflow 的**常驻规则**，所有 AI/自动化代理与贡献者都必须遵守。技能与规则统一维护在 [`.agents/`](.agents/)，见文末索引。

## 项目组成

| 目录 | 内容 |
| --- | --- |
| `src/` | Vue3 前端（vite 8 + arco-design-vue），页面在 `src/pages/`，路由与导航表在 `src/menu.js` |
| `pyapp/` | 桌面壳与 Python 工具函数：`main.py`（pywebview 窗口）、`api.py`（暴露给 JS 的接口）、`utils/`（各个小工具的实现） |
| `pyapp/spec/` | pyinstaller 打包配置，六个 spec 全部入库。历史上 `.gitignore` 忽略过 `pyapp/spec`，导致打包链彻底断裂，不要再把它加回忽略列表 |
| `scripts/` | `init-python.mjs`（挑解释器 + 建 pyenv + 装依赖）、`prepare-vditor.mjs`（同步 vditor 运行期资源到 `public/vditor`） |
| `tests/` | 自动化测试：`unit/`（Vitest）、`e2e/`（Playwright）、`python/`（pytest） |
| `_todo/` | 尚有实施动作的方案（含待样本、待场景与回归待办）。文件名以调研日期开头，格式 `YYYYMMDD-<主题>.md`；已落地、已否掉或已完成且不再单独实施的调研用 `git mv` 到 `_todo/done/` 归档，不删除；归档须区分功能已实现与调研已完成。索引见 [`_todo/README.md`](_todo/README.md) |
| `pyenv/`、`dist/`、`build/` | 本地产物，均已忽略 |
| 运行期数据 | `~/.pyflow/pyflow_data.json`（tinydb），不要在仓库里造数据文件 |

前后端两套栈，改一处常要同步另一处：新增工具页面要动 `src/pages/`、`src/menu.js`，对应能力先放场景私有模块并由 `pyapp/api.py` 暴露；两处实际使用后再抽到 `pyapp/utils/`。纯前端工具不为凑结构新增 Python 方法。

## 功能页与场景脚本编号（强制）

- 编号来自 `luo0412/note` 的 `idx` 目录：9 个一级大类 × 9 个二级小类，`[大类-小类]` 的两个数字直接拼成两位。`[1-7]office-media-办公媒介` → `17`，`[8-6]movie-poster-电影剧作` → `86`。
- `src/pages/` 下除 `index.vue`、`404.vue`、`PluginHost.vue` 外，所有功能页文件名一律为 `<两位序号>-原名.vue`，例如 `17-BatchFileRenamePage.vue`。
- 序号固定两位，N 和 M 都只取 1-9，不得出现 `101-` 这类三位前缀。一个分类下可以有多个页面或脚本，它们共用同一个序号，**允许重复，不要求唯一**。
- 菜单标题同步写成 `[大类-小类]名称`，例如 `[1-7]批量重命名`；只给已经落到页面上的菜单项编号，纯占位项按它将来会落的分类先写编号也行。
- 菜单顶层按 9 个大类组织（`[0]计算机基础` … `[8]生活`），空分类暂时不建组，等有页面再加。
- 路由由 `src/router.js` 自动剥掉文件名数字前缀，**URL 始终是原名**，改名不能让 `/Settings`、`/MybatisSqlFillPage` 这类旧地址失效。
- Python 场景模块统一为 `p<两位序号>_原名.py`，例如 `p33_mysql_exec.py` 对应 `[3-3]`。Python 文件名不能以数字开头，`p` 是固定前缀，不是可省的分类字母。
- 页面该落哪个分类拿不准时，先读 [`.agents/skills/num/SKILL.md`](.agents/skills/num/SKILL.md) 里的 9×9 全表和三步判定，别自己拍一个组。
- 共享模块按主要使用页编号，不单独造号；纯基础模块（`ai_chat.py`、`api.py`、`main.py`、`config.py`、`p00_home.py`、`p30_mcp.py`）保持原名。
- 新增页面或脚本**先登记** [`src/pages/README.md`](src/pages/README.md)，再按编号命名，并同步 `src/menu.js`、导入路径、测试与文档。编号一旦定下不改；新增优先共用现有分类号。
- `tests/unit/page-naming.test.js` 与 `tests/unit/menu.test.js` 会校验前缀固定两位、README 映射齐全、Python 模块存在、菜单标题编号一致；不校验前缀唯一。

## 软件定调（强制）

一句话：**pyflow 是"一堆具体活儿的桌面工具台"，不是通用能力平台。**

- 主线是**小众但具体**的功能——某个场景下一步就能干完的事（合并这几页 PDF、把这份 JSON 转成 TS、调这个内网接口）。功能越窄越具体越好，不要为了"像个完整应用"去做导航页、仪表盘、工作流编排。
- 复刻与沉淀出来的公共函数（`src/tools/_lib/*`、`pyapp/utils/*`）**只是基础层，供复用**，不是功能方向。别为了"这库该支持的都支持"去补全别人的通用能力。
- 新功能值不值得做，问三句：有具体场景吗？现在是不是只能开浏览器/装软件才办得成？做完是不是一步到位？**三条全中才做**；只是"通用上应该有"就否掉。
- 公共层准入：**已经有两处以上实际用到，才抽到 `_lib`/`utils`**。不许"为将来"抽象；抽出来的函数允许只覆盖当前用到的参数，不做完备实现。
- 允许不通用、并且要如实写在页面上（"只支持 UTF-8/GBK"、"只处理 50MB 以内"、"不支持加密 PDF"）。**不做兼容性兜底，也不假装通用**——静默降级比明说限制更坑。
- 复刻类项目的范围以 [_todo 索引](_todo/README.md) 指向的当前方案为准（如 [cg](_todo/20261207-cg.md) 首批仅 JSON → TypeScript / JSON Schema，[sqlfill](_todo/20261207-sqlfill.md) 仅静态参数填充）。归档调研不自动授权实施。执行按方案走，**不许顺手扩表**；要扩先改方案。
- 大而全的整合一律不做：整站嵌 Hoppscotch / CyberChef、为 PDF 塞 JRE 跑 Stirling-PDF、为 Office 转换塞 LibreOffice。理由不是体积，是这类东西会把定位从"工具台"拽成"运行时托管平台"。
- 默认形态"**一个页面 + 一个 Python 方法**"，能一个文件干完就别开第二个文件。

## 前端调 Python 接口的前置条件（强制）

- `window.pywebview.api` 是页面加载**之后**才注入的。在 `onMounted` 里直接调用会拿到 `undefined`，必须等 `pywebviewready` 事件或轮询（参考 `src/pages/ImageDrop.vue` 的 `waitApi`）。
- 需要"拖拽拿真实路径"时，前端 `dataTransfer.files` 只有 blob，路径只在 Python 侧：`pyapp/main.py::bind_native_drop` 把 `document` 的 `drop` 绑成 pywebview `DOMEventHandler`，事件里的 `pywebviewFullPath` 才是绝对路径，再通过 `evaluate_js` 回推前端。改这块要先确认 `webview.util` 里 `_dnd_state` 的匹配逻辑没变。

## 提交信息规范（强制）

- 所有 `git commit` 的提交信息**必须使用中文**（标题与正文都是中文）。
- 可以保留 Conventional Commits 类型前缀（`feat` / `fix` / `chore` / `docs` / `refactor` / `perf` / `test` / `build` / `ci` / `style`），**类型之后的描述必须是中文**。
- 禁止纯英文标题，也禁止 `adjust`、`update`、`small` 这类无信息量标题。
- 需要正文时用中文说明**动机与影响面**（为什么改、改了哪些模块、有无破坏性变更）。

```
feat(打包): 补回六个 spec 并统一产物输出目录
fix(编辑): 修复 monaco worker 路径在新版包结构下解析失败
```

## 分批提交、及时提交与推送（强制）

- 按独立功能、修复或文档变更划分可闭环的小批次；同一批包含对应实现、必要验证与文档，不把多个无关事项混成一个大提交。
- 每完成一批并通过与改动相称的验证，**主动 `git commit`，随后立即 `git push origin` 当前分支**，再继续下一批；不等任务结束，也不等用户再次提醒。
- 提交前核对 `git status`、工作区差异与暂存区差异，**按文件精确暂存，只纳入本次内容**；不要把整个 index 一把提交，也不要顺带提交别的代理或用户正在改的东西。
- 未完成或验证失败的改动留在工作区，不为凑批次而提交。
- 推送被拒绝时先 `git fetch` 整合远端、保留双方改动并解决冲突，重测后再推；**禁止强推覆盖远端**。
- **提交即推送是本仓库的默认授权**，无需逐次询问；用户明确说本次不推就按该次执行。网络或权限问题导致推送失败时，保留本地提交并明确报告失败原因与待推送状态。

### 远端

- `origin` = `https://github.com/data-python/pyflow.git`，主分支 `master`，这是唯一推送目标。
- 凭据不入库：不要把 token、密码、代理账号写进仓库文件、脚本或提交记录。

## 依赖升级口径（强制）

- 前端 npm 包、Python 库、Python 解释器三者都保持**当前最新稳定版**；不为"兼容省事"长期钉住旧版本。
- **前端包管理只认 pnpm**：锁文件是 `pnpm-lock.yaml`（入库），版本钉在 `package.json` 的 `packageManager`。不再生成 `package-lock.json`，也不要 `npm install`；CI 与本地一律 `pnpm install`（CI 加 `--frozen-lockfile`）。
- pnpm 12 对依赖的构建脚本默认拦截，放行清单写在 `pnpm-workspace.yaml` 的 `allowBuilds`（当前只有 `core-js: false`，它那个 `postinstall` 只是横幅，跳过无害）。新依赖报 `ERR_PNPM_IGNORED_BUILDS` 时，先确认脚本干什么，再补一行，不要整包放行。
- 升级后必须实际跑通，不以"版本号是新的"当验收：前端要 `pnpm run build` 通过，Python 侧要在 pyenv 里 `import api` 并跑通被改到的工具函数。
- 最新版确实删掉了用到的语法/API 时，**先改自己的代码适配**；没有官方替代且社区无解时，才允许用成熟库兜底，并在 `CHANGELOG.md` 写明原因与替代方案。
- 已知例外只有一处：`handright 8.2.0` 元数据仍钉 `pillow<11`，用 `requirements-handright.txt` + `--no-deps` 单独装，`pip check` 因此会报一条过期元数据提示，属故意绕过，功能已实测正常。
- 依赖清单只有两个来源：`package.json`（前端）与 `pyapp/requirements*.txt`（Python）。不要另建第三份版本表。
- **前端依赖一律写精确版本**（`"vue": "3.5.47"`，不带 `^`/`~`），Python 侧用 `==`。升级就是改这几个字面量 + 重装 + 重跑验证，不让 `pnpm install` 自己漂移。
- 安全审计走官方源：`pnpm audit --registry=https://registry.npmjs.org`（国内镜像不实现 audit 接口，会直接 404）。
- `monaco-editor` 自带一份 vendored DOMPurify 副本，不引用 npm 上的包。`scripts/patch-dompurify.mjs` 在 `postinstall` 里把这份副本替换成 `node_modules/dompurify` 的版本。钉版本只认 `pnpm-workspace.yaml` 的 `overrides`——pnpm 12 不读 `package.json` 的 `pnpm` 字段，也不读顶层 npm `overrides`，两边写错都只会把它依赖的 3.4.17 装回来；同时 `dompurify` 必须在 `devDependencies` 里显式声明，pnpm 不做扁平提升，根目录没这个包补丁脚本无从取值（脚本已改为报错退出，不再静默跳过）。升级 monaco 后要重新核对补丁结果（`grep 'DOMPurify.version'` 看副本版本号）。

## 版本号（强制）

- 应用版本号唯一出处是 `pyapp/config.py` 的 `appVersion`；`pyapp/spec/*.spec` 用正则读取它拼产物名 `pyflow-<版本>`。
- 发版/打包前改这一处即可，不要在 `package.json`、README、spec 里重复维护第二份版本号。
- 版本号按发布日期 `YYYYMMDD`；同一天第二个及以后发版依次加 `-1`、`-2`（如 `20261209-1`）。tag 用 `v<版本号>`，与 `appVersion` 一致。

## Windows 清理依赖前先看链接

`node_modules` 里可能有 junction / 符号链接直接指向源码目录（pnpm workspace 时是必然的）。禁止用 `Move-Item` 搬走整棵依赖树，也不要把"删依赖"写成递归删除符号链接目标的形式；清理时只删链接本身或直接整目录删除后重装。曾有过沿 junction 误删源码的事故。

## 本机 GitHub 网络

直连 GitHub 常超时，先读当前用户代理再决定是否注入：

```powershell
Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings' |
  Select-Object ProxyEnable, ProxyServer
```

- `ProxyEnable = 0` **不代表没有代理**：代理软件可能起了本地端口却没写系统代理。先探一下 `127.0.0.1:6864`（历史实测可用），再决定。常见端口：`6864`（可用）、`7890`/`10808`/`10809`/`1080`（本机未监听）。
- 可用时只对当前命令临时注入，或在本仓库范围配置 `git config --local http.https://github.com/.proxy`；不要写进项目配置文件。
- 端口以实际探测为准，示例端口不可沿用。`netsh winhttp show proxy` 是 WinHTTP 代理，与用户代理不是一回事。
- 直连和代理都失败时，保留本地提交、明确报告待推送状态，不要反复重试空耗。

## 代理技能与规则

- 技能包统一放 [`.agents/skills/`](.agents/skills/)，每个技能一个目录，入口是 `<技能名>/SKILL.md`，配套脚本、参考文档与技能同目录。
- 新增或修改技能，只编辑 `.agents/` 下的源文件；需要别的工具专用入口时，入口只引用这里的文件，避免同一份正文维护多份。
- 开始任务前先读适用技能：

| 工作内容 | 先读的技能 |
| --- | --- |
| 本地启动前端 + 桌面窗口、排查启动异常 | [dev-start](.agents/skills/dev-start/SKILL.md) |
| 打 exe / 文件夹版 / 预览版，验收产物 | [pack](.agents/skills/pack/SKILL.md) |
| 新增 AI 可调用能力、接弹框、挂 MCP 工具 | [cap](.agents/skills/cap/SKILL.md) |

## 打包与发版（强制）

打包**只能走 GitHub Actions**，不要在本地、云主机或任何开发机上直接跑 pyinstaller 产出分发件。细节命令与验收标准见 [pack](.agents/skills/pack/SKILL.md)，这里只钉不可协商的四条。

1. **CI 是唯一打包通道。** PyInstaller 不支持跨平台编译：Linux 主机打不出 Windows exe，容器里也装不齐三端的运行库。本地 `npm run build` / `build:folder` / `pre` 只用于排错，产物不准当交付件。
2. **先升版本号，再打包。** 版本号唯一出处 `pyapp/config.py` 的 `appVersion`，格式 `YYYYMMDD`；同一天第二个及以后依次加 `-1`、`-2`。**禁止用已经发布过的版本号去打新内容**——产物名带版本号，同名不同内容会让下载的人分不清拿的是哪一版。
3. **触发方式二选一。** 只想要产物自查：`gh workflow run build.yml --repo data-python/pyflow --ref master`，跑完 `gh run download <run-id> -n pyflow-windows`。要正式分发：推 tag `v<版本>`，三端构建通过后自动发到 `data-python/pyflow-releases`。
4. **正式分发只走 tag → release。** 不要把 exe 传到临时 CDN、网盘或聊天附件当交付链接；artifact 有 14 天有效期，只算中间产物。给用户的下载地址应该是 `pyflow-releases` 的 release 页。

打包结果不看「构建成功」四个字：CI 的「启动 + 内置 server 探测」步骤必须真有 `index.html` 与 `lute.min.js` 的 200 记录，Windows 还要有 MCP `--selftest` 的 `"ok": true`。拿不到这些输出就如实说没验到，不要用构建绿推渲染成功。

## 测试（强制）

- 用例位置固定：前端单测 `tests/unit`、端到端 `tests/e2e`、Python `tests/python`。`pyapp/test/` 是历史手工脚本，不要往里加用例。
- 常用命令：`pnpm run test` / `pnpm run test:cov` / `pnpm run test:e2e` / `pnpm run test:py`；首次跑 pytest 先 `pnpm run test:py:deps`，首次跑 e2e 先 `pnpm run test:e2e:install`。
- 改 `pyapp/utils` 的纯逻辑补 pytest；改菜单、路由生成、App 外壳补 Vitest；改用户可见流程补 Playwright。
- 测试依赖口径与主依赖一致：前端写精确版本进 `devDependencies`，Python 写 `pyapp/requirements-dev.txt`，不要混进运行依赖。
- Playwright 的 `baseURL` 保持 `http://localhost:3000`：dev server 监听的是 `localhost`（本机解析到 `::1`），写 `127.0.0.1` 会连不上。

## AI 能力接入（强制）

新增任何「AI 能自己调用的示例能力」，照 [cap](.agents/skills/cap/SKILL.md) 的步骤做（契约 → 导出快照 → handler → 弹框 → MCP → 测试），语义规范见 `_todo/20261210-capabilities.md` 的「能力接入规范」。硬性要求：

- 契约只有一处：`pyapp/capabilities.py`。模型看到的能力清单与 `tools` 声明都从它生成，不要在前端或 prompt 里另写一份。前端注册表 `src/core/capabilityRegistry.js` 是「能力 id → handler 工厂」的唯一映射，加能力只改契约和这里，不要在组件里逐个 import。
- 逻辑进 `src/core`，组件只渲染：弹框调用一律走 `createDialogBridge`（`src/core/dialogBridge.js`），危险动作一律走 `createConfirmGate`（`src/core/confirmGate.js`）；禁止在组件里自建 Promise/resolve 变量或“失败自动重发确认”。
- 有副作用的步骤在 `steps` 里标 `readOnly=false` + `confirm=true`；二次确认必须由后端返回 `needConfirm` 触发、由用户点击完成。MCP 没有桌面弹窗：真实执行必须声明 `confirmation='explicit'`，先返回 `NEED_CONFIRM`，用户批准后带 `confirmId` 再调；不得提供跳过确认的开关。
- MCP 真实执行可传 `profile` 复用桌面「SQL 填充」页存的本机连接（`~/.pyflow/sqlfill.sqlite3`），与 `connection` 二选一。解密只在本机、只读、不落盘；Windows（DPAPI）与远端容器读不到桌面主密钥，固定回 `PROFILE_UNREADABLE`，禁止降级成明文或"猜一个密码"。
- 能力名、handler 名、常量名必须一致；`tests/python/test_capabilities.py` 会自动扫 `src/core/*Actions.js` 核对，漂了就红。
- 每个能力至少三件套：契约与声明、handler 语义、一条界面或 E2E 完整链路。真机（真实 key / 真实 MySQL）用 `tests/python/test_capability_live.py`，靠环境变量开关，默认跳过。
- 契约硬门槛：`capabilities.validate()` 必须返回空列表；`ai_chat` 在发请求前自检，不合规回 `CONTRACT_INVALID`，不要绕过它去改 prompt 或 tools。新增规则时同时补 `tests/python/test_capabilities_contract.py` 的坏样本用例。
- MCP 与桌面共用一份契约：新增 action 必须在 `channels` 里声明端；`requiresUi=true` 不得进 `mcp`。MCP 工具由 `pyapp/p30_mcp.py` 直接从 `capabilities.py` 动态注册（Python 服务，执行/改名/密钥都 import 后台引擎；只有动态 SQL 解析走 `mcp/bridge/sqlfill.mjs` 复用前端那份），改契约后必须跑 `./pyenv/bin/python scripts/export-capabilities.py` 并提交快照，否则 `test_mcp_contract_snapshot_is_current` 会红。
- 配置根目录只经 `pyapp/p00_home.py`（`home()` / `path()` / `set_home()`）。**禁止再写死 `~/.pyflow`**：MCP 侧 `profiles.js` 认 `PYFLOW_HOME`，桌面不认就会两边读不同的库，profile 复用直接失效。新模块要落盘时用 `p00_home.path(...)`，不要自己拼 `expanduser`。

## 临时试验代码

- 一次性的验证脚本、抓包/截图、临时构建目录统一放仓库根 `_temp/`（已忽略），不要散落在 `src/`、`pyapp/` 里。
- 有价值的验证手段要沉淀进 `.agents/skills/` 或 `scripts/` 后再提交；临时脚本本身不入库。
