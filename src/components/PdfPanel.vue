<template>
  <ChatPanel
    :visible="visible"
    :title="panelTitle"
    kind="写文件"
    danger
    data-testid="pdf-panel"
  >
    <div class="pdf-body">
      <p v-if="purpose" class="pdf-purpose" data-testid="pdf-purpose">{{ purpose }}</p>

      <div v-if="!hasApi" class="pdf-empty" data-testid="pdf-no-desktop">
        当前不是桌面端（没有 pywebview），PDF 操作只在桌面端可用。
      </div>

      <template v-else>
        <div class="pdf-src" data-testid="pdf-src">
          <template v-if="op === 'merge'">
            <span class="pdf-src__label">合并顺序</span>
            <ol class="pdf-list">
              <li v-for="(item, index) in files" :key="index" :title="item">{{ baseName(item) }}</li>
            </ol>
          </template>
          <template v-else>
            <span class="pdf-src__label">{{ baseName(file) }}</span>
            <div class="pdf-meta">
              <span v-if="op === 'split'">要拆出的页：<code>{{ ranges }}</code></span>
              <span v-else>旋转 <b>{{ angle > 0 ? `+${angle}` : angle }}°</b> · {{ ranges ? `页 ${ranges}` : '全部页' }}</span>
            </div>
          </template>
        </div>

        <div class="pdf-field">
          <label class="pdf-label" for="pdf-output">输出文件</label>
          <div class="pdf-row">
            <Input
              id="pdf-output"
              v-model="output"
              placeholder="挑一个还不存在的 .pdf 路径"
              data-testid="pdf-output"
            />
            <Button size="small" :disabled="busy" data-testid="pdf-pick" @click="pickOutput">选择…</Button>
          </div>
          <div class="pdf-hint">不会改动输入文件；输出已存在会被拒绝。</div>
        </div>

        <div v-if="job" class="pdf-job" data-testid="pdf-job">
          <Progress :percent="percent" :status="jobStatus" :show-text="false" size="small" />
          <span>{{ jobText }}</span>
        </div>

        <div v-if="error" class="pdf-error" data-testid="pdf-error">{{ error }}</div>

        <div class="pdf-actions">
          <Button size="small" :disabled="busy" data-testid="pdf-cancel" @click="close">取消</Button>
          <Button
            type="primary"
            status="danger"
            size="small"
            :loading="busy"
            :disabled="busy || !output.trim()"
            data-testid="pdf-run"
            @click="run"
          >
            {{ runLabel }}
          </Button>
        </div>
      </template>
    </div>
  </ChatPanel>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { Button, Input, Progress } from '@arco-design/web-vue'
import ChatPanel from './ChatPanel.vue'

const props = defineProps({
  visible: { type: Boolean, default: false },
  op: { type: String, default: 'merge' },
  files: { type: Array, default: () => [] },
  file: { type: String, default: '' },
  ranges: { type: String, default: '' },
  angle: { type: Number, default: 0 },
  output: { type: String, default: '' },
  purpose: { type: String, default: '' },
})

const emit = defineEmits(['update:visible', 'settle'])

const POLL_MS = 300
// 大文件几十秒很正常，但别无限等：超过这个数按「还在跑」收口，别把对话挂死
const MAX_POLLS = 600

const getApi = () => window.pywebview?.api
const hasApi = computed(() => typeof getApi()?.pdfOp === 'function')

const output = ref('')
const busy = ref(false)
const job = ref(null)
const error = ref('')
let pollTimer = null
let polls = 0

const OP_LABEL = { merge: '合并 PDF', split: '拆分 PDF', rotate: '旋转 PDF' }
const panelTitle = computed(() => OP_LABEL[props.op] || 'PDF 操作')
const runLabel = computed(() => ({ merge: '确认合并', split: '确认拆分', rotate: '确认旋转' })[props.op] || '确认')

const baseName = (path) => String(path || '').split(/[\\/]/).pop() || ''

