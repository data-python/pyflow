<template>
  <section class="sql-fill-page">
    <header class="page-heading">
      <h2>{{ label }} SQL 挖空填充工具</h2>
      <span>在 SQL 占位处填值，实时查看替换结果</span>
    </header>
    <div class="tab-strip" role="tablist" aria-label="SQL 页签">
      <div class="tab-scroll">
        <div v-for="tab in tabs" :key="tab.id" class="sql-tab" :class="{ active: tab.id === activeTabId }" role="tab" :aria-selected="tab.id === activeTabId" @click="activateTab(tab)" @dblclick="beginRename(tab)">
          <input v-if="renamingId === tab.id" v-model="renamingTitle" class="tab-rename" maxlength="50" aria-label="页签名" @click.stop @keydown.enter.prevent="commitRename" @keydown.esc.prevent="cancelRename" @blur="commitRename" />
          <span v-else class="tab-title" :title="`${tab.title}（双击重命名）`">{{ tab.title }}</span>
          <span v-if="tab.dirty" class="tab-dirty" aria-label="未保存"></span>
          <button class="tab-close" type="button" :aria-label="`关闭 ${tab.title}`" title="关闭页签" @click.stop="closeTab(tab)">×</button>
        </div>
      </div>
      <Button size="mini" class="tab-add" @click="createTab">+ 新建页签</Button>
      <span class="tab-hint">双击名字可重命名</span>
    </div>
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
            <Button type="text" size="small" :disabled="dynamicMode ? !dynamicParams.length : !scan.ok || !scan.params.length" @click="settingsVisible = true">类型设置</Button>
          </header>
          <div v-if="dynamicMode || (scan.ok && rawSql.trim())" class="inline-sql code-surface" aria-label="SQL 占位填参">
            <template v-for="(part, index) in displayParts" :key="index">
              <span v-if="part.name && part.entry" class="param-slot" :class="`param-${part.entry.type}`" :title="`${part.raw} · ${typeLabel(part.entry.type)}`">
                <span v-if="part.entry.type === 'null'" class="null-value" :aria-label="part.name">NULL</span>
                <Select v-else-if="part.entry.type === 'boolean'" v-model="part.entry.value" :aria-label="part.name" size="mini" @change="scheduleSave"><Option value="true">TRUE</Option><Option value="false">FALSE</Option></Select>
                <DatePicker v-else-if="['date', 'datetime'].includes(part.entry.type)" :model-value="part.entry.value || undefined" :show-time="part.entry.type === 'datetime'" :format="dateFormat(part.entry.type)" :value-format="dateFormat(part.entry.type)" :aria-label="part.name" :placeholder="part.name" size="mini" allow-clear @update:model-value="part.entry.value = String($event ?? ''); scheduleSave()" />
                <Input v-else v-model="part.entry.value" :placeholder="part.name" :input-attrs="{ 'aria-label': part.name, inputmode: part.entry.type === 'number' ? 'decimal' : 'text' }" size="mini" @input="scheduleSave" />
              </span>
              <template v-else><span v-for="(token, i) in highlight(part.text || '')" :key="i" :class="token.kind">{{ token.text }}</span></template>
            </template>
          </div>
          <div v-if="dynamicMode" class="dynamic-fill" aria-label="动态模板条件">
            <div class="dynamic-head">
              <strong>动态模板</strong>
              <span>能算的条件已自动算；算不了的默认关，开关由你定</span>
            </div>
            <div class="dyn-conditions">
              <div v-for="node in dynamicNodes" :key="node.id" class="dyn-row">
                <div class="dyn-meta">
                  <code>{{ node.kind === 'choose' ? 'choose' : node.test }}</code>
                  <small>第 {{ node.line }} 行 · {{ stateLabel(node.id) }}</small>
                </div>
                <Switch v-if="node.kind === 'if'" v-model="decisions[node.id]" size="small" @change="touch(node.id)" />
                <Select v-else v-model="decisions[node.id]" size="mini" class="dyn-branch" @change="touch(node.id)">
                  <Option value="">自动选</Option>
                  <Option v-for="(when, index) in node.whens" :key="index" :value="index">when {{ when.test }}</Option>
                  <Option value="otherwise">otherwise</Option>
                </Select>
              </div>
            </div>
            <div v-if="foreachNodes.length" class="foreach-editor">
              <div class="foreach-title">循环行编辑器 <small>你给几行就展开几行，不猜集合内容</small></div>
              <div v-for="node in foreachNodes" :key="node.id" class="foreach-block">
                <div class="foreach-head">
                  <code>{{ node.item }} in {{ node.collection }}</code>
                  <small>第 {{ node.line }} 行 · {{ (rows[node.id] || []).length }} 行</small>
                  <Button size="mini" @click="addRow(node)">+ 行</Button>
                  <Button size="mini" status="danger" :disabled="!(rows[node.id] || []).length" @click="removeRow(node)">− 行</Button>
                </div>
                <div v-if="node.fields.length" class="foreach-columns">
                  <span class="foreach-num"></span>
                  <span v-for="field in node.fields" :key="field" class="foreach-col">
                    <code>{{ field === '__self' ? node.item : field }}</code>
                    <Select :model-value="rows[node.id][0]?.[field]?.type" size="mini" class="foreach-type" :aria-label="`${field === '__self' ? node.item : field} 类型`" @change="(value) => syncFieldType(node, field, value)">
                      <Option v-for="type in types" :key="type.value" :value="type.value">{{ type.label }}</Option>
                    </Select>
                  </span>
                </div>
                <div v-for="(row, r) in rows[node.id]" :key="r" class="foreach-row">
                  <span class="foreach-num">{{ r + 1 }}</span>
                  <span v-for="field in node.fields" :key="field" class="foreach-cell">
                    <Select v-if="row[field].type === 'boolean'" v-model="row[field].value" size="mini" :aria-label="`${node.id}-${r}-${field}`" @change="scheduleSave"><Option value="true">true</Option><Option value="false">false</Option></Select>
                    <Input v-else-if="row[field].type !== 'null'" v-model="row[field].value" size="mini" :placeholder="field === '__self' ? node.item : field" :input-attrs="{ 'aria-label': `${node.id}-${r}-${field}` }" @input="scheduleSave" />
                    <span v-else class="dyn-null">NULL</span>
                  </span>
                </div>
                <div v-if="!node.fields.length" class="foreach-no-fields">循环体没有参数，只按行数重复文本</div>
              </div>
            </div>
            <div class="dyn-all-params">
              <div class="dyn-all-title">全部参数 <small>含当前被条件挡住的，先在这填也能把条件翻开</small></div>
              <div v-for="param in dynamicParams" :key="param" class="dyn-param-row">
                <code class="dyn-param-name">{{ param }}</code>
                <Select v-model="values[param].type" size="mini" class="dyn-type" :aria-label="`${param} 类型`" @change="changeType(param)">
                  <Option v-for="type in types" :key="type.value" :value="type.value">{{ type.label }}</Option>
                </Select>
                <Input v-if="values[param].type !== 'null'" v-model="values[param].value" size="mini" class="dyn-value" :placeholder="param" :input-attrs="{ 'aria-label': param }" @input="scheduleSave" />
                <span v-else class="dyn-null">NULL</span>
              </div>
            </div>
          </div>
          <div v-if="!dynamicMode && !scan.ok" class="scan-errors code-surface" role="alert">
            <strong>请先调整原始 SQL</strong>
            <div v-for="(error, index) in scan.errors" :key="index" class="error-row">{{ error.message }}（位置 {{ error.offset }}）</div>
          </div>
          <div v-else-if="!dynamicMode && !rawSql.trim()" class="empty-state code-surface">选择一个示例，或在左侧粘贴含 #{参数} 的静态 SQL。</div>
          <footer class="card-footer">
            <template v-if="wrappedTag">
              <span data-testid="wrapped-tag">已按整条 &lt;{{ wrappedTag }}&gt; 解析：外壳剥掉，行号仍对回原文</span>
              <br>
            </template>
            <template v-if="dynamicMode">{{ dynamicParams.length }} 个参数 · {{ dynamicNodes.length }} 个条件 · 支持 if / choose / where / set / trim / foreach / sql / include</template>
            <template v-else>{{ scan.params.length }} 个参数 · {{ scan.occurrences?.length || 0 }} 处占位
              <span v-if="scan.params.some(param => param.count > 1)"> · 同名输入框自动联动</span></template>
          </footer>
        </section>
        <section class="sql-card result-card">
          <header class="card-heading">
            <h3><span class="step result-step">03</span>填充后的 SQL</h3>
            <div class="result-actions"><span class="live-status" :class="{ invalid: !result.ok }">{{ liveStatus }}</span><Button type="text" size="small" :disabled="!output" @click="execVisible = true">执行</Button><Button type="text" size="small" :disabled="!output" @click="copyText(output)">复制结果</Button></div>
          </header>
          <div v-if="output && identifierUsed" class="identifier-warning" role="alert">本 SQL 含原样插入的标识符（identifier），未加引号、未转义；执行前请自查。</div>
          <div v-if="output && backslashWarn" class="identifier-warning" role="alert">字符串值含反斜杠：MySQL 默认模式会把 \ 当转义符（NO_BACKSLASH_ESCAPES=OFF 时值会变），本工具不自动转义。</div>
          <pre v-if="output" class="result-sql code-surface" aria-label="填充结果" data-testid="sql-output"><span v-for="(token, index) in highlight(output)" :key="index" :class="token.kind">{{ token.text }}</span></pre>
          <div v-if="dynamicMode && output && dynamicResult.assumptions.length" class="assumption-list" aria-label="假设清单">
            <strong>假设清单</strong>
            <div v-for="item in dynamicResult.assumptions" :key="item.id" class="assumption-row">
              <span class="assumption-test">{{ item.test }}</span>
              <span class="assumption-state" :class="item.state">{{ assumptionText(item) }}</span>
            </div>
          </div>
          <div v-if="!output" class="code-surface result-placeholder" :role="resultErrors.length ? 'alert' : undefined"><template v-if="resultErrors.length"><div v-for="(error, index) in resultErrors" :key="index">{{ error.message }}</div></template><span v-else>填充结果会显示在这里</span></div>
          <p class="scope-note">{{ dynamicMode ? '动态模板：if / choose 求值、where / set / trim 收敛、foreach 与 -- @for 按你给的行展开、sql / include 片段复用（片段内 ${name} 由 <property> 换掉）；其余 ${} 尚未支持（Beetl 为 -- @where / -- @trim）。' : '仅替换静态占位符；不执行 SQL，也不计算动态条件或循环。默认按 MySQL 默认模式双写反斜杠；NO_BACKSLASH_ESCAPES 或 PostgreSQL / Oracle 请在“类型设置”里关闭。' }}</p>
        </section>
      </div>
    </div>
    <Modal v-model:visible="settingsVisible" title="参数类型设置" :footer="false" :width="560">
      <div class="mysql-mode-row">
        <Switch v-model="mysqlEscape" size="small" aria-label="MySQL 默认模式" @change="scheduleSave" />
        <div class="mysql-mode-text">
          <strong>MySQL 默认模式</strong>
          <small>开启时字符串里的 \ 输出为 \\（MySQL 默认 sql_mode 下值才不变形）。NO_BACKSLASH_ESCAPES 或 PostgreSQL / Oracle 请关闭。</small>
        </div>
      </div>
      <p class="settings-note">手动选择类型；日期与时间作为字符串生成。数字按原文保留，空文本生成 ''。标识符按原文插入、不加引号，只允许字母、数字、_、$ 与点号分段（如 u.user_name、u.*）。</p>
      <div class="type-settings">
        <div v-for="param in settingParams" :key="param.name" class="type-setting-row">
          <div class="param-name"><code>{{ param.name }}</code><small>{{ param.count }} 处{{ param.spec ? ` · ${param.spec}` : '' }}</small></div>
          <div class="type-select"><Select v-model="values[param.name].type" :aria-label="`${param.name} 类型`" @change="changeType(param.name)">
            <Option v-for="type in types" :key="type.value" :value="type.value">{{ type.label }}</Option>
          </Select></div>
        </div>
      </div>
    </Modal>
    <MysqlConnectDialog v-model:visible="execVisible" :sql="output || ''" />
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowReactive, watch } from 'vue'
import { Message } from '@arco-design/web-vue'
import SqlSourceEditor from './SqlSourceEditor.vue'
import MysqlConnectDialog from './MysqlConnectDialog.vue'
import { fillSql, scanSql } from '../pages/sqlFill.js'
import { evaluateCondition, parseTemplate, renderSegments } from '../pages/sqlDynamic.js'
import { unwrapSql } from '../core/sqlfill.js'

