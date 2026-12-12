<template>
  <Alert type="info" closable>
    把只读 action 串成一条 DAG：节点间用 {"$in":"字段"} 取输入、{"$from":"节点.字段"} 取上游输出。
    只允许只读 action，写操作会被静态拦住，请在对应功能页里由人确认。
  </Alert>

  <div class="fl__bar">
    <Space wrap>
      <Button data-testid="fl-check" :loading="busy" @click="check">校验</Button>
      <Button type="primary" data-testid="fl-run" :loading="busy" @click="run">运行</Button>
      <Button data-testid="fl-save" :loading="busy" @click="save">保存</Button>
      <select
        v-model="pickedId"
        class="fl__select"
        data-testid="fl-pick"
        @change="loadPicked"
      >
        <option value="">载入已保存的 flow…</option>
        <option v-for="item in saved" :key="item.id" :value="item.id">
          {{ item.title }}（{{ item.id }} · {{ item.nodes }} 节点）
        </option>
      </select>
      <Button size="small" data-testid="fl-delete" :disabled="!pickedId" @click="removePicked">删除</Button>
      <Button size="small" data-testid="fl-sample" @click="loadSample">示例</Button>
      <Button size="small" data-testid="fl-format" @click="format">格式化</Button>
      <Tag v-if="info" :color="info.color" data-testid="fl-state">{{ info.text }}</Tag>
    </Space>
  </div>

  <div class="fl__bar">
    <span class="fl__label">输入（JSON）</span>
    <input
      v-model="inputText"
      class="fl__inputs"
      placeholder='例如 {"sql": "select * from t where id = #{id}"}'
      spellcheck="false"
      data-testid="fl-inputs"
    />
  </div>

  <div class="fl__work">
    <div class="fl__pane" :style="{ width: leftWidth + 'px' }">
      <div class="fl__tabs">
        <button
          :class="['fl__tab', tab === 'json' ? 'is-on' : '']"
          data-testid="fl-tab-json"
          @click="tab = 'json'"
        >
          JSON
        </button>
        <button
          :class="['fl__tab', tab === 'node' ? 'is-on' : '']"
          data-testid="fl-tab-node"
          @click="openNodeTab"
        >
          节点
        </button>
        <span class="fl__count">{{ nodeCount }} 个节点</span>
      </div>

      <textarea
        v-if="tab === 'json'"
        v-model="text"
        class="fl__editor"
        placeholder="flow JSON 放这里"
        spellcheck="false"
        data-testid="fl-text"
      ></textarea>

      <div v-else class="fl__form">
        <div class="fl__frow">
          <span class="fl__label">节点 id</span>
          <input v-model="draft.id" class="fl__ctl" data-testid="fl-node-id" placeholder="n1" />
          <span class="fl__label">动作</span>
          <select
            v-model="draft.op"
            class="fl__ctl"
            data-testid="fl-node-op"
            @change="onOpChange"
          >
            <option value="">选一个 action…</option>
            <optgroup v-for="group in opGroups" :key="group.id" :label="group.title">
              <option v-for="op in group.ops" :key="op.name" :value="op.name">
                {{ op.stepTitle }} · {{ op.name }}
              </option>
            </optgroup>
          </select>
        </div>

        <div class="fl__frow">
          <span class="fl__label">改已有</span>
          <select
            v-model="editingId"
            class="fl__ctl"
            data-testid="fl-node-pick"
            @change="loadExisting"
          >
            <option value="">从 flow 里挑一个节点…</option>
            <option v-for="n in existingNodes" :key="n.id" :value="n.id">
              {{ n.id }} · {{ n.op }}
            </option>
          </select>
          <Button size="mini" data-testid="fl-node-clear" @click="resetDraft">清空</Button>
        </div>

        <div v-if="currentOp" class="fl__meta">
          <Tag v-if="currentOp.requiresUi" color="orange" data-testid="fl-node-ui">
            桌面专属，flow 里跑不了
          </Tag>
          <span class="fl__hint">{{ currentOp.description }}</span>
        </div>

        <div v-if="currentOp" class="fl__params" data-testid="fl-params">
          <div
            v-for="(spec, name) in currentOp.parameters.properties"
            :key="name"
            class="fl__param"
            :data-param="name"
          >
            <div class="fl__param-head">
              <span class="fl__param-name">{{ name }}</span>
              <span v-if="isRequired(name)" class="fl__req">*</span>
              <span class="fl__modes">
                <button
                  :class="['fl__mode', modeOf(name) === 'value' ? 'is-on' : '']"
                  :data-testid="`fl-mode-${name}-value`"
                  @click="setMode(name, 'value')"
                >
                  值
                </button>
                <button
                  :class="['fl__mode', modeOf(name) === '$in' ? 'is-on' : '']"
                  :data-testid="`fl-mode-${name}-in`"
                  @click="setMode(name, '$in')"
                >
                  $in
                </button>
                <button
                  :class="['fl__mode', modeOf(name) === '$from' ? 'is-on' : '']"
                  :data-testid="`fl-mode-${name}-from`"
                  @click="setMode(name, '$from')"
                >
                  $from
                </button>
              </span>
            </div>
            <div class="fl__param-desc">{{ spec.description }}</div>

            <template v-if="modeOf(name) === 'value'">
              <select
                v-if="spec.enum"
                v-model="draft.values[name]"
                class="fl__ctl"
                :data-testid="`fl-val-${name}`"
              >
                <option value="">（未选）</option>
                <option v-for="opt in spec.enum" :key="opt" :value="opt">{{ opt }}</option>
              </select>
              <textarea
                v-else-if="spec.type === 'object' || spec.type === 'array'"
                v-model="draft.values[name]"
                class="fl__ctl fl__ctl--area"
                :data-testid="`fl-val-${name}`"
                placeholder="填 JSON"
                spellcheck="false"
              ></textarea>
              <input
                v-else
                v-model="draft.values[name]"
                class="fl__ctl"
                :data-testid="`fl-val-${name}`"
              />
            </template>

            <select
              v-else-if="modeOf(name) === '$in'"
              v-model="draft.ins[name]"
              class="fl__ctl"
              :data-testid="`fl-in-${name}`"
            >
              <option value="">选 flow 输入字段…</option>
              <option v-for="key in inputKeys" :key="key" :value="key">{{ key }}</option>
            </select>

            <div v-else class="fl__pair">
              <select
                v-model="draft.froms[name].node"
                class="fl__ctl"
                :data-testid="`fl-from-${name}`"
              >
                <option value="">选上游节点…</option>
                <option v-for="n in fromNodes" :key="n.id" :value="n.id">{{ n.id }}</option>
              </select>
              <select
                v-model="draft.froms[name].field"
                class="fl__ctl"
                :data-testid="`fl-field-${name}`"
              >
                <option value="">选输出字段…</option>
                <option v-for="field in fromFields(name)" :key="field" :value="field">
                  {{ field }}（{{ fieldType(name, field) }}）
                </option>
              </select>
            </div>
          </div>
        </div>

        <div class="fl__bar">
          <Button
            type="primary"
            size="small"
            data-testid="fl-node-insert"
            :disabled="!draft.op"
            @click="insertNode"
          >
            {{ isEditing ? '更新节点' : '插入节点' }}
          </Button>
          <span v-if="draft.op" class="fl__hint">
            {{ isEditing ? 'id 已存在，点按钮会覆盖它' : '插到 flow 末尾' }}
          </span>
        </div>
      </div>

    </div>

    <div class="fl__handle" data-testid="fl-handle" @mousedown="startDrag"></div>
    <div class="fl__pane fl__pane--grow">
      <div class="fl__tabs">
        <button
          :class="['fl__tab', view === 'out' ? 'is-on' : '']"
          data-testid="fl-view-out"
          @click="view = 'out'"
        >
          结果
        </button>
        <button
          :class="['fl__tab', view === 'canvas' ? 'is-on' : '']"
          data-testid="fl-view-canvas"
          @click="view = 'canvas'"
        >
          画布
        </button>
        <span v-if="view === 'canvas' && chart.ok" class="fl__count" data-testid="fl-canvas-meta">
          {{ chart.nodes.length }} 节点 · {{ chart.layers }} 层
        </span>
      </div>

      <template v-if="view === 'out'">
        <pre v-if="error" class="fl__error" data-testid="fl-error">{{ error }}</pre>
        <pre class="fl__out" data-testid="fl-out">{{ resultText }}</pre>
      </template>

      <div v-else class="fl__canvas" data-testid="fl-canvas">
        <div v-if="!chart.ok" class="fl__canvas-err" data-testid="fl-canvas-error">
          {{ chart.error }}
        </div>
        <template v-else>
          <div class="fl__canvas-hint">
            只读预览：布局按依赖现算，不写进 flow、不保存。连线上的字是要传的参数名。
          </div>
          <svg
            class="fl__svg"
            :width="chart.width"
            :height="chart.height"
            :viewBox="`0 0 ${chart.width} ${chart.height}`"
            data-testid="fl-svg"
          >
            <defs>
              <marker
                id="fl-arrow"
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 0 L 10 5 L 0 10 z" class="fl__marker" />
              </marker>
            </defs>

            <g v-if="chart.inputNode" data-testid="fl-canvas-input">
              <rect
                :x="chart.inputNode.x"
                :y="chart.inputNode.y"
                :width="chart.inputNode.w"
                :height="chart.inputNode.h"
                rx="6"
                class="fl__cbox fl__cbox--input"
              />
              <text :x="chart.inputNode.x + 10" :y="chart.inputNode.y + 18" class="fl__ctitle">
                输入
              </text>
              <text
                v-for="(field, i) in chart.inputNode.fields"
                :key="field"
                :x="chart.inputNode.x + 10"
                :y="chart.inputNode.y + 34 + 16 * i"
                class="fl__cref"
              >
                {{ field }}
              </text>
            </g>

            <g v-for="(edge, i) in chart.inputEdges" :key="`in-${i}`">
              <path :d="edge.d" class="fl__cedge fl__cedge--input" marker-end="url(#fl-arrow)" />
              <text :x="edge.lx" :y="edge.ly" class="fl__clabel">{{ edge.field }}</text>
            </g>

            <g v-for="(edge, i) in chart.edges" :key="`e-${i}`" :data-testid="`fl-edge-${edge.from}-${edge.to}`">
              <path :d="edge.d" class="fl__cedge" marker-end="url(#fl-arrow)" />
              <text :x="edge.lx" :y="edge.ly" class="fl__clabel">{{ edge.param }}</text>
            </g>

            <g
              v-for="node in chart.nodes"
              :key="node.id"
              :data-testid="`fl-canvas-node-${node.id}`"
            >
              <rect
                :x="node.x"
                :y="node.y"
                :width="node.w"
                :height="node.h"
                rx="6"
                class="fl__cbox"
              />
              <text :x="node.x + 10" :y="node.y + 18" class="fl__ctitle">{{ node.id }}</text>
              <text :x="node.x + 10" :y="node.y + 32" class="fl__cop">{{ node.op }}</text>
              <text
                v-for="(ref, i) in node.inputs"
                :key="`i-${i}`"
                :x="node.x + 10"
                :y="node.y + 34 + 16 * (i + 1)"
                class="fl__cref"
              >
                ← 输入.{{ ref.field }}
              </text>
              <text
                v-for="(ref, i) in node.froms"
                :key="`f-${i}`"
                :x="node.x + 10"
                :y="node.y + 34 + 16 * (node.inputs.length + i + 1)"
                class="fl__cref"
              >
                {{ ref.param }} ← {{ ref.from }}.{{ ref.field }}
              </text>
            </g>
          </svg>
        </template>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { layoutFlow } from '../core/flowchart'

