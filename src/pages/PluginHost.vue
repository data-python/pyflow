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
 * 开发时指向本地插件服务（node _plugins/serve.mjs），打包后指向 Pages。
 * 两边返回的 index.json 结构一致，解析逻辑只有一套。
 */
import { onMounted, ref } from 'vue'
import PluginFrame from '../components/PluginFrame.vue'

/**
 * 清单地址优先级：
 *   1. VITE_PLUGIN_INDEX —— 调试线上插件时用它顶掉默认值
 *   2. dev 走本地插件服务（node _plugins/serve.mjs）
 *   3. 打包后走 Pages
 */
const INDEX_URL =
  import.meta.env.VITE_PLUGIN_INDEX ||
  (import.meta.env.DEV
    ? 'http://localhost:5180/index.json'
    : 'https://data-python.github.io/pyflow-plugins/index.json')

const plugins = ref([])
const current = ref(null)
const loading = ref(false)
const error = ref('')

/**
 * 把索引里的 base 和插件 id 拼成完整地址。
 *
 * base 可能写成绝对 URL（线上）或 /path/（同源部署），两种都要认。
 * 拼出来的必须能直接喂给 Wujie —— 它要一个完整地址自己去 fetch。
 */
function entryUrl(base, id) {
  const abs = /^https?:\/\//.test(base) ? base : new URL(base, window.location.origin).href
  return `${abs.endsWith('/') ? abs : `${abs}/`}${id}/`
}

async function load() {
  loading.value = true
  error.value = ''

  try {
    const res = await fetch(INDEX_URL, { cache: 'no-store' })
    if (!res.ok) throw new Error(`清单返回 ${res.status}`)

    const data = await res.json()
    if (!Array.isArray(data.plugins)) throw new Error('清单格式不对，缺 plugins')

    plugins.value = data.plugins.map((p) => ({ ...p, url: entryUrl(data.base || '', p.id) }))

    // 已选中的插件还在就保留，否则回到第一个，避免刷新后白屏
    const keep = plugins.value.find((p) => p.id === current.value?.id)
    current.value = keep || plugins.value[0] || null
  } catch (err) {
    error.value = `拉不到插件清单：${err.message}`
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
