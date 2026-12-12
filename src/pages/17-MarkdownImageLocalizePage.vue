<template>
  <Alert type="info" closable>
    把笔记里 <code>![alt](https://...)</code> 的图下到本地 assets，再把链接改成相对路径。
    只认标准行内图片：引用式、HTML img、Obsidian <code>![[ ]]</code>、data URL 只列为未处理项。
    先备份到 <code>~/.pyflow/md_backup/&lt;批次&gt;/</code> 再原子改写，失败或取消的图保留原链接。
  </Alert>

  <div class="toolbar">
    <Space wrap>
      <Button data-testid="mdi-pick" @click="pickDir">选择笔记目录</Button>
      <Checkbox v-model="recursive" data-testid="mdi-recursive">含子目录</Checkbox>
      <span class="label">assets</span>
      <Input v-model="assets" class="assets-input" size="small" data-testid="mdi-assets" />
      <Button :disabled="!dir || scanning" :loading="scanning" data-testid="mdi-scan" @click="doScan">扫描</Button>
      <Button type="primary" :disabled="!planId" data-testid="mdi-start" @click="doStart">开始下载并改写</Button>
      <Button v-if="running" status="danger" data-testid="mdi-cancel" @click="doCancel">取消</Button>
    </Space>
  </div>

  <div v-if="dir" class="dir-line">
    <span class="path">{{ dir }}</span>
    <Button v-if="assetsDir" size="mini" data-testid="mdi-open-assets" @click="openAssets">打开 assets</Button>
  </div>

  <div v-if="error" class="error-text" data-testid="mdi-error">{{ error }}</div>

  <div v-if="summary" class="summary" data-testid="mdi-report">
    <Tag color="arcoblue">{{ summary.files }} 个文件</Tag>
    <Tag color="green">{{ summary.remote }} 张远程图</Tag>
    <Tag v-if="summary.local" color="gray">{{ summary.local }} 张本地引用未动</Tag>
    <Tag v-if="summary.unsupported" color="orange">{{ summary.unsupported }} 处未支持写法</Tag>
    <span v-if="summary.unique !== undefined" class="hint">去重后 {{ summary.unique }} 个 URL</span>
  </div>

  <div v-if="job" class="progress-box" data-testid="mdi-progress">
    <Progress
      :percent="percent"
      :status="job.state === 'failed' ? 'danger' : job.state === 'canceled' ? 'warning' : job.state === 'done' ? 'success' : 'normal'"
      :show-text="false"
    />
    <div class="progress-line">
      <span>图 {{ job.doneImages }} / {{ job.totalImages }}</span>
      <span>已改写 {{ job.filesWritten }} / {{ job.filesTotal }} 个文件</span>
      <span v-if="job.state === 'done'" class="ok">完成</span>
      <span v-else-if="job.state === 'canceled'" class="warn">已取消：没写的文件保持原样</span>
    </div>
    <div v-if="failures.length" class="failures">
      <div class="failures-head">没下下来的图（{{ failures.length }}），这些链接原样保留</div>
      <div v-for="(item, index) of failures" :key="index" class="fail-row">
        <Tag size="small" color="red">{{ item.reason }}</Tag>
        <span class="path">{{ item.url }}</span>
        <span class="hint">{{ item.detail }}</span>
      </div>
    </div>
    <div v-if="job.reports && job.reports.length" class="reports">
      <div v-for="item of job.reports" :key="item.rel" class="report-row">
        <Tag size="small" :color="item.state === 'written' ? 'green' : item.state === 'changed' ? 'orange' : 'gray'">
          {{ item.state }}
        </Tag>
        <span class="path">{{ item.rel }}</span>
        <span class="hint">{{ item.reason || `改了 ${item.changed} 处` }}</span>
      </div>
    </div>
  </div>

  <div class="restore-box">
    <Space>
      <Select v-model="batchId" class="batch-select" size="small" placeholder="选择历史批次" data-testid="mdi-batches" allow-clear>
        <Option v-for="item of batches" :key="item.batchId" :value="item.batchId">
          {{ item.batchId }}（{{ item.files }} 个文件{{ item.at ? ' · ' + item.at : '' }}）
        </Option>
      </Select>
      <Button size="small" :disabled="!batchId" data-testid="mdi-restore" @click="doRestore">恢复原文</Button>
      <span class="hint">文件在被改写后又被编辑过时，恢复会跳过，不强盖。</span>
    </Space>
    <div v-if="restored.length" class="restore-list" data-testid="mdi-restored">
      <div v-for="item of restored" :key="item.rel" class="report-row">
        <Tag size="small" :color="item.state === 'restored' ? 'green' : 'orange'">{{ item.state }}</Tag>
        <span class="path">{{ item.rel }}</span>
        <span class="hint">{{ item.reason }}</span>
      </div>
    </div>
  </div>

  <div v-if="files.length" class="file-list" data-testid="mdi-files">
    <div v-for="item of files" :key="item.path" class="file-row">
      <div class="file-head" @click="toggle(item.path)">
        <span class="caret">{{ open.has(item.path) ? '−' : '+' }}</span>
        <span class="path">{{ item.rel }}</span>
        <Tag v-if="item.state === 'skipped'" size="small" color="orange">{{ item.reason }}</Tag>
        <span v-else class="hint">{{ pendingCount(item) }} 待下 / {{ item.images.length }} 图</span>
        <span v-if="item.unsupported.length" class="hint">{{ item.unsupported.length }} 处未支持</span>
      </div>
      <div v-if="open.has(item.path)" class="file-body">
        <div v-for="(image, index) of item.images" :key="index" class="image-row">
          <Tag size="small" :color="image.state === 'pending' ? 'arcoblue' : 'gray'">
            {{ image.state === 'pending' ? '待下载' : '不动' }}
          </Tag>
          <span class="line-no">L{{ image.line }}</span>
          <span class="path">{{ image.display }}</span>
          <span class="hint">{{ image.reason || image.alt }}</span>
        </div>
        <div v-for="(item2, index) of item.unsupported" :key="'u' + index" class="image-row">
          <Tag size="small" color="orange">未支持</Tag>
          <span class="line-no">L{{ item2.line }}</span>
          <span class="path">{{ item2.form }}</span>
          <span class="hint">{{ item2.text }}</span>
        </div>
      </div>
    </div>
  </div>

  <div v-if="!hasApi" class="error-text">接口尚未就绪，请稍候重试。</div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Message } from '@arco-design/web-vue'

