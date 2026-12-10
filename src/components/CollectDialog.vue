<template>
  <Modal
    :visible="visible"
    :width="760"
    :footer="false"
    :mask-closable="false"
    :title="title"
    class="pyflow-collect-modal"
    unmount-on-close
    @cancel="cancel"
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
                <Select v-model="values[field.id].type" class="collect-type" size="small" :aria-label="`${field.id} 类型`">
                  <Option v-for="type in field.valueTypes" :key="type" :value="type">{{ type }}</Option>
                </Select>
                <Select v-if="values[field.id].type === 'boolean'" v-model="values[field.id].value" class="collect-value" size="small" :aria-label="field.id">
                  <Option value="true">true</Option>
                  <Option value="false">false</Option>
                </Select>
                <span v-else-if="values[field.id].type === 'null'" class="collect-null">NULL</span>
                <Input v-else v-model="values[field.id].value" class="collect-value" size="small" :placeholder="valuePlaceholder(field)" :input-attrs="{ 'aria-label': field.id }" />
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
                <Select v-model="row[field.id].type" class="collect-type" size="mini" :aria-label="`${node.id}-${rowIndex}-${field.id} 类型`">
                  <Option v-for="type in sqlTypes" :key="type" :value="type">{{ type }}</Option>
                </Select>
                <Select v-if="row[field.id].type === 'boolean'" v-model="row[field.id].value" size="mini" :aria-label="`${node.id}-${rowIndex}-${field.id}`">
                  <Option value="true">true</Option>
                  <Option value="false">false</Option>
                </Select>
                <span v-else-if="row[field.id].type === 'null'" class="collect-null">NULL</span>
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
  </Modal>
</template>

<script setup>
import { reactive, watch } from 'vue'
import { Button, Input, InputNumber, Modal, Option, Select, Switch, Textarea } from '@arco-design/web-vue'

const props = defineProps({
  visible: { type: Boolean, default: false },
  title: { type: String, default: '收集参数' },
  schema: { type: Object, default: null },
  defaults: { type: Object, default: null },
})
const emit = defineEmits(['update:visible', 'confirm', 'cancel'])

const sqlTypes = ['string', 'number', 'date', 'datetime', 'boolean', 'null', 'identifier']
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
}

watch(() => [props.visible, props.schema], ([visible]) => {
  if (visible) reset()
}, { immediate: true })

const valuePlaceholder = (field) => {
  if (field.label) return field.label
  return '填值'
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

<style>
/* 助手抽屉是 z-index 2002 的浮层，Arco 弹框默认 1001 会被压在下面导致按钮点不到。
   只抬这个弹框，不动全站其他弹框。 */
.arco-modal-container.pyflow-collect-modal {
  z-index: 3000 !important;
}
</style>

<style scoped>
.collect-empty { padding: 24px 8px; color: #86909c; text-align: center; }
.collect-section { margin-bottom: 14px; }
.collect-title { margin: 0 0 8px; font-size: 13px; color: #1d2129; }
.collect-fields { display: flex; flex-direction: column; gap: 8px; }
/* 弹框宽度会随窗口变化：标签与控件用可换行的 flex，窄了就自动折行，不会把输入框挤没 */
.collect-field { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; }
.collect-label { flex: 1 1 140px; min-width: 0; font-size: 12px; color: #4b5563; overflow-wrap: anywhere; }
.collect-label small { color: #86909c; }
.collect-control { flex: 3 1 260px; display: flex; align-items: center; gap: 6px; min-width: 0; }
.collect-type { width: 112px; flex: 0 0 112px; }
.collect-value { flex: 1 1 auto; min-width: 72px; }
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