const SAMPLE_FLOW = {
  version: '1',
  id: 'demo',
  title: '扫参、出骨架、再渲染',
  inputs: {
    type: 'object',
    properties: { sql: { type: 'string', description: 'MyBatis 模板' } },
    required: ['sql'],
  },
  nodes: [
    { id: 'defaults', op: 'sqlfill_defaults', args: { mode: 'mybatis', sql: { $in: 'sql' } } },
    {
      id: 'render',
      op: 'sqlfill_render',
      args: { mode: 'mybatis', sql: { $in: 'sql' }, values: { $from: 'defaults.values' } },
    },
  ],
}

const text = ref(JSON.stringify(SAMPLE_FLOW, null, 2))
const inputText = ref('{"sql": "select * from t where id = #{id}"}')
const resultText = ref('点「校验」看分层，点「运行」看结果')
const error = ref('')
const info = ref(null)
const busy = ref(false)
const leftWidth = ref(560)

const parseJson = (raw) => {
  try {
    return { ok: true, value: JSON.parse(raw) }
  } catch (e) {
    return { ok: false, error: e.message }
  }
}

const flowParsed = computed(() => parseJson(text.value || '{}'))

const chart = computed(() => {
  const parsed = flowParsed.value
  if (!parsed.ok) return { ok: false, error: `JSON 解析失败：${parsed.error}` }
  return layoutFlow(parsed.value)
})

