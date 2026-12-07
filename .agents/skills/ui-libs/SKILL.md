---
name: ui-libs
description: pyflow 前端四套 UI 库（Arco Design Vue 主力 / Element Plus / Ant Design Vue / Naive UI）共存的规范：为什么四个都留着、默认选 Arco、三方页面整页搬进来的接入流程与验收线、命名空间与样式冲突规避、全量组件与页面级测试矩阵。接入三方 Vue3 页面、新增页面选库、安装升级任一 UI 库、加组件测试、排查样式串味或 ElButton 渲染成 Arco 按钮时读。
---

# 四套 UI 库共存规范

同一个 Vue 3 应用里同时挂 Arco、Element Plus、Ant Design Vue、Naive UI，四套**全部全局注册**（`app.use`），业务代码直接用 `<Button>` / `<el-button>` / `<a-button>` / `<n-button>`。

## 为什么四个都留着

这个仓库是**宿主**：很多三方 Vue3 页面要整页搬进来，而这些页面各用各的库——有 Element Plus 写的中后台、有 Ant Design Vue 的老项目、有 Naive UI 的新页面。搬进来就得能跑，不能要求对方先改用 Arco。

所以四库共存不是「自己写业务时随手挑」，而是**降低三方页面的接入成本**。这一条决定了两件事：

1. **能不删就不删**。某个库这个月没用上，不代表下个月不接一个用它写的页面。
2. **默认用 Arco**。自己写新代码、拿不准用哪套，一律用 Arco（裸名），别为了「反正都装了」而去引另一套——每多引一套就是多一份样式冲突面。

策略：**Arco 不带前缀做主力**（存量 222 处裸名标签不动），`src/tag.js` 负责把 Element 的 ElButton 救回来。两个已知坑及处置写在下面。

## 当前锁定版本

全部进 `devDependencies`（构建期依赖，产物是 dist），**精确版本，不带 `^`**：

| 库 | 版本 | 模板写法 | 样式来源 |
| --- | --- | --- | --- |
| @arco-design/web-vue | 2.59.0 | `<Button>` 裸名（主力） | `dist/arco.css`（静态） |
| element-plus | 2.14.9 | `<el-button>` / `<ElButton>` | `dist/index.css`（静态，含 `:root` 变量） |
| ant-design-vue | 4.2.6 | `<a-button>` | cssinjs 运行时注入，**不需要**样式文件 |
| naive-ui | 2.45.3 | `<n-button>` | css-render 运行时注入，**没有**样式文件 |

升级前先跑 `npx vitest run`（约 7 分钟），五张表都有对应的守护测试，详见下面「测试矩阵」。

## 命名空间矩阵（实测 551 个组件，两两无交集）

| 库 | 注册名 | 数量 | 来源 |
| --- | --- | --- | --- |
| Element Plus | `El*` | 112 | 组件自带 name |
| Ant Design Vue | `A*` | 136 | 组件自带 name |
| Naive UI | `N*` | 174 | 组件自带 name |
| Arco | 裸名 `Button`/`Input`/`Card`… | 129 | `app.use(ArcoVue, { componentPrefix: '' })` |
| tag.js | 小写 `button` | 1 | 透传原生 `<button>` 的组件 |

Arco 用裸名是**存量代码决定的**（222 处、27 个标签、48 个文件在用 `<Card>` `<Link>` `<Input>` 等），不要随手改成前缀。

这张表**已用全量扫描验证**：551 个组件逐个挂载，没有一个是靠别的库渲染出来的（详见「全量注册冒烟」）。

## 硬坑一：ElButton 被 Arco 劫持（已修，机制要看懂）

现象：不加处理时，`<el-button type="primary">` 渲染出来带 `arco-btn arco-btn-button` 类名，样式是 Arco 的。

原理：Element Plus 的 ElButton 内部是 `createBlock(resolveDynamicComponent(tag))`，`tag` 默认字符串 `'button'`。`resolveDynamicComponent('button')` 查不到同名组件，会 camelize 成 `'Button'` 再查全局注册表 —— 正好命中 Arco 裸名的 `Button`。实测组件链 `Button → ElButton`。

**修法（`src/tag.js`，已生效）**：往注册表塞一个小写 `button`，指向透传原生 `<button>` 的组件。Vue 查表顺序是 `registry[name]` → `registry[camelize(name)]` → `registry[capitalize(camelize(name))]`，所以 `'button'` 这一档先命中我们，ElButton 拿回原生壳；模板里的 `<Button>` 走 `registry['Button']`，仍归 Arco。