type Entry = { type: string; value: string }
type Sample = { id: string; label: string; description: string; sql: string; values: Record<string, Entry> }
type Part = { name?: string; raw?: string; text?: string }
const props = defineProps<{ mode: string; samples: Sample[]; hint: string }>()
const label = computed(() => props.mode === 'mybatis' ? 'MyBatis' : 'BeetlSQL')
const types = [
  { value: 'string', label: '文本 string' }, { value: 'number', label: '数字 number' },
  { value: 'date', label: '日期 date' }, { value: 'datetime', label: '日期时间 datetime' },
  { value: 'boolean', label: '布尔 boolean' }, { value: 'null', label: '空值 NULL' },
  { value: 'identifier', label: '标识符 identifier' },
]
const typeLabel = (type: string) => types.find(item => item.value === type)?.label
const dateFormat = (type: string) => type === 'datetime' ? 'YYYY-MM-DD HH:mm:ss' : 'YYYY-MM-DD'
const rawSql = ref('')
const sampleId = ref(props.samples[0]?.id)
const activeDescription = ref('')
// 参数名可以是 __proto__，每个条目独立响应，避免代理的内置键跳过深层跟踪。
const values = shallowReactive<Record<string, Entry>>(Object.create(null))
const settingsVisible = ref(false)
const execVisible = ref(false)
// 粘贴整条 <select>…</select> 时只剥一层外壳再解析：外壳那段换成等长空白，
// 所以下面所有 node.offset 与行号仍然对着 rawSql 原文。
const unwrapped = computed(() => props.mode === 'mybatis'
  ? unwrapSql(rawSql.value)
  : { sql: rawSql.value, statement: '', prefix: '' })
