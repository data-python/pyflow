import { createApp } from 'vue'
import App from './App.vue';
import { createAppRouter } from './router.js'

import ArcoVue from '@arco-design/web-vue';
import '@arco-design/web-vue/dist/arco.css';

const pages = import.meta.glob('./pages/*.vue');
const router = createAppRouter(pages)

const app = createApp(App);
app.use(router);
app.use(ArcoVue, {
  componentPrefix: ''
});
app.mount('#app');


