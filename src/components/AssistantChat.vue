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
        <div class="assistant-chat__bubble assistant-chat__typing">{{ phase || '正在思考…' }}</div>
      </div>
    </div>

    <!-- 需要二次确认时才出现：读语句直接跑完，不留条 -->
    <ExecBar
      :visible="execBridge.state.visible"
      :sql="execBridge.state.sql"
      :purpose="execBridge.state.purpose"
      @phase="onExecPhase"
      @settle="execBridge.settle"
    />
    <PdfPanel
      :visible="pdfBridge.state.visible"
      :op="pdfBridge.state.op"
      :files="pdfBridge.state.files"
      :file="pdfBridge.state.file"
      :ranges="pdfBridge.state.ranges"
      :angle="pdfBridge.state.angle"
      :output="pdfBridge.state.output"
      :purpose="pdfBridge.state.purpose"
      @update:visible="pdfBridge.onVisible"
      @settle="pdfBridge.settle"
    />
    <ExcelCsvPanel
      :visible="excelCsvBridge.state.visible"
      :paths="excelCsvBridge.state.paths"
      :purpose="excelCsvBridge.state.purpose"
      @update:visible="excelCsvBridge.onVisible"
      @settle="excelCsvBridge.settle"
    />
    <MdImagePanel
      :visible="mdImageBridge.state.visible"
      :dir="mdImageBridge.state.dir"
      :recursive="mdImageBridge.state.recursive"
      :purpose="mdImageBridge.state.purpose"
      @update:visible="mdImageBridge.onVisible"
      @settle="mdImageBridge.settle"
    />
    <CollectDialog
      :visible="collectBridge.state.visible"
      :schema="collectBridge.state.schema"
      :defaults="collectBridge.state.defaults"
      :title="collectBridge.state.title"
      @update:visible="collectBridge.onVisible"
      @confirm="collectBridge.settle"
    />
    <RenameDialog
      :visible="renameBridge.state.visible"
      :mode="renameBridge.state.mode"
      :paths="renameBridge.state.paths"
      :template="renameBridge.state.template"
      :purpose="renameBridge.state.purpose"
      :plan-id="renameBridge.state.planId"
      @update:visible="renameBridge.onVisible"
      @settle="renameBridge.settle"
    />
    <ExcelMergeDialog
      :visible="excelBridge.state.visible"
      :plan-id="excelBridge.state.planId"
      :output="excelBridge.state.output"
      :purpose="excelBridge.state.purpose"
      :columns="excelBridge.state.columns"
      :total-rows="excelBridge.state.totalRows"
      :files="excelBridge.state.files"
      @update:visible="excelBridge.onVisible"
      @settle="excelBridge.settle"
    />
    <HandwriteDialog
      :visible="handBridge.state.visible"
      :text="handBridge.state.text"
      :font-path="handBridge.state.fontPath"
      :output-dir="handBridge.state.outputDir"
      :purpose="handBridge.state.purpose"
      @update:visible="handBridge.onVisible"
      @settle="handBridge.settle"
    />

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
        <button
          v-if="canClear"
          type="button"
          class="assistant-chat__clear"
          data-testid="chat-clear"
          :disabled="loading"
          @click="clearHistory"
        >
          清空对话
        </button>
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
import CollectDialog from './CollectDialog.vue'
import ExcelCsvPanel from './ExcelCsvPanel.vue'
import MdImagePanel from './MdImagePanel.vue'
import PdfPanel from './PdfPanel.vue'
import ExecBar from './ExecBar.vue'
import ExcelMergeDialog from './ExcelMergeDialog.vue'
import HandwriteDialog from './HandwriteDialog.vue'
import RenameDialog from './RenameDialog.vue'
import { createDialogBridge } from '../core/dialogBridge.js'
import { runCapabilityLoop } from '../core/capabilityAgent.js'
import { buildRuntime } from '../core/capabilityRegistry.js'
import { clearChat, loadChat, watchChat } from '../store/chatHistory.js'

