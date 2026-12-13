<template>
  <Layout class="layout-demo">

    <LayoutSider v-model:collapsed="collapsed" collapsible :collapsed-width="65" :width="280">

      <Row v-if="!collapsed" class="logo">
        <Col :span="8">
        <Button type="text" @click="openLibrary">功能库</Button>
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


      <!-- 搜索入口。做成整行的假输入框而不是第四个按钮：
           四个按钮挤在 280px 里会换行，而搜索需要一眼看见 -->
      <button v-if="!collapsed" class="search-entry" type="button" @click="searchOpen = true">
        <span class="search-entry__text">搜索功能或插件</span>
        <kbd class="search-entry__kbd">Ctrl K</kbd>
      </button>

      <Menu :style="{ width: '100%' }" @menu-item-click="onClickMenuItem">

        <SideItem :menu="menuList" />


      </Menu>

    </LayoutSider>

    <LayoutContent>
      <router-view :key="routeKey"></router-view>
    </LayoutContent>

    <!-- 助手挂在 Layout 里而不是 body 上：常驻时它要当布局的一列，浮动时靠 fixed 脱流 -->
    <AssistantHost>
      <AssistantChat @settings="openSettings" />
    </AssistantHost>

    <FeatureLibrary v-model:open="libraryOpen" :menu="menu" />

    <GlobalSearch v-model:open="searchOpen" />
  </Layout>

</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from "vue"
import { useRoute, useRouter } from 'vue-router';
import { IconMoon, IconSun } from '@arco-design/web-vue/es/icon';

import SideItem from "./components/SideItem.vue";
import FeatureLibrary from "./components/FeatureLibrary.vue";
import AssistantHost from "./components/AssistantHost.vue";
import GlobalSearch from "./components/GlobalSearch.vue";
import { filterMenu, hydrateFavorites, useFavorites } from "./store/favorites";
import { hydrateHost } from "./store/assistantHost.js";
import { libraryOpen, openLibrary } from "./store/ui";
import AssistantChat from "./components/AssistantChat.vue";
import { closeHost } from "./store/assistantHost.js";
// Notification.info({ content: `You select ${key}`, showIcon: true });
import menu from "./menu";
const router = useRouter();
const route = useRoute();
// 配置目录切换后整页重建：页面里缓存的连接、页签、路径都是旧目录的
const homeEpoch = ref(0)
const routeKey = computed(() => `${route.fullPath}#${homeEpoch.value}`)

const onHomeChanged = () => {
  homeEpoch.value += 1
  closeHost()
  // 收藏也跟着配置目录走：新目录里没有存档就退回默认三项
  hydrateFavorites()
  // 助手的「常驻 + 宽度」也在同一张表里，换新包/清站点数据都该还在
  hydrateHost()
}

onMounted(() => {
  window.addEventListener('pyflow:home-changed', onHomeChanged)
  hydrateFavorites()
  hydrateHost()
})
onBeforeUnmount(() => window.removeEventListener('pyflow:home-changed', onHomeChanged))

const isDark = ref(false)
const collapsed = ref(false)


// 侧栏只显示收藏的项。没收藏的还在功能库里，随时能加回来 ——
// 48 个页面平铺才是"看起来像个大杂烩"的原因。
const { favorites } = useFavorites()
const menuList = computed(() => filterMenu(menu, favorites.value))
const searchOpen = ref(false)

// Ctrl/Cmd + K 唤起搜索。mac 上习惯用 Cmd，两边都认。
// 在输入框里也允许触发 —— 搜索本身就是"从任何地方跳走"，
// 判断焦点反而会让用户在编辑器里按了没反应。
const onSearchHotkey = (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault()
    searchOpen.value = true
  }
}

onMounted(() => window.addEventListener('keydown', onSearchHotkey))
onBeforeUnmount(() => window.removeEventListener('keydown', onSearchHotkey))

const onClickMenuItem = (key) => {
  // Notification.info({ content: `You select ${key}`, showIcon: true });
  router.push(key)
}

const openLink = () => {
  window.open("https://github.com/data-python/pyflow-releases/releases")
}

const openSettings = () => {
  closeHost()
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

/* Arco 弹层从 1000 起递增，和抽屉/对话框同一层时会被下面的输入区压住，
   面板里的下拉、日历点不到（Playwright 报 textarea intercepts pointer events）。
   抬到 2600：高于抽屉与对话框，仍低于 message 的 5000。 */
.arco-trigger-popup {
  z-index: 2600 !important;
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

.search-entry {
  display: flex;
  align-items: center;
  gap: 8px;
  width: calc(100% - 16px);
  margin: 0 8px 6px;
  padding: 6px 10px;
  border: 1px solid var(--color-border-2, #e5e6eb);
  border-radius: 6px;
  background: transparent;
  color: var(--color-text-3, #86909c);
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}

.search-entry:hover {
  border-color: var(--color-border-3, #c9cdd4);
}

.search-entry__text {
  flex: 1;
}

.search-entry__kbd {
  padding: 1px 5px;
  border: 1px solid var(--color-border-2, #e5e6eb);
  border-radius: 4px;
  font-family: inherit;
  font-size: 11px;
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