const percent = computed(() => {
  const total = job.value?.pagesTotal || 0
  if (!total) return 0
  return Math.min(1, (job.value?.pagesDone || 0) / total)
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
  const done = `${current.pagesDone || 0}/${current.pagesTotal || 0} 页`
  if (current.state === 'done') return `已写出 ${done}`
  if (current.state === 'failed') return current.error ? `失败：${current.error}` : `失败 ${done}`
  if (current.state === 'canceled') return `已取消 ${done}`
  return `正在处理 ${done}`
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
    polls = 0
    output.value = props.output || ''
  },
)

// 取消：只关面板，不交结果，桥按 null 结算 → handler 回 DECLINED
const close = () => {
  if (busy.value) return
  stopPoll()
  emit('update:visible', false)
}

// 完成：交结果，桥会把 visible 置回 false；这里不能再 emit update:visible
const finish = (value) => {
  stopPoll()
  emit('settle', value)
}

const pickOutput = async () => {
  if (busy.value || !hasApi.value) return
  try {
    const picked = await getApi().saveFile(output.value || '输出.pdf', ['PDF (*.pdf)'])
    if (typeof picked === 'string' && picked.trim()) {
      output.value = picked
      error.value = ''
    }
  } catch (err) {
    error.value = String(err?.message || err)
  }
}

const payloadOf = () => {
  if (props.op === 'merge') return { files: props.files, output: output.value }
  if (props.op === 'split') return { file: props.file, ranges: props.ranges, output: output.value }
  return { file: props.file, ranges: props.ranges, angle: props.angle, output: output.value }
}

const poll = (jobId) => {
  stopPoll()
  pollTimer = setTimeout(async () => {
    polls += 1
    let snap = null
    try {
      snap = await getApi()?.pdfOp?.('progress', { jobId })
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
      output: snap.output || '',
      pagesTotal: snap.pagesTotal || 0,
      error: snap.error || '',
    })
  }, POLL_MS)
}

const run = async () => {
  if (busy.value || !hasApi.value) return
  if (!output.value.trim()) {
    error.value = '先选一个输出路径'
    return
  }
  busy.value = true
  error.value = ''
  job.value = { state: 'running', pagesDone: 0, pagesTotal: 0 }
  polls = 0
  let res = null
  try {
    res = await getApi().pdfOp(props.op, payloadOf())
  } catch (err) {
    busy.value = false
    job.value = null
    error.value = String(err?.message || err)
    return
  }
  if (!res?.ok) {
    busy.value = false
    job.value = null
    const raw = res?.error
    error.value = typeof raw === 'string' ? raw : String(raw?.message || '启动失败')
    return
  }
  job.value = { state: 'running', pagesDone: 0, pagesTotal: res.pagesTotal || 0 }
  poll(res.jobId)
}

defineExpose({ close })
</script>

<style scoped>
.pdf-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.pdf-purpose {
  margin: 0;
  color: var(--color-text-2);
}

.pdf-empty {
  color: var(--color-text-3);
}

.pdf-src {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px;
  border-radius: 4px;
  background: var(--color-fill-2);
  font-size: 12px;
  color: var(--color-text-2);
}

.pdf-src__label {
  color: var(--color-text-3);
}

.pdf-list {
  margin: 0;
  padding-left: 18px;
}

.pdf-list li {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pdf-meta {
  font-size: 12px;
  color: var(--color-text-2);
}

.pdf-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.pdf-label {
  font-size: 12px;
  color: var(--color-text-2);
}

.pdf-row {
  display: flex;
  gap: 8px;
  align-items: center;
}

.pdf-hint {
  font-size: 12px;
  color: var(--color-text-3);
}

.pdf-job {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 12px;
  color: var(--color-text-2);
}

.pdf-error {
  padding: 8px 10px;
  border-radius: 4px;
  background: var(--color-danger-light-1);
  color: var(--color-danger-6);
  font-size: 12px;
}

.pdf-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--color-border-2);
}
</style>