const ready = () => typeof window.pywebview?.api?.flowCheck === 'function'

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

const hasApi = ref(false)
const saved = ref([])
const pickedId = ref('')

const refreshList = async () => {
  if (!hasApi.value) return
  try {
    const res = await window.pywebview.api.flowList()
    saved.value = res?.ok ? res.flows || [] : []
  } catch {
    saved.value = []
  }
}

onMounted(async () => {
  hasApi.value = await waitApi()
  await refreshList()
  await loadOps()
})

/* ---------- 节点表单 ---------- */

const tab = ref('json')
const view = ref('out')
const ops = ref([])
const editingId = ref('')
const draft = reactive({
  id: '',
  op: '',
  modes: {},
  values: {},
  ins: {},
  froms: {},
})

const loadOps = async () => {
  if (!hasApi.value) return
  try {
    const res = await window.pywebview.api.flowOps()
    ops.value = res?.ok ? res.ops || [] : []
  } catch {
    ops.value = []
  }
}

const opGroups = computed(() => {
  const map = new Map()
  for (const op of ops.value) {
    if (!map.has(op.capability)) {
      map.set(op.capability, { id: op.capability, title: op.capabilityTitle, ops: [] })
    }
    map.get(op.capability).ops.push(op)
  }
  return [...map.values()]
})

