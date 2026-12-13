<template>
  <ChatPanel
    :visible="visible"
    title="Excel 转 CSV"
    kind="写文件"
    danger
    data-testid="excelcsv-panel"
  >
    <div class="e2c-body">
      <p v-if="purpose" class="e2c-purpose" data-testid="excelcsv-purpose">{{ purpose }}</p>

      <div v-if="!hasApi" class="e2c-empty" data-testid="excelcsv-no-desktop">
        当前不是桌面端（没有 pywebview），转换只在桌面端可用。
      </div>

      <template v-else>
        <div v-if="scanning" class="e2c-hint" data-testid="excelcsv-scanning">正在读工作簿…</div>

        <div v-else class="e2c-files" data-testid="excelcsv-files">
          <div v-for="item in files" :key="item.path" class="e2c-file">
            <div class="e2c-file__name" :title="item.path">{{ baseName(item.path) }}</div>
            <CheckboxGroup v-model="checked">
              <div
                v-for="sheet in item.sheets"
                :key="`${item.path}\u0000${sheet.name}`"
                class="e2c-sheet"
                :class="{ 'is-hidden': !sheet.visible }"
              >
                <Checkbox :value="`${item.path}\u0000${sheet.name}`" :disabled="busy">
                  <span class="e2c-sheet__name">{{ sheet.name }}</span>
                  <span class="e2c-sheet__meta">{{ sheet.rows }} 行 · {{ sheet.cols }} 列<template v-if="!sheet.visible"> · 隐藏</template></span>
                </Checkbox>
              </div>
            </CheckboxGroup>
          </div>
        </div>

        <div class="e2c-field">
          <label class="e2c-label" for="e2c-dir">输出目录</label>
          <div class="e2c-row">
            <Input id="e2c-dir" v-model="outputDir" placeholder="每个 sheet 生成一个 .csv" data-testid="excelcsv-dir" />
            <Button size="small" :disabled="busy" data-testid="excelcsv-pickdir" @click="pickDir">选择…</Button>
          </div>
        </div>

        <div class="e2c-opts">
          <Checkbox v-model="bom" :disabled="busy" data-testid="excelcsv-bom">UTF-8 BOM（Excel 双击不乱码）</Checkbox>
          <Checkbox v-model="escapeFormula" :disabled="busy" data-testid="excelcsv-guard">
            以 = + - @ 开头的文本前加单引号，避免变成公式
          </Checkbox>
        </div>

        <div v-if="job" class="e2c-job" data-testid="excelcsv-job">
          <span class="e2c-job__text">{{ jobText }}</span>
          <Progress :percent="percent" :status="jobStatus" :show-text="false" size="small" />
        </div>

        <div v-if="error" class="e2c-error" data-testid="excelcsv-error">{{ error }}</div>

        <div class="e2c-actions">
          <Button size="small" :disabled="busy" data-testid="excelcsv-cancel" @click="close">取消</Button>
          <Button
            type="primary"
            status="danger"
            size="small"
            :loading="busy"
            :disabled="!canRun"
            data-testid="excelcsv-run"
            @click="run"
          >
            确认转换{{ pickedCount ? `（${pickedCount} 个 sheet）` : '' }}
          </Button>
        </div>
      </template>
    </div>
  </ChatPanel>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { Button, Checkbox, CheckboxGroup, Input, Progress } from '@arco-design/web-vue'
import ChatPanel from './ChatPanel.vue'

const props = defineProps({
  visible: { type: Boolean, default: false },
  paths: { type: Array, default: () => [] },
  purpose: { type: String, default: '' },
})

const emit = defineEmits(['update:visible', 'settle'])

const POLL_MS = 300
// 几十个 sheet 的活也可能跑好几分钟；超了按「还在跑」收口，别把对话挂死
const MAX_POLLS = 800

const getApi = () => window.pywebview?.api
const hasApi = computed(() => typeof getApi()?.excelCsv === 'function')

const baseName = (path) => String(path || '').split(/[\\/]/).pop() || ''

const files = ref([])
const planId = ref('')
const checked = ref([])
const outputDir = ref('')
const bom = ref(true)
const escapeFormula = ref(true)
const scanning = ref(false)
const busy = ref(false)
const job = ref(null)
const error = ref('')
let pollTimer = null
let polls = 0

const key = (path, sheet) => `${path}\u0000${sheet}`

const pickedCount = computed(() => checked.value.length)
const canRun = computed(() => !busy.value && !scanning.value && pickedCount.value > 0 && Boolean(outputDir.value.trim()))

const percent = computed(() => {
  const total = job.value?.totalSheets || 0
  if (!total) return 0
  return Math.min(1, (job.value?.processedSheets || 0) / total)
})

const jobStatus = computed(() => {
  const state = job.value?.state
  if (state === 'done') return 'success'
  if (state === 'failed' || state === 'canceled') return 'error'
  return 'normal'
})

const jobText = computed(() => {
  const current = job.value
  if (!current) return ''
  const done = `${current.processedSheets || 0}/${current.totalSheets || 0} 个 sheet`
  if (current.state === 'done') return `已写出 ${done}，共 ${current.processedRows || 0} 行`
  if (current.state === 'failed') return current.error ? `失败：${current.error}` : `失败 ${done}`
  if (current.state === 'canceled') return `已取消 ${done}`
  return `正在转换 ${done}`
})

const stopPoll = () => {
  if (pollTimer) {
    clearTimeout(pollTimer)
    pollTimer = null
  }
}

