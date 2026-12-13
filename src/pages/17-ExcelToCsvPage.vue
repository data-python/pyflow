<template>
  <Alert type="info" closable>
    把选中工作簿里的工作表逐个导成 CSV。只吃 <code>.xlsx</code>，导哪些表由你勾；
    取的是文件里保存的计算结果，不重算公式——公式格没有缓存值会直接报错，不会给你一个空串。
  </Alert>

  <div class="bar">
    <Button type="primary" size="small" :disabled="running" data-testid="e2c-pick" @click="pickFiles">选择 xlsx</Button>
    <Button size="small" :disabled="running || !files.length" data-testid="e2c-clear" @click="clearAll">清空</Button>
    <Input v-model="outputDir" class="dir" size="small" readonly placeholder="选择输出目录" data-testid="e2c-dir" />
    <Button size="small" :disabled="running" data-testid="e2c-pickdir" @click="pickDir">选目录</Button>
    <Button type="primary" size="small" :disabled="running || !pickedCount" data-testid="e2c-run" @click="run">开始转换</Button>
    <Button v-if="running" status="danger" size="small" data-testid="e2c-cancel" @click="cancel">取消</Button>
  </div>

  <div class="opts">
    <Checkbox v-model="bom" size="small" data-testid="e2c-bom">UTF-8 BOM（Excel 双击不乱码）</Checkbox>
    <Checkbox v-model="escapeFormula" size="small" data-testid="e2c-guard">
      防公式注入（文本以 = + - @ 开头时前置单引号）
    </Checkbox>
  </div>

  <div v-if="error" class="error-text" data-testid="e2c-error">{{ error }}</div>
  <div v-if="running || outputs.length" class="progress-box">
    <Progress :percent="percent" :status="progressStatus" size="small" />
    <span class="hint" data-testid="e2c-progress">
      {{ running ? `处理中 ${done}/${totalSheets} 张表，已写 ${rows} 行` : `完成 ${done}/${totalSheets} 张表` }}
    </span>
  </div>

  <div v-if="!files.length" class="empty" data-testid="e2c-files">还没选文件</div>
  <div v-else class="files" data-testid="e2c-files">
    <section v-for="file in files" :key="file.path" class="file">
      <header class="file-head">
        <strong>{{ file.path.split(/[\\/]/).pop() }}</strong>
        <span class="hint">{{ (file.size / 1024).toFixed(0) }} KiB · {{ file.sheets.length }} 张表</span>
        <span class="path">{{ file.path }}</span>
      </header>
      <div class="sheets">
        <Checkbox
          v-for="sheet in file.sheets" :key="sheet.name" size="small"
          :model-value="picked.has(key(file.path, sheet.name))"
          :disabled="running"
          :data-testid="`e2c-sheet-${sheet.name}`"
          @change="toggle(file.path, sheet.name, $event)"
        >
          {{ sheet.name }}
          <span class="hint">
            {{ sheet.rows }} 行 × {{ sheet.cols }} 列
            <template v-if="!sheet.visible"> · 隐藏表</template>
            <template v-if="sheet.merges"> · 合并 {{ sheet.merges }} 处（只留左上角）</template>
            <template v-if="sheet.hiddenRows || sheet.hiddenCols">
              · 隐藏 {{ sheet.hiddenRows }} 行 / {{ sheet.hiddenCols }} 列（照样导出）
            </template>
          </span>
        </Checkbox>
      </div>
    </section>
  </div>

  <div v-if="outputs.length" class="outputs" data-testid="e2c-outputs">
    <div class="outputs-head">
      <strong>已写出 {{ outputs.length }} 个文件</strong>
      <Button type="text" size="small" data-testid="e2c-open" @click="openDir">打开目录</Button>
    </div>
    <div v-for="item in outputs" :key="item.path" class="output-row">
      <span class="name">{{ item.path.split(/[\\/]/).pop() }}</span>
      <span class="hint">{{ item.rows }} 行<template v-if="item.guarded"> · 防注入 {{ item.guarded }} 处</template></span>
      <span class="path">{{ item.path }}</span>
    </div>
  </div>

  <div v-if="!hasApi" class="error-text">接口尚未就绪，请稍候重试。</div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { Message } from '@arco-design/web-vue'

const hasApi = ref(false)
const files = ref([])
const outputDir = ref('')
const bom = ref(true)
const escapeFormula = ref(true)
const planId = ref('')
const picked = reactive(new Set())
const running = ref(false)
const done = ref(0)
const totalSheets = ref(0)
const rows = ref(0)
const outputs = ref([])
const error = ref('')
let jobId = ''
let pollTimer = null

const key = (path, sheet) => `${path}\u0000${sheet}`
const pickedCount = computed(() => picked.size)
const percent = computed(() => totalSheets.value ? Math.round((done.value / totalSheets.value) * 100) : 0)
const progressStatus = computed(() => (!running.value && done.value === totalSheets.value && totalSheets.value ? 'success' : 'normal'))