const currentOp = computed(() => ops.value.find((o) => o.name === draft.op) || null)

const nodeCount = computed(() => {
  const flow = flowParsed.value
  return flow.ok ? (flow.value?.nodes || []).length : 0
})

const existingNodes = computed(() => {
  const flow = flowParsed.value
  return flow.ok ? flow.value?.nodes || [] : []
})

const inputKeys = computed(() => {
  const flow = flowParsed.value
  if (!flow.ok) return []
  return Object.keys(flow.value?.inputs?.properties || {})
})

const fromNodes = computed(() => existingNodes.value.filter((n) => n.id !== draft.id))

const nodeOpMap = computed(() => {
  const map = {}
  for (const node of existingNodes.value) map[node.id] = node.op
  return map
})

const fromFields = (param) => {
  const pick = draft.froms[param]?.node
  if (!pick) return []
  const op = ops.value.find((o) => o.name === nodeOpMap.value[pick])
  return op ? Object.keys(op.outputs || {}) : []
}

const fieldType = (param, field) => {
  const pick = draft.froms[param]?.node
  const op = ops.value.find((o) => o.name === nodeOpMap.value[pick])
  return op?.outputs?.[field]?.type || ''
}

const nextNodeId = () => {
  const used = new Set(existingNodes.value.map((n) => n.id))
  let index = 1
  while (used.has(`n${index}`)) index += 1
  return `n${index}`
}