// 欢迎语里不写死能力清单：启动时从契约取，新增能力不用回来改文案。
const WELCOME = '你好，我是 PyFlow 助手。可以问我问题，也可以把模板或数据贴给我，我会调用对应能力处理。'

const emit = defineEmits(['settings'])

const messages = ref([{ role: 'assistant', content: WELCOME }])
// wire 是发给后端的原始消息（含 tool_calls / tool 结果），与展示用的 messages 分开维护。
let wire = []
const draft = ref('')
const loading = ref(false)
const phase = ref('')
const error = ref('')
const available = ref(false)
const configured = ref(true)
const checking = ref(true)
const configError = ref('')
const messagesRef = ref(null)
let archive = null

// ---- 弹框：两个弹框共用 dialogBridge（Promise 挂起 + 关掉即取消），组件只负责渲染 ----
const collectBridge = createDialogBridge({
  state: { schema: null, defaults: null, title: '收集参数' },
  onOpen: () => { phase.value = '等待你填写参数…'; scrollToBottom() },
  onClose: () => { phase.value = '' },
})

const execBridge = createDialogBridge({
  state: { sql: '', purpose: '' },
  onOpen: () => { phase.value = '正在执行 SQL…'; scrollToBottom() },
  onClose: () => { phase.value = '' },
})

// 读语句直接跑完，只有后端说要确认才停在条上；文案由执行条回推，宿主不猜
const onExecPhase = (text) => {
  phase.value = text
  scrollToBottom()
}

const askCollect = (payload) => collectBridge.ask({
  schema: payload.schema,
  defaults: payload.defaults,
  title: payload.mode === 'beetlsql' ? '收集参数 · BeetlSQL' : '收集参数 · MyBatis',
})

const askExec = (payload) => execBridge.ask({
  sql: String(payload?.sql || ''),
  purpose: String(payload?.purpose || ''),
})

const renameBridge = createDialogBridge({
  state: { mode: 'preview', paths: [], template: '', purpose: '', planId: '' },
  onOpen: () => { phase.value = '等待你确认改名…'; scrollToBottom() },
  onClose: () => { phase.value = '' },
})

const askRename = (payload) => renameBridge.ask({
  mode: payload?.mode === 'apply' ? 'apply' : 'preview',
  paths: Array.isArray(payload?.paths) ? payload.paths : [],
  template: String(payload?.template || ''),
  purpose: String(payload?.purpose || ''),
  planId: String(payload?.planId || ''),
})

const pdfBridge = createDialogBridge({
  state: { op: 'merge', files: [], file: '', ranges: '', angle: 0, output: '', purpose: '' },
  onOpen: () => { phase.value = '等待你确认 PDF 输出…'; scrollToBottom() },
  onClose: () => { phase.value = '' },
})

const askPdf = (payload) => pdfBridge.ask({
  op: ['merge', 'split', 'rotate'].includes(payload?.op) ? payload.op : 'merge',
  files: Array.isArray(payload?.files) ? payload.files : [],
  file: String(payload?.file || ''),
  ranges: String(payload?.ranges || ''),
  angle: Number(payload?.angle || 0),
  output: String(payload?.output || ''),
  purpose: String(payload?.purpose || ''),
})

const mdImageBridge = createDialogBridge({
  state: { dir: '', recursive: false, purpose: '' },
  onOpen: () => { phase.value = '等待你确认改写哪些笔记…'; scrollToBottom() },
  onClose: () => { phase.value = '' },
})

const askMdImage = (payload) => mdImageBridge.ask({
  dir: String(payload?.dir || ''),
  recursive: Boolean(payload?.recursive),
  purpose: String(payload?.purpose || ''),
})

const excelCsvBridge = createDialogBridge({
  state: { paths: [], purpose: '' },
  onOpen: () => { phase.value = '等待你确认转换…'; scrollToBottom() },
  onClose: () => { phase.value = '' },
})

