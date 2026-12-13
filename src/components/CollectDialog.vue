<template>
  <ChatPanel
    :visible="visible"
    :title="title || '收集参数'"
    kind="填参数"
    data-testid="collect-panel"
  >
    <div v-if="!schema" class="collect-empty" data-testid="collect-empty">没有可收集的内容</div>
    <template v-else>
      <div v-for="section in schema.sections" :key="section.id" class="collect-section">
        <h4 class="collect-title">{{ section.title }}</h4>

        <div v-if="section.kind === 'fields'" class="collect-fields">
          <div v-for="field in section.fields" :key="field.id" class="collect-field" :data-testid="`field-${field.id}`">
            <label class="collect-label" :title="field.hint || field.label">
              {{ field.label }}<small v-if="field.hint"> · {{ field.hint }}</small>
            </label>
            <div class="collect-control">
              <template v-if="field.type === 'sqlparam'">
                <Select :model-value="values[field.id].type" class="collect-type" size="small" :aria-label="`${field.id} 类型`" @change="(next) => changeType(field.id, next)">
                  <Option v-for="type in field.valueTypes" :key="type" :value="type">{{ type }}</Option>
                </Select>
                <Select v-if="values[field.id].type === 'boolean'" v-model="values[field.id].value" class="collect-value" size="small" :aria-label="field.id">
                  <Option value="true">true</Option>
                  <Option value="false">false</Option>
                </Select>
                <span v-else-if="values[field.id].type === 'null'" class="collect-null">NULL</span>
                <DatePicker
                  v-else-if="isDateType(values[field.id].type)"
                  v-model="values[field.id].value"
                  class="collect-value"
                  size="small"
                  :show-time="values[field.id].type === 'datetime'"
                  :format="dateFormat(field.id)"
                  :value-format="dateFormat(field.id)"
                 
                  allow-clear
                  :data-testid="`value-${field.id}`"
                />
                <Input v-else v-model="values[field.id].value" class="collect-value" size="small" :placeholder="valuePlaceholder(field.id)" :input-attrs="{ 'aria-label': field.id }" />
              </template>
              <Input v-else-if="['text', 'password'].includes(field.type)" v-model="answer[field.id]" size="small" :type="field.type" :input-attrs="{ 'aria-label': field.id }" :placeholder="field.placeholder" />
              <InputNumber v-else-if="field.type === 'number'" v-model="answer[field.id]" size="small" :aria-label="field.id" />
              <Switch v-else-if="field.type === 'boolean'" v-model="answer[field.id]" :aria-label="field.id" />
              <Select v-else-if="field.type === 'select'" v-model="answer[field.id]" size="small" :aria-label="field.id">
                <Option v-for="option in field.options" :key="option.value" :value="option.value">{{ option.label }}</Option>
              </Select>
              <Textarea v-else-if="field.type === 'textarea'" v-model="answer[field.id]" :input-attrs="{ 'aria-label': field.id }" :placeholder="field.placeholder" />
              <Input v-else v-model="answer[field.id]" size="small" :input-attrs="{ 'aria-label': field.id }" :placeholder="field.placeholder" />
            </div>
          </div>
        </div>

        <div v-else-if="section.kind === 'conditions'" class="collect-conditions">
          <div v-for="node in section.nodes" :key="node.id" class="collect-row" :data-testid="`condition-${node.id}`">
            <span class="collect-label" :title="node.hint || node.label">
              <code>{{ node.label }}</code><small v-if="node.hint"> · {{ node.hint }}</small>
            </span>
            <Switch v-if="node.kind === 'if'" v-model="decisions[node.id]" :aria-label="`${node.label} 条件`" />
            <Select v-else v-model="decisions[node.id]" class="collect-branch" size="small" :aria-label="`${node.label} 分支`">
              <Option value="">自动</Option>
              <Option v-for="branch in node.branches" :key="String(branch.value)" :value="branch.value">{{ branch.label }}</Option>
            </Select>
          </div>
        </div>

        <div v-else class="collect-loops">
          <div v-for="node in section.nodes" :key="node.id" class="collect-loop" :data-testid="`loop-${node.id}`">
            <div class="collect-loop-head">
              <code>{{ node.label }}</code>
              <small v-if="node.hint">{{ node.hint }}</small>
              <span class="collect-loop-count">{{ (rows[node.id] || []).length }} 行</span>
              <Button size="mini" @click="addRow(node)">+ 行</Button>
              <Button size="mini" status="danger" :disabled="!(rows[node.id] || []).length" @click="removeRow(node)">− 行</Button>
            </div>
            <div class="collect-loop-columns">
              <span v-for="field in node.fields" :key="field.id" class="collect-loop-col">{{ field.label }}</span>
            </div>
            <div v-for="(row, rowIndex) in rows[node.id]" :key="rowIndex" class="collect-loop-row">
              <span class="collect-loop-num">{{ rowIndex + 1 }}</span>
              <div v-for="field in node.fields" :key="field.id" class="collect-loop-cell">
                <Select :model-value="row[field.id].type" class="collect-type" size="mini" :aria-label="`${node.id}-${rowIndex}-${field.id} 类型`" @change="(next) => changeLoopType(node.id, rowIndex, field.id, next)">
                  <Option v-for="type in sqlTypes" :key="type" :value="type">{{ type }}</Option>
                </Select>
                <Select v-if="row[field.id].type === 'boolean'" v-model="row[field.id].value" size="mini" :aria-label="`${node.id}-${rowIndex}-${field.id}`">
                  <Option value="true">true</Option>
                  <Option value="false">false</Option>
                </Select>
                <span v-else-if="row[field.id].type === 'null'" class="collect-null">NULL</span>
                <DatePicker
                  v-else-if="isDateType(row[field.id].type)"
                  v-model="row[field.id].value"
                  class="collect-value"
                  size="mini"
                  :show-time="row[field.id].type === 'datetime'"
                  :format="loopDateFormat(node.id, rowIndex, field.id)"
                  :value-format="loopDateFormat(node.id, rowIndex, field.id)"
                 
                  allow-clear
                />
                <Input v-else v-model="row[field.id].value" size="mini" :placeholder="field.id === '__self' ? node.item : field.id" :input-attrs="{ 'aria-label': `${node.id}-${rowIndex}-${field.id}` }" />
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="collect-actions">
        <Button @click="cancel">取消</Button>
        <Button type="primary" data-testid="collect-confirm" @click="confirm">确认</Button>
      </div>
    </template>
  </ChatPanel>