const unwrapError = computed(() => unwrapped.value.error || null)
const wrappedTag = computed(() => unwrapped.value.statement || '')
const parsedSql = computed(() => unwrapError.value ? rawSql.value : unwrapped.value.sql)
const stripShellPrefix = (text: string) => {
  const prefix = unwrapped.value.prefix
  if (!prefix || !text) return text
  const body = text.startsWith(prefix) ? text.slice(prefix.length) : text
  return body.replace(/^[ \t\r\n]+/, '')
}
const scan = computed(() => scanSql(parsedSql.value, props.mode))
const dynamicParsed = computed(() => parseTemplate(parsedSql.value, props.mode))
type DynNode = { id: string; kind: string; test: string; line: number; whens: { test: string }[] }
const collect = (nodes: any[], visit: (node: any) => void) => {
  for (const node of nodes || []) {
    visit(node)
    collect(node.children, visit)
    collect(node.elseChildren || [], visit)
    for (const when of node.whens || []) collect(when.children, visit)
    if (node.otherwise) collect(node.otherwise.children, visit)
  }
}
const dynamicNodes = computed<DynNode[]>(() => {
  const list: DynNode[] = []
  const source = dynamicParsed.value.source
  collect(dynamicParsed.value.program?.children, (node) => {
    if (node.kind !== 'if' && node.kind !== 'choose') return
    list.push({
      id: node.id, kind: node.kind, test: node.test,
      line: source.slice(0, node.offset).split('\n').length,
      whens: node.whens || [],
    })
  })
  return list
})
const foreachNodes = computed(() => {
  const list: { id: string; item: string; collection: string; fields: string[]; line: number }[] = []
  const source = dynamicParsed.value.source
  collect(dynamicParsed.value.program?.children, (node) => {
    if (node.kind !== 'foreach' && node.kind !== 'for') return
    const fields: string[] = []
    collect(node.children, (child) => {
      if (child.kind !== 'param') return
      const parts = child.name.split('.')
      const field = parts[0] === node.item ? (parts.length > 1 ? parts.slice(1).join('.') : '__self') : ''
      if (field && !fields.includes(field)) fields.push(field)
    })
    list.push({
      id: node.id, item: node.item, collection: node.collection || 'list', fields,
      line: source.slice(0, node.offset).split('\n').length,
    })
  })
  return list
})
const itemPrefixes = computed(() => foreachNodes.value.map(node => node.item))
const dynamicParams = computed<string[]>(() => {
  const names: string[] = []
  collect(dynamicParsed.value.program?.children, (node) => {
    if (node.kind !== 'param' || names.includes(node.name)) return
    const parts = node.name.split('.')
    if (itemPrefixes.value.includes(parts[0])) return
    names.push(node.name)
  })
  return names
})
const dynamicParamCounts = computed(() => {
  const counts: Record<string, number> = Object.create(null)
  collect(dynamicParsed.value.program?.children, (node) => {
    if (node.kind === 'param') counts[node.name] = (counts[node.name] || 0) + 1
  })
  return counts
})
const dynamicShape = computed(() => {
  let count = 0
  collect(dynamicParsed.value.program?.children, (node) => {
    if (node.kind !== 'text' && node.kind !== 'param') count += 1
  })
  return count
})
const dynamicMode = computed(() => dynamicParsed.value.ok && dynamicShape.value > 0)
const rows = shallowReactive<Record<string, any[]>>(Object.create(null))
const makeRow = (node: { fields: string[] }) => {
  const row: Record<string, any> = {}
  for (const field of node.fields) row[field] = reactive({ type: 'string', value: '' })
  return row
}
const resetRows = () => {
  for (const id of Object.keys(rows)) delete rows[id]
  for (const node of foreachNodes.value) rows[node.id] = [makeRow(node)]
}
const addRow = (node: any) => {
  // shallowReactive 只跟踪到第一层，整组替换才能让行数变化触发重算
  rows[node.id] = [...(rows[node.id] || []), makeRow(node)]
  scheduleSave()
}
const removeRow = (node: any) => {
  if (!rows[node.id]?.length) return
  rows[node.id] = rows[node.id].slice(0, -1)
  scheduleSave()
}
const syncFieldType = (node: any, field: string, type: string) => {
  for (const row of rows[node.id] || []) {
    if (!row[field]) row[field] = reactive({ type, value: '' })
    row[field].type = type
    if (type === 'boolean' && !['true', 'false'].includes(row[field].value)) row[field].value = 'false'
    if (['date', 'datetime'].includes(type) && !row[field].value) row[field].value = ''
  }
  scheduleSave()
}
// 行编辑器：用户给几行就展开几行，不替用户造集合内容
watch(foreachNodes, (nodes) => {
  const alive = new Set(nodes.map(node => node.id))
  for (const id of Object.keys(rows)) if (!alive.has(id)) delete rows[id]
  for (const node of nodes) {
    if (!rows[node.id]) rows[node.id] = [makeRow(node)]
  }
}, { immediate: true, flush: 'sync' })
const rowValues = computed(() => {
  const out: Record<string, any[]> = Object.create(null)
  for (const node of foreachNodes.value) {
    out[node.id] = (rows[node.id] || []).map(row => {
      const fields: Record<string, any> = Object.create(null)
      for (const field of node.fields) fields[field] = row[field] ? { ...row[field] } : { type: 'string', value: '' }
      return fields
    })
  }
  return out
})
const decisions = shallowReactive<Record<string, any>>(Object.create(null))
const touched = ref<string[]>([])
// 目标 MySQL 默认配置（NO_BACKSLASH_ESCAPES 关闭）时，反斜杠必须双写才能保持原值
const mysqlEscape = ref(true)
const literalValues = () => {
  const literals: Record<string, Entry> = Object.create(null)
  for (const [name, entry] of Object.entries(values)) {
    literals[name] = { ...entry, type: ['date', 'datetime'].includes(entry.type) ? 'string' : entry.type }
  }
  return literals
}
const dynamicResult = computed(() => renderSegments(dynamicParsed.value, { values: literalValues(), decisions: activeDecisions.value, rows: rowValues.value, escapeBackslash: mysqlEscape.value }))
const activeDecisions = computed(() => {
  const picked: Record<string, any> = Object.create(null)
  for (const id of touched.value) {
    const value = decisions[id]
    if (value === '' || value === undefined) continue
    picked[id] = value
  }
  return picked
})
watch([scan, dynamicParams], ([current, dynamicNames]) => {
  const alive = new Set([...current.params.map(param => param.name), ...dynamicNames])
  for (const name of Object.keys(values)) {
    if (!alive.has(name)) delete values[name]
  }
  for (const name of alive) {
    if (!values[name]) values[name] = reactive({ type: 'string', value: '' })
  }
}, { flush: 'sync' })
// 条件默认值随源码重建：if 按当前参数先算一遍，算不了就关；choose 走自动
watch(dynamicNodes, (nodes) => {
  const alive = new Set(nodes.map(node => node.id))
  for (const id of Object.keys(decisions)) if (!alive.has(id)) delete decisions[id]
  touched.value = touched.value.filter(id => alive.has(id))
  for (const node of nodes) {
    if (Object.hasOwn(decisions, node.id)) continue
    if (node.kind === 'if') {
      decisions[node.id] = evaluateCondition(node.test, literalValues()).state === 'true'
    } else {
      decisions[node.id] = ''
    }
  }
}, { immediate: true, flush: 'sync' })
// 参数变化后同步未手动干预的开关，避免显示与实际渲染不一致
watch(dynamicResult, (current) => {
  const kinds = new Map(dynamicNodes.value.map(node => [node.id, node.kind]))
  for (const item of current.assumptions) {
    if (item.manual || touched.value.includes(item.id)) continue
    if (kinds.get(item.id) !== 'if') continue
    decisions[item.id] = item.action === 'keep'
  }
}, { flush: 'sync', deep: true })
const touch = (id: string) => { if (!touched.value.includes(id)) touched.value = [...touched.value, id]; scheduleSave() }
const assumptionOf = (id: string) => dynamicResult.value.assumptions.find(item => item.id === id)
const stateLabel = (id: string) => {
  const item = assumptionOf(id)
  if (!item) return dynamicNodes.value.find(node => node.id === id)?.kind === 'choose' ? '已命中 when 分支' : '未参与'
  if (item.state === 'unknown') return '无法判定'
  if (item.state === 'none') return '未命中'
  return item.state === 'true' ? '条件成立' : '条件不成立'
}
const assumptionText = (item: { state: string; action: string; manual: boolean }) => {
  if (item.state === 'rows') return `用户给的 ${item.action} 行`
  if (item.state === 'unknown') {
    if (item.action === 'otherwise') return '判不了，走 otherwise'
    if (/^\d+$/.test(item.action)) return `判不了，手动选第 ${Number(item.action) + 1} 个 when`
    return item.action === 'keep' ? '判不了，手动保留' : '判不了，默认删除'
  }
  if (item.state === 'none') return '没有分支命中，未输出'
  const base = item.action === 'keep' ? '成立，保留' : '不成立，删除'
  return item.manual ? `${base}（手动）` : base
}
const loadSample = () => {
  const sample = props.samples.find(item => item.id === sampleId.value)
  if (!sample) return
  for (const name of Object.keys(values)) delete values[name]
  for (const id of Object.keys(decisions)) delete decisions[id]
  touched.value = []
  resetRows()
  rawSql.value = sample.sql
  // 相同示例重复加载时 computed scan 不一定重新触发。
  for (const name of [...scan.value.params.map(param => param.name), ...dynamicParams.value]) {
    values[name] = reactive(Object.hasOwn(sample.values, name)
      ? { ...sample.values[name] } : { type: 'string', value: '' })
  }
  activeDescription.value = sample.description
}
loadSample()
type TabMeta = { id: string; title: string; dirty: boolean; version: number }
const tabs = ref<TabMeta[]>([])
const activeTabId = ref('')
const renamingId = ref('')
const renamingTitle = ref('')
const restoring = ref(false)
const tabReady = ref(false)
const tabCache = new Map<string, any>()
let disposed = false
let saveTimer: ReturnType<typeof setTimeout> | null = null
let savePromise: Promise<void> = Promise.resolve()
let localSeq = 0
let switchToken = 0
const apiOf = () => (window as any).pywebview?.api
const hasStore = () => typeof apiOf()?.sqlfillTabs === 'function'
const nodeKeyOf = (node: { kind: string; offset: number }) => `${node.kind}@${node.offset}`
const emptyState = () => ({
  version: 1, rawSql: '', sampleId: props.samples[0]?.id || '', activeDescription: '',
  mysqlEscape: true, values: {}, decisions: {}, touched: [], rows: {},
})
const captureState = () => {
  const decisionKeys = new Map(dynamicNodes.value.map(node => [node.id, nodeKeyOf(node)]))
  return {
    version: 1,
    rawSql: rawSql.value,
    sampleId: sampleId.value,
    activeDescription: activeDescription.value,
    mysqlEscape: mysqlEscape.value,
    values: Object.fromEntries(Object.entries(values).map(([name, entry]) => [name, { type: entry.type, value: entry.value }])),
    decisions: Object.fromEntries(Object.entries(decisions).flatMap(([id, value]) => {
      const key = decisionKeys.get(id)
      return key ? [[key, value]] : []
    })),
    touched: touched.value.map(id => decisionKeys.get(id)).filter(Boolean),
    rows: Object.fromEntries(foreachNodes.value.map(node => [nodeKeyOf(node),
      (rows[node.id] || []).map(row => Object.fromEntries(Object.entries(row).map(([field, entry]: [string, any]) => [field, { type: entry.type, value: entry.value }])))]))
  }
}
const applyState = (state: any) => {
  restoring.value = true
  try {
    rawSql.value = typeof state?.rawSql === 'string' ? state.rawSql : ''
    sampleId.value = props.samples.some(sample => sample.id === state?.sampleId) ? state.sampleId : props.samples[0]?.id
    activeDescription.value = typeof state?.activeDescription === 'string' ? state.activeDescription : ''
    mysqlEscape.value = state?.mysqlEscape !== false
    settingsVisible.value = false
    // rawSql 的同步 watcher 已按新 SQL 建好默认参数，这里只把保存值覆盖回去
    const alive = new Set([...scan.value.params.map(param => param.name), ...dynamicParams.value])
    for (const name of Object.keys(values)) if (!alive.has(name)) delete values[name]
    for (const name of alive) {
      const saved = state?.values?.[name]
      values[name] = reactive(saved && typeof saved === 'object'
        ? { type: String(saved.type || 'string'), value: saved.value == null ? '' : String(saved.value) }
        : { type: 'string', value: '' })
    }
    const decisionKeys = new Map(dynamicNodes.value.map(node => [nodeKeyOf(node), node.id]))
    const touchedIds: string[] = []
    for (const key of Array.isArray(state?.touched) ? state.touched : []) {
      const id = decisionKeys.get(key)
      if (id && !touchedIds.includes(id)) touchedIds.push(id)
    }
    touched.value = touchedIds
    for (const node of dynamicNodes.value) {
      const key = nodeKeyOf(node)
      if (state?.decisions && Object.hasOwn(state.decisions, key)) decisions[node.id] = state.decisions[key]
    }
    for (const node of foreachNodes.value) {
      const savedRows = state?.rows?.[nodeKeyOf(node)]
      if (!Array.isArray(savedRows)) continue
      rows[node.id] = savedRows.map((savedRow: any) => {
        const row = makeRow(node)
        for (const field of node.fields) {
          const saved = savedRow?.[field]
          if (saved && typeof saved === 'object') {
            row[field].type = String(saved.type || 'string')
            row[field].value = saved.value == null ? '' : String(saved.value)
          }
        }
        return row
      })
    }
  } finally { restoring.value = false }
}
const queueSave = () => {
  if (!tabReady.value) return savePromise
  const id = activeTabId.value
  const tab = tabs.value.find(item => item.id === id)
  if (!id || !tab) return savePromise
  const payload = captureState()
  const version = tab.version
  tabCache.set(id, payload)
  if (!hasStore()) { tab.dirty = false; return savePromise }
  savePromise = savePromise.then(async () => {
    const res = await apiOf().sqlfillTabSave(props.mode, id, payload)
    if (!res?.ok) throw new Error(res?.error || '保存页签失败')
    if (version === tab.version) tab.dirty = false
  }).catch((error: any) => { Message.error(`保存页签失败：${error?.message || error}`) })
  return savePromise
}
const scheduleSave = () => {
  if (!tabReady.value || restoring.value || disposed) return
  const tab = tabs.value.find(item => item.id === activeTabId.value)
  if (tab) { tab.version += 1; tab.dirty = true }
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => { saveTimer = null; queueSave() }, 600)
}
const flushSave = () => {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null }
  return queueSave()
}
const loadTabState = async (id: string, token = switchToken) => {
  let payload = tabCache.get(id)
  if (!payload && hasStore()) {
    const res = await apiOf().sqlfillTabGet(props.mode, id)
    if (token !== switchToken) return false
    if (!res?.ok) throw new Error(res?.error || '读取页签失败')
    payload = res.tab.payload
    tabCache.set(id, payload)
  }
  activeTabId.value = id
  applyState(payload || emptyState())
  return true
}
const activateTab = async (tab: TabMeta) => {
  if (!tabReady.value || tab.id === activeTabId.value) return
  if (renamingId.value) cancelRename()
  await flushSave()
  const token = ++switchToken
  try {
    if (!await loadTabState(tab.id, token)) return
    if (hasStore()) void apiOf().sqlfillTabActive(props.mode, tab.id)
  } catch (error: any) {
    Message.error(`切换页签失败：${error?.message || error}`)
  }
}
const nextTabTitle = () => {
  let index = tabs.value.length + 1
  while (tabs.value.some(tab => tab.title === `未命名 ${index}`)) index += 1
  return `未命名 ${index}`
}
const createTab = async () => {
  if (!tabReady.value) return
  if (renamingId.value) cancelRename()
  await flushSave()
  const payload = emptyState()
  try {
    let id = ''
    let title = nextTabTitle()
    if (hasStore()) {
      const created = await apiOf().sqlfillTabCreate(props.mode, title, payload)
      if (!created?.ok) throw new Error(created?.error || '新建页签失败')
      id = created.tab.id
      title = created.tab.title
    } else {
      id = `local-${++localSeq}`
    }
    tabs.value = [...tabs.value, { id, title, dirty: false, version: 0 }]
    tabCache.set(id, payload)
    activeTabId.value = id
    applyState(payload)
    if (hasStore()) void apiOf().sqlfillTabActive(props.mode, id)
  } catch (error: any) {
    Message.error(`新建页签失败：${error?.message || error}`)
  }
}
const closeTab = async (tab: TabMeta) => {
  if (!tabReady.value) return
  if (renamingId.value === tab.id) cancelRename()
  await flushSave()
  if (tabs.value.length === 1) {
    const payload = emptyState()
    tabCache.set(tab.id, payload)
    applyState(payload)
    scheduleSave()
    return
  }
  const index = tabs.value.findIndex(item => item.id === tab.id)
  try {
    let nextId = ''
    if (hasStore()) {
      const res = await apiOf().sqlfillTabDelete(props.mode, tab.id)
      if (!res?.ok) throw new Error(res?.error || '删除页签失败')
      nextId = res.nextActiveId
    }
    tabs.value = tabs.value.filter(item => item.id !== tab.id)
    tabCache.delete(tab.id)
    if (!nextId || !tabs.value.some(item => item.id === nextId)) {
      nextId = tabs.value[Math.max(0, index - 1)]?.id || tabs.value[0].id
    }
    if (activeTabId.value === tab.id) {
      const token = ++switchToken
      if (!await loadTabState(nextId, token)) return
      if (hasStore()) void apiOf().sqlfillTabActive(props.mode, nextId)
    }
  } catch (error: any) {
    Message.error(`关闭页签失败：${error?.message || error}`)
  }
}
const beginRename = (tab: TabMeta) => {
  renamingId.value = tab.id
  renamingTitle.value = tab.title
  nextTick(() => {
    const input = document.querySelector('.tab-rename') as HTMLInputElement | null
    input?.focus()
    input?.select()
  })
}
const cancelRename = () => { renamingId.value = ''; renamingTitle.value = '' }
const commitRename = async () => {
  const id = renamingId.value
  if (!id) return
  const tab = tabs.value.find(item => item.id === id)
  const previous = tab?.title || ''
  const title = renamingTitle.value.trim().slice(0, 50)
  renamingId.value = ''
  renamingTitle.value = ''
  if (!tab) return
  if (!title) { Message.warning('页签名不能为空'); return }
  if (title === previous) return
  tab.title = title
  if (!hasStore()) return
  try {
    const res = await apiOf().sqlfillTabRename(props.mode, tab.id, title)
    if (!res?.ok) throw new Error(res?.error || '重命名失败')
  } catch (error: any) {
    tab.title = previous
    Message.error(`重命名失败：${error?.message || error}`)
  }
}
let waitTimer: any = null
const waitForStore = () => new Promise<boolean>((resolve) => {
  if (hasStore()) return resolve(true)
  let tries = 0
  const tick = () => {
    waitTimer = null
    // 组件已卸载时停止轮询：测试环境拆掉 jsdom 后再 tick 会撞到 window 不存在
    if (disposed) return resolve(false)
    if (hasStore()) return resolve(true)
    if (++tries > 10) return resolve(false)
    waitTimer = setTimeout(tick, 150)
  }
  window.addEventListener('pywebviewready', () => resolve(hasStore()), { once: true })
  tick()
})
const startLocalTab = () => {
  const id = `local-${++localSeq}`
  tabs.value = [{ id, title: '默认', dirty: false, version: 0 }]
  activeTabId.value = id
  tabCache.set(id, captureState())
  tabReady.value = true
}
const initializeTabs = async () => {
  if (hasStore()) {
    const res = await apiOf().sqlfillTabs(props.mode)
    if (!res?.ok) throw new Error(res?.error || '读取页签失败')
    if (!res.tabs?.length) {
      const payload = captureState()
      const created = await apiOf().sqlfillTabCreate(props.mode, '默认', payload)
      if (!created?.ok) throw new Error(created?.error || '新建页签失败')
      tabs.value = [{ id: created.tab.id, title: created.tab.title, dirty: false, version: 0 }]
      activeTabId.value = created.tab.id
      tabCache.set(created.tab.id, payload)
    } else {
      tabs.value = res.tabs.map((item: any) => ({ id: item.id, title: item.title, dirty: false, version: 0 }))
      const active = res.activeId && tabs.value.some(item => item.id === res.activeId) ? res.activeId : tabs.value[0].id
      const got = await apiOf().sqlfillTabGet(props.mode, active)
      if (!got?.ok) throw new Error(got?.error || '读取页签失败')
      activeTabId.value = active
      tabCache.set(active, got.tab.payload)
      applyState(got.tab.payload)
      if (res.activeId !== active) void apiOf().sqlfillTabActive(props.mode, active)
    }
  } else {
    const id = `local-${++localSeq}`
    tabs.value = [{ id, title: '默认', dirty: false, version: 0 }]
    activeTabId.value = id
    tabCache.set(id, captureState())
  }
  tabReady.value = true
}
onMounted(async () => {
  if (!await waitForStore()) { startLocalTab(); return }
  try {
    await initializeTabs()
  } catch (error: any) {
    Message.error(`恢复页签失败：${error?.message || error}`)
    if (!tabs.value.length) startLocalTab()
    tabReady.value = true
  }
})
onBeforeUnmount(() => {
  disposed = true
  if (waitTimer) { clearTimeout(waitTimer); waitTimer = null }
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null }
  // 走同一保存队列，避免直接写库插队覆盖队列里更新的状态
  if (tabReady.value && hasStore()) void queueSave()
})
watch(rawSql, scheduleSave, { flush: 'sync' })
watch([sampleId, activeDescription, mysqlEscape], scheduleSave, { flush: 'sync' })
const clearAll = () => {
  rawSql.value = ''
  activeDescription.value = ''
  settingsVisible.value = false
  for (const id of Object.keys(decisions)) delete decisions[id]
  touched.value = []
  resetRows()
}
const changeType = (name: string) => {
  const entry = values[name]
  if (entry.type === 'boolean' && !['true', 'false'].includes(entry.value)) entry.value = 'false'
  if (['date', 'datetime'].includes(entry.type)) {
    // 类型切换不填入今天，也不把任意文本当成日期。
    const pattern = entry.type === 'date' ? /^\d{4}-\d{2}-\d{2}$/ : /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/
    if (!pattern.test(entry.value)) entry.value = ''
  }
  scheduleSave()
}
const result = computed(() => fillSql(scan.value, literalValues(), { escapeBackslash: mysqlEscape.value }))
const resultParams = computed(() => dynamicMode.value
  ? (dynamicResult.value.segments || []).filter(part => part.kind === 'param' && part.entry).map(part => part.entry)
  : (scan.value.params || []).map(param => values[param.name]).filter(Boolean))