```js
// src/tag.js 的 install 里
app._context.components.button = NativeButton
```

两个实现细节，别改坏：

1. **不能用 `app.component('button', ...)`**。Vue 会判定为内置 HTML 标签名并告警 `Do not use built-in or reserved HTML elements as component id: button`，开发控制台一片红。直接写 `_context.components` 无告警（Vue 3 起该结构稳定）。
2. **必须 expose `focus/blur/click/disabled`**。ElButton 把内部 `ref` 挂到渲染结果上，外面可能 `btnRef.value.ref.focus()`；不转发就拿不到原生 DOM 方法。实测外部 ref 调 focus 能落到原生 button 上。

已验证的边界（全部实测通过，测试见 `tests/unit/el-button.test.js`）：普通 / `type=primary` / `plain` / `link` / `loading`（含 spinner 与 disabled）/ `disabled` / `el-button-group` / 带 icon / 点击事件 / 外部 ref。**无 Vue 告警，主包只涨 0.46KB**。

影响面（逐个验过）：本来就**只有 ElButton** 中招。`ElInput`、`ElSelect`、`ElSwitch`、`ElTag`、`ElCheckbox` 全部正常，因为它们的模板用的是 `<input>` 原生标签而不是动态组件。

备选方案（仅当哪天要彻底清理时）：把 Arco 前缀化 `componentPrefix: 'Arco'`，再改 222 处裸名标签。属于大改造，别顺手做。

注意：Arco 用**默认** `componentPrefix: 'A'` 更糟 —— 会和 Ant Design Vue 撞 97 个注册名，两套库直接互相覆盖。

## 硬坑二：Antd 的 reset.css 不要引

`ant-design-vue/dist/reset.css` 是 253 行全局重置，会把 `html { font-family: sans-serif }`、`h1~h6` 边距、`p`/`ul`/`ol` 边距、`input` appearance 全部改写，存量页面排版会变形（实测 h1 从默认字号被压成继承 body 的 14px）。

Antd v4 的组件样式走 cssinjs，**不依赖**这个 reset。真需要基础归一化时再单独引，且要放在 `arco.css` 之前，并复查存量页面。

Element Plus 的 `dist/index.css` 则安全：不含裸的 `html`/`body`/`h1` 规则，只有 `.el-*` 和 `:root` 变量，实测引入前后页面截图一致。

## 按需打包：dev 全量，build 只打用到的库

这是当前采用的方案，它同时满足两个互相冲突的诉求：**开发时四库全在，随便粘页面就能预览；打包时不背用不到的库**。

### 机制：虚拟模块 + 构建期扫描

`vite.config.js` 里注册一个虚拟模块 `virtual:ui-libs`，它在两种模式下吐不同的内容：

| 模式 | 返回 | 结果 |
| --- | --- | --- |
| `vite serve`（dev） | 固定四库 | 四库全量注册，任意页面即插即用 |
| `vite build` | 扫描 `src/**` 后实际用到的库 | 没选中的库**不进模块图**，零字节进产物 |

`src/main.js` 只做一件事：

```js
import { uiLibs } from 'virtual:ui-libs'
for (const [plugin, options] of uiLibs) app.use(plugin, options)
app.use(NativeTags)  // 必须在 Arco 之后
```

**为什么不能只写 `if (import.meta.env.DEV)`**：静态 `import ElementPlus from 'element-plus'` 在文件顶部，即使放进死分支，import 语句仍然参与打包，wheel 分不掉。必须让模块图本身不含它 —— 这就是虚拟模块的作用。

### 判定规则（`scripts/ui-scan.mjs`）

| 命中 | 归库 |
| --- | --- |
`<el-` 或 `from 'element-plus'` | element
`<a-` 或 `from 'ant-design-vue'` | antd
`<n-` 或 `from 'naive-ui'` | naive
裸名 `<Button>` 等 PascalCase，或 `from '@arco-design/web-vue'` | arco

裸名一律算 Arco，和「默认用 Arco」的策略一致。原生 `<a href>` 是小写开头，不会被误判成 `<a-input>`（有单测守）。

看当前推断结果：

```bash
node scripts/ui-scan.mjs   # 或 npm run ui:libs
```

