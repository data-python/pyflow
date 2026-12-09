<template>
  <div class="assistant-chat" :aria-busy="loading">
    <p v-if="!checking && !available" class="assistant-chat__note">
      浏览器预览模式：AI 对话需要启动 PyFlow 桌面端，由 Python 后端代理请求。
    </p>
    <div v-else-if="!checking && !configured" class="assistant-chat__note assistant-chat__setup">
      <span>{{ configError || '尚未配置 DeepSeek API key，保存后即可使用。' }}</span>
      <button type="button" class="assistant-chat__settings" @click="openSettings">去设置</button>
    </div>

    <div ref="messagesRef" class="assistant-chat__messages" role="log" aria-live="polite">
      <div
        v-for="(message, index) in messages"
        :key="index"
        class="assistant-chat__row"
        :class="`is-${message.role}`"
      >
        <div class="assistant-chat__avatar">{{ message.role === 'user' ? '你' : 'AI' }}</div>
        <div class="assistant-chat__bubble">{{ message.content }}</div>
      </div>

      <div v-if="loading" class="assistant-chat__row is-assistant">
        <div class="assistant-chat__avatar">AI</div>
        <div class="assistant-chat__bubble assistant-chat__typing">正在思考…</div>
      </div>
    </div>

    <p v-if="error" class="assistant-chat__error" role="alert">{{ error }}</p>

    <form class="assistant-chat__composer" @submit.prevent="send">
      <textarea
        v-model="draft"
        class="assistant-chat__input"
        rows="3"
        maxlength="4000"
        placeholder="输入问题，Enter 发送，Shift+Enter 换行"
        :disabled="!canChat"
        @keydown.enter.exact.prevent="send"
      ></textarea>
      <div class="assistant-chat__actions">
        <span class="assistant-chat__counter">{{ draft.length }}/4000</span>
        <button
          class="assistant-chat__send"
          type="submit"
          :disabled="!canChat || loading || !draft.trim()"
        >
          {{ loading ? '发送中…' : '发送' }}
        </button>
      </div>
    </form>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'

const WELCOME = '你好，我是 PyFlow 助手。可以问我问题，也可以让我帮你整理操作步骤或调用工具。'

const emit = defineEmits(['settings'])

const messages = ref([{ role: 'assistant', content: WELCOME }])
const draft = ref('')
const loading = ref(false)
const error = ref('')
const available = ref(false)
const configured = ref(true)
const checking = ref(true)
const configError = ref('')
const messagesRef = ref(null)

const canChat = computed(() => available.value && configured.value)

const getApi = () => window.pywebview?.api

// pywebview 6 的 api 对象先挂上、方法后注入，不能只看 api 是否存在。
const waitApi = () =>
  new Promise((resolve) => {
    if (typeof getApi()?.aiChat === 'function') return resolve(true)
    let tries = 0
    const tick = () => {
      if (typeof getApi()?.aiChat === 'function') return resolve(true)
      if (++tries > 30) return resolve(false)
      setTimeout(tick, 100)
    }
    window.addEventListener('pywebviewready', () => {
      if (typeof getApi()?.aiChat === 'function') resolve(true)
    }, { once: true })
    tick()
  })

const scrollToBottom = async () => {
  await nextTick()
  const el = messagesRef.value
  if (el) el.scrollTop = el.scrollHeight
}

const refreshStatus = async () => {
  const status = await getApi()?.aiStatus?.()
  if (!status?.ok) return
  configured.value = Boolean(status.configured)
  configError.value = status.error || ''
}

const onConfigChanged = () => {
  refreshStatus().catch((e) => {
    configError.value = e?.message || String(e)
  })
}

