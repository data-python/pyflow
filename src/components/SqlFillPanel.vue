<template>
  <section class="sql-fill-page">
    <header class="page-heading">
      <h2>{{ label }} SQL 挖空填充工具</h2>
      <span>在 SQL 占位处填值，实时查看替换结果</span>
    </header>
    <div class="sample-toolbar">
      <span class="toolbar-label">占位示例</span>
      <div class="sample-select"><Select v-model="sampleId" aria-label="选择 SQL 示例" @change="loadSample">
        <Option v-for="sample in samples" :key="sample.id" :value="sample.id">{{ sample.label }}</Option>
      </Select></div>
      <Button size="small" @click="loadSample">重置示例</Button>
      <Button size="small" @click="clearAll">清空</Button>
      <span class="sample-description">{{ activeDescription }}</span>
    </div>
    <div class="sql-workspace">
      <section class="sql-card source-card">
        <header class="card-heading">
          <h3><span class="step">01</span>原始 {{ label }}</h3>
          <Button type="text" size="small" :disabled="!rawSql" @click="copyText(rawSql)">复制原文</Button>
        </header>
        <div class="source-editor"><SqlSourceEditor v-model="rawSql" /></div>
        <footer class="card-footer">{{ hint }} · 可直接粘贴或编辑 SQL</footer>
      </section>
      <div class="right-column">
        <section class="sql-card fill-card">
          <header class="card-heading">
            <h3><span class="step">02</span>挖空界面 <small>可输入参数</small></h3>
            <Button type="text" size="small" :disabled="!scan.ok || !scan.params.length" @click="settingsVisible = true">类型设置</Button>
          </header>
          <div v-if="scan.ok && rawSql.trim()" class="inline-sql code-surface" aria-label="SQL 占位填参">
            <template v-for="(part, index) in parts" :key="index">
              <span v-if="part.name" class="param-slot" :class="`param-${values[part.name].type}`" :title="`${part.raw} · ${typeLabel(values[part.name].type)} · 同名参数共享值`">
                <span v-if="values[part.name].type === 'null'" class="null-value" :aria-label="part.name">NULL</span>
                <Select v-else-if="values[part.name].type === 'boolean'" v-model="values[part.name].value" :aria-label="part.name" size="mini"><Option value="true">TRUE</Option><Option value="false">FALSE</Option></Select>
                <DatePicker v-else-if="['date', 'datetime'].includes(values[part.name].type)" :model-value="values[part.name].value || undefined" :show-time="values[part.name].type === 'datetime'" :format="dateFormat(values[part.name].type)" :value-format="dateFormat(values[part.name].type)" :aria-label="part.name" :placeholder="part.name" size="mini" allow-clear @update:model-value="values[part.name].value = String($event ?? '')" />
                <Input v-else v-model="values[part.name].value" :placeholder="part.name" :input-attrs="{ 'aria-label': part.name, inputmode: values[part.name].type === 'number' ? 'decimal' : 'text' }" size="mini" />
              </span>
              <template v-else><span v-for="(token, i) in highlight(part.text || '')" :key="i" :class="token.kind">{{ token.text }}</span></template>
            </template>
          </div>
          <div v-else-if="!scan.ok" class="scan-errors code-surface" role="alert">
            <strong>请先调整原始 SQL</strong>
            <div v-for="(error, index) in scan.errors" :key="index" class="error-row">{{ error.message }}（位置 {{ error.offset }}）</div>
          </div>
          <div v-else class="empty-state code-surface">选择一个示例，或在左侧粘贴含 #{参数} 的静态 SQL。</div>
          <footer class="card-footer">
            {{ scan.params.length }} 个参数 · {{ scan.occurrences?.length || 0 }} 处占位
            <span v-if="scan.params.some(param => param.count > 1)"> · 同名输入框自动联动</span>
          </footer>
        </section>
        <section class="sql-card result-card">
          <header class="card-heading">
            <h3><span class="step result-step">03</span>填充后的 SQL</h3>
            <div class="result-actions"><span class="live-status" :class="{ invalid: !result.ok }">{{ result.ok && rawSql.trim() ? '实时更新' : '等待有效输入' }}</span><Button type="text" size="small" :disabled="!output" @click="copyText(output)">复制结果</Button></div>
          </header>
          <pre v-if="output" class="result-sql code-surface" aria-label="填充结果" data-testid="sql-output"><span v-for="(token, index) in highlight(output)" :key="index" :class="token.kind">{{ token.text }}</span></pre>
          <div v-else class="code-surface result-placeholder" :role="result.errors.length ? 'alert' : undefined"><template v-if="scan.ok && result.errors.length"><div v-for="(error, index) in result.errors" :key="index">{{ error.message }}</div></template><span v-else>填充结果会显示在这里</span></div>
          <p class="scope-note">仅替换静态占位符；不执行 SQL，也不计算动态条件或循环。MySQL 会话需启用 NO_BACKSLASH_ESCAPES。</p>
        </section>
      </div>
    </div>
    <Modal v-model:visible="settingsVisible" title="参数类型设置" :footer="false" :width="560">
      <p class="settings-note">手动选择类型；日期与时间作为字符串生成。数字按原文保留，空文本生成 ''。</p>
      <div class="type-settings">
        <div v-for="param in scan.params" :key="param.name" class="type-setting-row">
          <div class="param-name"><code>{{ param.name }}</code><small>{{ param.count }} 处{{ param.spec ? ` · ${param.spec}` : '' }}</small></div>
          <div class="type-select"><Select v-model="values[param.name].type" :aria-label="`${param.name} 类型`" @change="changeType(param.name)">
            <Option v-for="type in types" :key="type.value" :value="type.value">{{ type.label }}</Option>
          </Select></div>
        </div>
      </div>
    </Modal>
  </section>