const askExcelCsv = (payload) => excelCsvBridge.ask({
  paths: Array.isArray(payload?.paths) ? payload.paths : [],
  purpose: String(payload?.purpose || ''),
})

const excelBridge = createDialogBridge({
  state: { planId: '', output: '', purpose: '', columns: [], totalRows: 0, files: 0 },
  onOpen: () => { phase.value = '等待你确认汇总…'; scrollToBottom() },
  onClose: () => { phase.value = '' },
})

const askExcelMerge = (payload) => excelBridge.ask({
  planId: String(payload?.planId || ''),
  output: String(payload?.output || ''),
  purpose: String(payload?.purpose || ''),
  columns: Array.isArray(payload?.columns) ? payload.columns.map((item) => String(item)) : [],
  totalRows: Number(payload?.totalRows || 0),
  files: Number(payload?.files || 0),
})

const handBridge = createDialogBridge({
  state: { text: '', fontPath: '', outputDir: '', purpose: '' },
  onOpen: () => { phase.value = '等待你确认手写图…'; scrollToBottom() },
  onClose: () => { phase.value = '' },
})

const askHandwrite = (payload) => handBridge.ask({
  text: String(payload?.text || ''),
  fontPath: String(payload?.fontPath || ''),
  outputDir: String(payload?.outputDir || ''),
  purpose: String(payload?.purpose || ''),
})

const canChat = computed(() => available.value && configured.value)
// 只有欢迎语时没必要给清空按钮；一轮都没聊过，清了也是同一句欢迎语
const canClear = computed(() => messages.value.some((item) => item.role === 'user'))

// node 环境（router.test 会挂本组件）没有 window，取 api 前要先兜住
const getApi = () => (typeof window === 'undefined' ? undefined : window.pywebview?.api)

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

const applyCapabilities = (caps) => {
  if (!Array.isArray(caps) || !caps.length) return
  const titles = caps.map((cap) => String(cap?.title || '').trim()).filter(Boolean)
  if (!titles.length) return
  // 只在还没开聊时替换欢迎语，避免中途插一条助手消息打断对话
  const first = messages.value[0]
  if (messages.value.length === 1 && first.role === 'assistant') {
    messages.value[0] = { role: 'assistant', content: `你好，我是 PyFlow 助手。我可以帮你：${titles.join('、')}。` }
  }
}

const onHomeChanged = () => {
  // 换配置目录等于换了整套数据：旧对话里的连接、页签引用全部作废
  archive?.stop()
  archive = null
  messages.value = [{ role: 'assistant', content: WELCOME }]
  wire = []
  // 新目录立刻重读一次存档，别让上一个目录的对话残留在界面上
  setTimeout(() => { restoreChat().catch(() => {}) }, 0)
  draft.value = ''
  loading.value = false
  phase.value = ''
  error.value = ''
  configError.value = ''
  collectBridge.cancel()
  execBridge.cancel()
  renameBridge.cancel()
  excelBridge.cancel()
  handBridge.cancel()
  refreshStatus().catch((e) => {
    configError.value = e?.message || String(e)
  })
}

// ---- 对话存档：SQLite 里存 messages + wire，装新包、换 profile 都不丢 ----
const restoreChat = async () => {
  const stored = await loadChat(getApi())
  if (stored?.messages?.length) {
    messages.value = stored.messages
    wire = stored.wire || []
  }
  // 存档失败不占错误提示：它不是这一轮聊天的结果，写一句 warn 就够，别盖掉真正的报错
  archive = watchChat(getApi, () => ({ messages: messages.value, wire }), (text) => {
    console.warn('[chat-archive]', text)
  })
  await scrollToBottom()
}

