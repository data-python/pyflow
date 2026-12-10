<template>
  <Layout class="layout-demo">

    <LayoutSider v-model:collapsed="collapsed" collapsible :collapsed-width="65" :width="280">

      <Row v-if="!collapsed" class="logo">
        <Col :span="8">
        <Button type="text" @click="libraryOpen = true">功能库</Button>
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
      <router-view :key="routeKey" @open-library="libraryOpen = true"></router-view>
    </LayoutContent>

    <FloatingDrawer ref="assistantDrawer" title="PyFlow 助手" button-label="打开助手">
      <AssistantChat @settings="openSettings" />
    </FloatingDrawer>

    <FeatureLibrary v-model:open="libraryOpen" :menu="menu" />
  </Layout>

</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from "vue"
import { useRoute, useRouter } from 'vue-router';
import { IconMoon, IconSun } from '@arco-design/web-vue/es/icon';

import SideItem from "./components/SideItem.vue";
import FeatureLibrary from "./components/FeatureLibrary.vue";
import FloatingDrawer from "./components/FloatingDrawer.vue";
import { filterMenu, useFavorites } from "./store/favorites";
import AssistantChat from "./components/AssistantChat.vue";
// Notification.info({ content: `You select ${key}`, showIcon: true });
import menu from "./menu";
const router = useRouter();
const route = useRoute();
// 配置目录切换后整页重建：页面里缓存的连接、页签、路径都是旧目录的
const homeEpoch = ref(0)
const routeKey = computed(() => `${route.fullPath}#${homeEpoch.value}`)

const onHomeChanged = () => {
  homeEpoch.value += 1
  assistantDrawer.value?.close()
}

onMounted(() => window.addEventListener('pyflow:home-changed', onHomeChanged))
onBeforeUnmount(() => window.removeEventListener('pyflow:home-changed', onHomeChanged))

const isDark = ref(false)
const collapsed = ref(false)
const libraryOpen = ref(false)

// 侧栏只显示收藏的项。没收藏的还在功能库里，随时能加回来 ——
// 48 个页面平铺才是"看起来像个大杂烩"的原因。
const { favorites } = useFavorites()
const menuList = computed(() => filterMenu(menu, favorites.value))
const assistantDrawer = ref(null)

const onClickMenuItem = (key) => {
  // Notification.info({ content: `You select ${key}`, showIcon: true });
  router.push(key)
}

const openLink = () => {
  window.open("https://github.com/data-python/pyflow-releases/releases")
}

const openSettings = () => {
  assistantDrawer.value?.close()
  router.push('/Settings')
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

.layout-demo :deep(.arco-layout-footer) {}
</style>
