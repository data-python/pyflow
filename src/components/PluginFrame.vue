<template>
  <div class="plugin-frame">
    <!--
      trust === 'official' 走 Wujie：JS 在同域 iframe 里跑，DOM 挂到主文档的
      shadowRoot 下，插件的字体、弹窗、层级都跟主应用是一套。
      其余来源一律走下面的裸 iframe：跨域硬隔离，代价是样式各管各的。
    -->
    <WujieVue
      v-if="plugin && isOfficial"
      :key="plugin.id"
      :name="plugin.id"
      :url="plugin.url"
      :props="wujieProps"
      :alive="alive"
      width="100%"
      height="100%"
    />

    <iframe
      v-else-if="plugin"
      ref="frameRef"
      class="plugin-frame__raw"
      :src="plugin.url"
      sandbox="allow-scripts allow-forms allow-modals allow-popups"
      referrerpolicy="no-referrer"
      @load="attachRawBridge"
    />

    <div v-else class="plugin-frame__empty">没选插件</div>
  </div>
</template>

<script setup>
/**
 * 插件容器。
 *
 * 两条路分得很清楚，故意不合并：
 * - 官方插件：Wujie，求观感统一（DOM 在主文档，能继承主题）
 * - 社区插件：裸 iframe，求硬隔离（同域沙箱靠框架拦截，绕过去就完了）
 *
 * manifest 里的 trust 字段决定走哪条。没有 trust 一律按不可信处理。
 */
import { computed, ref, onBeforeUnmount } from 'vue'
import WujieVue from 'wujie-vue3'
import { createBridge, getCallLog } from '../plugins/bridge'

const props = defineProps({
  plugin: { type: Object, default: null },
  alive: { type: Boolean, default: true },
})

const emit = defineEmits(['bridge-error'])

const frameRef = ref(null)
const isOfficial = computed(() => props.plugin?.trust === 'official')

/** Wujie 注入的 props：同域对象，函数直接引用，不走序列化 */
const wujieProps = computed(() => {
  if (!props.plugin) return {}
  return { pyflow: createBridge(props.plugin) }
})

/** 裸 iframe：只能 postMessage，来源必须对上 manifest 里登记的 origin */
let rawHandler = null

function attachRawBridge() {
  const win = frameRef.value?.contentWindow
  if (!win) return

  const allowed = (() => {
    try {
      return new URL(props.plugin.url).origin
    } catch {
      return ''
    }
  })()

  const handler = async (e) => {
    if (e.source !== win) return

    // sandbox 没开 allow-same-origin 时，iframe 是 opaque origin，
    // postMessage 的 e.origin 会是字符串 "null" —— 拿它跟插件地址比永远不等，
    // 结果是消息全被丢掉。这种场景只能靠 e.source 认身份：
    // 它精确指向这个 iframe 实例，比 origin 更窄，不是放宽。
    const opaque = e.origin === 'null'
    if (!opaque && allowed && e.origin !== allowed) return

    const data = e.data
    if (!data || data.__pyflow !== true || data.type !== 'invoke') return

    // 回发同理：目标若是 opaque origin，指定具体 origin 会被浏览器直接丢弃，
    // 只能用 '*'
    const reply = (payload) => win.postMessage(payload, opaque ? '*' : allowed || '*')

    try {
      const bridge = createBridge(props.plugin)
      const result = await bridge.invoke(data.name, data.args)
      reply({ __pyflow: true, type: 'result', id: data.id, ok: true, data: result })
    } catch (err) {
      reply({ __pyflow: true, type: 'result', id: data.id, ok: false, code: err.code, error: err.message })
      emit('bridge-error', err)
    }
  }

  // 换插件时旧监听先摘掉，否则多个 iframe 的 handler 会叠在一起
  if (rawHandler) window.removeEventListener('message', rawHandler)
  rawHandler = handler
  window.addEventListener('message', handler)
}

// 必须写在 setup 顶层：放进 attachRawBridge 里，那时已经不在组件上下文，注册不上
onBeforeUnmount(() => {
  if (rawHandler) window.removeEventListener('message', rawHandler)
})

/** 排查用：这个插件刚才调了什么 */
function callLog() {
  return getCallLog(props.plugin?.id)
}

defineExpose({ callLog })
</script>

<style scoped>
.plugin-frame {
  width: 100%;
  height: 100%;
  overflow: hidden;
}
.plugin-frame__raw {
  width: 100%;
  height: 100%;
  border: 0;
  display: block;
}
.plugin-frame__empty {
  display: grid;
  place-items: center;
  height: 100%;
  color: var(--color-text-3, #86909c);
  font-size: 14px;
}
</style>