const openNodeTab = () => {
  tab.value = 'node'
  if (!draft.id) draft.id = nextNodeId()
}

const modeOf = (name) => draft.modes[name] || 'value'

const setMode = (name, mode) => {
  draft.modes[name] = mode
  if (mode === '$from' && !draft.froms[name]) draft.froms[name] = { node: '', field: '' }
}

const isRequired = (name) => (currentOp.value?.parameters.required || []).includes(name)

const isEditing = computed(
  () => !!draft.id && existingNodes.value.some((n) => n.id === draft.id),
)

const onOpChange = () => {
  draft.modes = {}
  draft.values = {}
  draft.ins = {}
  draft.froms = {}
}

const resetDraft = () => {
  draft.id = ''
  draft.op = ''
  draft.modes = {}
  draft.values = {}
  draft.ins = {}
  draft.froms = {}
  editingId.value = ''
}

const loadExisting = () => {
  const flow = flowParsed.value
  if (!flow.ok || !editingId.value) return
  const node = (flow.value.nodes || []).find((n) => n.id === editingId.value)
  if (!node) return
  draft.id = node.id
  draft.op = node.op
  draft.modes = {}
  draft.values = {}
  draft.ins = {}
  draft.froms = {}
  for (const [name, value] of Object.entries(node.args || {})) {
    if (value && typeof value === 'object' && '$in' in value) {
      draft.modes[name] = '$in'
      draft.ins[name] = value.$in
    } else if (value && typeof value === 'object' && '$from' in value) {
      draft.modes[name] = '$from'
      const [head, ...rest] = String(value.$from).split('.')
      draft.froms[name] = { node: head, field: rest.join('.') }
    } else {
      draft.modes[name] = 'value'
      draft.values[name] =
        value && typeof value === 'object' ? JSON.stringify(value) : String(value)
    }
  }
  info.value = { text: `已载入节点 · ${node.id}`, color: 'blue' }
}

const coerce = (spec, raw) => {
  // 目前 18 个 action 的入参只有 string / enum / object，number 与 boolean
  // 两个分支还没有真实用例，先留着给后续能力，别当成已验证。
  if (spec.type === 'number' || spec.type === 'integer') {
    const num = Number(raw)
    return Number.isFinite(num) ? num : raw
  }
  if (spec.type === 'boolean') return raw === true || raw === 'true'
  if (spec.type === 'object' || spec.type === 'array') {
    try {
      return JSON.parse(raw)
    } catch {
      return raw
    }
  }
  return raw
}

const insertNode = () => {
  error.value = ''
  info.value = null
  const flow = flowParsed.value
  if (!flow.ok) {
    error.value = `flow 不是合法 JSON：${flow.error}`
    return
  }
  const id = (draft.id || '').trim()
  if (!id) {
    error.value = '节点 id 不能为空'
    return
  }
  if (!/^[a-z][a-z0-9_]*$/.test(id)) {
    error.value = '节点 id 只能小写字母开头，后接字母、数字或下划线'
    return
  }
  if (!currentOp.value) {
    error.value = '先选一个 action'
    return
  }
  const specs = currentOp.value.parameters.properties || {}
  const args = {}
  for (const name of Object.keys(specs)) {
    const mode = modeOf(name)
    if (mode === 'value') {
      const raw = draft.values[name]
      if (raw === '' || raw === undefined || raw === null) continue
      args[name] = coerce(specs[name] || {}, raw)
    } else if (mode === '$in') {
      if (draft.ins[name]) args[name] = { $in: draft.ins[name] }
    } else {
      const from = draft.froms[name] || {}
      if (from.node && from.field) args[name] = { $from: `${from.node}.${from.field}` }
    }
  }
  const missing = (currentOp.value.parameters.required || []).filter((name) => !(name in args))
  if (missing.length) {
    error.value = `必填参数没给：${missing.join('、')}`
    return
  }
  const next = JSON.parse(JSON.stringify(flow.value))
  next.nodes = next.nodes || []
  const node = { id, op: currentOp.value.name, args }
  const index = next.nodes.findIndex((n) => n.id === id)
  if (index >= 0) next.nodes[index] = node
  else next.nodes.push(node)
  text.value = JSON.stringify(next, null, 2)
  setResult({ saved: index >= 0 ? 'updated' : 'inserted', node })
  info.value = { text: `已${index >= 0 ? '更新' : '插入'} · ${id}`, color: 'green' }
  resetDraft()
}