// 后端错误带位置，拼一句人话
const showError = (detail, fallback) => {
  if (!detail) {
    error.value = fallback
    return
  }
  if (typeof detail === 'string') {
    error.value = detail
    return
  }
  const where = [detail.path, detail.sheet, detail.coord].filter(Boolean).join(' / ')
  const message = String(detail.message || detail.kind || fallback)
  error.value = where ? `${message}（${where}）` : message
}

const scan = async () => {
  if (!hasApi.value || !props.paths.length) return
  scanning.value = true
  error.value = ''
  files.value = []
  planId.value = ''
  checked.value = []
  try {
    const res = await getApi().excelCsv('preview', { paths: props.paths })
    if (!res?.ok) {
      showError(res?.error, '预检失败')
      return
    }
    files.value = res.files || []
    planId.value = res.planId || ''
    // 默认只勾可见 sheet，隐藏 sheet 让人自己决定
    checked.value = (res.defaults || []).map((item) => key(item.path, item.sheet))
  } catch (err) {
    error.value = String(err?.message || err)
  } finally {
    scanning.value = false
  }
}

watch(
  () => props.visible,
  (visible) => {
    if (!visible) {
      stopPoll()
      return
    }
    busy.value = false
    job.value = null
    error.value = ''
    polls = 0
    outputDir.value = ''
    bom.value = true
    escapeFormula.value = true
    scan()
  },
)

// 取消：只关面板，不交结果，桥按 null 结算 → handler 回 DECLINED
const close = () => {
  if (busy.value) return
  stopPoll()
  emit('update:visible', false)
}

// 完成：交结果，桥会把 visible 置回 false
const finish = (value) => {
  stopPoll()
  emit('settle', value)
}

const pickDir = async () => {
  if (busy.value || !hasApi.value) return
  try {
    const res = await getApi().openFolder()
    const path = Array.isArray(res) ? res[0] : res
    if (path) {
      outputDir.value = path
      error.value = ''
    }
  } catch (err) {
    error.value = String(err?.message || err)
  }
}

const poll = (jobId) => {
  stopPoll()
  pollTimer = setTimeout(async () => {
    polls += 1
    let snap = null
    try {
      snap = await getApi()?.excelCsv?.('status', { jobId })
    } catch {
      snap = null
    }
    if (!snap?.ok) {
      busy.value = false
      job.value = { ...(job.value || {}), state: 'failed' }
      finish({ ok: false, needConfirm: false, error: '查不到进度了，任务可能已经丢失' })
      return
    }
    job.value = snap
    if (snap.state === 'running') {
      if (polls >= MAX_POLLS) {
        busy.value = false
        finish({ ok: false, needConfirm: false, error: '等了太久还没跑完，先不等了；任务可能仍在后台继续' })
        return
      }
      poll(jobId)
      return
    }
    busy.value = false
    finish({
      ok: snap.state === 'done',
      needConfirm: false,
      outputs: snap.outputs || [],
      totalSheets: snap.totalSheets || 0,
      processedRows: snap.processedRows || 0,
      error: snap.error || '',
    })
  }, POLL_MS)
}

const run = async () => {
  if (!canRun.value) return
  const picks = checked.value.map((id) => {
    const [path, sheet] = id.split('\u0000')
    return { path, sheet }
  })
  busy.value = true
  error.value = ''
  job.value = { state: 'running', processedSheets: 0, totalSheets: picks.length, processedRows: 0 }
  polls = 0
  let res = null
  try {
    res = await getApi().excelCsv('start', {
      planId: planId.value,
      outputDir: outputDir.value.trim(),
      picks,
      bom: bom.value,
      escapeFormula: escapeFormula.value,
    })
  } catch (err) {
    busy.value = false
    job.value = null
    error.value = String(err?.message || err)
    return
  }
  if (!res?.ok) {
    busy.value = false
    job.value = null
    showError(res?.error, '启动失败')
    return
  }
  job.value = { state: 'running', processedSheets: 0, totalSheets: res.totalSheets || picks.length, processedRows: 0 }
  poll(res.jobId)
}

defineExpose({ close })
</script>

<style scoped>
.e2c-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.e2c-purpose {
  margin: 0;
  color: var(--color-text-2);
}

.e2c-empty,
.e2c-hint {
  color: var(--color-text-3);
  font-size: 12px;
}

.e2c-files {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 190px;
  overflow: auto;
}

.e2c-file {
  padding: 8px;
  border-radius: 4px;
  background: var(--color-fill-2);
}

.e2c-file__name {
  margin-bottom: 4px;
  font-size: 12px;
  color: var(--color-text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.e2c-sheet {
  display: block;
}

.e2c-sheet.is-hidden .e2c-sheet__name {
  color: var(--color-text-3);
}

.e2c-sheet__name {
  margin-right: 6px;
}

.e2c-sheet__meta {
  font-size: 12px;
  color: var(--color-text-3);
}

.e2c-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.e2c-label {
  font-size: 12px;
  color: var(--color-text-2);
}

.e2c-row {
  display: flex;
  gap: 8px;
  align-items: center;
}

.e2c-opts {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.e2c-job {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 12px;
  color: var(--color-text-2);
}

/* 文案不折行，宽度让给进度条 */
.e2c-job__text {
  flex: none;
  white-space: nowrap;
}

.e2c-error {
  padding: 8px 10px;
  border-radius: 4px;
  background: var(--color-danger-light-1);
  color: var(--color-danger-6);
  font-size: 12px;
}

.e2c-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--color-border-2);
}
</style>
