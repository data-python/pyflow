<template>
  <Drawer
    :visible="visible"
    :width="drawerWidth"
    placement="right"
    :closable="false"
    :mask-closable="false"
    :footer="false"
    unmount-on-close
    class="pyflow-rename-drawer"
    data-testid="rename-drawer"
    @cancel="close"
  >
    <template #title>
      <div class="rename-head">
        <strong data-testid="rename-mode">{{ modeTitle }}</strong>
        <span v-if="fileCount" class="rename-count">{{ fileCount }} 个文件</span>
        <div class="rename-head-actions">
          <Button
            size="mini"
            :title="isFull ? '切回侧边' : '铺满全屏'"
            :aria-label="isFull ? '切回侧边' : '铺满全屏'"
            data-testid="rename-layout-toggle"
            @click="toggleLayout"
          >
            <IconFullscreenExit v-if="isFull" />
            <IconFullscreen v-else />
          </Button>
          <Button size="mini" aria-label="关闭" data-testid="rename-close" @click="close">关闭</Button>
        </div>
      </div>
    </template>

    <div class="rename-body">
      <p v-if="purpose" class="rename-purpose" data-testid="rename-purpose">{{ purpose }}</p>
      <div v-if="!hasApi" class="rename-empty" data-testid="rename-no-desktop">
        当前不是桌面端（没有 pywebview），重命名只在桌面端可用。
      </div>

      <template v-else>
        <div class="rename-form">
          <label class="rename-label" for="rename-template">命名模板</label>
          <Input
            id="rename-template"
            v-model="form.template"
            placeholder="{name}-{seq:2}"
            allow-clear
            data-testid="rename-template"
            @press-enter="runPreview"
          />
          <div class="rename-hint">
            {name} 原名 · {seq} 序号 · {seq:3} 补零 · {date} 当天 · {date:YYYY-MM} · {parent} 上级目录
          </div>
        </div>

        <div class="rename-options">
          <label class="rename-opt"><span>序号起点</span><InputNumber v-model="form.seqStart" size="small" :min="0" data-testid="rename-seq-start" /></label>
          <label class="rename-opt"><span>步长</span><InputNumber v-model="form.seqStep" size="small" :min="1" data-testid="rename-seq-step" /></label>
          <Checkbox v-model="form.trim" data-testid="rename-trim">去掉首尾空格</Checkbox>
          <label class="rename-opt"><span>大小写</span>
            <Select v-model="form.case" size="small" style="width: 96px" data-testid="rename-case">
              <Option value="none">不改</Option>
              <Option value="lower">小写</Option>
              <Option value="upper">大写</Option>
            </Select>
          </label>
        </div>

        <div v-if="plan && plan.rows.length" class="rename-preview" data-testid="rename-preview">
          <table>
            <thead>
              <tr><th class="col-index">#</th><th>现名</th><th class="col-arrow"></th><th>新名</th></tr>
            </thead>
            <tbody>
              <tr v-for="(row, index) in plan.rows" :key="index" :class="{ changed: row.changed }">
                <td class="col-index">{{ index + 1 }}</td>
                <td class="col-name" :title="row.name">{{ row.name }}</td>
                <td class="col-arrow">{{ row.changed ? '→' : '=' }}</td>
                <td class="col-name" :title="row.targetName">{{ row.targetName }}</td>
              </tr>
            </tbody>
          </table>
          <div v-if="plan.rowsOmitted > 0" class="rename-more">还有 {{ plan.rowsOmitted }} 个没列出来</div>
        </div>

        <div v-if="errors.length" class="rename-errors" data-testid="rename-errors">
          <div v-for="(error, index) in errors" :key="index" class="rename-error">
            <span class="rename-error-kind">{{ error.kind }}</span>
            <span>{{ error.message }}</span>
          </div>
          <div v-if="plan && plan.errorsOmitted > 0" class="rename-more">还有 {{ plan.errorsOmitted }} 条类似问题</div>
        </div>

        <div v-if="job" class="rename-job" data-testid="rename-job">
          <Progress :percent="jobPercent" :status="jobStatus" size="small" />
          <span>{{ jobText }}</span>
        </div>

        <div class="rename-actions">
          <span class="rename-summary" data-testid="rename-summary">{{ summary }}</span>
          <Button size="small" :disabled="busy" data-testid="rename-cancel" @click="close">取消</Button>
          <Button
            v-if="isPreview"
            type="primary"
            size="small"
            :loading="busy"
            :disabled="busy || !form.template.trim()"
            data-testid="rename-preview-button"
            @click="runPreview"
          >
            预览
          </Button>
          <Button
            v-else
            type="primary"
            status="danger"
            size="small"
            :loading="busy"
            :disabled="busy || !plan"
            data-testid="rename-apply"
            @click="runApply"
          >
            确认改名
          </Button>
        </div>
      </template>
    </div>
  </Drawer>
</template>

