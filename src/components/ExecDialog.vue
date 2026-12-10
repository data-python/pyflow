<template>
  <Modal
    :visible="visible"
    :width="640"
    :footer="false"
    :mask-closable="false"
    title="执行 SQL · MySQL"
    class="pyflow-exec-modal"
    unmount-on-close
    @cancel="close"
  >
    <div v-if="!hasApi" class="exec-empty" data-testid="exec-no-desktop">
      当前不是桌面端（没有 pywebview），执行链路只在桌面端可用。
    </div>
    <template v-else>
      <p v-if="purpose" class="exec-purpose" data-testid="exec-purpose">{{ purpose }}</p>

      <div class="exec-head">
        <strong>要执行的 SQL</strong>
        <span class="exec-kind" :class="{ write: isWrite }" data-testid="exec-kind">{{ kindLabel }}</span>
      </div>
      <pre class="exec-sql" data-testid="exec-sql-preview">{{ sqlPreview }}</pre>

      <div class="exec-conn">
        <span class="exec-label">连接</span>
        <Select
          v-model="selectedId"
          class="exec-select"
          size="small"
          placeholder="选已保存的连接，或直接在下面填"
          allow-clear
          data-testid="exec-profile-select"
          @change="applyProfile"
        >
          <Option v-for="profile in profiles" :key="profile.id" :value="profile.id">{{ profile.name }}</Option>
        </Select>
        <Button size="mini" :loading="loadingProfiles" @click="loadProfiles">刷新</Button>
      </div>

      <div class="exec-fields">
        <label class="exec-field"><span>主机</span><Input v-model="form.host" size="small" placeholder="127.0.0.1" :input-attrs="{ 'aria-label': '执行主机' }" /></label>
        <label class="exec-field"><span>端口</span><Input v-model="form.port" size="small" placeholder="3306" :input-attrs="{ 'aria-label': '执行端口' }" /></label>
        <label class="exec-field"><span>用户</span><Input v-model="form.user" size="small" placeholder="root" :input-attrs="{ 'aria-label': '执行用户' }" /></label>
        <label class="exec-field"><span>密码</span><Input v-model="form.password" size="small" type="password" :placeholder="keepPassword ? '留空沿用已保存密码' : '可留空'" :input-attrs="{ 'aria-label': '执行密码' }" /></label>
        <label class="exec-field exec-field--wide"><span>数据库</span><Input v-model="form.database" size="small" placeholder="可留空" :input-attrs="{ 'aria-label': '执行数据库' }" /></label>
      </div>

      <div v-if="gate.state.phase === 'confirming'" class="exec-confirm" data-testid="exec-confirm-bar">
        <span>
          首关键字 {{ gate.state.keyword.toUpperCase() }}：执行后立即提交、无法回滚，确认要执行吗？
        </span>
        <div class="exec-confirm-actions">
          <Button size="mini" data-testid="exec-confirm-back" @click="gate.decline()">再想想</Button>
          <Button size="mini" type="primary" status="danger" data-testid="exec-confirm" @click="accept">确认并提交</Button>
        </div>
      </div>

      <div class="exec-actions">
        <Button size="small" :disabled="running" data-testid="exec-cancel" @click="close">{{ done ? '关闭' : '取消' }}</Button>
        <Button
          v-if="!done"
          type="primary"
          size="small"
          :loading="running"
          :disabled="running || !props.sql.trim()"
          data-testid="exec-run"
          @click="run"
        >
          执行
        </Button>
      </div>

      <div v-if="result" class="exec-result" data-testid="exec-result">
        <div class="exec-meta" :class="result.ok ? 'ok' : 'bad'">{{ result.ok ? summary : (result.error || '执行失败') }}</div>
        <div v-if="result.ok && result.columns && result.columns.length" class="exec-table">
          <table>
            <thead><tr><th v-for="column in result.columns" :key="column.name">{{ column.name }}</th></tr></thead>
            <tbody>
              <tr v-for="(row, index) in result.rows" :key="index">
                <td v-for="(cell, cellIndex) in row" :key="cellIndex">{{ display(cell) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-else-if="result.ok" class="exec-none">
          执行成功，无结果集<template v-if="result.applied">，影响 {{ result.affectedRows }} 行</template>。
        </div>
        <div v-if="result.ok && result.truncated" class="exec-truncate">结果超过 {{ result.maxRows }} 行，只显示前 {{ result.maxRows }} 行。</div>
      </div>
    </template>
  </Modal>
</template>

<script setup>
import { computed, reactive, ref, watch } from 'vue'
import { Button, Input, Modal, Option, Select } from '@arco-design/web-vue'
import { createConfirmGate } from '../core/confirmGate.js'

const props = defineProps({
  visible: { type: Boolean, default: false },
  sql: { type: String, default: '' },
  purpose: { type: String, default: '' },
})
const emit = defineEmits(['update:visible', 'settle'])

const apiOf = () => window.pywebview?.api
const hasApi = ref(false)
const profiles = ref([])
const loadingProfiles = ref(false)
const selectedId = ref('')
const keepPassword = ref(false)
const done = ref(false)
const result = ref(null)
const form = reactive({ host: '', port: '3306', user: 'root', password: '', database: '' })

// 两段式确认的逻辑放在 core/confirmGate：本组件只负责渲染与把用户动作转成 gate 调用。
const gate = createConfirmGate({
  probe: () => apiOf().mysqlExec(payload(false)),
  commit: () => apiOf().mysqlExec(payload(true)),
})
const running = computed(() => gate.state.phase === 'running')

const sqlText = computed(() => String(props.sql || '').trim())
const sqlPreview = computed(() => {
  if (!sqlText.value) return '（没有可执行的 SQL）'
  return sqlText.value.length > 300 ? `${sqlText.value.slice(0, 300)}…` : sqlText.value
})

// 只做提示用：权威判定在后端 classify()，写语句仍由后端 needConfirm 拦住
const isWrite = computed(() => !/^(select|show|desc|describe|explain|help|with)\b/i.test(sqlText.value))
const kindLabel = computed(() => (isWrite.value ? '非查询语句 · 需二次确认' : '查询语句'))

const display = (cell) => (cell === null || cell === undefined ? 'NULL' : String(cell))

const summary = computed(() => {
  const value = result.value
  if (!value?.ok) return ''
  const parts = [value.kind === 'write' ? '已提交' : '查询完成', `${value.elapsedMs}ms`]
  if (value.columns?.length) parts.push(`${value.rowCount} 行`)
  else parts.push(`影响 ${value.affectedRows} 行`)
  return parts.join(' · ')
})

const loadProfiles = async () => {
  if (typeof apiOf()?.mysqlProfiles !== 'function') return
  loadingProfiles.value = true
  try {
    const res = await apiOf().mysqlProfiles()
    if (res?.ok) profiles.value = res.profiles || []
  } catch {
    profiles.value = []
  } finally {
    loadingProfiles.value = false
  }
}

const applyProfile = (id) => {
  const profile = profiles.value.find((item) => item.id === id)
  keepPassword.value = false
  if (!profile) {
    selectedId.value = ''
    Object.assign(form, { host: '', port: '3306', user: 'root', password: '', database: '' })
    return
  }
  Object.assign(form, {
    host: profile.host,
    port: String(profile.port),
    user: profile.user,
    password: '',
    database: profile.database || '',
  })
  keepPassword.value = Boolean(profile.hasPassword)
}

const payload = (confirmWrite) => ({
  profileId: selectedId.value || '',
  host: form.host,
  port: form.port,
  user: form.user,
  password: form.password,
  database: form.database,
  sql: props.sql,
  confirmWrite,
})

const settle = () => {
  emit('settle', result.value ? { result: result.value, connection: { host: form.host, database: form.database } } : null)
  emit('update:visible', false)
}

const close = () => settle()

const run = async () => {
  if (!sqlText.value || running.value) return
  result.value = null
  done.value = false
  await gate.start()
  applyState()
}

const accept = async () => {
  await gate.accept()
  applyState()
}

const applyState = () => {
  if (gate.state.error) {
    result.value = { ok: false, error: gate.state.error }
    done.value = false
    return
  }
  result.value = gate.state.result
  done.value = Boolean(gate.state.result?.ok)
}

watch(() => props.visible, async (visible) => {
  if (!visible) return
  hasApi.value = typeof apiOf()?.mysqlExec === 'function'
  result.value = null
  done.value = false
  gate.reset()
  keepPassword.value = false
  selectedId.value = ''
  Object.assign(form, { host: '', port: '3306', user: 'root', password: '', database: '' })
  profiles.value = []
  if (hasApi.value) await loadProfiles()
}, { immediate: true })
</script>

<style>
/* 与收集弹框同理：助手抽屉是 2002 的浮层，弹框要抬到它上面 */
.arco-modal-container.pyflow-exec-modal {
  z-index: 3000 !important;
}
</style>

<style scoped>
.exec-empty { padding: 8px 0 16px; font-size: 12px; color: #86909c; }
.exec-purpose { margin: 0 0 10px; padding: 6px 10px; font-size: 12px; line-height: 1.6; color: #4b5563; background: #f7f8fa; border-radius: 4px; }
.exec-head { display: flex; align-items: baseline; gap: 10px; margin-bottom: 6px; font-size: 13px; }
.exec-kind { font-size: 12px; color: #1d7a3e; }
.exec-kind.write { color: #c0392b; font-weight: 600; }
.exec-sql { max-height: 120px; overflow: auto; margin: 0 0 12px; padding: 8px 10px; font-family: 'JetBrains Mono', Consolas, monospace; font-size: 12px; line-height: 1.6; white-space: pre-wrap; word-break: break-all; color: #1f2328; background: #f7f8fa; border: 1px solid #e5e7eb; border-radius: 6px; }
.exec-conn { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
.exec-label { font-size: 12px; color: #4b5563; }
.exec-select { flex: 1; min-width: 0; }
.exec-fields { display: flex; flex-wrap: wrap; gap: 8px 10px; }
.exec-field { display: flex; flex: 1 1 180px; align-items: center; gap: 6px; font-size: 12px; color: #6b7280; }
.exec-field span { flex: 0 0 42px; }
.exec-field :deep(.arco-input-wrapper) { flex: 1 1 auto; min-width: 0; }
.exec-field--wide { flex: 2 1 240px; }
.exec-confirm { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin-top: 12px; padding: 8px 10px; font-size: 12px; line-height: 1.6; color: #c0392b; background: #fff2f0; border: 1px solid #ffd6d0; border-radius: 6px; }
.exec-confirm-actions { display: flex; gap: 8px; }
.exec-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px; }
.exec-result { margin-top: 14px; padding-top: 10px; border-top: 1px dashed #e5e7eb; }
.exec-meta { margin-bottom: 8px; font-size: 12px; }
.exec-meta.ok { color: #1d7a3e; }
.exec-meta.bad { color: #c0392b; }
.exec-table { max-height: 260px; overflow: auto; border: 1px solid #e5e7eb; border-radius: 6px; }
.exec-table table { width: 100%; border-collapse: collapse; font-size: 12px; }
.exec-table th { position: sticky; top: 0; padding: 6px 10px; text-align: left; white-space: nowrap; background: #f7f8fa; border-bottom: 1px solid #e5e7eb; }
.exec-table td { max-width: 220px; padding: 6px 10px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; border-bottom: 1px solid #f0f1f3; }
.exec-none { font-size: 12px; color: #4b5563; }
.exec-truncate { margin-top: 6px; font-size: 12px; color: #b26a00; }
</style>
