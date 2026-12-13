<template>
  <Alert type="info" closable>
    三件事：合并（按列表顺序）、按页范围另存、按 90° 旋转。只用已有 pypdf，本地处理、不联网。
    加密 PDF、坏文件、越界页一律报错；输出永远是新文件，不覆盖原件。
    上限：输入合计 50 MiB / 1000 页。
  </Alert>

  <div class="toolbar">
    <Space wrap>
      <RadioGroup v-model="op" type="button" size="small" data-testid="pdfo-op" @change="reset">
        <Radio value="merge">合并</Radio>
        <Radio value="split">拆分</Radio>
        <Radio value="rotate">旋转</Radio>
      </RadioGroup>
      <Button data-testid="pdfo-pick" @click="pick">{{ op === 'merge' ? '选择多份 PDF' : '选择 PDF' }}</Button>
      <Button v-if="files.length" size="small" data-testid="pdfo-clear" @click="reset">清空</Button>
    </Space>
    <Space v-if="op === 'rotate'">
      <span class="label">角度</span>
      <Select v-model="angle" class="angle-select" size="small" data-testid="pdfo-angle">
        <Option :value="90">顺时针 90°</Option>
        <Option :value="180">180°</Option>
        <Option :value="270">顺时针 270°（逆时针 90°）</Option>
      </Select>
      <span class="label">只转这些页（留空=全部）</span>
      <Input v-model="ranges" class="range-input" size="small" placeholder="2,5-7" data-testid="pdfo-pages" />
    </Space>
  </div>

  <div v-if="op === 'split'" class="toolbar">
    <Space>
      <span class="label">页范围（从 1 开始，可重复）</span>
      <Input v-model="ranges" class="range-input" size="small" placeholder="1-3,7" data-testid="pdfo-ranges" />
    </Space>
  </div>

  <div v-if="files.length" class="file-list" data-testid="pdfo-files">
    <div v-for="(item, index) of files" :key="item.path" class="file-row">
      <span class="idx">{{ index + 1 }}</span>
      <span class="path">{{ basename(item.path) }}</span>
      <span class="hint">{{ item.pages ?? '—' }} 页 · {{ sizeText(item.bytes) }}</span>
      <template v-if="op === 'merge'">
        <Button size="mini" :disabled="index === 0" data-testid="pdfo-up" @click="move(index, -1)">上移</Button>
        <Button size="mini" :disabled="index === files.length - 1" @click="move(index, 1)">下移</Button>
        <Button size="mini" status="danger" @click="remove(index)">移除</Button>
      </template>
    </div>
    <div class="hint" data-testid="pdfo-total">合计 {{ totalPages }} 页</div>
  </div>

  <div class="toolbar">
    <Space>
      <Button
        type="primary"
        :disabled="!files.length || running"
        data-testid="pdfo-run"
        @click="chooseOutputAndRun"
      >选择输出位置并开始</Button>
      <Button v-if="running" status="danger" data-testid="pdfo-cancel" @click="cancel">取消</Button>
      <span v-if="running" class="hint">取消只保证当前页/当前文件做完就停，pypdf 的单次写盘打断不了</span>
    </Space>
  </div>

  <div v-if="error" class="error-text" data-testid="pdfo-error">{{ error }}</div>

  <div v-if="job" class="progress-box" data-testid="pdfo-progress">
    <Progress
      :percent="percent"
      :status="job.state === 'failed' ? 'danger' : job.state === 'canceled' ? 'warning' : job.state === 'done' ? 'success' : 'normal'"
      :show-text="false"
    />
    <div class="progress-line">
      <span>页 {{ job.pagesDone }} / {{ job.pagesTotal }}</span>
      <Tag v-if="job.state === 'done'" color="green">完成</Tag>
      <Tag v-else-if="job.state === 'canceled'" color="orange">已取消</Tag>
      <Tag v-else-if="job.state === 'failed'" color="red">失败</Tag>
      <span v-else class="hint">进行中</span>
    </div>
    <div v-if="job.output" class="result-line">
      <span class="path" data-testid="pdfo-output">{{ job.output }}</span>
      <Button size="mini" data-testid="pdfo-open" @click="openOutput">打开</Button>
    </div>
    <div v-if="job.error" class="error-text">{{ job.error }}</div>
  </div>

  <div v-if="!hasApi" class="error-text">接口尚未就绪，请稍候重试。</div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Message } from '@arco-design/web-vue'

const hasApi = ref(false)
const op = ref('merge')
const files = ref([])
const ranges = ref('')
const angle = ref(90)
const error = ref('')
const job = ref(null)
let pollTimer = null

const running = computed(() => job.value?.state === 'running')
const totalPages = computed(() => files.value.reduce((sum, item) => sum + (item.pages || 0), 0))
const percent = computed(() => {
  if (!job.value?.pagesTotal) return 0
  return Math.round((job.value.pagesDone / job.value.pagesTotal) * 100)
})

