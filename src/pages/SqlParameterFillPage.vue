<template>
  <Alert type="info" closable>
    只填<strong>静态</strong> SQL 里的 <code>#{参数}</code>。遇到
    <code>&lt;if&gt;</code> / <code>&lt;where&gt;</code> / <code>&lt;foreach&gt;</code> / <code>${...}</code>
    或 BeetlSQL 的 <code>@{...}</code> / <code>@if</code> 一律报错，不猜条件、不剥标签。
    生成的是 MySQL 单引号字面量，要求目标会话启用 <code>NO_BACKSLASH_ESCAPES</code>；其它方言不自动兼容。
  </Alert>

  <div class="toolbar">
    <span class="label">来源</span>
    <RadioGroup v-model="mode" type="button" size="small" @change="rescan">
      <Radio value="mybatis">MyBatis</Radio>
      <Radio value="beetlsql">BeetlSQL</Radio>
    </RadioGroup>
    <Button size="small" @click="loadSample">示例</Button>
    <Button size="small" @click="clearAll">清空</Button>
    <span class="hint">{{ modeHint }}</span>
  </div>

  <Textarea
    v-model="rawSql"
    :rows="9"
    placeholder="粘贴日志或代码里的 SQL，例如：SELECT * FROM t WHERE id = #{id}"
    @input="scheduleScan"
  />

  <div v-if="scan && scan.ok" class="params">
    <div class="param-head">
      <span class="col-key">参数</span>
      <span class="col-type">类型</span>
      <span class="col-value">值</span>
      <span class="col-count">出现</span>
    </div>
    <div v-for="param of scan.params" :key="param.name" class="param-row">
      <span class="col-key" :title="param.spec ? `#{${param.name}} / ${param.spec}` : `#{${param.name}}`">
        {{ param.name }}
      </span>
      <Select v-model="values[param.name].type" size="small" class="col-type" @change="onEdit">
        <Option value="string">string</Option>
        <Option value="number">number</Option>
        <Option value="boolean">boolean</Option>
        <Option value="null">null</Option>
      </Select>
      <span class="col-value">
        <span v-if="valueOf(param.name).type === 'null'" class="null-text">NULL</span>
        <Select v-else-if="valueOf(param.name).type === 'boolean'" size="small"
                v-model="values[param.name].value" @change="onEdit">
          <Option value="true">TRUE</Option>
          <Option value="false">FALSE</Option>
        </Select>
        <Input v-else size="small" v-model="values[param.name].value"
               :placeholder="valueOf(param.name).type === 'number' ? '如 1001' : '字符串内容（可空）'"
               @input="onEdit" />
      </span>
      <span class="col-count">{{ param.count }} 处</span>
    </div>
  </div>

  <div v-if="scan && scan.errors.length" class="errors">
    <div v-for="(item, index) of scan.errors" :key="index" class="error-row">
      <Tag size="small" color="red">{{ item.kind }}</Tag>
      <span>{{ item.message }}</span>
      <span class="pos">@{{ item.offset }}</span>
    </div>
  </div>

  <div class="toolbar" style="margin-top: 10px;">
    <Button type="primary" :disabled="!scan || !scan.ok || !scan.params.length" @click="generate">
      生成 SQL
    </Button>
    <Button :disabled="!output" :loading="copying" @click="copy">复制</Button>
    <span v-if="scan && !scan.params.length && !scan.errors.length && rawSql.trim()" class="hint">
      没发现 #{...} 占位符
    </span>
    <span v-if="fillErrors.length" class="hint error-text">
      {{ fillErrors[0].message }}{{ fillErrors.length > 1 ? `（共 ${fillErrors.length} 处）` : '' }}
    </span>
  </div>

  <Textarea v-if="output" v-model="output" :rows="10" readonly class="output" />
</template>

<script setup>
import { computed, reactive, ref } from 'vue'
import { Message } from '@arco-design/web-vue'
import { MODES, fillSql, scanSql } from './sqlFill.js'