onMounted(async () => {
  available.value = await waitApi()
  checking.value = false
  if (!available.value) return
  try {
    await refreshStatus()
    window.addEventListener('pyflow:ai-config-changed', onConfigChanged)
  } catch (e) {
    available.value = false
    error.value = e?.message || String(e)
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('pyflow:ai-config-changed', onConfigChanged)
})

const openSettings = () => {
  emit('settings')
}

const send = async () => {
  const text = draft.value.trim()
  if (!text || loading.value || !canChat.value) return

  const api = getApi()
  if (!api?.aiChat) {
    error.value = '当前环境没有 Python 后端代理。'
    return
  }

  messages.value.push({ role: 'user', content: text })
  draft.value = ''
  error.value = ''
  loading.value = true
  await scrollToBottom()

  try {
    const result = await api.aiChat({
      messages: messages.value.map(({ role, content }) => ({ role, content })),
    })
    if (!result?.ok) {
      throw new Error(result?.error?.message || 'DeepSeek 请求失败')
    }
    messages.value.push({ role: 'assistant', content: result.content })
  } catch (e) {
    error.value = e?.message || String(e)
    if (!draft.value) draft.value = text
  } finally {
    loading.value = false
    await scrollToBottom()
  }
}
</script>

<style scoped>
.assistant-chat {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

.assistant-chat__note {
  flex: none;
  margin: 0 0 12px;
  padding: 9px 12px;
  color: var(--color-text-2);
  font-size: 12px;
  line-height: 1.6;
  background: var(--color-fill-2);
  border-radius: 6px;
}

.assistant-chat__setup {
  display: flex;
  gap: 10px;
  align-items: center;
  justify-content: space-between;
}

.assistant-chat__settings {
  flex: none;
  padding: 3px 9px;
  color: rgb(var(--primary-6, 22, 93, 255));
  font-size: 12px;
  background: transparent;
  border: 1px solid rgb(var(--primary-5, 22, 93, 255));
  border-radius: 4px;
  cursor: pointer;
}

.assistant-chat__settings:hover {
  background: rgb(var(--primary-1, 232, 243, 255));
}

.assistant-chat__messages {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 14px;
  min-height: 0;
  padding: 2px 2px 12px;
  overflow-y: auto;
}

.assistant-chat__row {
  display: flex;
  gap: 10px;
  align-items: flex-start;
  max-width: 100%;
}

.assistant-chat__row.is-user {
  flex-direction: row-reverse;
}

.assistant-chat__avatar {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  color: #fff;
  font-size: 11px;
  font-weight: 600;
  background: rgb(var(--primary-6, 22, 93, 255));
  border-radius: 8px;
}

.assistant-chat__row.is-user .assistant-chat__avatar {
  color: var(--color-text-1);
  background: var(--color-fill-3);
}

.assistant-chat__bubble {
  max-width: calc(100% - 42px);
  padding: 10px 12px;
  color: var(--color-text-1);
  font-size: 13px;
  line-height: 1.7;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  background: var(--color-fill-2);
  border-radius: 2px 10px 10px;
}

.assistant-chat__row.is-user .assistant-chat__bubble {
  background: rgb(var(--primary-6, 22, 93, 255));
  color: #fff;
  border-radius: 10px 2px 10px 10px;
}

.assistant-chat__typing {
  color: var(--color-text-3);
}

.assistant-chat__error {
  flex: none;
  margin: 0 0 10px;
  color: rgb(var(--danger-6, 245, 63, 63));
  font-size: 12px;
  line-height: 1.5;
}

.assistant-chat__composer {
  flex: none;
  padding-top: 12px;
  border-top: 1px solid var(--color-border-2);
}

.assistant-chat__input {
  box-sizing: border-box;
  width: 100%;
  min-height: 76px;
  max-height: 180px;
  padding: 9px 11px;
  color: var(--color-text-1);
  font: inherit;
  font-size: 13px;
  line-height: 1.6;
  resize: vertical;
  background: var(--color-bg-2);
  border: 1px solid var(--color-border-2);
  border-radius: 6px;
  outline: none;
}

.assistant-chat__input:focus {
  border-color: rgb(var(--primary-6, 22, 93, 255));
  box-shadow: 0 0 0 2px rgb(var(--primary-1, 232, 243, 255));
}

.assistant-chat__input:disabled {
  color: var(--color-text-4);
  background: var(--color-fill-1);
}

.assistant-chat__actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 8px;
}

.assistant-chat__counter {
  color: var(--color-text-4);
  font-size: 11px;
}

.assistant-chat__send {
  padding: 6px 16px;
  color: #fff;
  font-size: 13px;
  background: rgb(var(--primary-6, 22, 93, 255));
  border: 0;
  border-radius: 6px;
  cursor: pointer;
}

.assistant-chat__send:disabled {
  cursor: not-allowed;
  opacity: 0.55;
}
</style>
