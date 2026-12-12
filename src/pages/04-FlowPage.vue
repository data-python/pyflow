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
      <textarea
        v-model="text"
        class="fl__editor"
        placeholder="flow JSON 放这里"
        spellcheck="false"
        data-testid="fl-text"
      ></textarea>
    </div>
    <div class="fl__handle" data-testid="fl-handle" @mousedown="startDrag"></div>
    <div class="fl__pane fl__pane--grow">
      <pre v-if="error" class="fl__error" data-testid="fl-error">{{ error }}</pre>
      <pre class="fl__out" data-testid="fl-out">{{ resultText }}</pre>
    </div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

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
})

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
</style>