### 强制指定

```bash
UI_LIBS=all     npx vite build   # 四库全打（保守，最稳）
UI_LIBS=none    npx vite build   # 一个不打（最小骨架）
UI_LIBS=arco,element npx vite build
```

未知库名直接抛错，不静默忽略。

### 实测（2026-12-07，同一份源码）

| 方案 | JS 分块 | JS 合计 | CSS 合计 |
| --- | --- | --- | --- |
| 默认（扫描 = arco） | `ui-arco` 844.79 kB | 约 883 kB | 396.83 kB |
| `UI_LIBS=all` | arco 739 + element 849 + naive 1,296 + antd 1,457 | 4,341 kB | 759.2 kB |
| `UI_LIBS=none` | 仍剩 95.5 kB | — | — |

产物按库单独分块（`ui-arco` / `ui-element` / `ui-antd` / `ui-naive`），`ls dist/assets | grep ui-` 一眼能看出打进去了几套。

**`UI_LIBS=none` 也不是 0**：`src/pages` 里有对 Arco 的**直接 import**（`Message`、`Notification`、`es/icon` 的图标），这些是普通代码依赖，扫描器认的是 import 语句，该打还得打。想让 none 真的归零，得先把这些直接 import 挪掉。

### 什么时候会漏库（重要）

静态扫描只看**源码文本**。如果某个三方页面是**运行时动态加载**的（远程 HTML / 远程 Vue 文件 / 组件库在运行时挂载），扫描器根本看不见它用了什么，构建就会漏。

两种情况不同，别混：

- 页面**编进源码**（`src/pages/xxx.vue`）→ 扫描能抓到，自动打包，无需配置。
- 页面**运行时拉取**（远程 URL、后端下发）→ 必须 `UI_LIBS=all`，或者在 `UI_LIBS` 里显式列出，否则线上缺组件、页面静默变空白。

### 验证产物有没有漏/多

```bash
npx vite build
ls dist/assets | grep '^ui-'                    # 应该只有你期望的那几个
grep -rl -- '--el-color-primary' dist/assets     # element 是否混入（0 = 没混）
grep -rl -- 'n-config-provider'  dist/assets     # naive 是否混入
grep -rl -- 'css-dev-only-do-not-override' dist/assets  # antd 是否混入
```

别用 `grep 'el-button'` 这种判断 —— `cancel-button`、`searchfield-cancel-button` 会误报。

## 体积参考

同一次 `vite build` 实测（pyflow，含 monaco/vditor 分包）：

| 方案 | 主包 JS | gzip | CSS | gzip |
| --- | --- | --- | --- | --- |
| 基线（仅 Arco） | 880.93 kB | 257 kB | 397.52 kB | 49 kB |
| 四库全量 `app.use` | 4,395.74 kB | 1,278 kB | 759.89 kB | 97 kB |

全量注册一次涨 3.5MB JS（+1MB gzip）。桌面端本地加载不致命，但首屏解析会慢。现在默认走扫描，只有接了用别家库的页面才会涨。

**不要为了省体积改成「按组件按需」**（`import { ElButton } from 'element-plus'` + 逐组件样式）。那样每接一个新页面都要补 import 和样式，接入成本直接回来了。按库粒度按需已经够用。

Ant 与 Arco 都叫 `a-button`，任何"按需 + 全局注册"的组合都必须显式改名：`app.component('AntButton', AntButton)` / `app.component('ArcoButton', ArcoButton)`。

## 选库：默认 Arco，只有接了别家页面才用别家

**自己写新代码一律 Arco**（裸名 `<Button>` `<Input>` `<Table>`）。拿不准用哪套就用它，别犹豫。

其他三套只在两种情况下出现：

1. **搬进来的三方页面本来就用它** —— 保持原样，别改写。改写成 Arco 要重测整页，收益为零、风险全担。
2. 某个具体场景 Arco 确实做不好，且能说清差在哪（比如 Element 的级联选择器交互、Naive 的虚拟列表）。这时候只在**页面局部**用，不扩散。

按场景的参考分工（仅当 Arco 明显不合适时才查这张表）：

| 场景 | 首选 | 说明 |
| --- | --- | --- |
| 桌面端外壳、导航、布局、侧栏 | Arco | 存量风格统一，顶栏图标用 Material 风格图标 |
| 中后台表单、表格、日期、级联 | Element Plus | 交互链条最成熟 |
| 需要 antd 生态细节（Form 校验、Table 展开） | Ant Design Vue | 保持原项目手感 |
| 轻量弹层、虚拟列表、主题变量深改 | Naive UI | 运行时样式，改主题方便 |