const basename = (path) => (path || '').split(/[\\/]/).pop()
const sizeText = (bytes) => (bytes ? `${(bytes / 1024).toFixed(0)} KiB` : '—')

const ready = () => typeof window.pywebview?.api?.pdfOp === 'function'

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

onMounted(async () => {
  hasApi.value = await waitApi()
})

onBeforeUnmount(clearPoll)

const reset = () => {
  clearPoll()
  files.value = []
  ranges.value = ''
  error.value = ''
  job.value = null
}

const remove = (index) => {
  files.value = files.value.filter((_, position) => position !== index)
}

const move = (index, delta) => {
  const next = [...files.value]
  const target = index + delta
  if (target < 0 || target >= next.length) return
  ;[next[index], next[target]] = [next[target], next[index]]
  files.value = next
}

const pick = async () => {
  const picked = op.value === 'merge'
    ? await window.pywebview.api.openFiles()
    : await window.pywebview.api.openPdfFile()
  const paths = (Array.isArray(picked) ? picked : [picked]).filter(Boolean)
  if (!paths.length) return

  clearPoll()
  job.value = null
  error.value = ''
  const pathsToUse = op.value === 'merge'
    ? [...files.value.map((item) => item.path), ...paths]
    : [paths[0]]
  files.value = pathsToUse.map((path) => ({ path, pages: undefined, bytes: 0 }))

  const res = await window.pywebview.api.pdfOp('estimate', { files: pathsToUse })
  if (!res.ok) {
    error.value = res.error?.message || '读取失败'
    files.value = []
    return
  }
  const byPath = {}
  for (const item of res.files) byPath[item.path] = item
  files.value = pathsToUse.map((path) => ({
    path,
    pages: byPath[path]?.pages,
    bytes: byPath[path]?.bytes || 0,
  }))
}

const chooseOutputAndRun = async () => {
  const action = op.value
  const defaultName = `${{ merge: '合并', split: '拆分', rotate: '旋转' }[action]}-${new Date().toISOString().slice(0, 10)}.pdf`
  const output = await window.pywebview.api.saveFile(defaultName, ['PDF (*.pdf)'])
  if (!output) return

  const payload = { output }
  if (action === 'merge') payload.files = files.value.map((item) => item.path)
  else payload.file = files.value[0].path
  if (action === 'split') payload.ranges = ranges.value
  if (action === 'rotate') {
    payload.angle = angle.value
    payload.ranges = ranges.value
  }

  error.value = ''
  const res = await window.pywebview.api.pdfOp(action, payload)
  if (!res.ok) {
    error.value = res.error?.message || '启动失败'
    return
  }

  // 先把 jobId 放进去：第一条进度回来之前点取消也得能取消
  job.value = { id: res.jobId, state: 'running', pagesDone: 0, pagesTotal: res.pagesTotal, output: '', error: '' }
  pollTimer = setInterval(async () => {
    let snapshot
    try {
      snapshot = await window.pywebview.api.pdfOp('progress', { jobId: res.jobId })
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
      if (snapshot.state === 'done') Message.success(`完成：${snapshot.output}`)
      else if (snapshot.state === 'canceled') Message.info('已取消，没有发布半成品')
      else Message.error(snapshot.error || '操作失败')
    }
  }, 400)
}

const cancel = async () => {
  const jobId = job.value?.id
  if (!jobId) return
  const res = await window.pywebview.api.pdfOp('cancel', { jobId })
  if (res.ok && res.note) Message.info(res.note)
}

const openOutput = async () => {
  if (job.value?.output) await window.pywebview.api.openPath(job.value.output)
}
</script>

<style scoped>
.toolbar { margin: 10px 0; }
.label { color: var(--color-text-3); font-size: 12px; }
.angle-select { width: 220px; }
.range-input { width: 180px; }
.file-list { margin: 8px 0; border-top: 1px solid var(--color-border-2); }
.file-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 6px 2px; border-bottom: 1px solid var(--color-border-2); }
.idx { width: 18px; color: var(--color-text-3); font-size: 12px; }
.path { color: var(--color-text-2); font-family: 'JetBrains Mono', Consolas, monospace; font-size: 12px; word-break: break-all; }
.hint { color: var(--color-text-3); font-size: 12px; }
.error-text { margin: 8px 0; color: rgb(var(--danger-6)); font-size: 12px; }
.progress-box { margin: 10px 0; padding: 10px 12px; background: var(--color-fill-2); border-radius: 6px; }
.progress-line { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; margin-top: 6px; font-size: 12px; }
.result-line { display: flex; gap: 10px; align-items: center; margin-top: 6px; }
</style>
