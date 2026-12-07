---
name: ui-libs
description: pyflow 前端四套 UI 库（Arco Design Vue / Element Plus / Ant Design Vue / Naive UI）共存的命名空间、样式引入、按需配置与已知冲突规避。新增页面选库、安装升级任一 UI 库、排查组件样式串味或 ElButton 渲染成 Arco 按钮时读。
---

# 四套 UI 库共存规范

同一个 Vue 3 应用里同时挂 Arco、Element Plus、Ant Design Vue、Naive UI。共存本身成立，但有两条硬坑必须先知道：**ElButton 会被 Arco 劫持**、**Antd 的 reset.css 会污染存量排版**。

## 当前锁定版本

全部进 `devDependencies`（构建期依赖，产物是 dist），**精确版本，不带 `^`**：

| 库 | 版本 | 模板写法 | 样式来源 |
| --- | --- | --- | --- |
| @arco-design/web-vue | 2.59.0 | `<Button>` 裸名 | `dist/arco.css`（静态） |
| element-plus | 2.14.9 | `<el-button>` | `dist/index.css`（静态，含 `:root` 变量） |
| ant-design-vue | 4.2.6 | `<a-button>` | cssinjs 运行时注入，**不需要**样式文件 |
| naive-ui | 2.45.3 | `<n-button>` | css-render 运行时注入，**没有**样式文件 |

升级前先跑 `npx vitest run tests/unit/ui-libs.test.js`，它守的就是这几张表。

## 命名空间矩阵（实测 551 个组件，两两无交集）

| 库 | 注册名 | 数量 | 来源 |
| --- | --- | --- | --- |
| Element Plus | `El*` | 112 | 组件自带 name |
| Ant Design Vue | `A*` | 136 | 组件自带 name |
| Naive UI | `N*` | 174 | 组件自带 name |
| Arco | 裸名 `Button`/`Input`/`Card`… | 129 | `app.use(ArcoVue, { componentPrefix: '' })` |

Arco 用裸名是**存量代码决定的**（222 处、27 个标签、48 个文件在用 `<Card>` `<Link>` `<Input>` 等），不要随手改成前缀。

## 硬坑一：ElButton 被 Arco 劫持

现象：页面上 `<el-button type="primary">` 渲染出来带 `arco-btn arco-btn-button` 类名，样式是 Arco 的。

原理：Element Plus 的 ElButton 内部用 `<component :is="tag">` 渲染，`tag` 默认是字符串 `'button'`。Vue 的 `resolveDynamicComponent('button')` 查不到 `button`，会 camelize + capitalize 成 `Button` 去查全局注册表 —— 正好命中 Arco 裸名的 `Button`。实测组件链 `Button → ElButton`。

影响面（逐个验过）：**只有 ElButton 中招**。`ElInput`、`ElSelect`、`ElSwitch`、`ElTag`、`ElCheckbox` 全部正常，因为它们的模板用的是 `<input>` 原生标签而不是动态组件。

三条出路，按成本排：

1. **共存期禁用 `<el-button>`**（当前采用）。按钮用 Arco / Naive / Ant，Element 只负责表单、表格、日期这类控件。
2. **把 Arco 前缀化**：`app.use(ArcoVue, { componentPrefix: 'Arco' })`，再把 222 处裸名标签改成 `<ArcoButton>` 等，ElButton 即可恢复。彻底但要动 27 个标签、48 个文件，属于大改造，动手前先小范围试跑。
3. 不 prefix 而想去掉冲突：Vue 3 没有 unregister API，删 `app._context.components.Button` 属于 hack，别用。

注意：Arco 用**默认** `componentPrefix: 'A'` 更糟 —— 会和 Ant Design Vue 撞 97 个注册名，两套库直接互相覆盖。

## 硬坑二：Antd 的 reset.css 不要引

`ant-design-vue/dist/reset.css` 是 253 行全局重置，会把 `html { font-family: sans-serif }`、`h1~h6` 边距、`p`/`ul`/`ol` 边距、`input` appearance 全部改写，存量页面排版会变形（实测 h1 从默认字号被压成继承 body 的 14px）。

Antd v4 的组件样式走 cssinjs，**不依赖**这个 reset。真需要基础归一化时再单独引，且要放在 `arco.css` 之前，并复查存量页面。

Element Plus 的 `dist/index.css` 则安全：不含裸的 `html`/`body`/`h1` 规则，只有 `.el-*` 和 `:root` 变量，实测引入前后页面截图一致。

## 体积：全量 vs 按需

同一次 `vite build` 实测（pyflow，含 monaco/vditor 分包）：

| 方案 | 主包 JS | gzip | CSS | gzip |
| --- | --- | --- | --- | --- |
| 基线（仅 Arco） | 880.93 kB | 257 kB | 397.52 kB | 49 kB |
| 四库全量 `app.use` | 4,395.74 kB | 1,278 kB | 759.89 kB | 97 kB |

全量注册一次涨 3.5MB JS（+1MB gzip）。桌面端本地加载不致命，但首屏解析会慢，能在意就在意。

按需写法（实验工程实测：四库各取 button/input/select，主包 869.86 kB、CSS 174 kB）：

```js
// Element Plus：组件 + 逐组件样式，base 必备
import { ElButton, ElInput } from 'element-plus'
import 'element-plus/es/components/base/style/css'
import 'element-plus/es/components/button/style/css'
import 'element-plus/es/components/input/style/css'

// Ant Design Vue：组件自带 cssinjs，引样式反而是错的
import { Button as AntButton } from 'ant-design-vue'

// Naive UI：无样式文件
import { NButton } from 'naive-ui'

// Arco：css.js 内部已经 import 基础 style/index.css，缺了它组件会变灰块
import { Button as ArcoButton } from '@arco-design/web-vue'
import '@arco-design/web-vue/es/button/style/css'
```

Ant 与 Arco 都叫 `a-button`，任何"按需 + 全局注册"的组合都必须显式改名：`app.component('AntButton', AntButton)` / `app.component('ArcoButton', ArcoButton)`。

## 新页面选库

- 桌面端外壳、导航、布局、侧栏：**Arco**（存量风格统一，顶栏图标用 Material 风格图标）
- 中后台表单、表格、日期、级联：**Element Plus**
- 需要 antd 生态细节（如 Form 校验体验、Table 的 expandable 风格）：**Ant Design Vue**
- 轻量弹层、虚拟列表、主题变量深改：**Naive UI**

同一页面别混三套以上，按钮和表单控件尽量一套到底，否则圆角、字号、间距会明显不齐。

## 自检清单

1. `npx vitest run tests/unit/ui-libs.test.js` 全绿（命名空间没被侵占）。
2. `npx vite build` 无 `Failed to resolve component` 警告。
3. 改动涉及存量页面时，截图对比：标题字号、正文字体、列表边距三项没变。
4. 用了 `<el-button>` 的页面必须肉眼确认渲染的是 Element 按钮而不是 Arco 按钮。
