<template>
  <ChatPanel
    :visible="visible"
    title="图片本地化"
    kind="改源文件"
    danger
    data-testid="mdimage-panel"
  >
    <div class="mi-body">
      <p v-if="purpose" class="mi-purpose" data-testid="mdimage-purpose">{{ purpose }}</p>

      <div v-if="!hasApi" class="mi-empty" data-testid="mdimage-no-desktop">
        当前不是桌面端（没有 pywebview），本地化只在桌面端可用。
      </div>

      <template v-else-if="result">
        <div class="mi-result" data-testid="mdimage-result">
          <div class="mi-result__line">
            {{ resultLabel }}：改了
            <b>{{ result.filesWritten || 0 }}</b> 个 md、落地 <b>{{ result.doneImages || 0 }}</b> 张图
          </div>
          <div class="mi-hint" :title="result.assetsDir">图片目录：{{ result.assetsDir || '—' }}</div>
          <div v-if="reverted" class="mi-hint" data-testid="mdimage-reverted">已撤销，md 链接和图片都退回原样。</div>
        </div>

        <div v-if="error" class="mi-error" data-testid="mdimage-error">{{ error }}</div>

        <div class="mi-actions">
          <Button
            v-if="result.batchId && !reverted"
            size="small"
            :loading="reverting"
            data-testid="mdimage-revert"
            @click="revert"
          >
            撤销本次
          </Button>
          <Button type="primary" size="small" data-testid="mdimage-close" @click="done">好，就这样</Button>
        </div>
      </template>

      <template v-else>
        <div v-if="scanning" class="mi-hint" data-testid="mdimage-scanning">正在扫描笔记目录…</div>

        <template v-else>
          <div class="mi-stat" data-testid="mdimage-stat">
            <span><b>{{ files }}</b> 个 md</span>
            <span><b>{{ totalImages }}</b> 处网络图片</span>
            <span>去重后 <b>{{ uniqueImages }}</b> 张</span>
          </div>
          <div class="mi-hint">下载到 <code class="mi-path">{{ assetsDir }}</code>，md 里的链接改成相对路径。</div>

          <Checkbox v-model="recursive" :disabled="busy" data-testid="mdimage-recursive" @change="scan">
            连子目录一起处理
          </Checkbox>

          <div v-if="job" class="mi-job" data-testid="mdimage-job">
            <span class="mi-job__text">{{ jobText }}</span>
            <Progress :percent="percent" :status="jobStatus" :show-text="false" size="small" />
          </div>

          <div v-if="error" class="mi-error" data-testid="mdimage-error">{{ error }}</div>

          <div class="mi-actions">
            <Button size="small" data-testid="mdimage-cancel" @click="running ? stop() : close()">
              {{ running ? '停止' : '取消' }}
            </Button>
            <Button
              type="primary"
              status="danger"
              size="small"
              :loading="running"
              :disabled="!canRun"
              data-testid="mdimage-run"
              @click="run"
            >
              确认改写{{ uniqueImages ? `（${uniqueImages} 张）` : '' }}
            </Button>
          </div>
        </template>
      </template>
    </div>
  </ChatPanel>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { Button, Checkbox, Progress } from '@arco-design/web-vue'
import ChatPanel from './ChatPanel.vue'

const props = defineProps({
  visible: { type: Boolean, default: false },
  dir: { type: String, default: '' },
  recursive: { type: Boolean, default: false },
  purpose: { type: String, default: '' },
})

const emit = defineEmits(['update:visible', 'settle'])

const POLL_MS = 300
// 几十张图要下载，给足时间；超了按「还在跑」收口，别把对话挂死
const MAX_POLLS = 1200

const ASSETS = 'assets'

const getApi = () => window.pywebview?.api
const hasApi = computed(() => typeof getApi()?.mdImage === 'function')

const files = ref(0)
const totalImages = ref(0)
const uniqueImages = ref(0)
const assetsDir = ref('')
const recursive = ref(false)
const planId = ref('')
const scanning = ref(false)
const running = ref(false)
const reverting = ref(false)
const job = ref(null)
const result = ref(null)
const reverted = ref(false)
const error = ref('')
let pollTimer = null
let polls = 0

const resultLabel = computed(() => {
  const state = result.value?.state
  if (state === 'done') return '已完成'
  if (state === 'canceled') return '已取消'
  return '出错了'
})

const canRun = computed(() => !running.value && !scanning.value && uniqueImages.value > 0)

const percent = computed(() => {
  const total = job.value?.totalImages || 0
  if (!total) return 0
  return Math.min(1, (job.value?.doneImages || 0) / total)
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
  const done = `${current.doneImages || 0}/${current.totalImages || 0} 张`
  if (current.state === 'canceled') return `正在停下 ${done}`
  return `正在下载 ${done}`
})

const stopPoll = () => {
  if (pollTimer) {
    clearTimeout(pollTimer)
    pollTimer = null
  }
}

const showError = (detail, fallback) => {
  if (!detail) {
    error.value = fallback
    return
  }
  if (typeof detail === 'string') {
    error.value = detail
    return
  }
  const message = String(detail.message || detail.kind || fallback)
  error.value = detail.path ? `${message}（${detail.path}）` : message
}

