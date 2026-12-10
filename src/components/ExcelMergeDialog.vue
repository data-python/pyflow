<template>
  <Modal
    :visible="visible"
    :mask-closable="false"
    :closable="!busy"
    :footer="false"
    title="Excel 同表头汇总"
    class="pyflow-excelmerge-modal"
    data-testid="excelmerge-modal"
    @cancel="close"
  >
    <div class="merge-body">
      <p v-if="purpose" class="merge-purpose" data-testid="excelmerge-purpose">{{ purpose }}</p>
      <div v-if="!hasApi" class="merge-empty" data-testid="excelmerge-no-desktop">
        当前不是桌面端（没有 pywebview），Excel 汇总只在桌面端可用。
      </div>

      <template v-else>
        <div class="merge-summary" data-testid="excelmerge-summary">
          <span>{{ files }} 个文件</span>
          <span>{{ totalRows }} 行</span>
          <span>{{ columns.length }} 列</span>
        </div>
        <div class="merge-columns" data-testid="excelmerge-columns">
          {{ columns.join(' · ') || '没有读到表头' }}
        </div>

        <div class="merge-form">
          <label class="merge-label" for="excelmerge-output">输出文件</label>
          <div class="merge-row">
            <Input
              id="excelmerge-output"
              v-model="output"
              placeholder="选一个还不存在的 .xlsx 路径"
              data-testid="excelmerge-output"
            />
            <Button size="small" :disabled="busy" data-testid="excelmerge-pick" @click="pickOutput">选择…</Button>
          </div>
          <div class="merge-hint">不会改动输入文件；同一份源文件重复汇总建议换个名字。</div>
        </div>

        <div v-if="job" class="merge-job" data-testid="excelmerge-job">
          <Progress :percent="jobPercent" :status="jobStatus" :show-text="false" size="small" />
          <span>{{ jobText }}</span>
        </div>

        <div v-if="error" class="merge-error" data-testid="excelmerge-error">{{ error }}</div>

        <div class="merge-actions">
          <Button size="small" :disabled="busy" data-testid="excelmerge-cancel" @click="close">取消</Button>
          <Button
            type="primary"
            status="danger"
            size="small"
            :loading="busy"
            :disabled="busy || !output.trim()"
            data-testid="excelmerge-confirm"
            @click="runMerge"
          >
            确认汇总
          </Button>
        </div>
      </template>
    </div>
  </Modal>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { Button, Input, Modal, Progress } from '@arco-design/web-vue'

const props = defineProps({
  visible: { type: Boolean, default: false },
  planId: { type: String, default: '' },
  output: { type: String, default: '' },
  purpose: { type: String, default: '' },
  columns: { type: Array, default: () => [] },
  totalRows: { type: Number, default: 0 },
  files: { type: Number, default: 0 },
})

const emit = defineEmits(['update:visible', 'settle'])

const STATUS_POLL_MS = 300
const DEFAULT_NAME = '合并结果.xlsx'

const output = ref('')
const busy = ref(false)
const job = ref(null)
const error = ref('')
let pollTimer = null

const getApi = () => window.pywebview?.api
const hasApi = computed(() => typeof getApi()?.excelMerge === 'function')

// Arco 的 percent 是 0~1 的比值，不是百分数：传 33.3 会渲染成 3330%
const jobPercent = computed(() => {
  if (!job.value || !job.value.total) return 0
  return Math.min(1, (job.value.processed || 0) / job.value.total)
})

const jobStatus = computed(() => {
  if (job.value?.state === 'done') return 'success'
  if (job.value?.state === 'failed' || job.value?.state === 'canceled') return 'error'
  return 'normal'
})

const jobText = computed(() => {
  const current = job.value
  if (!current) return ''
  const progress = `${current.processed || 0}/${current.total || 0}`
  if (current.state === 'done') return `已写入 ${progress} 行`
  if (current.state === 'failed') return `失败 ${progress}`
  if (current.state === 'canceled') return `已取消 ${progress}`
  return `正在合并 ${progress}`
})

const stopPoll = () => {
  if (pollTimer) {
    clearTimeout(pollTimer)
    pollTimer = null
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
    output.value = props.output || ''
  },
)