const setResult = (value) => {
  resultText.value = JSON.stringify(value, null, 2)
}

const check = async () => {
  error.value = ''
  info.value = null
  if (!flowParsed.value.ok) {
    error.value = `flow 不是合法 JSON：${flowParsed.value.error}`
    return
  }
  if (!hasApi.value) {
    error.value = '桌面接口没就绪，浏览器里只能看界面'
    return
  }
  busy.value = true
  try {
    const res = await window.pywebview.api.flowCheck(flowParsed.value.value)
    setResult(res)
    const ok = res?.ok
    info.value = ok
      ? { text: `校验过 · ${res.layers?.length || 0} 层`, color: 'green' }
      : { text: '校验没过', color: 'red' }
  } catch (e) {
    error.value = String(e?.message || e)
  } finally {
    busy.value = false
  }
}

const run = async () => {
  error.value = ''
  info.value = null
  if (!flowParsed.value.ok) {
    error.value = `flow 不是合法 JSON：${flowParsed.value.error}`
    return
  }
  const inputs = parseJson(inputText.value || '{}')
  if (!inputs.ok) {
    error.value = `输入不是合法 JSON：${inputs.error}`
    return
  }
  if (!hasApi.value) {
    error.value = '桌面接口没就绪，浏览器里只能看界面'
    return
  }
  busy.value = true
  const started = Date.now()
  try {
    const res = await window.pywebview.api.flowRun(flowParsed.value.value, inputs.value)
    setResult(res)
    const ms = Date.now() - started
    info.value = res?.ok
      ? { text: `跑完 · ${ms} ms`, color: 'green' }
      : { text: `失败 · ${res?.code || '未知'}`, color: 'red' }
  } catch (e) {
    error.value = String(e?.message || e)
  } finally {
    busy.value = false
  }
}

const loadSample = () => {
  text.value = JSON.stringify(SAMPLE_FLOW, null, 2)
  inputText.value = '{"sql": "select * from t where id = #{id}"}'
  error.value = ''
  info.value = null
  pickedId.value = ''
  setResult('已载入示例，点「运行」试试')
}

const save = async () => {
  error.value = ''
  info.value = null
  if (!flowParsed.value.ok) {
    error.value = `flow 不是合法 JSON：${flowParsed.value.error}`
    return
  }
  if (!hasApi.value) {
    error.value = '桌面接口没就绪，浏览器里只能看界面'
    return
  }
  busy.value = true
  try {
    const res = await window.pywebview.api.flowSave(flowParsed.value.value)
    setResult(res)
    if (res?.ok) {
      pickedId.value = res.id
      info.value = { text: `已保存 · ${res.id}`, color: 'green' }
      await refreshList()
    } else {
      info.value = { text: res?.error || '保存失败', color: 'red' }
    }
  } catch (e) {
    error.value = String(e?.message || e)
  } finally {
    busy.value = false
  }
}

