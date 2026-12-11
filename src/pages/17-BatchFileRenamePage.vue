<template>
  <Alert type="info" closable>
    只改同一目录下的<strong>基本名</strong>，扩展名保留；不移动、不改内容、不跟随符号链接。
    执行前先出计划，执行分两拍（原名→临时名→目标名），因此 a↔b 互换、a→b→c 链都能一次成功；
    每一步写批次日志，失败自动退回原名，支持撤销与中断恢复。
  </Alert>

  <div v-if="recovery.length" class="recovery">
    <span>有 {{ recovery.length }} 个批次执行中断，存在临时名文件。</span>
    <Button size="mini" type="outline" @click="recoverAll">对账恢复</Button>
  </div>

  <div class="toolbar">
    <Space wrap>
      <Button :disabled="!hasApi || restoring || applying || running" @click="addFiles">添加文件</Button>
      <Button :disabled="!hasApi || restoring || applying || running" @click="addFolders">添加文件夹</Button>
      <Tooltip content="勾选后把子目录里的文件一起展开；不勾只取当前一层">
        <Checkbox v-model="recursive">遍历子目录</Checkbox>
      </Tooltip>
      <Button :disabled="(!files.length && !folderPaths.length) || restoring || applying || running" @click="clearFiles">清空</Button>
      <span v-if="files.length" class="count">{{ files.length }} 个文件，已选 {{ selectedFiles.length }} 个</span>
      <span v-if="matchingPaths.size" class="hint">{{ matchingPaths.size }} 个已符合规则</span>
    </Space>
  </div>
  <div class="drop-hint">
    可同时拖入来自多个目录的文件；文件夹（含树形目录）请用「添加文件夹」，可连续点多次追加。
    <span v-if="dropHint" class="drop-warn">{{ dropHint }}</span>
    <span v-if="folderPaths.length" :title="folderPaths.join('\n')"> 已记住 {{ folderPaths.length }} 个文件夹，重启自动恢复；清空可忘记。</span>
    <span v-if="restoring"> 正在恢复文件夹…</span>
  </div>

  <div class="rules">
    <div class="rule-row template-row">
      <span class="label">命名模板</span>
      <RadioGroup :model-value="templateMode" size="small" aria-label="模板模式" @change="setTemplateMode">
        <Radio value="tags">Tag 拖拽</Radio>
        <Radio value="input">输入框</Radio>
      </RadioGroup>
    </div>
    <div class="template-editor">
      <div v-if="templateMode === 'tags'" class="template-tags" role="group" aria-label="模板片段">
        <Tag
          v-for="(token, index) of tagOrder"
          :key="token"
          color="arcoblue"
          checkable
          :checked="activeTokens.has(token)"
          :data-token="token"
          draggable="false"
          tabindex="0"
          role="button"
          :aria-pressed="activeTokens.has(token)"
          :aria-label="renderTagToken(token)"
          title="点击切换是否参与命名；拖拽排序，或 Alt + 左右方向键调整"
          class="template-token"
          :class="{ dragging: draggedToken?.index === index, 'drag-before': dropTokenIndex === index && index < draggedToken?.index, 'drag-after': dropTokenIndex === index && index > draggedToken?.index }"
          @pointerdown="startTokenPointer($event, index)"
          @pointermove="moveTokenPointer"
          @pointerup="endTokenPointer"
          @pointercancel="cancelTokenPointer"
          @lostpointercapture="cancelTokenPointer"
          @click.capture="guardTokenClick"
          @check="checked => toggleTemplateToken(token, checked)"
          @keydown.enter.prevent="toggleTemplateToken(token, !activeTokens.has(token))"
          @keydown.space.prevent="toggleTemplateToken(token, !activeTokens.has(token))"
          @dragstart.prevent
          @keydown.alt.left.prevent="moveTemplateToken(index, index - 1)"
          @keydown.alt.right.prevent="moveTemplateToken(index, index + 1)"
        >
          <span>{{ renderTagToken(token) }}</span>
          <span v-if="token === 'seq' || token === 'date'" class="token-options" @pointerdown.stop @click.stop @keydown.stop>
            <Dropdown trigger="click" position="bl" @select="value => setTagFormat(token, value)">
              <button type="button" class="token-format-button" :aria-label="token === 'seq' ? '序号位数' : '日期格式'" :title="token === 'seq' ? '选择序号补零位数' : '选择日期格式（文件修改时间）'">
                <IconDown />
              </button>
              <template #content>
                <Doption
                  v-for="option of token === 'seq' ? sequenceOptions : dateOptions"
                  :key="option.value"
                  :value="option.value"
                  :class="{ 'token-format-selected': option.value === (token === 'seq' ? sequenceFormat : dateFormat) }"
                >{{ option.label }}</Doption>
              </template>
            </Dropdown>
          </span>
        </Tag>
      </div>
      <Input v-else v-model="rules.template" class="template-input" placeholder="{name}_{seq:3}" allow-clear />
      <Teleport to="body">
        <div v-if="draggedToken" class="token-drag-preview" :style="{ left: `${draggedToken.x}px`, top: `${draggedToken.y}px` }" aria-hidden="true">
          {{ renderTagToken(tagOrder[draggedToken.index]) }}
        </div>
      </Teleport>
      <Divider direction="vertical" class="template-divider" />
      <div class="connector-controls">
        <span class="label">连接符</span>
        <RadioGroup :model-value="connectorChoice" type="button" size="small" aria-label="模板连接符" @change="setConnector">
          <Radio v-for="option of connectorOptions" :key="option.key" :value="option.key" :title="option.title">{{ option.label }}</Radio>
        </RadioGroup>
        <span v-if="!connectorChoice" class="hint">自定义连接符</span>
      </div>
    </div>
    <div v-if="templateMode === 'tags'" class="hint template-summary">当前模板：{{ rules.template || '请至少高亮一个 Tag' }}</div>
    <div v-else class="hint template-summary">可用：{name} {seq} {seq:3} {date} {date:YYYYMMDD} {parent}</div>

    <Collapse class="advanced-options" :default-active-key="[]" :bordered="false">
      <CollapseItem key="advanced">
        <template #header>
          <span class="advanced-title">高级选项 <Badge :count="advancedCount" /></span>
        </template>
    <div class="rule-row">
      <span class="label">保留</span>
      <Input v-model="include" placeholder="*.jpg，空=全部" style="width: 130px;" allow-clear />
      <span class="label">排除</span>
      <Input v-model="exclude" placeholder="*.tmp" style="width: 110px;" allow-clear />
    </div>
    <div class="rule-row">
      <span class="label">序号</span>
      <span class="hint">从</span>
      <InputNumber v-model="rules.seqStart" :min="0" :max="99999" style="width: 80px;" />
      <span class="hint">步长</span>
      <InputNumber v-model="rules.seqStep" :min="1" :max="999" style="width: 70px;" />

      <span class="label" style="margin-left: 12px;">大小写</span>
      <Select v-model="rules.case" style="width: 96px;">
        <Option value="none">不改</Option>
        <Option value="lower">全小写</Option>
        <Option value="upper">全大写</Option>
      </Select>

      <Checkbox v-model="rules.trim" style="margin-left: 12px;">去首尾空白</Checkbox>
    </div>

    <div class="rule-row">
      <span class="label">替换</span>
      <div class="replacement-list">
        <div v-for="(item, index) of rules.replacements" :key="index" class="replacement-row">
          <Input v-model="item.from" placeholder="查找" style="width: 130px;" allow-clear />
          <span class="hint">→</span>
          <Input v-model="item.to" placeholder="替换为（可空）" style="width: 150px;" allow-clear />
          <Button size="mini" @click="rules.replacements.splice(index, 1)">删除</Button>
        </div>
      </div>
      <Button size="mini" @click="rules.replacements.push({ from: '', to: '' })">添加替换</Button>
    </div>
      </CollapseItem>
    </Collapse>
  </div>

  <div class="toolbar" style="margin-top: 8px;">
    <Space>
      <Button type="primary" :disabled="!planId || previewing || applying || running" :loading="applying" @click="apply">执行改名</Button>
      <Button v-if="running" status="danger" @click="cancel">取消</Button>
      <Button :disabled="!lastBatch || running" @click="undoLast">撤销本批</Button>
      <Button :disabled="!hasApi || !selectedFolder" :title="selectedFolder ? `仅打开首个待处理（已勾选）文件所在目录：${selectedFolder}` : '请先勾选文件'" @click="openSelectedFolder">打开文件夹</Button>
    </Space>
    <span v-if="previewing" class="hint" role="status">正在更新预览…</span>
    <span v-if="result" class="count">
      {{ result.summary }}
    </span>
  </div>

  <div v-if="errors.length" class="errors">
    <div v-for="(item, index) of errors" :key="index" class="error-row">
      <Tag size="small" color="red">{{ item.kind }}</Tag>
      <span>{{ item.message }}</span>
      <span v-if="item.path" class="path">{{ item.path }}</span>
    </div>
  </div>

  <div v-if="files.length" class="file-list">
    <div class="selection-hint hint">已符合连接符、序号及日期格式的文件默认不勾选，名称部分宽松匹配；手动勾选可覆盖。</div>
    <div class="file-head">
      <Checkbox class="col-check" :model-value="allSelected" :indeterminate="partlySelected" :disabled="applying || running" @change="selectAll">
        <span class="sr-only">全选文件</span>
      </Checkbox>
      <span class="col-idx">#</span>
      <span class="col-name">原名</span>
      <span class="col-arrow"></span>
      <span class="col-name">新名</span>
      <span class="col-size">大小</span>
      <span class="col-time">修改时间</span>
    </div>
    <div v-for="(item, index) of files" :key="item.path" class="file-row">
      <Checkbox class="col-check" :model-value="selectedPaths.has(item.path)" :disabled="applying || running" @change="checked => selectFile(item.path, checked)">
        <span class="sr-only">选择 {{ item.name }}</span>
      </Checkbox>
      <span class="col-idx">{{ index + 1 }}</span>
      <span class="col-name" :title="item.path">{{ item.name }}</span>
      <span class="col-arrow">→</span>
      <span class="col-name" :title="targetOf(item.path)" :class="{ changed: targetOf(item.path) && targetOf(item.path) !== item.name }">
        {{ targetOf(item.path) || '—' }}
      </span>
      <span class="col-size">{{ formatSize(item.size) }}</span>
      <span class="col-time">{{ item.mtimeText }}</span>
    </div>
  </div>

  <Progress v-if="running || result" :percent="progressPercent" :show-text="false" style="margin-top: 8px;" />
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { Message, Modal } from '@arco-design/web-vue'
import { IconDown } from '@arco-design/web-vue/es/icon'