同一页面别混三套以上，按钮和表单控件尽量一套到底，否则圆角、字号、间距会明显不齐。

## 接入一个三方页面

搬别人页面进来时按这个顺序走，别直接粘完就跑：

1. **先看它用的哪套库**。`grep` 它的模板里 `el-` / `a-` / `n-` 前缀，判断主库。四套都装好了，不需要额外 `app.use`。
2. **样式引了没有**。Element 要 `dist/index.css`（已在入口引了）；Antd 走 cssinjs 不用引；Naive 走 css-render 不用引；Arco 要 `dist/arco.css`（已引）。**Antd 的 `reset.css` 绝对不要补**，见硬坑二。
3. **查组件名冲突**。页面里如果写了 `<Button>` 这种裸名，会被 Arco 接走（这是设计如此，见硬坑一）。三方页面一般自带前缀，问题不大；但**自己写的组件名和 Arco 撞名**（比如 `Card`、`Tag`、`Table`）时必须换名。
4. **跑 `ui-pages.test.js` 的形态对照**。已有四套库的整页样例，照它建一个同形态的用例，能立刻暴露「分页器不渲染」「表格空壳」这类安静的失败。
5. **浏览器里过一遍**。jsdom 测不出布局（见下面「jsdom 的两个新坑」），表格宽度、弹层定位、滚动条必须真跑。

## 接口层的常见坑

三方页面搬过来最容易踩的不是报错，是**静默渲染空**——不报错、不警告，就是什么都没有。

### ElPagination 传了 currentPage 就必须挂监听器

Element Plus 的 Pagination 有用法校验：

```js
// element-plus/es/components/pagination/src/pagination.mjs
if (!isAbsent(props.currentPage) && !hasCurrentPageListener) return false  // → 渲染 null
```

只搬了 `:current-page="page"` 而漏了 `@update:current-page`，分页器**整个消失**，控制台连警告都没有（走的是 `debugWarn`，生产环境不输出）。

正确写法（`v-model:current-page` 等价）：

```vue
<el-pagination :total="100" :current-page="page" @update:current-page="p => page = p" />
```

同理，`layout` 里带 `sizes` 时还必须有 `@update:page-size`。另外 `total` 和 `pageCount` 至少给一个，都不给也是渲染 null。

## 测试矩阵

六个文件分工，别乱放：

| 文件 | 守什么 | 用例数 |
| --- | --- | --- |
| `tests/unit/ui-libs.test.js` | 命名空间：各库核心组件按约定前缀注册、四库注册名两两无交集、Arco 占用了 `Button` | 5 |
| `tests/unit/el-button.test.js` | ElButton 劫持修复：渲染成 Element、Arco 仍正常、disabled/loading、**不注册就会坏的回归基准** | 5 |
| `tests/unit/ui-components.test.js` | 组件可用性矩阵：四库各 14~15 个组件**深度**挂载（含 props/插槽/v-model）+ 4 个弹层 | 71 |
| `tests/unit/ui-registry.test.js` | **全量注册冒烟**：551 个注册组件逐个渲染，不许串库 | 4 |
| `tests/unit/ui-pages.test.js` | **三方页面接入**：四库各一整页（表单+表格+分页+弹窗）+ 四库同页混装 | 11 |
| `tests/unit/ui-parents.test.js` | **父容器类组件的上下文可用性**：Menu/Tabs/Select/Steps/Dropdown/Upload/Collapse 等 68 组父子树 | 68 |
| `tests/unit/ui-scan.test.js` | **打包判定**：前缀识别、裸名归 Arco、原生 `<a>` 不误判、`UI_LIBS` 覆盖与未知库名报错 | 13 |

分工：`ui-libs` / `el-button` 守机制，`ui-components` 管单个组件「用得对不对」，`ui-registry` 管「有没有被抢」，`ui-pages` 管「整页搬进来能不能跑」，`ui-parents` 管「必须挂在父容器里那批能不能真用」，`ui-scan` 管「打包时该带哪几套」。