const SAMPLE = `SELECT id, user_name, create_time
FROM sys_user
WHERE tenant_id = #{tenantId,jdbcType=BIGINT}
  AND status = #{status,jdbcType=TINYINT}
  AND user_name LIKE CONCAT('%', #{keyword,jdbcType=VARCHAR}, '%')
ORDER BY id DESC LIMIT 20`

const mode = ref('mybatis')
const rawSql = ref('')
const scan = ref(null)
const values = reactive({})
const output = ref('')
const fillErrors = ref([])
const copying = ref(false)
let timer = null

const modeHint = computed(() =>
  mode.value === 'mybatis'
    ? 'MyBatis：支持 #{name} 与 #{name,jdbcType=...}，类型后缀会被忽略'
    : 'BeetlSQL：只接受 #{name}，带类型后缀或模板指令都会拒绝'
)

const valueOf = (name) => values[name] || { type: 'string', value: '' }

// 任何参数改动都作废上一次的输出，避免拿着旧 SQL 复制走
const onEdit = () => {
  output.value = ''
  fillErrors.value = []
}

const rescan = () => {
  const result = scanSql(rawSql.value, mode.value)
  scan.value = result
  output.value = ''
  fillErrors.value = []
  if (!result.ok) return

  // 重新扫描时保留已填的值，只补新出现的参数
  const alive = new Set(result.params.map((item) => item.name))
  for (const name of Object.keys(values)) {
    if (!alive.has(name)) delete values[name]
  }
  for (const param of result.params) {
    if (!values[param.name]) values[param.name] = { type: 'string', value: '' }
  }
}

const scheduleScan = () => {
  clearTimeout(timer)
  timer = setTimeout(rescan, 400)
}

const loadSample = () => {
  rawSql.value = SAMPLE
  rescan()
}

const clearAll = () => {
  rawSql.value = ''
  scan.value = null
  output.value = ''
  fillErrors.value = []
  for (const name of Object.keys(values)) delete values[name]
}

const generate = () => {
  const result = fillSql(scan.value, values)
  fillErrors.value = result.errors || []
  if (!result.ok) {
    output.value = ''
    return
  }
  output.value = result.sql
  Message.success('已生成，注意目标会话需启用 NO_BACKSLASH_ESCAPES')
}

const copy = async () => {
  copying.value = true
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(output.value)
    } else {
      const holder = document.createElement('textarea')
      holder.value = output.value
      document.body.appendChild(holder)
      holder.select()
      document.execCommand('copy')
      holder.remove()
    }
    Message.success('已复制')
  } catch (err) {
    Message.error(`复制失败：${err}`)
  } finally {
    copying.value = false
  }
}
</script>

<style scoped>
.toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 10px 0 8px;
}

.label {
  font-size: 12px;
  color: var(--color-text-2);
}

.hint {
  font-size: 12px;
  color: var(--color-text-3);
}

.error-text {
  color: rgb(var(--danger-6));
}

.params {
  margin-top: 10px;
  border: 1px solid var(--color-border-2);
  border-radius: 4px;
}

.param-head,
.param-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 10px;
  font-size: 12px;
}

.param-head {
  background: var(--color-fill-1);
  color: var(--color-text-2);
}

.param-row {
  border-top: 1px solid var(--color-border-2);
}

.col-key {
  width: 180px;
  font-family: var(--font-mono, monospace);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.col-type {
  width: 110px;
}

.col-value {
  flex: 1;
  min-width: 0;
}

.col-count {
  width: 56px;
  text-align: right;
  color: var(--color-text-3);
}

.null-text {
  color: var(--color-text-3);
  font-family: var(--font-mono, monospace);
}

.errors {
  margin-top: 8px;
  border: 1px solid rgb(var(--danger-6));
  border-radius: 4px;
  padding: 6px 10px;
  max-height: 150px;
  overflow: auto;
}

.error-row {
  display: flex;
  gap: 8px;
  align-items: baseline;
  font-size: 12px;
  padding: 2px 0;
}

.pos {
  color: var(--color-text-3);
  margin-left: auto;
}

.output {
  margin-top: 8px;
}
</style>