const hasApi = ref(false)
const files = ref([])
const folderPaths = ref([])
const restoring = ref(true)
const matchingPaths = ref(new Set())
const manualSelection = new Map()
let autoSelecting = false
let disposed = false
let storageTimer = null
let storageQueue = Promise.resolve()
const selectedPaths = ref(new Set())
const selectedFiles = computed(() => files.value.filter((item) => selectedPaths.value.has(item.path)))
const allSelected = computed(() => files.value.length > 0 && selectedFiles.value.length === files.value.length)
const partlySelected = computed(() => selectedFiles.value.length > 0 && !allSelected.value)
const selectedFolder = computed(() => {
  const path = selectedFiles.value[0]?.path || ''
  return path.slice(0, Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
})
const include = ref('')
const exclude = ref('')
const recursive = ref(false)
const previewing = ref(false)
const applying = ref(false)
const running = ref(false)
const planId = ref('')
const targetMap = ref({})
const planEntries = ref([])
const currentJobId = ref('')
const errors = ref([])
const result = ref(null)
const job = ref(null)
const lastBatch = ref('')
const recovery = ref([])
const dropHint = ref('')
let pollTimer = null
let previewTimer = null
let previewVersion = 0

const rules = reactive({
  template: '{seq:3}-{name}-{date:YYYYMMDD}',
  seqStart: 1,
  seqStep: 1,
  trim: false,
  case: 'none',
  replacements: [{ from: '', to: '' }],
})

const advancedCount = computed(() => Number(Boolean(include.value.trim())) + Number(Boolean(exclude.value.trim()))
  + Number(rules.seqStart !== 1) + Number(rules.seqStep !== 1) + Number(rules.case !== 'none')
  + Number(rules.trim) + rules.replacements.filter((item) => item.from || item.to).length)

const availableTokens = ['parent', 'seq', 'name', 'date']
const templateMode = ref('tags')
const tagOrder = ref([...availableTokens])
const activeTokens = ref(new Set(['name', 'seq', 'date']))
const sequenceFormat = ref('seq:3')
const dateFormat = ref('date:YYYYMMDD')
const sequenceOptions = [
  { value: 'seq', label: '不补零（1）' },
  ...[2, 3, 4, 5, 6].map((width) => ({ value: `seq:${width}`, label: `${width} 位（${'1'.padStart(width, '0')}）` })),
]
const dateOptions = [
  { value: 'date', label: '默认（YYYYMMDD）' },
  ...['YYYYMMDD', 'YYYY-MM-DD', 'YYYY_MM_DD', 'YYYYMMDD_HHmmss', 'YYYY-MM-DD_HH-mm-ss'].map((format) => ({ value: `date:${format}`, label: format })),
]
const renderTagToken = (token) => `{${token === 'seq' ? sequenceFormat.value : token === 'date' ? dateFormat.value : token}}`
const tagConnector = ref('dash')
let savedInputTemplate = null
const connectorOptions = [
  { key: 'dash', value: '-', label: '-', title: '短横线' },
  { key: 'underscore', value: '_', label: '_', title: '下划线' },
  { key: 'none', value: '', label: 'null', title: '无连接符' },
  { key: 'space', value: ' ', label: 'blank', title: '一个空格' },
]
const preferredConnector = ref('dash')
const draggedToken = ref(null)
const dropTokenIndex = ref(null)
let tokenPointer = null
let suppressTokenClick = false

const templateParts = computed(() => {
  const text = rules.template
  // 与 Python 的占位符边界一致；未知占位符仍交给预览报错。
  const matches = [...text.matchAll(/\{([^{}]*)\}/g)]
  return {
    tokens: matches.map((match) => match[0]),
    prefix: matches.length ? text.slice(0, matches[0].index) : text,
    suffix: matches.length ? text.slice(matches.at(-1).index + matches.at(-1)[0].length) : '',
    gaps: matches.slice(1).map((match, index) => text.slice(matches[index].index + matches[index][0].length, match.index)),
  }
})

const connectorChoice = computed(() => {
  if (templateMode.value === 'tags') return tagConnector.value
  const gaps = templateParts.value.gaps
  if (!gaps.length) return preferredConnector.value
  return connectorOptions.find((option) => gaps.every((gap) => gap === option.value))?.key || ''
})

watch(connectorChoice, (key) => {
  if (key) preferredConnector.value = key
}, { flush: 'sync' })

const writeTemplateTokens = (tokens, gaps) => {
  const { prefix, suffix } = templateParts.value
  rules.template = prefix + tokens.map((token, index) => (index ? gaps[index - 1] : '') + token).join('') + suffix
}

const setConnector = (key) => {
  const option = connectorOptions.find((item) => item.key === key)
  if (!option) return
  preferredConnector.value = key
  if (templateMode.value === 'tags') {
    tagConnector.value = key
    syncTagTemplate()
    return
  }
  const { tokens } = templateParts.value
  writeTemplateTokens(tokens, Array(Math.max(0, tokens.length - 1)).fill(option.value))
}

const syncTagTemplate = () => {
  const separator = connectorOptions.find((option) => option.key === tagConnector.value).value
  rules.template = tagOrder.value.filter((token) => activeTokens.value.has(token)).map(renderTagToken).join(separator)
}

const setTagFormat = (token, value) => {
  const options = token === 'seq' ? sequenceOptions : dateOptions
  if (!options.some((option) => option.value === value)) return
  if (token === 'seq') sequenceFormat.value = value
  else dateFormat.value = value
  syncTagTemplate()
}

const setTemplateMode = (mode) => {
  if (mode === templateMode.value) return
  if (mode === 'tags') {
    savedInputTemplate = rules.template
    templateMode.value = mode
    syncTagTemplate()
  } else {
    const input = savedInputTemplate ?? rules.template
    templateMode.value = mode
    rules.template = input
  }
  cancelTokenPointer()
}

const toggleTemplateToken = (token, checked) => {
  const active = new Set(activeTokens.value)
  if (checked) active.add(token)
  else active.delete(token)
  activeTokens.value = active
  syncTagTemplate()
}

const moveTemplateToken = (from, to) => {
  const tokens = tagOrder.value
  if (from === to || from < 0 || to < 0 || from >= tokens.length || to >= tokens.length) return
  const ordered = [...tokens]
  ordered.splice(to, 0, ordered.splice(from, 1)[0])
  tagOrder.value = ordered
  syncTagTemplate()
}

const startTokenPointer = (event, index) => {
  if (event.button !== 0 || !event.isPrimary) return
  suppressTokenClick = false
  const rect = event.currentTarget.getBoundingClientRect()
  tokenPointer = { id: event.pointerId, index, x: event.clientX, y: event.clientY, offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.top, element: event.currentTarget }
  event.currentTarget.setPointerCapture(event.pointerId)
}

const guardTokenClick = (event) => {
  if (event.target.closest('.token-options')) return
  if (!suppressTokenClick && !draggedToken.value) return
  event.preventDefault()
  event.stopImmediatePropagation()
}

const moveTokenPointer = (event) => {
  if (!tokenPointer || event.pointerId !== tokenPointer.id) return
  const { x, y, index } = tokenPointer
  if (!draggedToken.value && Math.hypot(event.clientX - x, event.clientY - y) < 6) return
  // 使用指针排序，避免 HTML5 drag 进入 pywebview 的原生文件拖放桥接。
  suppressTokenClick = true
  draggedToken.value = { index, x: event.clientX - tokenPointer.offsetX, y: event.clientY - tokenPointer.offsetY }
  const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('.template-token')
  const targetIndex = target ? tagOrder.value.indexOf(target.dataset.token) : -1
  dropTokenIndex.value = targetIndex >= 0 ? targetIndex : null
}

const cancelTokenPointer = () => {
  const pointer = tokenPointer
  tokenPointer = null
  draggedToken.value = null
  dropTokenIndex.value = null
  if (pointer?.element.hasPointerCapture(pointer.id)) pointer.element.releasePointerCapture(pointer.id)
}

const endTokenPointer = (event) => {
  if (!tokenPointer || event.pointerId !== tokenPointer.id) return
  if (draggedToken.value && dropTokenIndex.value !== null) moveTemplateToken(tokenPointer.index, dropTokenIndex.value)
  cancelTokenPointer()
}

const ready = () => typeof window.pywebview?.api?.renamePlan === 'function'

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

const progressPercent = computed(() => {
  const total = job.value?.total || 0
  if (!total) return result.value?.state === 'done' ? 100 : 0
  return Math.round(((job.value?.processed || 0) / total) * 100)
})

const formatSize = (size) => {
  if (!size && size !== 0) return '—'
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / 1024 / 1024).toFixed(1)} MB`
}

const targetOf = (path) => targetMap.value[path]

const selectAll = (checked) => {
  for (const item of files.value) manualSelection.set(item.path, checked)
  selectedPaths.value = new Set(checked ? files.value.map((item) => item.path) : [])
}

const selectFile = (path, checked) => {
  manualSelection.set(path, checked)
  const selected = new Set(selectedPaths.value)
  if (checked) selected.add(path)
  else selected.delete(path)
  selectedPaths.value = selected
}

const openSelectedFolder = async () => {
  if (!hasApi.value || !selectedFolder.value) return
  try {
    const res = await window.pywebview.api.openPath(selectedFolder.value)
    if (!res?.ok) Message.error(res?.error || '打开文件夹失败')
  } catch (err) {
    Message.error(`打开文件夹失败：${err}`)
  }
}

const clearPoll = () => {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
}

const refreshBatches = async () => {
  const res = await window.pywebview.api.renameBatches({})
  recovery.value = (res.batches || []).filter((item) => item.needsRecovery)
}

onMounted(async () => {
  hasApi.value = await waitApi()
  if (!hasApi.value || disposed) { restoring.value = false; return }

  window.__pyflowNativeDrop = async (items) => {
    if (restoring.value || applying.value || running.value) return
    const paths = [...new Set((Array.isArray(items) ? items : [])
      .map((item) => item?.path).filter((path) => typeof path === 'string' && path.trim()))]
    if (!paths.length) {
      dropHint.value = '拖进来的文件夹拿不到路径，请用「添加文件夹」'
      return
    }
    dropHint.value = ''
    try {
      await addPaths(paths)
    } catch (error) {
      Message.error(`添加拖入文件失败：${error}`)
    }
  }

  try {
    const saved = await window.pywebview.api.renameSelection()
    if (disposed) return
    if (!saved.ok) throw new Error(saved.error)
    folderPaths.value = saved.folders || []
    recursive.value = Boolean(saved.recursive)
    include.value = saved.include || ''
    exclude.value = saved.exclude || ''
    if (folderPaths.value.length) await addPaths([], folderPaths.value)
  } catch (error) {
    Message.error(`恢复文件夹失败：${error}`)
  } finally {
    restoring.value = false
  }
  await refreshBatches()
})

onBeforeUnmount(() => {
  disposed = true
  if (storageTimer) { clearTimeout(storageTimer); persistFolders() }
  cancelTokenPointer()
  clearPoll()
  clearTimeout(previewTimer)
  previewVersion++
  delete window.__pyflowNativeDrop
})

const addPaths = async (paths, folders = []) => {
  if (!hasApi.value) return
  const res = await window.pywebview.api.renameExpand({
    files: paths,
    folders,
    recursive: recursive.value,
    include: include.value,
    exclude: exclude.value,
  })
  if (disposed) return
  if (!res?.ok) throw new Error(res?.error?.message || res?.error || '展开文件失败')
  const known = new Set(files.value.map((item) => item.path))
  const merged = files.value.slice()
  const selected = new Set(selectedPaths.value)
  for (const item of res.files || []) {
    if (!known.has(item.path)) {
      known.add(item.path)
      merged.push(item)
      selected.add(item.path)
    }
  }
  selectedPaths.value = selected
  files.value = merged

  const skipped = (res.skipped || []).length
  if (skipped) Message.info(`跳过 ${skipped} 个（被过滤或不是普通文件）`)
  planId.value = ''
  errors.value = []
}

const addFiles = async () => {
  const paths = await window.pywebview.api.openFiles()
  if (!paths || !paths.length) return
  await addPaths(paths)
}

const addFolders = async () => {
  const folders = await window.pywebview.api.openFolders()
  if (!folders || !folders.length) return
  await addPaths([], folders)
  folderPaths.value = [...new Set([...folderPaths.value, ...folders])]
  await persistFolders()
  if (!recursive.value && files.value.length) {
    Message.info('当前只取一层；要连子目录一起，请勾选「遍历子目录」再添加')
  }
}

const clearFiles = () => {
  clearTimeout(storageTimer)
  storageTimer = null
  folderPaths.value = []
  persistFolders()
  manualSelection.clear()
  matchingPaths.value = new Set()
  selectedPaths.value = new Set()
  files.value = []
  targetMap.value = {}
  errors.value = []
  planId.value = ''
  result.value = null
  lastBatch.value = ''
}

const persistFolders = () => {
  const state = { folders: [...folderPaths.value], recursive: recursive.value, include: include.value, exclude: exclude.value }
  storageQueue = storageQueue.then(async () => {
    const res = await window.pywebview.api.renameSelection(state)
    if (!res.ok) throw new Error(res.error)
  }).catch((error) => Message.error(`记住文件夹失败：${error}`))
  return storageQueue
}

watch([recursive, include, exclude], () => {
  if (restoring.value || !hasApi.value || !folderPaths.value.length) return
  clearTimeout(storageTimer)
  storageTimer = setTimeout(() => { storageTimer = null; persistFolders() }, 300)
})

const schedulePreview = () => {
  if (autoSelecting) return
  clearTimeout(previewTimer)
  const version = ++previewVersion
  planId.value = ''
  targetMap.value = {}
  errors.value = []
  previewing.value = false
  if (!running.value && !applying.value) result.value = null
  if (!hasApi.value || !files.value.length || running.value || applying.value) return

  previewing.value = true
  previewTimer = setTimeout(() => preview(version), 300)
}

watch([() => files.value.map((item) => item.path), selectedPaths, rules, hasApi], schedulePreview, { deep: true, flush: 'sync' })
watch([running, applying], ([isRunning, isApplying]) => {
  if (!isRunning && !isApplying) schedulePreview()
})

const preview = async (version) => {
  if (!rules.template.trim()) {
    errors.value = [{ kind: '模板', message: '命名模板不能为空' }]
    previewing.value = false
    return
  }
  try {
    const previewRules = JSON.parse(JSON.stringify(rules))
    previewRules.replacements = previewRules.replacements.filter((item) => item.from)
    const match = await window.pywebview.api.renameMatch({ paths: files.value.map((item) => item.path), ...previewRules })
    if (version !== previewVersion) return
    if (!match.ok) throw new Error(match.error || '匹配规则失败')
    matchingPaths.value = new Set(match.matchedPaths)
    autoSelecting = true
    selectedPaths.value = new Set(files.value.filter((item) => manualSelection.get(item.path) ?? !matchingPaths.value.has(item.path)).map((item) => item.path))
    autoSelecting = false
    if (!selectedFiles.value.length) return
    const res = await window.pywebview.api.renamePlan({
      paths: selectedFiles.value.map((item) => item.path),
      template: rules.template,
      seqStart: rules.seqStart,
      seqStep: rules.seqStep,
      trim: rules.trim,
      case: rules.case,
      replacements: rules.replacements.filter((item) => item.from).map((item) => ({ ...item })),
    })

    if (version !== previewVersion) return
    errors.value = res.errors || []
    if (!res.ok) {
      planId.value = ''
      targetMap.value = {}
      result.value = null
      return
    }

    planId.value = res.planId
    planEntries.value = res.entries
    const map = {}
    for (const entry of res.entries) map[entry.src] = entry.targetName
    targetMap.value = map
    result.value = { state: 'preview', summary: `预览 ${res.entries.length} 个，${res.changed} 个会改名` }
  } catch (err) {
    if (version !== previewVersion) return
    errors.value = [{ kind: '预览', message: `更新预览失败：${err}` }]
  } finally {
    if (version === previewVersion) previewing.value = false
  }
}

const apply = async () => {
  if (!planId.value || previewing.value || applying.value || running.value) return
  const entries = planEntries.value
  applying.value = true
  try {
    const res = await window.pywebview.api.renameApply({ planId: planId.value })
    if (!res.ok) {
      Message.error(res.error?.message || '执行失败')
      return
    }
    if (res.empty) {
      Message.info(res.message || '所有文件的新名与原一致，无需执行')
      result.value = { state: 'done', summary: '无需执行：新名与原一致' }
      lastBatch.value = res.batchId || ''
      return
    }
    running.value = true
    currentJobId.value = res.jobId
    job.value = { total: res.total, processed: 0 }
    result.value = { state: 'running', summary: `执行中 0/${res.total}` }
    lastBatch.value = res.batchId

    pollTimer = setInterval(async () => {
      let st
      try {
        st = await window.pywebview.api.renameStatus({ jobId: res.jobId })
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
      job.value = { total: st.total, processed: st.processed }
      result.value = { state: st.state, summary: `进度 ${st.processed}/${st.total}` }

      if (st.state !== 'running') {
        clearPoll()
        running.value = false
        planId.value = ''
        targetMap.value = {}
        await refreshBatches()
        if (st.state === 'done') {
          Message.success(`改名完成，共 ${st.total} 个；可点「撤销本批」还原`)
          syncAppliedNames(entries)
        } else if (st.state === 'canceled') {
          Message.info('已取消，已退回原名')
        } else if (st.state === 'recovery') {
          Message.error(st.errors?.length ? st.errors[0].message : '部分文件停在临时名，请用顶部「对账恢复」')
        } else {
          Message.error(st.errors?.length ? st.errors[0].message : '执行未全部成功，已退回原名')
        }
      }
    }, 400)
  } finally {
    applying.value = false
  }
}

const syncAppliedNames = (entries) => {
  const byPath = new Map(entries.map((entry) => [entry.src, entry]))
  for (const entry of entries) {
    if (entry.changed && manualSelection.has(entry.src)) {
      manualSelection.set(entry.target, manualSelection.get(entry.src))
      manualSelection.delete(entry.src)
    }
  }
  selectedPaths.value = new Set([...selectedPaths.value].map((path) => {
    const entry = byPath.get(path)
    return entry?.changed ? entry.target : path
  }))
  files.value = files.value.map((item) => {
    const entry = byPath.get(item.path)
    if (!entry || !entry.changed) return item
    return { ...item, path: entry.target, name: entry.targetName }
  })
  result.value = { state: 'done', summary: `已完成 ${entries.length} 个` }
}

const cancel = async () => {
  if (!currentJobId.value) return
  const res = await window.pywebview.api.renameCancel({ jobId: currentJobId.value })
  if (!res.ok) Message.error(res.error?.message || '取消失败')
  else Message.info('取消请求已发送，正在退回原名')
}

const undoLast = async () => {
  if (!lastBatch.value) return
  Modal.confirm({
    title: '撤销这一批改名？',
    content: '只处理文件身份仍匹配、且已改到目标名的成员；后来被占用或编辑的会停止并报告。',
    onOk: async () => {
      const res = await window.pywebview.api.renameUndo({ batchId: lastBatch.value })
      if (!res.ok) {
        Message.error(res.errors?.[0]?.message || res.error?.message || '撤销未全部成功')
        return
      }
      Message.success(`已撤销 ${res.rolled} 个`)
      lastBatch.value = ''
      selectedPaths.value = new Set()
      files.value = []
      targetMap.value = {}
      result.value = null
    },
  })
}

const recoverAll = async () => {
  for (const item of recovery.value) {
    await window.pywebview.api.renameRecover({ batchId: item.id })
  }
  Message.success('已对账恢复：临时名文件全部退回原名')
  await refreshBatches()
}
</script>

<style scoped>
.toolbar {
  margin: 10px 0;
  display: flex;
  align-items: center;
  gap: 12px;
}

.drop-hint {
  font-size: 12px;
  color: var(--color-text-3);
  margin: -4px 0 8px;
}

.drop-warn {
  color: rgb(var(--warning-6));
  margin-left: 6px;
}

.rules {
  border: 1px solid var(--color-border-2);
  border-radius: 4px;
  padding: 8px 12px;
}

.rule-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 0;
  flex-wrap: wrap;
}

.template-input {
  flex: 1;
  min-width: 0;
}

.template-editor {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 6px 0;
}

.template-tags {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.template-token {
  position: relative;
  cursor: grab;
  user-select: none;
  touch-action: none;
  transition: opacity 120ms, box-shadow 120ms;
}

.template-token.dragging {
  opacity: 0.3;
  outline: 1px dashed rgb(var(--primary-6));
  cursor: grabbing;
}

.template-token.drag-before::before,
.template-token.drag-after::after {
  content: '';
  position: absolute;
  top: -4px;
  bottom: -4px;
  width: 3px;
  border-radius: 2px;
  background: rgb(var(--primary-6));
  box-shadow: 0 0 6px rgba(var(--primary-6), 0.3);
}

.template-token.drag-before::before { left: -5px; }
.template-token.drag-after::after { right: -5px; }

.token-drag-preview {
  position: fixed;
  z-index: 10000;
  pointer-events: none;
  padding: 5px 10px;
  border: 1px solid rgb(var(--primary-6));
  border-radius: 4px;
  color: rgb(var(--primary-6));
  background: var(--color-bg-popup);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.18);
  transform: translateY(-4px) rotate(-2deg);
  font-size: 14px;
}

.advanced-options { margin-top: 8px; }
.advanced-title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.token-options {
  display: inline-flex;
  margin-left: 4px;
}

.token-format-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 2px;
  border: 0;
  border-radius: 2px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  font-size: 12px;
}

.token-format-button:hover,
.token-format-button:focus-visible {
  background: var(--color-fill-3);
}

.token-format-selected {
  color: rgb(var(--primary-6));
  background: var(--color-primary-light-1);
}

.template-token:focus-visible {
  outline: 2px solid rgb(var(--primary-6));
  outline-offset: 2px;
}

.connector-controls {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  flex-shrink: 0;
}

.template-divider {
  height: auto;
  min-height: 32px;
  align-self: stretch;
  margin: 0;
}

.template-summary {
  overflow-wrap: anywhere;
  margin-bottom: 6px;
}

@media (max-width: 900px) {
  .connector-controls {
    max-width: 220px;
  }
}

.label {
  color: var(--color-text-2);
  font-size: 12px;
}

.hint {
  color: var(--color-text-3);
  font-size: 12px;
}

.count {
  color: var(--color-text-2);
  font-size: 12px;
  margin-left: auto;
}

.replacement-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.replacement-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.errors {
  margin: 8px 0;
  border: 1px solid rgb(var(--danger-6));
  border-radius: 4px;
  padding: 6px 10px;
  max-height: 160px;
  overflow: auto;
}

.error-row {
  display: flex;
  gap: 8px;
  align-items: baseline;
  font-size: 12px;
  padding: 2px 0;
}

.path {
  color: var(--color-text-3);
  word-break: break-all;
}

.recovery {
  margin-top: 8px;
  padding: 6px 10px;
  border: 1px solid rgb(var(--warning-6));
  border-radius: 4px;
  font-size: 12px;
  display: flex;
  align-items: center;
  gap: 10px;
}

.file-list {
  border: 1px solid var(--color-border-2);
  border-radius: 4px;
  max-height: calc(100vh - 430px);
  overflow: auto;
}

.selection-hint { padding: 6px 10px; }

.file-head,
.file-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 10px;
  font-size: 12px;
}

.file-head {
  background: var(--color-fill-1);
  color: var(--color-text-2);
  position: sticky;
  top: 0;
}

.file-row {
  border-top: 1px solid var(--color-border-2);
}

.col-idx {
  width: 36px;
  color: var(--color-text-3);
}

.col-check {
  flex: 0 0 20px;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.col-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.file-row .col-name {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  line-clamp: 3;
  line-height: 18px;
  max-height: 54px;
  white-space: normal;
  overflow-wrap: anywhere;
}

.col-name.changed {
  color: rgb(var(--primary-6));
  font-weight: 500;
}

.col-arrow {
  width: 16px;
  color: var(--color-text-3);
  text-align: center;
}

.col-size {
  width: 74px;
  text-align: right;
  color: var(--color-text-3);
}

.col-time {
  width: 130px;
  color: var(--color-text-3);
}
</style>