const hasApi = ref(false)
const dir = ref('')
const recursive = ref(false)
const assets = ref('assets')
const scanning = ref(false)
const planId = ref('')
const job = ref(null)
const error = ref('')
const files = ref([])
const summary = ref(null)
const batches = ref([])
const batchId = ref('')
const restored = ref([])
const open = ref(new Set())
const assetsDir = ref('')
let pollTimer = null

const running = computed(() => job.value?.state === 'running')
const percent = computed(() => {
  if (!job.value || !job.value.totalImages) return 0
  return Math.round((job.value.doneImages / job.value.totalImages) * 100)
})
const failures = computed(() => (job.value?.log || []).filter((item) => item.status === 'failed'))

const pendingCount = (item) => item.images.filter((image) => image.state === 'pending').length

const ready = () => typeof window.pywebview?.api?.mdImage === 'function'

const waitApi = () =>
  new Promise((resolve) => {
    if (ready()) return resolve(true)
    let tries = 0
    const tick = () => {
      if (ready()) return resolve(true)
      if (++tries > 30) return resolve(false)
      setTimeout(tick, 100)
    }
    window.addEventListener('pywebviewready', () => ready() && resolve(true), { once: true })
    tick()
  })

const clearPoll = () => {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
}

const loadBatches = async () => {
  const res = await window.pywebview.api.mdImage('batches', {})
  if (res.ok) batches.value = res.batches || []
}

onMounted(async () => {
  hasApi.value = await waitApi()
  if (hasApi.value) await loadBatches()
})

onBeforeUnmount(clearPoll)

const toggle = (path) => {
  const next = new Set(open.value)
  if (next.has(path)) next.delete(path)
  else next.add(path)
  open.value = next
}

const pickDir = async () => {
  const picked = await window.pywebview.api.openFolder()
  const path = Array.isArray(picked) ? picked[0] : picked
  if (!path) return
  dir.value = path
  reset()
  await doScan()
}

const reset = () => {
  clearPoll()
  planId.value = ''
  job.value = null
  error.value = ''
  files.value = []
  summary.value = null
  restored.value = []
  open.value = new Set()
}

