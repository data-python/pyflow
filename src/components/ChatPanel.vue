<template>
  <section v-if="visible" class="chatpanel">
    <div class="chatpanel__head">
      <span class="chatpanel__title">{{ title }}</span>
      <span v-if="kind" class="chatpanel__kind" :class="{ 'is-danger': danger }">{{ kind }}</span>
      <button
        v-if="!host.pinned"
        type="button"
        class="chatpanel__wide"
        data-testid="chatpanel-wide"
        :aria-label="host.wide ? '还原助手宽度' : '放大助手'"
        :title="host.wide ? '还原到侧边宽度' : '把整个助手撑满窗口'"
        @click="togglePanelWidth"
      >
        {{ host.wide ? '还原' : '放大' }}
      </button>
    </div>
    <slot />
  </section>
</template>

<script setup>
// 助手对话里的内嵌面板外壳：消息区下方、输入框上方，跟 ExecBar 同一视觉语言。
// 不用弹框——确认和参数就在原地填，不盖住对话。
// 「放大」撑的是外层助手抽屉：面板自己只有 380px 可用宽，撑开才有地方摆长内容。
import { watch } from 'vue'
import { host } from '../store/assistantHost.js'

const props = defineProps({
  visible: { type: Boolean, default: false },
  title: { type: String, default: '' },
  kind: { type: String, default: '' },
  danger: { type: Boolean, default: false },
})

// 面板收起来就把「放大」还回去，下次打开还是常规宽度
const togglePanelWidth = () => {
  host.wide = !host.wide
}

watch(
  () => props.visible,
  (visible) => {
    if (!visible) host.wide = false
  },
)
</script>

<style scoped>
.chatpanel {
  flex: none;
  max-height: 52vh;
  overflow: auto;
  margin: 0 2px 10px;
  padding: 10px 12px;
  background: var(--color-bg-2);
  border: 1px solid var(--color-border-2);
  border-left: 3px solid rgb(var(--primary-6, 22, 93, 255));
  border-radius: 8px;
}

.chatpanel__head {
  display: flex;
  gap: 8px;
  align-items: baseline;
  margin-bottom: 8px;
}

.chatpanel__title {
  color: var(--color-text-1);
  font-size: 13px;
  font-weight: 600;
}

.chatpanel__kind {
  color: #1d7a3e;
  font-size: 12px;
}

.chatpanel__kind.is-danger {
  color: rgb(var(--danger-6, 245, 63, 63));
  font-weight: 600;
}

.chatpanel__wide {
  margin-left: auto;
  padding: 2px 8px;
  color: var(--color-text-3);
  font-size: 12px;
  line-height: 1.6;
  background: transparent;
  border: 1px solid var(--color-border-2);
  border-radius: 4px;
  cursor: pointer;
}

.chatpanel__wide:hover {
  color: var(--color-text-1);
  border-color: var(--color-border-3, var(--color-border-2));
}
</style>