const ready = () => typeof window.pywebview?.api?.excelCsv === 'function'
const waitApi = () => new Promise((resolve) => {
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

onMounted(async () => {
  hasApi.value = await waitApi()
})
onBeforeUnmount(() => { if (pollTimer) clearInterval(pollTimer) })

const showError = (detail, fallback) => {
  if (!detail) return (error.value = fallback)
  const where = [detail.path, detail.sheet, detail.coord].filter(Boolean).join(' / ')
  error.value = where ? `${detail.message}（${where}）` : detail.message
}

const pickFiles = async () => {
  const res = await window.pywebview.api.openFiles()
  const paths = Array.isArray(res) ? res : (res ? [res] : [])
  if (!paths.length) return
  await preview(paths)
}

const preview = async (paths) => {
  error.value = ''
  outputs.value = []
  const res = await window.pywebview.api.excelCsv('preview', { paths })
  if (!res.ok) {
    files.value = []
    picked.clear()
    return showError(res.error, '预检失败')
  }
  files.value = res.files
  planId.value = res.planId
  picked.clear()
  for (const item of res.defaults || []) picked.add(key(item.path, item.sheet))
  totalSheets.value = res.defaults?.length || 0
  done.value = 0
  rows.value = 0
}

const toggle = (path, sheet, checked) => {
  const id = key(path, sheet)
  if (checked) picked.add(id)
  else picked.delete(id)
  totalSheets.value = picked.size
}

const pickDir = async () => {
  const res = await window.pywebview.api.openFolder()
  const path = Array.isArray(res) ? res[0] : res
  if (path) outputDir.value = path
}

const clearAll = () => {
  if (running.value) return
  files.value = []
  picked.clear()
  planId.value = ''
  outputs.value = []
  error.value = ''
  done.value = 0
  totalSheets.value = 0
  rows.value = 0
}

const run = async () => {
  error.value = ''
  if (!outputDir.value) {
    Message.warning('先选输出目录')
    return
  }
  const picks = [...picked].map((id) => {
    const [path, sheet] = id.split('\u0000')
    return { path, sheet }
  })
  if (!picks.length) {
    Message.warning('一个工作表都没选')
    return
  }

  const res = await window.pywebview.api.excelCsv('start', {
    planId: planId.value,
    outputDir: outputDir.value,
    picks,
    bom: bom.value,
    escapeFormula: escapeFormula.value,
  })
  if (!res.ok) return showError(res.error, '启动失败')

  jobId = res.jobId
  running.value = true
  outputs.value = []
  done.value = 0
  rows.value = 0
  totalSheets.value = res.totalSheets

  pollTimer = setInterval(async () => {
    let snap
    try {
      snap = await window.pywebview.api.excelCsv('status', { jobId })
    } catch (err) {
      stopPoll()
      error.value = `查询进度失败：${err}`
      return
    }
    if (!snap.ok) {
      stopPoll()
      return showError(snap.error, '查询进度失败')
    }
    done.value = snap.processedSheets
    rows.value = snap.processedRows
    outputs.value = snap.outputs || []
    if (snap.state === 'running') return

    stopPoll()
    if (snap.state === 'failed') showError(snap.error, '转换失败')
    else if (snap.state === 'canceled') Message.info('已取消；已经写出的文件保留')
    else Message.success(`完成 ${outputs.value.length} 个 CSV`)
  }, 200)
}

const stopPoll = () => {
  running.value = false
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
}

const cancel = async () => {
  if (!jobId) return
  await window.pywebview.api.excelCsv('cancel', { jobId })
}

const openDir = async () => {
  if (outputDir.value) await window.pywebview.api.openPath(outputDir.value)
}
</script>

<style scoped>
.bar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 10px 0 6px; }
.dir { width: 320px; }
.opts { display: flex; flex-wrap: wrap; gap: 16px; margin-bottom: 8px; }
.files { display: flex; flex-direction: column; gap: 10px; }
.file { padding: 8px 10px; background: var(--color-fill-1); border-radius: 6px; }
.file-head { display: flex; flex-wrap: wrap; gap: 8px; align-items: baseline; }
.path { color: var(--color-text-3); font-size: 12px; word-break: break-all; }
.sheets { display: flex; flex-direction: column; gap: 2px; margin-top: 6px; }
.hint { color: var(--color-text-3); font-size: 12px; }
.empty { padding: 24px 0; color: var(--color-text-3); font-size: 13px; text-align: center; }
.progress-box { display: flex; gap: 12px; align-items: center; margin: 8px 0; }
.outputs { margin-top: 12px; }
.outputs-head { display: flex; gap: 12px; align-items: baseline; margin-bottom: 4px; }
.output-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: baseline; padding: 2px 0; font-size: 13px; }
.output-row .name { font-weight: 600; }
.error-text { margin: 6px 0; color: rgb(var(--danger-6)); font-size: 12px; }
</style>