// 取消：只关弹框，不交结果，桥按 null 结算 → handler 回 DECLINED
const close = () => {
  if (busy.value) return
  stopPoll()
  emit('update:visible', false)
}

// 完成：交结果，桥会把 visible 置回 false；这里不能再 emit update:visible，否则先被当成取消
const finish = (value) => {
  stopPoll()
  emit('settle', value)
}

const pickOutput = async () => {
  if (busy.value || !hasApi.value) return
  try {
    const picked = await getApi().saveFile(output.value || DEFAULT_NAME, ['Excel (*.xlsx)'])
    if (typeof picked === 'string' && picked.trim()) {
      output.value = picked
      error.value = ''
    }
  } catch (err) {
    error.value = String(err?.message || err)
  }
}

const pollStatus = (jobId) => {
  stopPoll()
  pollTimer = setTimeout(async () => {
    const data = await getApi()?.excelMerge?.('status', { jobId })
    if (!data?.ok) {
      busy.value = false
      job.value = { ...(job.value || {}), state: 'failed' }
      finish({ ok: false, error: data?.error?.message || '查不到进度', needConfirm: false })
      return
    }
    job.value = {
      state: data.state,
      processed: Number(data.processedRows || 0),
      total: Number(data.totalRows || 0),
    }
    if (data.state === 'running') {
      pollStatus(jobId)
      return
    }
    busy.value = false
    finish({
      ok: data.state === 'done',
      output: data.output || output.value,
      rows: Number(data.processedRows || 0),
      columns: props.columns.length,
      message: data.state === 'done' ? '' : `汇总${data.state === 'canceled' ? '被取消' : '失败'}`,
      error: data.error || (data.state === 'done' ? '' : '汇总失败'),
    })
  }, STATUS_POLL_MS)
}

const runMerge = async () => {
  if (busy.value || !hasApi.value || !output.value.trim()) return
  busy.value = true
  error.value = ''
  job.value = { state: 'running', processed: 0, total: props.totalRows }
  try {
    const data = await getApi().excelMerge('start', { planId: props.planId, output: output.value.trim() })
    if (!data?.ok) {
      busy.value = false
      job.value = { ...job.value, state: 'failed' }
      error.value = data?.error?.message || '启动汇总失败'
      finish({ ok: false, error: error.value })
      return
    }
    job.value = { state: 'running', processed: 0, total: Number(data.totalRows || props.totalRows || 0) }
    pollStatus(data.jobId)
  } catch (err) {
    busy.value = false
    job.value = { ...job.value, state: 'failed' }
    error.value = String(err?.message || err)
    finish({ ok: false, error: error.value })
  }
}
</script>

<style>
/* 助手抽屉是 z-index 2002 的浮层：Arco 把 z-index 加在 mask 上，容器还在 1001，
   抽屉的 overlay 会盖住弹框按钮（e2e 里点不到就是这个原因）。抬容器而不是 mask。 */
.arco-modal-container.pyflow-excelmerge-modal {
  z-index: 3000 !important;
}
</style>

<style scoped>
.merge-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.merge-purpose {
  margin: 0;
  color: var(--color-text-2);
}
.merge-empty {
  color: var(--color-text-3);
}
.merge-summary {
  display: flex;
  gap: 16px;
  font-size: 13px;
  color: var(--color-text-2);
}
.merge-columns {
  padding: 8px;
  border-radius: 4px;
  background: var(--color-fill-2);
  font-size: 12px;
  color: var(--color-text-2);
  word-break: break-all;
  max-height: 92px;
  overflow: auto;
}
.merge-form {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.merge-label {
  font-size: 12px;
  color: var(--color-text-2);
}
.merge-row {
  display: flex;
  gap: 8px;
  align-items: center;
}
.merge-hint {
  font-size: 12px;
  color: var(--color-text-3);
}
.merge-job {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 12px;
  color: var(--color-text-2);
}
.merge-error {
  padding: 8px 10px;
  border-radius: 4px;
  background: var(--color-danger-light-1);
  color: var(--color-danger-6);
  font-size: 12px;
}
.merge-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--color-border-2);
}
</style>