**加组件时优先加 `ui-pages`**：一个页面级用例比十个单词件用例更能暴露真实问题——`ElPagination` 静默渲染空就是整页用例抓到的，单组件用例抓不到（它没有 props 就不触发校验）。

## 父容器类组件的上下文验证（`ui-parents.test.js`）

有 60 多个组件单独挂载必然报错，它们只能待在父容器里：`ElMenuItem` 在 `el-menu`、`NCol` 在 `n-row`、`AUploadDragger` 在 `a-upload`。`ui-registry` 对这批只能证明「注册了、没串库」，可用性一直是空白。

`ui-parents.test.js` 把它们装进正确的父容器再验，三种断言模式：

| 模式 | 适用 | 断言 |
| --- | --- | --- |
| `class`（默认） | 绝大多数终端组件 | 渲染出本库类名 + 子树里无别库类名 |
| `content` | 无类名的功能性组件：`NCountdown`/`NTime`/`NEquation`/`NNumberAnimation`/Provider | 有文本或有 DOM 节点即可 |
| `empty` | `NGlobalStyle`（只往 head 注 CSS） | 只要求不抛异常 |

弹层类（`ElDrawer`/`AntModal`/`NModal`/`NDrawer`）额外传 `scope: '.n-modal'` 之类，**在自己那棵子树里查串味**。查 `document.body` 会把上一个用例残留的别家弹窗算进来，出现假阳性。

### 这套用例踩到的库自身问题

1. **antd Select 的 OptGroup 单个子节点会崩**。`warningPropsUtil` 里 `childs.every`，而 `node.children.default()` 在只有一个子 vnode 时返回的不是数组。子节点一律用数组包一层：`() => [h(AntSelectOption, ...)]`。
2. **antd SpaceCompact 在 render 函数下渲染成 `<!--[object Object]-->`**，伴随 `Invalid vnode type when creating vnode: undefined`。它是 fragment 根，直接当页面根还会让 `@vue/test-utils` 取根节点时崩。目前留成 `it.skip` 记录，待浏览器验证——**不要当成已验证**。
3. **antd 的 `ATableSummary` 系列 / naive 的 `NTh`·`NTd`·`NTr`·`NThead`·`NTbody`·`NLi` / grid 内部件**：公开导出但没有独立可用场景，强行单测只能验「不报错」，价值为零。这类不写用例，在文件底部有清单说明。

## 全量注册冒烟（覆盖 100% 注册组件）

`ui-components.test.js` 只深测 63 个组件，占 551 的 11%。剩下的没人验过，所以补了 `ui-registry.test.js` —— 从 `app._context.components` 取全量注册表，挨个挂一次。

### 机制：不要用 app.mount 循环 551 次

551 次 `createApp().use(四库)` 会慢到不可用（每次 install 都是全量注册）。正确做法是**只建一次 appContext，用 `vrender` 单独挂每个组件**：

```js
const host = createApp({})
host.use(ArcoBare).use(ElementPlus).use(Antd).use(naive).use(NativeTags)
const ctx = host._context            // 四库 + tag.js 的注册表

for (const name of names) {
  const div = document.createElement('div')
  document.body.appendChild(div)
  const vnode = createVNode(reg[name])
  vnode.appContext = ctx             // 关键：绕开 app.mount，直接复用注册表
  vrender(vnode, div)
  await nextTick()
  // 检查 div.innerHTML 的类名前缀
  vrender(null, div)                 // 卸载，避免组件间互相污染
  div.remove()
}
```

551 个组件全部跑完只要 **4.6 秒**（不含 import）。

### 四类结果，只有第一类是故障

| 桶 | 含义 | 是不是 bug |
| --- | --- | --- |
| foreign | 出现别库类名前缀（`el-` 组件里冒出 `arco-btn`） | **是，硬断言必须为 0** |
| error | 渲染抛异常 | 看是否在 `PARENT_REQUIRED` 名单里 |
| empty | 渲染了但没有本库类名 | 子组件 / 纯逻辑组件 / 默认关闭的弹层，正常 |
| ok | 渲染出本库类名 | 正常 |

### 实测基线（2026-12-06）

| 库 | 总数 | ok | empty | error | foreign |
| --- | --- | --- | --- | --- | --- |
| element | 112 | 83 | 13 | 16 | **0** |
| antd | 136 | 98 | 28 | 10 | **0** |
| naive | 174 | 111 | 30 | 33 | **0** |
| arco | 129 | 109 | 20 | 0 | **0** |