</template>

<script setup>
import { reactive, watch } from 'vue'
import { Button, DatePicker, Input, InputNumber, Option, Select, Switch, Textarea } from '@arco-design/web-vue'
import ChatPanel from './ChatPanel.vue'

const props = defineProps({
  visible: { type: Boolean, default: false },
  title: { type: String, default: '收集参数' },
  schema: { type: Object, default: null },
  defaults: { type: Object, default: null },
})
const emit = defineEmits(['update:visible', 'confirm', 'cancel'])

const sqlTypes = ['string', 'number', 'date', 'datetime', 'boolean', 'null', 'identifier']
// 日期值最终按字符串拼进 SQL，格式必须与 sqlfill 的 isValidDateText 完全一致，
// 否则面板放行、渲染时才报错。
const DATE_FORMAT = 'YYYY-MM-DD'
const DATETIME_FORMAT = 'YYYY-MM-DD HH:mm:ss'
const VALUE_HINTS = {
  string: '文本值',
  number: '数字',
  date: DATE_FORMAT,
  datetime: DATETIME_FORMAT,
  identifier: '列名或表达式',
}
const values = reactive({})
const decisions = reactive({})
const rows = reactive({})
const answer = reactive({})

const clone = (value) => JSON.parse(JSON.stringify(value ?? {}))

const reset = () => {
  const base = props.defaults || {}
  for (const key of Object.keys(values)) delete values[key]
  for (const key of Object.keys(decisions)) delete decisions[key]
  for (const key of Object.keys(rows)) delete rows[key]
  for (const key of Object.keys(answer)) delete answer[key]
  Object.assign(values, clone(base.values))
  Object.assign(decisions, clone(base.decisions))
  Object.assign(rows, clone(base.rows))
  // defaults 可能没覆盖全部参数（后端模板改过、旧草稿残留）：缺的按字段自带的
  // default 补，否则模板里 `values[id].type` 直接读到 undefined 就白屏。
  for (const section of props.schema?.sections || []) {
    if (section.kind !== 'fields') continue
    for (const field of section.fields || []) {
      if (field.type === 'sqlparam' && !values[field.id]) {
        values[field.id] = clone(field.default || { type: 'string', value: '' })
      }
    }
  }
}