</template>

<script setup lang="ts">
import { computed, reactive, ref, shallowReactive, watch } from 'vue'
import { Message } from '@arco-design/web-vue'
import SqlSourceEditor from './SqlSourceEditor.vue'
import { fillSql, scanSql } from '../pages/sqlFill.js'

type Entry = { type: string; value: string }
type Sample = { id: string; label: string; description: string; sql: string; values: Record<string, Entry> }
type Part = { name?: string; raw?: string; text?: string }
const props = defineProps<{ mode: string; samples: Sample[]; hint: string }>()
const label = computed(() => props.mode === 'mybatis' ? 'MyBatis' : 'BeetlSQL')
const types = [
  { value: 'string', label: '文本 string' }, { value: 'number', label: '数字 number' },
  { value: 'date', label: '日期 date' }, { value: 'datetime', label: '日期时间 datetime' },
  { value: 'boolean', label: '布尔 boolean' }, { value: 'null', label: '空值 NULL' },
]
const typeLabel = (type: string) => types.find(item => item.value === type)?.label
const dateFormat = (type: string) => type === 'datetime' ? 'YYYY-MM-DD HH:mm:ss' : 'YYYY-MM-DD'
const rawSql = ref('')
const sampleId = ref(props.samples[0]?.id)
const activeDescription = ref('')
// 参数名可以是 __proto__，每个条目独立响应，避免代理的内置键跳过深层跟踪。
const values = shallowReactive<Record<string, Entry>>(Object.create(null))
const settingsVisible = ref(false)
const scan = computed(() => scanSql(rawSql.value, props.mode))
watch(scan, (current) => {
  const alive = new Set(current.params.map(param => param.name))
  for (const name of Object.keys(values)) {
    if (!alive.has(name)) delete values[name]
  }
  for (const param of current.params) {
    if (!values[param.name]) values[param.name] = reactive({ type: 'string', value: '' })
  }
}, { flush: 'sync' })
const loadSample = () => {
  const sample = props.samples.find(item => item.id === sampleId.value)
  if (!sample) return
  for (const name of Object.keys(values)) delete values[name]
  rawSql.value = sample.sql
  // 相同示例重复加载时 computed scan 不一定重新触发。
  for (const param of scan.value.params) {
    values[param.name] = reactive(Object.hasOwn(sample.values, param.name)
      ? { ...sample.values[param.name] } : { type: 'string', value: '' })
  }
  activeDescription.value = sample.description
}
loadSample()
const clearAll = () => {
  rawSql.value = ''
  activeDescription.value = ''
  settingsVisible.value = false
}
const changeType = (name: string) => {
  const entry = values[name]
  if (entry.type === 'boolean' && !['true', 'false'].includes(entry.value)) entry.value = 'false'
  if (['date', 'datetime'].includes(entry.type)) {
    // 类型切换不填入今天，也不把任意文本当成日期。
    const pattern = entry.type === 'date' ? /^\d{4}-\d{2}-\d{2}$/ : /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/
    if (!pattern.test(entry.value)) entry.value = ''
  }
}
const result = computed(() => {
  const literals = Object.create(null)
  for (const [name, entry] of Object.entries(values)) {
    literals[name] = { ...entry, type: ['date', 'datetime'].includes(entry.type) ? 'string' : entry.type }
  }
  return fillSql(scan.value, literals)
})
const output = computed(() => result.value.ok && rawSql.value.trim() ? result.value.sql : '')
const parts = computed<Part[]>(() => {
  if (!scan.value.ok) return []
  const list: Part[] = []
  let cursor = 0
  for (const occurrence of scan.value.occurrences || []) {
    list.push({ text: scan.value.source.slice(cursor, occurrence.start) })
    list.push({ name: occurrence.name, raw: occurrence.raw })
    cursor = occurrence.end
  }
  list.push({ text: scan.value.source.slice(cursor) })
  return list
})
// 仅作展示着色；替换区间始终由 scanSql 决定。Vue 文本插值避免 SQL 被当作 HTML。
const keywords = new Set('select from where and or insert into values update set delete order by asc desc limit offset in is not null true false like concat as between join left right on group having distinct'.split(' '))
const highlight = (text: string) => {
  const pattern = /(--[^\n]*|[/][*][\s\S]*?(?:[*][/]|$)|'(?:''|[^'])*'|"(?:""|[^"])*"|`[^`]*`|#\{[^}]*\}|\b[a-zA-Z_][\w.]*\b|\b\d+(?:\.\d+)?\b)/g
  const tokens: { text: string; kind: string }[] = []
  let cursor = 0
  for (const match of text.matchAll(pattern)) {
    if (match.index! > cursor) tokens.push({ text: text.slice(cursor, match.index), kind: '' })
    const word = match[0]
    const kind = word.startsWith('--') || word.startsWith('/*') ? 'sql-comment'
      : /^["'`]/.test(word) ? 'sql-string' : word.startsWith('#{') ? 'sql-param'
        : keywords.has(word.toLowerCase()) ? 'sql-keyword' : /^\d/.test(word) ? 'sql-number' : ''
    tokens.push({ text: word, kind })
    cursor = match.index! + word.length
  }
  if (cursor < text.length) tokens.push({ text: text.slice(cursor), kind: '' })
  return tokens
}
const copyText = async (text: string) => {
  if (!text) return
  let holder: HTMLTextAreaElement | undefined
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text)
    else {
      holder = document.createElement('textarea')
      holder.value = text
      holder.style.position = 'fixed'
      holder.style.opacity = '0'
      document.body.appendChild(holder)
      holder.select()
      if (!document.execCommand('copy')) throw new Error('系统未允许复制')
    }
    Message.success('已复制')
  } catch (error) {
    Message.error(`复制失败：${error}`)
  } finally { holder?.remove() }
}
</script>