551 个组件，**没有一个被别的库接走**。这是四库共存真正想守的底线。

`error` 的 59 个全是「脱离父容器」或「缺 provider」的必然报错，不是缺陷：

- `<ElMenuItem>` 必须在 `<el-menu>` 里，`<NCol>` 必须在 `<n-row>` 里，`<AMenuItem>` 必须在 `<a-menu>` 里
- `ElSelectV2` 缺 `options`、`ACalendar` 缺 `value`
- naive 的 `useDialog`/`useMessage` 等 7 个 composable + `createDiscreteApi` 必须有对应 provider

名单写死在 `PARENT_REQUIRED` 里：**只有名单内的组件才允许报错**，名单外报错就红 —— 这样库升级引入真实故障时能被抓到。

### 发现的脏数据：naive 往注册表塞了非组件

`app.use(naive)` 会把这 14 个不是组件的东西注册成 `N*`：

```
Nundefined  N[object Object]  NheatmapMockData  NtreeGetClickTarget  NpublicDownload
Nfunction String() { [native code] }  Nfunction String() { [native code] },function Number() { [native code] }
NcreateDiscreteApi  NuseDialog  NuseDialogReactiveList  NuseLoadingBar  NuseMessage
NuseModal  NuseModalReactiveList  NuseNotification
```

前 7 个是纯垃圾（`String`/`Number` 构造函数、`[object Object]`、内部 mock 数据被当成组件导出）；后 8 个是官方 composable/工厂函数，被 install 顺带注册。

不用修，不影响使用（没人会去挂 `NuseMessage`），但测试里要用 `JUNK` 名单把它们排除，否则渲染就崩。**名单数量写死断言**，naive 升级后多塞了东西会立刻红。

Element Plus 也有一条：注册表里有个 key 就叫 `undefined`。antd 和 arco 干净。

### 什么时候会红

- 新库升级后某个组件改名 → `total` 对不上
- 某库把组件改成内部动态解析 → `foreign` 非空
- 某库大面积注册失效 → `ok` 掉到基线以下
- 库升级引入新的必填 props → `error` 里出现名单外的组件
- 整页里的分页器 / 表格 / 表单消失 → `ui-pages` 的 `缺 .xx-yy` 断言会指出来

基线数字（ok 下限）跟着实际跑动，改了组件就要同步更新这张表。

## 三方页面的验收线

一个三方页面接进来，算「接好了」的最低标准：

1. `npx vitest run tests/unit/ui-pages.test.js` 里照着它建一个同形态的用例，绿。
2. 浏览器真跑：表格有数据、列宽正常、分页器在、弹窗能开、滚动不卡。
3. 控制台无 `Failed to resolve component`、无 `Do not use built-in or reserved HTML elements`。
4. 存量页面截图对比，标题字号 / 正文字体 / 列表边距三项没变（防样式库串味）。
5. 它如果没有单独的 `app.use` 需求，就别加——四套已经全局装好了。

`ui-components.test.js` 的断言口径是三条，缺一不可：

1. 容器 `innerHTML.length > 20` —— 挡住「组件没渲染、只剩一个注释节点」。
2. 出现本库的类名前缀（`el-` / `ant-` / `n-` / `arco-`）—— 挡住「被别的库接走」。
3. `foreignLibs(container, 自己)` 为空 —— 挡住「别的库的类名混进来」。

第 2、3 条是这套测试真正的价值：光断言「渲染出来了」抓不到劫持，必须断言**是谁渲染的**。

### 加一个组件

在 `CASES` 对应库里加一行即可，其余不用动：

```js
element: {
  // 名字: [组件, 必需的 props, 可选 { noChild | content }]
  Cascader: [ElCascader, { options: [] }],
}
```

挂载矩阵会装齐四个库（`ALL`），所以任何新的串味都会立刻红。

### 跑法与耗时（实测）

| 命令 | 耗时 |
| --- | --- |
| `npx vitest run tests/unit/ui-pages.test.js` | ~2 分 20 秒（用例本身只要 1.2 秒） |
| `npx vitest run tests/unit/ui-components.test.js` | ~2 分 25 秒 |
| `npx vitest run tests/unit/ui-registry.test.js` | ~2 分 25 秒（用例本身只要 4.6 秒） |
| `npx vitest run`（全部 9 个文件） | ~7 分 |

