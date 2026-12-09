<template>
  <Layout class="layout-demo">

    <LayoutSider v-model:collapsed="collapsed" collapsible :collapsed-width="65" :width="280">

      <Row v-if="!collapsed" class="logo">
        <Col :span="8">
        <Button type="text">导航定制</Button>
        </Col>
        <Col :span="8">
        <Button type="text" @click="toggleDark">{{ !isDark ? "腹黑模式" : "停止腹黑" }}</Button>
        </Col>
        <Col :span="8">
        <Button type="text" @click="openLink">手动更新</Button>
        </Col>
      </Row>
      <div v-else class="logo logo-collapsed">
        <Button
          class="theme-toggle-collapsed"
          type="text"
          :aria-label="isDark ? '停止腹黑' : '腹黑模式'"
          :title="isDark ? '停止腹黑' : '腹黑模式'"
          @click="toggleDark"
        >
          <IconSun v-if="isDark" />
          <IconMoon v-else />
        </Button>
      </div>


      <Menu :style="{ width: '100%' }" @menu-item-click="onClickMenuItem">

        <SideItem :menu="menuList" />


      </Menu>

    </LayoutSider>

    <LayoutContent>
      <router-view></router-view>
    </LayoutContent>

    <FloatingDrawer title="PyFlow 助手" button-label="打开助手">
      <div class="assistant-demo">
        <div class="assistant-demo__avatar">AI</div>
        <div>
          <h3 class="assistant-demo__title">PyFlow 助手</h3>
          <p class="assistant-demo__text">
            侧边抽屉已就绪。这里可以放置对话内容、MCP 工具调用结果或任务执行状态。
          </p>
        </div>
      </div>
    </FloatingDrawer>
  </Layout>

</template>

<script setup>
import { ref } from "vue"
import { useRouter } from 'vue-router';
import { IconMoon, IconSun } from '@arco-design/web-vue/es/icon';

import SideItem from "./components/SideItem.vue";
import FloatingDrawer from "./components/FloatingDrawer.vue";
// Notification.info({ content: `You select ${key}`, showIcon: true });
import menu from "./menu";
const router = useRouter();

const isDark = ref(false)
const collapsed = ref(false)
const menuList = ref(menu)

const onClickMenuItem = (key) => {
  // Notification.info({ content: `You select ${key}`, showIcon: true });
  router.push(key)
}

const openLink = () => {
  window.open("https://github.com/data-python/pyflow-releases/releases")
}

const toggleDark = () => {
  if (document.body.getAttribute('arco-theme')) {
    isDark.value = false
    document.body.removeAttribute('arco-theme');
  } else {
    isDark.value = true
    document.body.setAttribute('arco-theme', 'dark')
  }
}

</script>


<style>
html,
body {
  height: 100%;
}

#app {
  height: 100%;
  overflow-y: hidden;
}
</style>

<style scoped>
.layout-demo {
  box-sizing: border-box;
  height: 100%;
  background: var(--color-fill-2);
  border: 1px solid var(--color-border);
}

.layout-demo :deep(.arco-layout-sider) {
  /*min-width: 300px;*/
}

.layout-demo :deep(.arco-layout-sider) .logo {
  /* height: 32px; */
  /* line-height: 32px; */
  /* font-weight: bold; */
  margin: 8px;
  /* color: white; */
  background: rgba(255, 255, 255, 0.2);
  text-align: center;
  overflow: hidden;
}

.layout-demo :deep(.arco-layout-sider) .logo-collapsed {
  display: flex;
  justify-content: center;
  margin: 8px 0;
  background: transparent;
}

.layout-demo :deep(.arco-layout-sider) .theme-toggle-collapsed {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  min-width: 0;
  padding: 8px 0;
}

.layout-demo :deep(.arco-layout-sider-collapsed .arco-menu) {
  width: 100%;
}

.layout-demo :deep(.arco-layout-sider-collapsed .arco-menu .arco-menu-item),
.layout-demo :deep(.arco-layout-sider-collapsed .arco-menu .arco-menu-group-title),
.layout-demo :deep(.arco-layout-sider-collapsed .arco-menu .arco-menu-pop-header),
.layout-demo :deep(.arco-layout-sider-collapsed .arco-menu .arco-menu-inline-header) {
  justify-content: center;
  height: 40px;
  padding-right: 0;
  padding-left: 0;
}

.layout-demo :deep(.arco-layout-sider-collapsed .arco-menu .arco-menu-icon) {
  display: flex;
  justify-content: center;
  width: 100%;
  margin-right: 0;
}

.layout-demo :deep(.arco-layout-sider-collapsed .arco-menu .arco-menu-has-icon > *:not(.arco-menu-icon)) {
  display: none;
}

.layout-demo :deep(.arco-layout-sider-light) .logo {
  background: var(--color-fill-2);
}

.layout-demo :deep(.arco-layout-header) {
  height: 64px;
  line-height: 64px;
  background: var(--color-bg-3);
}

.layout-demo :deep(.arco-layout-footer) {
  height: 48px;
  font-weight: 400;
  font-size: 14px;
  line-height: 48px;
}

.layout-demo :deep(.arco-layout-content) {
  padding: 16px;
  color: var(--color-text-2);
  font-weight: 400;
  font-size: 14px;
  background: var(--color-bg-3);
}

.assistant-demo {
  display: flex;
  gap: 12px;
  align-items: flex-start;
}

.assistant-demo__avatar {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  color: #fff;
  font-size: 12px;
  font-weight: 600;
  background: rgb(var(--primary-6, 22, 93, 255));
  border-radius: 10px;
}

.assistant-demo__title {
  margin: 0 0 6px;
  color: var(--color-text-1);
  font-size: 16px;
  font-weight: 600;
}

.assistant-demo__text {
  margin: 0;
  color: var(--color-text-2);
  font-size: 13px;
  line-height: 1.7;
}

.layout-demo :deep(.arco-layout-footer) {}
</style>
