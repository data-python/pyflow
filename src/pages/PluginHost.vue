<template>
  <div class="host">
    <aside class="host__side">
      <div class="host__head">
        <span class="host__title">插件</span>
        <button class="host__reload" :disabled="loading" @click="load">刷新</button>
      </div>

      <template v-if="plugins.length">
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
      </template>

      <p v-else-if="error" class="host__error">{{ error }}</p>
      <p v-else-if="!loading" class="host__note">还没有插件。</p>

      <p class="host__note">插件放在远程站点上，改一次 push 一次，壳不用重新打包。</p>
    </aside>

    <main class="host__main">
      <PluginFrame v-if="current" :plugin="current" @bridge-error="onBridgeError" />
      <div v-else class="host__empty">{{ loading ? '正在拉插件清单…' : '左边选一个插件' }}</div>
    </main>
  </div>
</template>

<script setup>
/**
 * 插件宿主页。
 *
 * 清单从远程 index.json 拉，插件本身也从远程站点加载 —— 这一页就是"不发版"的落点：
 * 改插件只需 push 到 pyflow-plugins，用户重开就是这个版本。
 *
 * 清单的拉取和缓存放在 plugins/index.js，因为全局搜索也要用它。
 */
import { onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import PluginFrame from '../components/PluginFrame.vue'
import { loadPluginIndex } from '../plugins/index'

const route = useRoute()

const plugins = ref([])
const current = ref(null)
const loading = ref(false)
const error = ref('')

async function load() {
  loading.value = true
  error.value = ''

  try {
    plugins.value = await loadPluginIndex({ force: true })

    // 从搜索跳进来时带着 ?id=，优先选它；否则保留当前选中，再否则选第一个
    const wanted = String(route.query.id || '')
    current.value =
      plugins.value.find((p) => p.id === wanted) ||
      plugins.value.find((p) => p.id === current.value?.id) ||
      plugins.value[0] ||
      null
  } catch (err) {
    // Pages 的 CDN 在同步期会返回不带 CORS 头的 503，浏览器统一报成
    // "Failed to fetch"，看起来像代码坏了。这里把它翻成人话。
    const syncHint = /failed to fetch|networkerror/i.test(err.message)
      ? '。如果刚发布过插件，等一两分钟再点刷新——CDN 同步完成前就是这个报错'
      : ''
    error.value = `拉不到插件清单：${err.message}${syncHint}`
    plugins.value = []
    current.value = null
  } finally {
    loading.value = false
  }
}

function onBridgeError(err) {
  console.warn('[plugin] 能力调用被拒', err.code, err.message)
}

onMounted(load)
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
.host__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 8px 8px;
}
.host__title {
  font-size: 12px;
  color: var(--color-text-3, #86909c);
}
.host__reload {
  border: 0;
  background: transparent;
  color: var(--color-text-3, #86909c);
  font-size: 11px;
  cursor: pointer;
}
.host__reload:disabled {
  opacity: 0.5;
  cursor: not-allowed;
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
.host__note,
.host__error {
  margin: 16px 8px 0;
  font-size: 11px;
  line-height: 1.5;
  color: var(--color-text-3, #86909c);
}
.host__error {
  color: var(--danger-6, #f53f3f);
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
