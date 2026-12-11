<template>
  <Alert type="info" closable>
    只做「多份同模板 XLSX 纵向接到一张明细表」。表头必须逐项一致（不 trim、不补列）；
    公式格、错误格、合并单元格、隐藏行列一律整批拒绝；输出另存新文件，不覆盖原件。
    上限：50 个文件 / 50MiB / 2 万行 / 100 列。
  </Alert>

  <div class="toolbar">
    <Space>
      <Button @click="pickFiles">选择 XLSX 文件</Button>
      <Button :disabled="!files.length" :loading="previewing" @click="doPreview">预检</Button>
      <Button type="primary" :disabled="!planId || running" @click="chooseOutputAndStart">选择输出位置并开始</Button>
      <Button v-if="running" status="danger" @click="cancel">取消</Button>
    </Space>

    <span v-if="files.length" class="summary">
      {{ files.length }} 个文件 · 合计 {{ totalRows }} 行数据
    </span>
  </div>

  <div v-if="problems.length" class="problems">
    <div class="problems-head">预检未通过（{{ problems.length }} 项）</div>
    <div v-for="(item, index) of problems" :key="index" class="problem-row">
      <Tag size="small" :color="problemColor(item.kind)">{{ item.kind }}</Tag>
      <span v-if="item.coord" class="coord">{{ item.coord }}</span>
      <span class="msg">{{ item.message }}</span>
      <span v-if="item.path" class="path">{{ item.path }}</span>
    </div>
  </div>

  <div v-if="files.length" class="file-list">
    <div class="file-head">
      <span class="col-name">文件</span>
      <span class="col-sheet">工作表</span>
      <span class="col-num">列</span>
      <span class="col-num">行</span>
      <span class="col-state">状态</span>
    </div>
    <div v-for="(item, index) of files" :key="item.path" class="file-row">
      <span class="col-name" :title="item.path">{{ basename(item.path) }}</span>
      <span class="col-sheet">
        <Select v-model="item.sheet" size="small" style="width: 160px;"
          @change="() => changeSheet(index)">
          <Option v-for="sheet of item.sheets" :key="sheet.name" :value="sheet.name"
            :disabled="sheet.state !== 'visible'">
            {{ sheet.name }}{{ sheet.state === 'visible' ? '' : '（隐藏）' }}
          </Option>
        </Select>
      </span>
      <span class="col-num">{{ item.columns ?? '—' }}</span>
      <span class="col-num">{{ item.rows ?? '—' }}</span>
      <span class="col-state">
        <Tag v-if="item.problems && item.problems.length" size="small" color="red">有问题</Tag>
        <Tag v-else-if="item.columns !== undefined" size="small" color="green">可汇总</Tag>
      </span>
    </div>
  </div>

  <div v-if="result" class="result">
    <Space>
      <Tag :color="result.state === 'done' ? 'green' : result.state === 'failed' ? 'red' : 'orange'">
        {{ result.state === 'done' ? '完成' : result.state === 'failed' ? '失败' : result.state === 'canceled' ? '已取消' : '进行中' }}
      </Tag>
      <span>进度 {{ result.processedRows }} / {{ result.totalRows }}</span>
      <span v-if="result.output" class="path">输出：{{ result.output }}</span>
    </Space>
    <div v-if="result.error" class="error-text">{{ result.error }}</div>
  </div>

  <div v-if="!hasApi" class="error-text">接口尚未就绪，请稍候重试。</div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Message } from '@arco-design/web-vue'

const hasApi = ref(false)
const files = ref([])
const problems = ref([])
const planId = ref('')
const previewing = ref(false)
const running = ref(false)
const result = ref(null)
let pollTimer = null

const totalRows = computed(() => files.value.reduce((sum, item) => sum + (item.rows || 0), 0))

const problemColor = (kind) => ({
  format: 'red', header: 'red', formula: 'orangered', merged: 'orangered',
  hidden: 'orange', limit: 'orange', source: 'orange', target: 'red', write: 'red',
}[kind] || 'gray')

const basename = (path) => (path || '').split(/[\\/]/).pop()

const ready = () => typeof window.pywebview?.api?.excelMerge === 'function'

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

const pickFiles = async () => {
  const paths = await window.pywebview.api.openFiles()
  if (!paths || !paths.length) return

  clearPoll()
  planId.value = ''
  problems.value = []
  result.value = null
  files.value = paths.map((path) => ({ path, sheet: '', sheets: [] }))

  await doPreview()
}