watch(() => [props.visible, props.schema], ([visible]) => {
  if (visible) reset()
}, { immediate: true })

const valuePlaceholder = (id) => {
  const type = values[id]?.type
  return VALUE_HINTS[type] || '填值'
}

const isDateType = (type) => type === 'date' || type === 'datetime'
const dateFormat = (id) => (values[id]?.type === 'datetime' ? DATETIME_FORMAT : DATE_FORMAT)
const loopDateFormat = (nodeId, rowIndex, fieldId) => {
  const type = rows[nodeId]?.[rowIndex]?.[fieldId]?.type
  return type === 'datetime' ? DATETIME_FORMAT : DATE_FORMAT
}

// 换类型就清空值：旧值（比如 "abc"）塞进日期框只会显示脏串，而 SQL 渲染侧的
// 格式校验在提交后才报错。清空让用户重填，比留一条看着有值、实际非法的数据好发现。
const changeType = (id, type) => {
  if (!values[id]) values[id] = { type, value: '' }
  else Object.assign(values[id], { type, value: '' })
}

const changeLoopType = (nodeId, rowIndex, fieldId, type) => {
  const list = rows[nodeId] || []
  if (!list[rowIndex]) return
  rows[nodeId] = list.map((row, index) => (index === rowIndex ? { ...row, [fieldId]: { type, value: '' } } : row))
}

const makeLoopRow = (node) => Object.fromEntries(node.fields.map((field) => [field.id, { type: 'string', value: '' }]))
const addRow = (node) => {
  rows[node.id] = [...(rows[node.id] || []), makeLoopRow(node)]
}
const removeRow = (node) => {
  if (!rows[node.id]?.length) return
  rows[node.id] = rows[node.id].slice(0, -1)
}

const cancel = () => emit('update:visible', false)
const confirm = () => emit('confirm', { values: clone(values), decisions: clone(decisions), rows: clone(rows) })
</script>

<style scoped>
.collect-empty { padding: 24px 8px; color: #86909c; text-align: center; }
.collect-section { margin-bottom: 14px; }
.collect-title { margin: 0 0 8px; font-size: 13px; color: #1d2129; }
.collect-fields { display: flex; flex-direction: column; gap: 8px; }
/* 内嵌面板只有 380px：标签与控件各占一整行，输入框不被压缩 */
.collect-field { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; }
.collect-label { flex: 1 1 100%; min-width: 0; font-size: 12px; color: #4b5563; overflow-wrap: anywhere; }
.collect-label small { color: #86909c; }
.collect-control { flex: 1 1 100%; display: flex; align-items: center; gap: 6px; min-width: 0; }
.collect-type { width: 96px; flex: 0 0 96px; }
.collect-value { flex: 1 1 auto; min-width: 72px; }
.collect-control :deep(.arco-picker),
.collect-loop-cell :deep(.arco-picker) { width: 100%; }
.collect-conditions { display: flex; flex-direction: column; gap: 6px; }
.collect-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 6px 8px; border: 1px solid #e5e6eb; border-radius: 6px; }
.collect-branch { width: 200px; }
.collect-loops { display: flex; flex-direction: column; gap: 8px; }
.collect-loop { padding: 8px; border: 1px solid #e5e6eb; border-radius: 6px; background: #f7f8fa; }
.collect-loop-head { display: flex; align-items: center; gap: 8px; }
.collect-loop-head code { font-size: 12px; }
.collect-loop-head small { color: #86909c; }
.collect-loop-count { flex: 1; color: #86909c; font-size: 12px; text-align: right; }
.collect-loop-columns { display: grid; grid-template-columns: 20px repeat(auto-fit, minmax(120px, 1fr)); gap: 6px; margin-top: 8px; }
.collect-loop-col { font-size: 11px; color: #86909c; }
.collect-loop-row { display: grid; grid-template-columns: 20px repeat(auto-fit, minmax(120px, 1fr)); gap: 6px; align-items: center; margin-top: 4px; }
.collect-loop-num { color: #86909c; font-size: 11px; text-align: right; }
.collect-loop-cell { display: flex; align-items: center; gap: 4px; min-width: 0; }
.collect-null { color: #86909c; font-size: 12px; }
.collect-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px; }
</style>
