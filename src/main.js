import { createApp } from 'vue'
import App from './App.vue';
import { createAppRouter } from './router.js'

// —— UI 库按需注册，规范见 .agents/skills/ui-libs/SKILL.md ——
// virtual:ui-libs 由 vite 插件生成：
//   dev   → 四库全量（三方页面随手粘进来就能预览）
//   build → 只含 src 源码实际用到的库（没用到的不进产物）
// 想强制指定：UI_LIBS=all | none | arco,element 再跑 vite build
import { uiLibs } from 'virtual:ui-libs'
// 小写 button 透传组件，修 ElButton 被 Arco 裸名 Button 劫持，见 src/tag.js
import { NativeTags } from './tag.js';

const pages = import.meta.glob('./pages/*.vue');
const router = createAppRouter(pages)

const app = createApp(App);
app.use(router);
// Arco 必须排最前且 componentPrefix ''（裸名 Button/Input/Card…，存量代码全依赖这个）
for (const [plugin, options] of uiLibs) app.use(plugin, options)
// 必须在 Arco 之后注册才能覆盖 'button' 这一档解析；同名不同大小写互不冲突
app.use(NativeTags);
app.mount('#app');