const doPreview = async () => {
  previewing.value = true
  planId.value = ''
  problems.value = []
  result.value = null
  try {
    const sheets = {}
    for (const item of files.value) {
      if (item.sheet) sheets[item.path] = item.sheet
    }

    const res = await window.pywebview.api.excelMerge('preview', {
      files: files.value.map((item) => item.path),
      sheets,
    })

    problems.value = res.problems || []

    // 预检返回的文件信息覆盖上来（含可选 sheet 列表与列/行数）
    const byPath = {}
    for (const info of res.files || []) byPath[info.path] = info
    files.value = files.value.map((item) => {
      const info = byPath[item.path]
      if (!info) return item
      return {
        ...item,
        sheet: info.sheet || item.sheet,
        sheets: info.sheets || [],
        columns: info.columns,
        rows: info.rows,
        problems: info.problems || [],
      }
    })

    if (res.ok) {
      planId.value = res.planId
      Message.success(`预检通过：${res.totalRows} 行待汇总`)
    } else {
      Message.warning('预检未通过，按下面的问题逐项处理')
    }
  } finally {
    previewing.value = false
  }
}

const changeSheet = async (index) => {
  planId.value = ''
  await doPreview()
}

const chooseOutputAndStart = async () => {
  const defaultName = `汇总-${new Date().toISOString().slice(0, 10)}.xlsx`
  const output = await window.pywebview.api.saveFile(defaultName, ['Excel (*.xlsx)'])
  if (!output) return

  const res = await window.pywebview.api.excelMerge('start', { planId: planId.value, output })
  if (!res.ok) {
    Message.error(res.error?.message || '启动失败')
    return
  }

  running.value = true
  result.value = { state: 'running', processedRows: 0, totalRows: res.totalRows, output: '', error: '' }

  pollTimer = setInterval(async () => {
    let st
    try {
      st = await window.pywebview.api.excelMerge('status', { jobId: res.jobId })
    } catch (err) {
      clearPoll()
      running.value = false
      Message.error(`查询进度失败：${err}`)
      return
    }
    if (!st.ok) {
      clearPoll()
      running.value = false
      return
    }
    result.value = st
    if (st.state !== 'running') {
      clearPoll()
      running.value = false
      planId.value = ''
      if (st.state === 'done') Message.success(`汇总完成：${st.output}`)
      else if (st.state === 'canceled') Message.info('已取消，未发布半成品')
      else Message.error(st.error || '汇总失败')
    }
  }, 500)
}

const cancel = async () => {
  const jobId = result.value?.id
  if (!jobId) return
  await window.pywebview.api.excelMerge('cancel', { jobId })
}
</script>

<style scoped>
.toolbar {
  margin: 10px 0;
  display: flex;
  align-items: center;
  gap: 12px;
}

.summary {
  color: var(--color-text-2);
  font-size: 12px;
}

.problems {
  border: 1px solid rgb(var(--danger-6));
  border-radius: 4px;
  padding: 8px 12px;
  margin-bottom: 10px;
  max-height: 220px;
  overflow: auto;
}

.problems-head {
  color: rgb(var(--danger-6));
  font-size: 13px;
  margin-bottom: 6px;
}

.problem-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
  font-size: 12px;
  padding: 2px 0;
}

.coord {
  color: rgb(var(--warning-6));
  font-family: monospace;
}

.msg {
  flex: 1;
}

.path {
  color: var(--color-text-3);
  font-size: 12px;
  word-break: break-all;
}

.file-list {
  border: 1px solid var(--color-border-2);
  border-radius: 4px;
}

.file-head,
.file-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  font-size: 12px;
}

.file-head {
  background: var(--color-fill-1);
  color: var(--color-text-2);
}

.file-row {
  border-top: 1px solid var(--color-border-2);
}

.col-name {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.col-sheet {
  width: 170px;
}

.col-num {
  width: 60px;
  text-align: right;
}

.col-state {
  width: 80px;
  text-align: right;
}

.result {
  margin-top: 10px;
  padding: 8px 12px;
  border: 1px solid var(--color-border-2);
  border-radius: 4px;
}

.error-text {
  color: rgb(var(--danger-6));
  font-size: 12px;
  margin-top: 6px;
  word-break: break-all;
}
</style>