const doScan = async () => {
  scanning.value = true
  error.value = ''
  try {
    const res = await window.pywebview.api.mdImage('scan', {
      dir: dir.value,
      recursive: recursive.value,
      assets: assets.value,
    })
    if (!res.ok) {
      error.value = res.error?.message || '扫描失败'
      planId.value = ''
      files.value = []
      summary.value = null
      return
    }
    planId.value = res.planId
    files.value = res.files || []
    assetsDir.value = res.assetsDir || ''
    const local = (res.files || []).reduce(
      (sum, item) => sum + item.images.filter((image) => image.state === 'skipped').length, 0,
    )
    const unsupported = (res.files || []).reduce((sum, item) => sum + item.unsupported.length, 0)
    summary.value = {
      files: res.totalFiles,
      remote: res.totalImages,
      unique: res.uniqueImages,
      local,
      unsupported,
    }
    if (!res.totalImages) Message.info('这个目录里没有要下的远程图片')
  } finally {
    scanning.value = false
  }
}

const doStart = async () => {
  const res = await window.pywebview.api.mdImage('start', { planId: planId.value })
  if (!res.ok) {
    error.value = res.error?.message || '启动失败'
    return
  }
  error.value = ''
  job.value = { state: 'running', doneImages: 0, totalImages: res.totalImages, filesWritten: 0,
    filesTotal: files.value.length, log: [], reports: [] }

  pollTimer = setInterval(async () => {
    let snapshot
    try {
      snapshot = await window.pywebview.api.mdImage('progress', { jobId: res.jobId })
    } catch (err) {
      clearPoll()
      Message.error(`查询进度失败：${err}`)
      return
    }
    if (!snapshot.ok) {
      clearPoll()
      return
    }
    job.value = snapshot
    if (snapshot.state !== 'running') {
      clearPoll()
      if (snapshot.state === 'done') {
        Message.success(`改写完成：${snapshot.filesWritten} 个文件`)
        await doScan()
      } else if (snapshot.state === 'canceled') {
        Message.info('已取消，没写的文件保持原样')
      } else {
        Message.error(snapshot.error || '任务失败')
      }
      await loadBatches()
    }
  }, 500)
}

const doCancel = async () => {
  const jobId = job.value?.id
  if (!jobId) return
  await window.pywebview.api.mdImage('cancel', { jobId })
}

const doRestore = async () => {
  const res = await window.pywebview.api.mdImage('restore', { batchId: batchId.value })
  if (!res.ok) {
    error.value = res.error?.message || '恢复失败'
    return
  }
  error.value = ''
  restored.value = res.results || []
  Message.success(`恢复完成：${restored.value.filter((item) => item.state === 'restored').length} 个文件`)
  await doScan()
}

const openAssets = async () => {
  if (assetsDir.value) await window.pywebview.api.openPath(assetsDir.value)
}
</script>

<style scoped>
.toolbar { margin: 10px 0; }
.label { color: var(--color-text-3); font-size: 12px; }
.assets-input { width: 120px; }
.dir-line { display: flex; gap: 10px; align-items: center; margin-bottom: 8px; }
.summary { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 8px 0; }
.hint { color: var(--color-text-3); font-size: 12px; }
.path { color: var(--color-text-2); font-family: 'JetBrains Mono', Consolas, monospace; font-size: 12px; word-break: break-all; }
.error-text { margin: 8px 0; color: rgb(var(--danger-6)); font-size: 12px; }
.progress-box { margin: 10px 0; padding: 10px 12px; background: var(--color-fill-2); border-radius: 6px; }
.progress-line { display: flex; flex-wrap: wrap; gap: 14px; margin-top: 6px; font-size: 12px; color: var(--color-text-2); }
.ok { color: rgb(var(--success-6)); }
.warn { color: rgb(var(--warning-6)); }
.failures { margin-top: 8px; }
.failures-head { font-size: 12px; color: rgb(var(--danger-6)); margin-bottom: 4px; }
.fail-row, .report-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: baseline; padding: 2px 0; }
.reports, .restore-list { margin-top: 6px; }
.restore-box { margin: 10px 0; }
.batch-select { width: 320px; }
.file-list { margin-top: 10px; border-top: 1px solid var(--color-border-2); }
.file-row { border-bottom: 1px solid var(--color-border-2); }
.file-head { display: flex; gap: 8px; align-items: center; padding: 6px 2px; cursor: pointer; }
.caret { width: 12px; color: var(--color-text-3); }
.file-body { padding: 0 0 8px 22px; }
.image-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: baseline; padding: 2px 0; }
.line-no { min-width: 34px; color: var(--color-text-3); font-size: 12px; }
</style>