耗时跟用例数基本无关：单个用例只要 1~2 秒，**2 分钟全花在 jsdom 起环境 + 四个库全量加载**（import 占 57%~83%）。所以：

- 日常只改 UI 相关 → 跑 `ui-components.test.js` + `ui-registry.test.js`。
- `-t "element 组件可用"` 只筛 element 那组，**不会更快**（import 是文件级的）。
- `vitest.config.js` 里已设 `isolate: false`（配 `pool: 'threads'`），让同 worker 复用模块缓存，7 分半降到 7 分。若哪天出现「单独跑绿、全量跑红」的串味，先把这个改回 `true` 再定位。

### jsdom 的六个坑（都踩过，别重复）

1. **Arco DatePicker**：不传 `value` 直接渲染空；传了默认插槽会被它当成「自定义触发器」，把内容整个吃掉、picker 不出现。所以 `CASES.arco.DatePicker` 同时给了 `value` 和 `{ noChild: true }`。
2. **弹层要等**：`ElDialog` / `ArcoModal` 一次 `nextTick` 后才出现；Naive 的 `NModal` 走 `lazy-teleport`，还要再等一个 `setTimeout 0`。断言一律查 `document.body`，不是 `container`。
3. **Naive 的 NModal 只认元素内容**：纯文本插槽不落地，要传 `h('div', ...)`。
4. **Element Plus 的 default 导出没有组件**：`import ElementPlus from 'element-plus'` 只有 `version` / `install`，取组件必须命名导入 `import { ElButton } from 'element-plus'`。Arco 的 default 是带组件的，别类推。
5. **ElTable 在 jsdom 里不渲染任何行**（连表头都没有，只剩空壳）。它靠真实 `width` 算列宽，jsdom 没有布局引擎，`clientWidth` 恒为 0。所以 `ui-pages.test.js` 里 Element 那一页只断言挂载 + 不串味，数据行交给浏览器验证。Antd / Naive / Arco 的表格数据在 jsdom 里能正常渲染，别以为四家都一样。
6. **ElPagination 传了 `currentPage` 却没挂监听器 → 渲染 `null`**，控制台无输出（`debugWarn` 在生产静默）。详见上面「接口层的常见坑」。

另外 `tests/setup.js` 已经补了 `matchMedia` / `ResizeObserver` / `IntersectionObserver` / `scrollTo`，Arco 的响应式布局和弹层依赖它们，删了会大面积挂。

## 自检清单

1. `npx vitest run` 全绿（192 个用例：命名空间 5 + ElButton 5 + 组件矩阵 71 + 全量注册 4 + 页面接入 11 + 父容器 68 + 扫描器 13 + 业务 14，另有 1 个 skip）。
2. `npx vite build` 后 `ls dist/assets | grep '^ui-'`，只该出现源码用到的那几套。

## 覆盖率现状（诚实版）

| 层级 | 覆盖 | 占比 |
| --- | --- | --- |
| 挂载冒烟（能注册、不串库） | 551 / 551 | 100% |
| 深度可用性（props / v-model / 事件） | 63 | 11.4% |
| 上下文可用性（装进父容器能跑） | 161 | 29.2% |

`ui-parents` 把 Menu、Tabs、Select、Steps、Dropdown、Upload、Collapse、弹层、Provider 这些**使用率最高的容器族**补齐了。剩下没验的集中在三类：

1. 内部件（表格单元格、grid 内部实现），本身没有独立用法；
2. 冷门独立组件（`ElWatermark`、`ElSegmented`、`ElTour`、`NImagePreview`、`AImagePreviewGroup`、`AAffix`、`ATour` 等），挂载冒烟证明能用，深度用法没测；
3. antd `SpaceCompact` 一个已知问题件。

真实说法是：**551 个都验证过「能挂载、不被抢」，161 个验证过「在正确上下文里真能用」，63 个验证过「props 和交互对」**。不要说成「每个组件都做了可用性测试」。
2. `npx vite build` 无 `Failed to resolve component` 警告。
3. 改动涉及存量页面时，截图对比：标题字号、正文字体、列表边距三项没变。
4. 用了 `<el-button>` 的页面确认 class 是 `el-button ...` 且不含 `arco-btn`。
5. 开发控制台不应出现 `Do not use built-in or reserved HTML elements as component id` —— 出现说明有人把 `_context.components.button` 写回了 `app.component('button', ...)`。