const clearHistory = async () => {
  archive?.stop()
  archive = null
  messages.value = [{ role: 'assistant', content: WELCOME }]
  wire = []
  error.value = ''
  await clearChat(getApi())
  // 存档失败不占错误提示：它不是这一轮聊天的结果，写一句 warn 就够，别盖掉真正的报错
  archive = watchChat(getApi, () => ({ messages: messages.value, wire }), (text) => {
    console.warn('[chat-archive]', text)
  })
}

onMounted(async () => {
  window.addEventListener('pyflow:home-changed', onHomeChanged)
  available.value = await waitApi()
  checking.value = false
  if (!available.value) return
  await restoreChat()
  try {
    applyCapabilities(await getApi()?.listCapabilities?.())
  } catch {
    // 拿不到契约就退回通用欢迎语，不影响对话
  }
  try {
    await refreshStatus()
    window.addEventListener('pyflow:ai-config-changed', onConfigChanged)
  } catch (e) {
    available.value = false
    error.value = e?.message || String(e)
  }
})

onBeforeUnmount(() => {
  // 关窗口 / 关抽屉前把还没落盘的这轮写完，否则最后一句会丢
  archive?.flushNow?.()
  archive?.stop()
  archive = null
  window.removeEventListener('pyflow:ai-config-changed', onConfigChanged)
  window.removeEventListener('pyflow:home-changed', onHomeChanged)
  collectBridge.cancel()
  execBridge.cancel()
  renameBridge.cancel()
  excelBridge.cancel()
  handBridge.cancel()
})

const openSettings = () => {
  emit('settings')
}

// ---- 工具事件：把每一步做成一行可读的记录 ----
const onToolEvent = (event) => {
  if (event.type === 'assistant') {
    messages.value.push({ role: 'assistant', content: event.text })
    return
  }
  if (event.type !== 'tool') return
  const status = event.declined ? '已取消' : event.ok ? '已完成' : '失败'
  messages.value.push({ role: 'tool', content: `${event.name} · ${status}` })
  phase.value = ''
  scrollToBottom()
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
  wire.push({ role: 'user', content: text })
  draft.value = ''
  error.value = ''
  loading.value = true
  phase.value = ''
  await scrollToBottom()

  try {
    const runtime = buildRuntime({ askCollect, askExec, askRename, askExcelMerge, askExcelCsv, askHandwrite, askPdf, askMdImage })
    const result = await runCapabilityLoop({
      callModel: (history) => api.aiChat({ messages: history }),
      dispatch: runtime.dispatch,
      messages: wire,
      onEvent: onToolEvent,
    })
    wire.splice(0, wire.length, ...(result.messages || []))
    if (!result.ok) throw new Error(result.error || 'DeepSeek 请求失败')
    if (result.content) messages.value.push({ role: 'assistant', content: result.content })
  } catch (e) {
    error.value = e?.message || String(e)
    if (!draft.value) draft.value = text
  } finally {
    loading.value = false
    phase.value = ''
    await scrollToBottom()
    archive?.flushNow?.()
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

.assistant-chat__row.is-tool .assistant-chat__avatar {
  color: var(--color-text-2);
  background: var(--color-fill-2);
  border: 1px solid var(--color-border-2);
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

.assistant-chat__row.is-tool .assistant-chat__bubble {
  padding: 5px 10px;
  color: var(--color-text-2);
  font-size: 12px;
  font-family: 'JetBrains Mono', Consolas, monospace;
  background: transparent;
  border: 1px dashed var(--color-border-2);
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

.assistant-chat__clear {
  margin-right: auto;
  padding: 3px 9px;
  color: var(--color-text-2);
  font-size: 12px;
  background: transparent;
  border: 1px solid var(--color-border-2);
  border-radius: 4px;
  cursor: pointer;
}

.assistant-chat__clear:hover:not(:disabled) {
  color: rgb(var(--danger-6, 245, 63, 63));
  border-color: rgb(var(--danger-6, 245, 63, 63));
}

.assistant-chat__clear:disabled {
  cursor: not-allowed;
  opacity: .5;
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