const loadPicked = async () => {
  if (!pickedId.value || !hasApi.value) return
  error.value = ''
  info.value = null
  try {
    const res = await window.pywebview.api.flowGet(pickedId.value)
    if (res?.ok) {
      text.value = JSON.stringify(res.flow, null, 2)
      info.value = { text: `已载入 · ${res.flow.id}`, color: 'green' }
      setResult('已载入，点「校验」或「运行」继续')
    } else {
      info.value = { text: res?.error || '载入失败', color: 'red' }
    }
  } catch (e) {
    error.value = String(e?.message || e)
  }
}

const removePicked = async () => {
  if (!pickedId.value || !hasApi.value) return
  error.value = ''
  try {
    const res = await window.pywebview.api.flowDelete(pickedId.value)
    setResult(res)
    if (res?.ok) {
      info.value = { text: `已删除 · ${pickedId.value}`, color: 'orange' }
      pickedId.value = ''
      await refreshList()
    } else {
      info.value = { text: res?.error || '删除失败', color: 'red' }
    }
  } catch (e) {
    error.value = String(e?.message || e)
  }
}

const format = () => {
  if (!flowParsed.value.ok) {
    error.value = `flow 不是合法 JSON：${flowParsed.value.error}`
    return
  }
  text.value = JSON.stringify(flowParsed.value.value, null, 2)
  error.value = ''
}

const startDrag = (event) => {
  const startX = event.clientX
  const startWidth = leftWidth.value
  const move = (e) => {
    leftWidth.value = Math.max(320, Math.min(1000, startWidth + e.clientX - startX))
  }
  const up = () => {
    document.removeEventListener('mousemove', move)
    document.removeEventListener('mouseup', up)
  }
  document.addEventListener('mousemove', move)
  document.addEventListener('mouseup', up)
}

onBeforeUnmount(() => {
  document.body.style.cursor = ''
})
</script>