<script>
// 预览结果要跨实例共享：执行模式是另一个组件实例，放 <script setup> 里会变成每次挂载一份新的。
// 只在本次应用运行期间有效，重启后没有预览就要求重新预览，这是故意的。
let lastPlan = null

export const getLastPlan = () => lastPlan
export const clearLastPlan = () => { lastPlan = null }
</script>

<script setup>
import { computed, reactive, ref, watch } from 'vue'
import { Button, Checkbox, Drawer, Input, InputNumber, Option, Progress, Select } from '@arco-design/web-vue'
import { IconFullscreen, IconFullscreenExit } from '@arco-design/web-vue/es/icon'

const props = defineProps({
  visible: { type: Boolean, default: false },
  mode: { type: String, default: 'preview' },
  paths: { type: Array, default: () => [] },
  template: { type: String, default: '' },
  purpose: { type: String, default: '' },
  planId: { type: String, default: '' },
})

const emit = defineEmits(['update:visible', 'settle'])

const SIDE_WIDTH = 760
const STATUS_POLL_MS = 300

const form = reactive({ template: '', seqStart: 1, seqStep: 1, trim: false, case: 'none' })
const layout = ref('side')
const plan = ref(null)
const job = ref(null)
const busy = ref(false)
let pollTimer = null

const getApi = () => window.pywebview?.api
const hasApi = computed(() => typeof getApi()?.renamePlan === 'function')
const isPreview = computed(() => props.mode !== 'apply')
const isFull = computed(() => layout.value === 'full')
const drawerWidth = computed(() => (isFull.value ? '100%' : `${SIDE_WIDTH}px`))
const modeTitle = computed(() => (isPreview.value ? '批量重命名 · 预览' : '批量重命名 · 确认执行'))
const fileCount = computed(() => (plan.value ? plan.value.total : props.paths.length))

const errors = computed(() => plan.value?.errors || [])

const summary = computed(() => {
  if (!plan.value) return isPreview.value ? '填个模板看效果' : '还没有预览结果'
  const { total, changed } = plan.value
  if (errors.value.length) return `${total} 个文件，${errors.value.length} 处冲突待处理`
  return `${total} 个文件，其中 ${changed} 个会改名`
})

const jobPercent = computed(() => {
  if (!job.value || !job.value.total) return 0
  return Math.min(100, Math.round((job.value.processed / job.value.total) * 100))
})

const jobStatus = computed(() => {
  const state = job.value?.state
  if (state === 'done') return 'success'
  if (state === 'failed' || state === 'recovery') return 'error'
  return 'normal'
})

const jobText = computed(() => {
  const current = job.value
  if (!current) return ''
  const progress = `${current.processed || 0}/${current.total || 0}`
  if (current.state === 'done') return `已完成 ${progress}`
  if (current.state === 'failed') return `失败 ${progress}`
  if (current.state === 'recovery') return `需要恢复 ${progress}`
  if (current.state === 'canceled') return `已取消 ${progress}`
  return `正在改 ${progress}`
})

const stopPoll = () => {
  if (pollTimer) {
    clearTimeout(pollTimer)
    pollTimer = null
  }
}

const reset = () => {
  stopPoll()
  plan.value = null
  job.value = null
  busy.value = false
  form.template = ''
  form.seqStart = 1
  form.seqStep = 1
  form.trim = false
  form.case = 'none'
}

const planFromApi = (data) => ({
  ok: Boolean(data?.ok),
  planId: data?.planId || '',
  total: (data?.entries || []).length,
  changed: Number(data?.changed || 0),
  rows: (data?.entries || []).map((entry) => ({
    name: entry?.name || '',
    targetName: entry?.targetName || '',
    changed: Boolean(entry?.changed),
  })),
  rowsOmitted: 0,
  errors: (data?.errors || []).map((error) => ({
    kind: error?.kind || '',
    message: error?.message || '',
    path: error?.path || '',
  })),
  errorsOmitted: 0,
})

watch(
  () => props.visible,
  (visible) => {
    if (!visible) {
      stopPoll()
      return
    }
    reset()
    form.template = props.template || ''
    if (!isPreview.value) {
      // 执行模式只认上一次预览：没预览过就不给按钮，避免模型跳过预览直接落盘
      plan.value = lastPlan && (!props.planId || lastPlan.planId === props.planId) ? lastPlan : null
      if (plan.value) form.template = plan.value.template || form.template
      return
    }
    if (form.template.trim()) runPreview()
  },
)

const toggleLayout = () => {
  layout.value = isFull.value ? 'side' : 'full'
}

// 取消：只关抽屉，不交结果，桥会按 null 结算 → handler 回 DECLINED
const close = () => {
  if (busy.value) return
  stopPoll()
  emit('update:visible', false)
}

// 完成：交结果，桥自己会把 visible 置回 false；
// 不能再额外 emit update:visible，否则先被当成取消，结果就丢了
const finish = (value) => {
  stopPoll()
  emit('settle', value)
}