<style scoped>
.sql-fill-page { height: 100%; min-height: 0; display: flex; flex-direction: column; gap: 12px; overflow: auto; }
.page-heading { text-align: center; flex-shrink: 0; }
.page-heading h2 { margin: 0 0 5px; color: var(--color-text-1); font-size: 20px; font-weight: 600; }
.page-heading > span, .sample-description { font-size: 12px; color: var(--color-text-3); }
.sample-toolbar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; flex-shrink: 0; }
.toolbar-label { font-size: 12px; color: var(--color-text-2); }
.sample-select { width: 220px; }
.sample-description { flex: 1; min-width: 200px; line-height: 1.5; }
.sql-workspace { flex: 1; min-height: 600px; display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr); gap: 16px; }
.sql-card { display: flex; flex-direction: column; min-width: 0; min-height: 0; padding: 12px; border: 1px solid var(--color-border-2); border-radius: 10px; background: var(--color-bg-2); box-shadow: 0 2px 12px rgb(0 0 0 / 4%); }
.card-heading { display: flex; justify-content: space-between; align-items: center; gap: 8px; border-bottom: 1px solid var(--color-border-2); margin-bottom: 12px; padding-bottom: 8px; flex-shrink: 0; }
.card-heading h3 { display: flex; align-items: center; gap: 8px; margin: 0; color: var(--color-text-1); font-size: 14px; font-weight: 600; }
.card-heading small { color: var(--color-text-3); font-size: 12px; font-weight: 400; }
.step { display: inline-grid; place-items: center; width: 23px; height: 23px; border-radius: 6px; background: rgb(var(--primary-1)); color: rgb(var(--primary-6)); font: 11px monospace; }
.result-step { background: rgb(var(--success-1)); color: rgb(var(--success-6)); }
.source-editor { flex: 1; min-height: 0; }
.right-column { display: grid; grid-template-rows: minmax(0, 1.8fr) minmax(0, 1fr); min-width: 0; min-height: 0; gap: 16px; }
.code-surface { flex: 1; min-height: 0; overflow: auto; margin: 0; padding: 14px; border-radius: 6px; background: #1a1b26; color: #c0caf5; font: 13px/26px Consolas, Monaco, monospace; tab-size: 2; }
.inline-sql, .result-sql { white-space: pre-wrap; overflow-wrap: anywhere; }
.sql-keyword { color: #ff79c6; }
.sql-comment { color: #8392be; font-style: italic; }
.sql-string { color: #f1fa8c; }
.sql-param { color: #8be9fd; }
.sql-number { color: #bd93f9; }
.param-slot { display: inline-block; width: 142px; margin: 1px 2px; vertical-align: middle; line-height: 24px; }
.param-number { width: 105px; }
.param-date { width: 155px; }
.param-datetime { width: 208px; }
.param-boolean { width: 92px; }
.param-null { width: auto; }
.param-slot :deep(.arco-input-wrapper), .param-slot :deep(.arco-select-view), .param-slot :deep(.arco-picker) { width: 100%; box-sizing: border-box; background: #282a3a; border: 1px solid #4b5069; border-radius: 3px; color: #f8f8f2; min-height: 24px; height: 24px; padding: 0 7px; }
.param-slot :deep(input) { color: #f8f8f2; font: 12px Consolas, Monaco, monospace; }
.param-slot :deep(input::placeholder) { color: #929fc6; }
.param-slot :deep(.arco-select-view-value), .param-slot :deep(.arco-picker-suffix), .param-slot :deep(.arco-select-view-arrow-icon) { color: #c0caf5; }
.param-slot :deep(.arco-picker-input) { width: 100%; }
.null-value { color: #bd93f9; padding: 0 6px; border-bottom: 1px dashed #666c91; }
.card-footer { flex-shrink: 0; margin-top: 10px; font-size: 11px; color: var(--color-text-3); line-height: 1.6; }
.result-actions { display: flex; align-items: center; gap: 8px; }
.live-status { color: rgb(var(--success-6)); font-size: 11px; white-space: nowrap; }
.live-status.invalid { color: var(--color-text-3); }
.scope-note { flex-shrink: 0; font-size: 11px; line-height: 1.6; margin: 10px 0 0; padding: 6px 8px; background: var(--color-fill-1); color: var(--color-text-3); border-left: 2px solid rgb(var(--warning-6)); }
.empty-state, .result-placeholder { color: #929fc6; }
.scan-errors, .result-placeholder[role=alert] { color: #ffb4b4; }
.error-row { margin-top: 8px; }
.settings-note { color: var(--color-text-3); font-size: 12px; line-height: 1.6; }
.type-settings { max-height: 55vh; overflow: auto; }
.type-setting-row { display: grid; grid-template-columns: minmax(0, 1fr) 190px; align-items: center; gap: 12px; padding: 10px 0; border-bottom: 1px solid var(--color-border-2); }
.param-name { min-width: 0; overflow-wrap: anywhere; }
.param-name small { display: block; margin-top: 4px; color: var(--color-text-3); font-size: 11px; }
.type-select { width: 190px; min-width: 0; }
@media (max-width: 1000px) {
  .sql-workspace { grid-template-columns: 1fr; min-height: auto; flex: none; }
  .source-card { height: 430px; }
  .right-column { grid-template-rows: 470px 300px; }
}
</style>
