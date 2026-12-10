<template>
  <div class="host">
    <aside class="host__side">
      <div class="host__title">插件</div>
      <button
        v-for="item in plugins"
        :key="item.id"
        class="host__item"
        :class="{ 'is-active': current?.id === item.id }"
        @click="current = item"
      >
        <span class="host__name">{{ item.name }}</span>
        <span class="host__badge">{{ item.trust === 'official' ? '官方' : '社区' }}</span>
      </button>
      <p class="host__note">
        清单暂时写死在前端。等远程插件仓（pyflow-plugins）建起来，这里换成拉 index.json。
      </p>
    </aside>

    <main class="host__main">
      <PluginFrame v-if="current" :plugin="current" @bridge-error="onBridgeError" />
      <div v-else class="host__empty">左边选一个插件</div>
    </main>
  </div>
</template>

<script setup>
/**
 * 插件宿主页。
 *
 * 这一页只做两件事：列出有哪些插件、把选中的那个交给 PluginFrame。
 * 插件怎么加载、怎么调能力，都在容器和能力桥里，不在这。
 */
import { ref } from 'vue'
import PluginFrame from '../components/PluginFrame.vue'

/**
 * 内置清单。
 *
 * url 现在指向本地静态服务（`node _plugins/serve.mjs` 起的那个），
 * 等 pyflow-plugins 仓库上线后改成 Pages 地址，这一处换掉就行。
 */
const DEV_BASE = 'http://localhost:5180'

const plugins = ref([
  {
    id: 'demo-json2csv',
    name: 'JSON 转 CSV',
    version: '0.1.0',
    url: `${DEV_BASE}/demo-json2csv/`,
    trust: 'official',
    capabilities: ['fs.saveFile', 'fs.writeFile'],
  },
])

const current = ref(plugins.value[0] ?? null)

function onBridgeError(err) {
  console.warn('[plugin] 能力调用被拒', err.code, err.message)
}
</script>

<style scoped>
.host {
  display: flex;
  height: 100%;
  min-height: 0;
}
.host__side {
  width: 200px;
  flex: none;
  border-right: 1px solid var(--color-border-2, #e5e6eb);
  padding: 12px 8px;
  overflow: auto;
}
.host__title {
  font-size: 12px;
  color: var(--color-text-3, #86909c);
  padding: 0 8px 8px;
}
.host__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: 8px;
  margin-bottom: 2px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}
.host__item:hover {
  background: var(--color-fill-2, #f2f3f5);
}
.host__item.is-active {
  background: var(--color-fill-2, #f2f3f5);
  font-weight: 600;
}
.host__badge {
  font-size: 11px;
  color: var(--color-text-3, #86909c);
}
.host__note {
  margin: 16px 8px 0;
  font-size: 11px;
  line-height: 1.5;
  color: var(--color-text-3, #86909c);
}
.host__main {
  flex: 1;
  min-width: 0;
  overflow: hidden;
}
.host__empty {
  display: grid;
  place-items: center;
  height: 100%;
  color: var(--color-text-3, #86909c);
  font-size: 14px;
}
</style>