const runPreview = async () => {
  if (busy.value || !hasApi.value) return
  if (!form.template.trim()) return
  busy.value = true
  try {
    const data = await getApi().renamePlan({
      paths: props.paths,
      template: form.template.trim(),
      seqStart: Number(form.seqStart) || 1,
      seqStep: Number(form.seqStep) || 1,
      trim: form.trim,
      case: form.case,
    })
    const next = planFromApi(data)
    next.template = form.template.trim()
    plan.value = next
    if (!next.ok) {
      // 有冲突就停在弹框里让用户改模板，不回给模型一个「失败」了事
      return
    }
    lastPlan = { ...next, paths: [...props.paths] }
    finish(next)
  } finally {
    busy.value = false
  }
}

const pollStatus = (jobId) => {
  stopPoll()
  pollTimer = setTimeout(async () => {
    const data = await getApi()?.renameStatus?.({ jobId })
    if (!data?.ok) {
      job.value = { ...(job.value || {}), state: 'failed' }
      finish({ ok: false, total: job.value?.total || 0, errors: [data?.error || { message: '查不到进度' }] })
      busy.value = false
      return
    }
    job.value = { ...data }
    if (data.state === 'running') {
      pollStatus(jobId)
      return
    }
    busy.value = false
    finish({
      ok: data.state === 'done',
      batchId: data.batchId,
      total: data.total,
      errors: data.errors || [],
      message: data.state === 'done' ? '' : `改名${data.state === 'canceled' ? '被取消' : '失败'}`,
    })
  }, STATUS_POLL_MS)
}

const runApply = async () => {
  if (busy.value || !plan.value || !hasApi.value) return
  busy.value = true
  job.value = { state: 'running', processed: 0, total: plan.value.total }
  try {
    const data = await getApi().renameApply({ planId: plan.value.planId })
    if (!data?.ok) {
      job.value = { ...job.value, state: 'failed' }
      finish({ ok: false, errors: [data?.error || { message: '执行失败' }] })
      busy.value = false
      return
    }
    job.value = {
      state: data.total ? 'running' : 'done',
      processed: 0,
      total: data.total || 0,
    }
    if (!data.total) {
      busy.value = false
      lastPlan = null
      finish({ ok: true, empty: true, batchId: data.batchId, total: 0, message: data.message || '' })
      return
    }
    lastPlan = null
    pollStatus(data.jobId)
  } catch (error) {
    job.value = { ...job.value, state: 'failed' }
    busy.value = false
    finish({ ok: false, errors: [{ message: String(error?.message || error) }] })
  }
}
</script>

<style scoped>
.rename-head {
  display: flex;
  align-items: center;
  gap: 10px;
}
.rename-head-actions {
  margin-left: auto;
  display: flex;
  gap: 6px;
}
.rename-count {
  color: var(--color-text-3);
  font-size: 12px;
}
.rename-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  height: 100%;
  min-height: 0;
}
.rename-purpose {
  margin: 0;
  color: var(--color-text-2);
}
.rename-empty {
  color: var(--color-text-3);
}
.rename-form {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.rename-label {
  font-size: 12px;
  color: var(--color-text-2);
}
.rename-hint {
  font-size: 12px;
  color: var(--color-text-3);
  line-height: 1.6;
}
.rename-options {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  font-size: 12px;
  color: var(--color-text-2);
}
.rename-opt {
  display: flex;
  align-items: center;
  gap: 6px;
}
.rename-preview {
  flex: 1;
  min-height: 0;
  overflow: auto;
  border: 1px solid var(--color-border);
  border-radius: 4px;
}
.rename-preview table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}
.rename-preview th,
.rename-preview td {
  padding: 6px 8px;
  text-align: left;
  border-bottom: 1px solid var(--color-border-2);
  white-space: nowrap;
}
.rename-preview th {
  position: sticky;
  top: 0;
  background: var(--color-fill-2);
  font-weight: 500;
}
.rename-preview tr.changed td {
  background: var(--color-primary-light-1);
}
.col-index {
  width: 44px;
  color: var(--color-text-3);
}
.col-arrow {
  width: 24px;
  color: var(--color-text-3);
}
.col-name {
  max-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.rename-more {
  padding: 6px 8px;
  color: var(--color-text-3);
  font-size: 12px;
}
.rename-errors {
  max-height: 140px;
  overflow: auto;
  padding: 8px;
  border-radius: 4px;
  background: var(--color-danger-light-1);
  font-size: 12px;
}
.rename-error {
  display: flex;
  gap: 8px;
  line-height: 1.7;
}
.rename-error-kind {
  flex: none;
  color: var(--color-danger-6);
  font-weight: 500;
}
.rename-job {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 12px;
  color: var(--color-text-2);
}
.rename-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--color-border-2);
}
.rename-summary {
  margin-right: auto;
  font-size: 12px;
  color: var(--color-text-2);
}
</style>
