import { createApp } from 'vue'
import App from './App.vue';
import { createAppRouter } from './router.js'

// —— 四套 UI 库共存：命名空间矩阵见 .agents/skills/ui-libs/SKILL.md ——
// Arco：componentPrefix '' → 裸名注册（Button/Input/Card/Link…），存量代码全依赖这个
import ArcoVue from '@arco-design/web-vue';
import '@arco-design/web-vue/dist/arco.css';
// Element Plus：El*（ElButton/ElInput…）
import ElementPlus from 'element-plus';
import 'element-plus/dist/index.css';
// Ant Design Vue：A*（AButton/AInput…）
// 刻意不引 dist/reset.css：它是 253 行全局重置（html font-family:sans-serif、h1~h6/p/ul 边距全部改写），
// 会覆盖存量页面的基础排版。Antd v4 组件样式走 cssinjs，不依赖这个 reset。
import Antd from 'ant-design-vue';
// Naive UI：N*（NButton/NInput…），无静态样式文件，样式由 css-render 运行时注入
import naive from 'naive-ui';
// 小写 button 透传组件，修 ElButton 被 Arco 裸名 Button 劫持，见 src/tag.js
import { NativeTags } from './tag.js';

const pages = import.meta.glob('./pages/*.vue');
const router = createAppRouter(pages)

const app = createApp(App);
app.use(router);
app.use(ArcoVue, {
  componentPrefix: ''
});
app.use(ElementPlus);
app.use(Antd);
app.use(naive);
// 必须在 Arco 之后注册才能覆盖 'button' 这一档解析；同名不同大小写互不冲突
app.use(NativeTags);
app.mount('#app');