<style scoped>
.fl__bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 0;
}
.fl__label {
  font-size: 12px;
  color: var(--color-text-3);
  white-space: nowrap;
}
.fl__inputs {
  flex: 1;
  max-width: 720px;
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--color-border-2);
  border-radius: 4px;
  font-family: var(--font-mono, monospace);
  font-size: 12px;
  outline: none;
}
.fl__inputs:focus {
  border-color: rgb(var(--primary-6));
}
.fl__select {
  height: 28px;
  max-width: 260px;
  padding: 0 6px;
  border: 1px solid var(--color-border-2);
  border-radius: 4px;
  background: var(--color-bg-2);
  font-size: 12px;
  outline: none;
}
.fl__work {
  display: flex;
  align-items: stretch;
  height: calc(100vh - 300px);
  min-height: 320px;
  border: 1px solid var(--color-border-2);
  border-radius: 4px;
  overflow: hidden;
}
.fl__pane {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.fl__pane--grow {
  flex: 1;
}
.fl__tabs {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 6px 8px;
  border-bottom: 1px solid var(--color-border-2);
  background: var(--color-fill-1);
}
.fl__tab {
  padding: 4px 12px;
  border: none;
  border-radius: 4px;
  background: transparent;
  font-size: 12px;
  color: var(--color-text-2);
  cursor: pointer;
}
.fl__tab.is-on {
  background: rgb(var(--primary-6));
  color: #fff;
}
.fl__count {
  margin-left: auto;
  font-size: 12px;
  color: var(--color-text-3);
}
.fl__form {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px;
  overflow: auto;
}
.fl__form .fl__bar {
  position: sticky;
  bottom: 0;
  padding-top: 8px;
  background: var(--color-bg-1);
  border-top: 1px solid var(--color-border-2);
}
.fl__frow {
  display: flex;
  align-items: center;
  gap: 8px;
}
.fl__frow .fl__ctl {
  max-width: 220px;
}
.fl__ctl {
  height: 28px;
  min-width: 0;
  padding: 0 6px;
  border: 1px solid var(--color-border-2);
  border-radius: 4px;
  background: var(--color-bg-2);
  font-size: 12px;
  outline: none;
}
.fl__ctl--area {
  height: 56px;
  padding: 4px 6px;
  font-family: var(--font-mono, monospace);
  resize: vertical;
}
.fl__meta {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 6px 8px;
  border-radius: 4px;
  background: var(--color-fill-1);
}
.fl__hint {
  font-size: 12px;
  color: var(--color-text-3);
  line-height: 1.5;
}
.fl__params {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.fl__param {
  padding: 8px;
  border: 1px solid var(--color-border-2);
  border-radius: 4px;
}
.fl__param-head {
  display: flex;
  align-items: center;
  gap: 4px;
}
.fl__param-name {
  font-family: var(--font-mono, monospace);
  font-size: 12px;
  font-weight: 600;
}
.fl__req {
  color: rgb(var(--danger-6));
  font-size: 12px;
}
.fl__modes {
  margin-left: auto;
  display: flex;
  gap: 2px;
}
.fl__mode {
  padding: 2px 8px;
  border: 1px solid var(--color-border-2);
  border-radius: 3px;
  background: transparent;
  font-size: 11px;
  color: var(--color-text-2);
  cursor: pointer;
}
.fl__mode.is-on {
  border-color: rgb(var(--primary-6));
  color: rgb(var(--primary-6));
  background: var(--color-primary-light-1);
}
.fl__param-desc {
  margin: 4px 0 6px;
  font-size: 11px;
  color: var(--color-text-3);
  line-height: 1.5;
}
.fl__param .fl__ctl {
  width: 100%;
}
.fl__pair {
  display: flex;
  gap: 6px;
}
.fl__pair .fl__ctl {
  flex: 1;
}
.fl__editor {
  flex: 1;
  height: 100%;
  padding: 12px;
  border: none;
  outline: none;
  font-family: var(--font-mono, monospace);
  font-size: 12px;
  line-height: 1.5;
  resize: none;
}
.fl__handle {
  width: 4px;
  cursor: col-resize;
  background: var(--color-border-2);
  transition: background 0.15s;
}
.fl__handle:hover {
  background: rgb(var(--primary-6));
}
.fl__out {
  flex: 1;
  margin: 0;
  padding: 12px;
  overflow: auto;
  font-family: var(--font-mono, monospace);
  font-size: 12px;
  white-space: pre-wrap;
  word-break: break-all;
}
.fl__error {
  margin: 0;
  padding: 8px 12px;
  color: rgb(var(--danger-6));
  font-size: 12px;
  white-space: pre-wrap;
}
.fl__canvas {
  flex: 1;
  overflow: auto;
  padding: 8px;
  background: var(--color-fill-1);
}
.fl__canvas-hint {
  margin-bottom: 8px;
  font-size: 11px;
  color: var(--color-text-3);
}
.fl__canvas-err {
  padding: 8px 12px;
  color: rgb(var(--danger-6));
  font-size: 12px;
  white-space: pre-wrap;
}
.fl__svg {
  display: block;
}
.fl__cbox {
  fill: var(--color-bg-2);
  stroke: var(--color-border-2);
}
.fl__cbox--input {
  fill: var(--color-bg-1);
  stroke-dasharray: 4 3;
}
.fl__ctitle {
  font-family: var(--font-mono, monospace);
  font-size: 12px;
  font-weight: 600;
  fill: var(--color-text-1);
}
.fl__cop {
  font-family: var(--font-mono, monospace);
  font-size: 11px;
  fill: var(--color-text-3);
}
.fl__cref {
  font-family: var(--font-mono, monospace);
  font-size: 11px;
  fill: var(--color-text-2);
}
.fl__cedge {
  fill: none;
  stroke: var(--color-text-3);
  stroke-width: 1.2;
}
.fl__cedge--input {
  stroke-dasharray: 4 3;
}
.fl__clabel {
  font-family: var(--font-mono, monospace);
  font-size: 11px;
  fill: var(--color-text-3);
}
.fl__marker {
  fill: var(--color-text-3);
}
</style>