const scan = async () => {
  if (!hasApi.value || !props.dir) return
  stopPoll()
  scanning.value = true
  error.value = ''
  planId.value = ''
  try {
    const res = await getApi().mdImage('scan', {
      dir: props.dir,
      recursive: recursive.value,
      assets: ASSETS,
    })
    if (!res?.ok) {
      showError(res?.error, '扫描失败')
      files.value = 0
      totalImages.value = 0
      uniqueImages.value = 0
      return
    }
    files.value = res.totalFiles || 0
    totalImages.value = res.totalImages || 0
    uniqueImages.value = res.uniqueImages || 0
    assetsDir.value = res.assetsDir || ''
    planId.value = res.planId || ''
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
    running.value = false
    reverting.value = false
    job.value = null
    result.value = null
    reverted.value = false
    error.value = ''
    polls = 0
    files.value = 0
    totalImages.value = 0
    uniqueImages.value = 0
    assetsDir.value = ''
    recursive.value = props.recursive
    scan()
  },
)

const close = () => {
  if (running.value) return
  stopPoll()
  emit('update:visible', false)
}

// 唯一出口：把结果交回对话，桥会把 visible 置回 false
const done = () => {
  const current = result.value || {}
  emit('settle', {
    ok: current.state === 'done',
    needConfirm: false,
    filesWritten: current.filesWritten || 0,
    doneImages: current.doneImages || 0,
    assetsDir: current.assetsDir || '',
    batchId: current.batchId || '',
    reverted: reverted.value,
    error: current.error || '',
  })
}

const revert = async () => {
  const batchId = result.value?.batchId
  if (!batchId || reverting.value) return
  reverting.value = true
  error.value = ''
  try {
    const res = await getApi().mdImage('restore', { batchId })
    if (!res?.ok) {
      showError(res?.error, '撤销失败')
      return
    }
    reverted.value = true
  } catch (err) {
    error.value = String(err?.message || err)
  } finally {
    reverting.value = false
  }
}

// 跑完或停下都进结果视图：改了用户的源文件，得让人看清改了多少、还能不能退回去
const settle = (snapshot) => {
  running.value = false
  stopPoll()
  result.value = snapshot
}

const poll = (jobId) => {
  stopPoll()
  pollTimer = setTimeout(async () => {
    polls += 1
    let snap = null
    try {
      snap = await getApi()?.mdImage?.('progress', { jobId })
    } catch {
      snap = null
    }
    if (!snap?.ok) {
      running.value = false
      result.value = { state: 'failed', error: '查不到进度了，任务可能已经丢失' }
      return
    }
    job.value = snap
    if (snap.state === 'running') {
      if (polls >= MAX_POLLS) {
        running.value = false
        result.value = { ...snap, state: 'failed', error: '等了太久还没跑完，先不等了；任务可能仍在后台继续' }
        return
      }
      poll(jobId)
      return
    }
    settle(snap)
  }, POLL_MS)
}

const run = async () => {
  if (!canRun.value) return
  running.value = true
  error.value = ''
  polls = 0
  job.value = { state: 'running', doneImages: 0, totalImages: uniqueImages.value }
  let res = null
  try {
    res = await getApi().mdImage('start', { planId: planId.value })
  } catch (err) {
    running.value = false
    job.value = null
    error.value = String(err?.message || err)
    return
  }
  if (!res?.ok) {
    running.value = false
    job.value = null
    showError(res?.error, '启动失败')
    return
  }
  job.value = { state: 'running', doneImages: 0, totalImages: res.totalImages || uniqueImages.value }
  poll(res.jobId)
}

// 运行中点取消：先让后端停，再照常轮询到 canceled，避免「点了取消但其实已经改了几个文件」说不清
const stop = async () => {
  if (!running.value) return
  error.value = ''
  try {
    await getApi().mdImage('cancel', { jobId: job.value?.id })
  } catch (err) {
    error.value = String(err?.message || err)
  }
}

defineExpose({ close })
</script>

<style scoped>
.mi-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.mi-purpose {
  margin: 0;
  color: var(--color-text-2);
}

.mi-empty,
.mi-hint {
  font-size: 12px;
  color: var(--color-text-3);
}

.mi-stat {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
  padding: 8px 10px;
  border-radius: 4px;
  background: var(--color-fill-2);
  font-size: 12px;
  color: var(--color-text-2);
}

.mi-path {
  word-break: break-all;
  font-size: 12px;
}

.mi-result {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px;
  border-radius: 4px;
  background: var(--color-fill-2);
  font-size: 13px;
  color: var(--color-text-1);
}

.mi-job {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 12px;
  color: var(--color-text-2);
}

/* 文案不折行，宽度让给进度条 */
.mi-job__text {
  flex: none;
  white-space: nowrap;
}

.mi-error {
  padding: 8px 10px;
  border-radius: 4px;
  background: var(--color-danger-light-1);
  color: var(--color-danger-6);
  font-size: 12px;
}

.mi-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--color-border-2);
}
</style>