const identifierUsed = computed(() => resultParams.value.some(entry => entry.type === 'identifier' && String(entry.value ?? '').trim()))
const backslashUsed = computed(() => resultParams.value.some(entry => entry.type === 'string' && String(entry.value ?? '').includes('\\')))
const backslashWarn = computed(() => backslashUsed.value && !mysqlEscape.value)
const resultErrors = computed(() => {
  if (unwrapError.value) return [unwrapError.value]
  return dynamicMode.value ? dynamicResult.value.errors : result.value.errors
})
const liveStatus = computed(() => {
  if (unwrapError.value) return '语句外壳不完整'
  const ready = dynamicMode.value ? dynamicResult.value.ok : result.value.ok
  return ready && rawSql.value.trim() ? '实时更新' : '等待有效输入'
})
const output = computed(() => {
  if (!rawSql.value.trim() || unwrapError.value) return ''
  if (dynamicMode.value) return dynamicResult.value.ok ? stripShellPrefix(dynamicResult.value.sql) : ''
  return result.value.ok ? stripShellPrefix(result.value.sql) : ''
})
const parts = computed<Part[]>(() => {
  if (!scan.value.ok) return []
  const list: Part[] = []
  let cursor = 0
  for (const occurrence of scan.value.occurrences || []) {
    const text = scan.value.source.slice(cursor, occurrence.start)
    list.push({ text: list.length ? text : stripShellPrefix(text) })
    list.push({ name: occurrence.name, raw: occurrence.raw })
    cursor = occurrence.end
  }
  list.push({ text: scan.value.source.slice(cursor) })
  return list
})
const entryOfPart = (segment: any) => {
  if (segment.row) {
    return rows[segment.row.nodeId]?.[segment.row.rowIndex]?.[segment.row.field]
  }
  return values[segment.name]
}
const displayParts = computed<any[]>(() => {
  if (!dynamicMode.value) {
    return parts.value.map(part => part.name ? { ...part, entry: values[part.name] } : part)
  }
  return dynamicResult.value.segments.map(segment => segment.kind === 'param'
    ? { name: segment.name, raw: segment.raw, entry: entryOfPart(segment) }
    : { text: segment.text })
})
const settingParams = computed(() => {
  if (!dynamicMode.value) return scan.value.params
  return dynamicParams.value.map(name => ({ name, count: dynamicParamCounts.value[name] || 0, spec: '' }))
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
.tab-strip { display: flex; align-items: center; gap: 8px; flex-shrink: 0; min-height: 32px; padding-bottom: 2px; border-bottom: 1px solid var(--color-border-2); }
.tab-scroll { display: flex; align-items: center; gap: 4px; min-width: 0; overflow-x: auto; scrollbar-width: thin; }
.sql-tab { display: flex; align-items: center; gap: 6px; flex: 0 0 auto; max-width: 220px; padding: 5px 8px; border: 1px solid transparent; border-radius: 6px 6px 0 0; color: var(--color-text-2); cursor: pointer; font-size: 12px; user-select: none; }
.sql-tab:hover { background: var(--color-fill-1); }
.sql-tab.active { border-color: var(--color-border-2); border-bottom-color: var(--color-bg-2); background: var(--color-bg-2); color: var(--color-text-1); font-weight: 600; }
.tab-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tab-rename { width: 130px; height: 22px; padding: 0 4px; border: 1px solid rgb(var(--primary-5)); border-radius: 4px; background: var(--color-bg-2); color: var(--color-text-1); font-size: 12px; }
.tab-dirty { flex-shrink: 0; width: 6px; height: 6px; border-radius: 50%; background: rgb(var(--warning-6)); }
.tab-close { padding: 2px; border: 0; background: transparent; color: var(--color-text-3); cursor: pointer; font-size: 14px; line-height: 1; }
.tab-close:hover { color: rgb(var(--danger-6)); }
.tab-add { flex-shrink: 0; }
.tab-hint { flex-shrink: 0; color: var(--color-text-3); font-size: 11px; }
.page-heading h2 { margin: 0 0 5px; color: var(--color-text-1); font-size: 20px; font-weight: 600; }
.page-heading > span, .sample-description { font-size: 12px; color: var(--color-text-3); }
.sample-toolbar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; flex-shrink: 0; }
.toolbar-label { font-size: 12px; color: var(--color-text-2); }
.sample-select { width: 220px; }
.sample-description { flex: 1; min-width: 200px; line-height: 1.5; }
.sql-workspace { flex: 1; min-height: 600px; display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr); gap: 16px; }
.sql-card { overflow: auto; display: flex; flex-direction: column; min-width: 0; min-height: 0; padding: 12px; border: 1px solid var(--color-border-2); border-radius: 10px; background: var(--color-bg-2); box-shadow: 0 2px 12px rgb(0 0 0 / 4%); }
.card-heading { display: flex; justify-content: space-between; align-items: center; gap: 8px; border-bottom: 1px solid var(--color-border-2); margin-bottom: 12px; padding-bottom: 8px; flex-shrink: 0; }
.card-heading h3 { display: flex; align-items: center; gap: 8px; margin: 0; color: var(--color-text-1); font-size: 14px; font-weight: 600; }
.card-heading small { color: var(--color-text-3); font-size: 12px; font-weight: 400; }
.step { display: inline-grid; place-items: center; width: 23px; height: 23px; border-radius: 6px; background: rgb(var(--primary-1)); color: rgb(var(--primary-6)); font: 11px monospace; }
.result-step { background: rgb(var(--success-1)); color: rgb(var(--success-6)); }
.source-editor { flex: 1; min-height: 0; }
.right-column { display: grid; grid-template-rows: minmax(0, 1.6fr) minmax(0, 1.25fr); min-width: 0; min-height: 0; gap: 16px; }
.code-surface { flex: 1; min-height: 0; overflow: auto; margin: 0; padding: 14px; border-radius: 6px; background: #1a1b26; color: #c0caf5; font: 13px/26px Consolas, Monaco, monospace; tab-size: 2; }
.inline-sql, .result-sql { white-space: pre-wrap; overflow-wrap: anywhere; }
.inline-sql { flex: 1 1 auto; min-height: 170px; }
.sql-keyword { color: #ff79c6; }
.sql-comment { color: #8392be; font-style: italic; }
.sql-string { color: #f1fa8c; }
.sql-param { color: #8be9fd; }
.sql-number { color: #bd93f9; }
.param-slot { display: inline-block; width: 152px; margin: 1px 2px; vertical-align: middle; line-height: 24px; }
.param-number { width: 105px; }
.param-identifier { width: 150px; border-color: #d97706; background: #fffbeb; }
.param-date { width: 168px; }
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
.dynamic-fill { flex: 0 0 auto; display: flex; flex-direction: column; gap: 8px; }
.dynamic-head { display: flex; align-items: baseline; gap: 8px; flex-shrink: 0; }
.foreach-editor { flex-shrink: 0; display: flex; flex-direction: column; gap: 6px; padding-top: 8px; border-top: 1px dashed var(--color-border-2); }
.foreach-title { color: var(--color-text-2); font-size: 12px; }
.foreach-title small { color: var(--color-text-3); font-size: 11px; margin-left: 4px; }
.foreach-block { display: flex; flex-direction: column; gap: 4px; padding: 6px 8px; border: 1px solid var(--color-border-2); border-radius: 6px; background: var(--color-fill-1); }
.foreach-head { display: flex; align-items: center; gap: 8px; }
.foreach-head code { color: var(--color-text-1); font-size: 11px; }
.foreach-head small { flex: 1; color: var(--color-text-3); font-size: 11px; }
.foreach-columns { display: grid; grid-template-columns: 18px repeat(auto-fit, minmax(120px, 1fr)); gap: 6px; align-items: center; }
.foreach-col { display: flex; align-items: center; gap: 4px; min-width: 0; }
.foreach-col code { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--color-text-3); font-size: 11px; }
.foreach-type { width: 104px; flex-shrink: 0; }
.foreach-row { display: grid; grid-template-columns: 18px repeat(auto-fit, minmax(120px, 1fr)); gap: 6px; align-items: center; }
.foreach-num { color: var(--color-text-3); font-size: 11px; text-align: right; }
.foreach-cell { min-width: 0; }
.foreach-no-fields { color: var(--color-text-3); font-size: 11px; }
.dyn-all-params { flex-shrink: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px 12px; padding-top: 8px; border-top: 1px dashed var(--color-border-2); }
.dyn-all-title { grid-column: 1 / -1; color: var(--color-text-2); font-size: 12px; }
.dyn-all-title small { color: var(--color-text-3); font-size: 11px; margin-left: 4px; }
.dynamic-head strong { color: var(--color-text-1); font-size: 13px; }
.dynamic-head span { color: var(--color-text-3); font-size: 12px; }
.dyn-conditions { flex-shrink: 0; display: flex; flex-direction: column; gap: 6px; }
.dyn-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 3px 8px; border: 1px solid var(--color-border-2); border-radius: 6px; background: var(--color-fill-1); }
.dyn-meta { min-width: 0; }
.dyn-meta code { display: block; color: var(--color-text-1); font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dyn-meta small { color: var(--color-text-3); font-size: 11px; }
.dyn-branch { width: 190px; flex-shrink: 0; }
.dyn-params { flex-shrink: 0; display: flex; flex-direction: column; gap: 6px; padding-top: 4px; border-top: 1px dashed var(--color-border-2); }
.dyn-param-row { display: grid; grid-template-columns: minmax(0, 1fr) 104px minmax(0, 1fr); align-items: center; gap: 6px; }
.dyn-param-name { min-width: 0; overflow-wrap: anywhere; color: var(--color-text-1); font-size: 12px; }
.dyn-type, .dyn-value { width: 100%; min-width: 0; }
.dyn-null { color: var(--color-text-3); font-size: 12px; }
.mysql-mode-row { display: flex; gap: 10px; align-items: flex-start; padding: 8px 10px; margin-bottom: 10px; background: #f7f8fa; border-radius: 6px; }
.mysql-mode-text { display: flex; flex-direction: column; gap: 4px; }
.mysql-mode-text small { color: #6b7280; line-height: 1.5; }
.identifier-warning { margin: 10px 0 0; padding: 8px 10px; border: 1px solid #f0c36d; background: #fffbeb; color: #8a5a00; border-radius: 6px; font-size: 12px; }
.assumption-list { flex-shrink: 0; margin-top: 10px; padding: 8px 10px; border-left: 2px solid rgb(var(--warning-6)); background: var(--color-fill-1); font-size: 12px; }
.assumption-list strong { display: block; margin-bottom: 4px; color: var(--color-text-2); }
.assumption-row { display: flex; justify-content: space-between; gap: 10px; padding: 2px 0; color: var(--color-text-3); }
.assumption-test { min-width: 0; overflow-wrap: anywhere; font-family: Consolas, Monaco, monospace; }
.assumption-state { flex-shrink: 0; }
.assumption-state.true { color: rgb(var(--success-6)); }
.assumption-state.unknown { color: rgb(var(--warning-6)); }
@media (max-width: 1000px) {
  .tab-hint { display: none; }
  .sql-workspace { grid-template-columns: 1fr; min-height: auto; flex: none; }
  .source-card { height: 430px; }
  .right-column { grid-template-rows: 470px 300px; }
}
</style>
