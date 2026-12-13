<template>
  <Modal
    :visible="visible"
    :width="780"
    :footer="false"
    :mask-closable="false"
    title="执行 SQL · MySQL"
    unmount-on-close
    @cancel="close"
  >
    <div v-if="!hasApi" class="desktop-only" data-testid="mysql-no-desktop">
      <Alert type="warning">当前不是桌面端（没有 pywebview），执行链路只在桌面端可用；浏览器里只能填充和复制。</Alert>
    </div>
    <template v-else>
      <div class="conn-row">
        <span class="row-label">连接</span>
        <Select
          v-model="selectedId"
          class="conn-select"
          placeholder="新建连接"
          allow-clear
          data-testid="mysql-profile-select"
          @change="applyProfile"
        >
          <Option v-for="profile in profiles" :key="profile.id" :value="profile.id">{{ profile.name }}</Option>
        </Select>
        <Button size="small" @click="loadProfiles">刷新</Button>
        <Button size="small" status="danger" :disabled="!selectedId" @click="removeProfile">删除该配置</Button>
      </div>

      <div class="form-grid">
        <label class="field"><span>主机</span><Input v-model="form.host" placeholder="127.0.0.1" aria-label="MySQL 主机" /></label>
        <label class="field"><span>端口</span><Input v-model="form.port" placeholder="3306" aria-label="MySQL 端口" /></label>
        <label class="field"><span>用户</span><Input v-model="form.user" placeholder="root" aria-label="MySQL 用户" /></label>
        <label class="field"><span>密码</span><Input v-model="form.password" :placeholder="keepPassword ? '留空沿用已保存密码' : '密码（本机无密码账户可留空）'" aria-label="MySQL 密码" /></label>
        <label class="field"><span>数据库</span><Input v-model="form.database" placeholder="可留空" aria-label="MySQL 数据库" /></label>
        <label class="field"><span>连接名</span><Input v-model="form.name" placeholder="保存时自动生成" aria-label="MySQL 连接名" /></label>
      </div>

      <div class="ssl-row">
        <span class="row-label">SSL</span>
        <Select v-model="form.sslMode" class="ssl-select" aria-label="SSL 模式" @change="onSslChange">
          <Option value="auto">自动（驱动优先加密，不校验）</Option>
          <Option value="require">强制加密（不校验证书）</Option>
          <Option value="verify">校验证书链</Option>
        </Select>
        <Input
          v-if="form.sslMode !== 'auto'"
          v-model="form.sslCa"
          class="ssl-ca"
          placeholder="CA 证书路径（留空用系统内置）"
          aria-label="CA 证书路径"
        />
      </div>
      <p class="ssl-note">{{ sslNote }}</p>

      <div class="conn-actions">
        <Button size="small" :loading="testing" :disabled="testing || saving" @click="testConn">测试连接</Button>
        <Button size="small" :loading="saving" :disabled="testing || saving" @click="saveProfile">保存配置</Button>
        <span class="conn-hint">密码用本地主密钥 AES-256-GCM 加密后存本机，列表不回密码；保存表在 ~/.pyflow/sqlfill.sqlite3。</span>
      </div>
      <div v-if="connNote" class="conn-note" :class="connNote.ok ? 'ok' : 'bad'" role="status">{{ connNote.text }}</div>

      <div class="exec-head">
        <strong>要执行的 SQL</strong>
        <span class="exec-kind" :class="{ write: writeSql }">{{ sqlKindLabel }}</span>
      </div>
      <pre class="exec-sql" data-testid="mysql-sql-preview">{{ sqlPreview }}</pre>
      <div class="exec-actions">
        <Button type="primary" :loading="running" :disabled="running || !sql.trim()" data-testid="mysql-exec-btn" @click="run">
          {{ writeSql ? '确认并执行（立即提交）' : '执行' }}
        </Button>
        <span class="exec-hint">一次只执行一条语句；非查询语句执行后立即提交，无法回滚；结果最多显示 {{ maxRowsLabel }} 行。</span>
      </div>

      <div v-if="result" class="result-wrap" data-testid="mysql-result">
        <div class="result-meta">
          <span :class="result.ok ? 'ok' : 'bad'">{{ result.ok ? summary : result.error }}</span>
        </div>
        <div v-if="result.ok && result.columns && result.columns.length" class="result-table">
          <table>
            <thead><tr><th v-for="column in result.columns" :key="column.name">{{ column.name }}</th></tr></thead>
            <tbody>
              <tr v-for="(row, index) in result.rows" :key="index">
                <td v-for="(cell, cellIndex) in row" :key="cellIndex" :title="cellTitle(cell)">{{ display(cell) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-else-if="result.ok" class="no-rows">
          执行成功，无结果集<template v-if="result.applied && !isDdl(result.keyword)">，影响 {{ result.affectedRows }} 行</template>。
        </div>
        <div v-if="result.ok && result.truncated" class="truncate-note">结果超过 {{ result.maxRows }} 行，只显示前 {{ result.maxRows }} 行。</div>
      </div>
    </template>
  </Modal>
</template>

<script setup>
import { computed, reactive, ref, watch } from 'vue'
import { Message, Modal as ArcoModal } from '@arco-design/web-vue'

const props = defineProps({ visible: Boolean, sql: { type: String, default: '' } })
const emit = defineEmits(['update:visible'])

const MAX_ROWS_LABEL = 500
const maxRowsLabel = MAX_ROWS_LABEL
const apiOf = () => window.pywebview?.api
const hasApi = ref(false)
const profiles = ref([])
const selectedId = ref('')
const testing = ref(false)
const saving = ref(false)
const running = ref(false)
const keepPassword = ref(false)
const connNote = ref(null)
const result = ref(null)
const form = reactive({ host: '', port: '3306', user: 'root', password: '', database: '', name: '', sslMode: 'auto', sslCa: '' })

const sqlPreview = computed(() => {
  const text = String(props.sql || '').trim()
  if (!text) return '（当前没有填充结果）'
  return text.length > 400 ? `${text.slice(0, 400)}…` : text
})

const sqlBody = computed(() => String(props.sql || '').replace(/^\s*(?:--[^\n]*\n|#[^\n]*\n|#[^\n]*$|\/\*[\s\S]*?\*\/|\s)*/, '').trim())
const writeSql = computed(() => !/^(select|show|desc|describe|explain|help)\b/i.test(sqlBody.value))
const sqlKindLabel = computed(() => writeSql.value ? '非查询语句 · 需确认' : '查询语句')

const SSL_NOTES = {
  auto: '默认：驱动先尝试 TLS，服务端不支持就退回明文；不校验证书。',
  require: '强制 TLS，证书不校验：能防窃听，防不了中间人。',
  verify: '校验证书链，不校验主机名（IP 直连场景够用）；CA 留空则用系统内置证书。',
}
const sslNote = computed(() => SSL_NOTES[form.sslMode] || '')
const onSslChange = () => { if (form.sslMode === 'auto') form.sslCa = '' }

const close = () => emit('update:visible', false)

const display = (cell) => {
  if (cell === null || cell === undefined) return 'NULL'
  return String(cell)
}
const cellTitle = (cell) => {
  const text = cell === null || cell === undefined ? 'NULL' : String(cell)
  return text.length > 80 ? text.slice(0, 80) : text
}
const ddlKeywords = ['create', 'alter', 'drop', 'truncate', 'rename', 'grant', 'revoke']
const isDdl = (keyword) => ddlKeywords.includes(String(keyword || '').toLowerCase())

const summary = computed(() => {
  const value = result.value
  if (!value || !value.ok) return ''
  const parts = [`${value.kind === 'write' ? '已提交' : '查询完成'}`, `${value.elapsedMs}ms`]
  if (value.columns?.length) parts.push(`${value.rowCount} 行`)
  else if (isDdl(value.keyword)) parts.push('结构变更已生效')
  else parts.push(`影响 ${value.affectedRows} 行`)
  return parts.join(' · ')
})

const formPayload = (confirmWrite = false) => ({
  profileId: selectedId.value || '',
  host: form.host, port: form.port, user: form.user, password: form.password,
  database: form.database, sslMode: form.sslMode, sslCa: form.sslCa,
  sql: props.sql, confirmWrite,
})

const loadProfiles = async () => {
  const api = apiOf()
  if (typeof api?.mysqlProfiles !== 'function') return
  const res = await api.mysqlProfiles()
  if (res?.ok) profiles.value = res.profiles || []
  else if (res?.error) Message.error(res.error)
}

const applyProfile = (id) => {
  const profile = profiles.value.find(item => item.id === id)
  keepPassword.value = false
  if (!profile) {
    Object.assign(form, { host: '', port: '3306', user: 'root', password: '', database: '', name: '', sslMode: 'auto', sslCa: '' })
    return
  }
  Object.assign(form, {
    host: profile.host, port: String(profile.port), user: profile.user,
    password: '', database: profile.database || '', name: profile.name,
    sslMode: profile.sslMode || 'auto', sslCa: profile.sslCa || '',
  })
  keepPassword.value = Boolean(profile.hasPassword)
  connNote.value = null
}

const testConn = async () => {
  testing.value = true
  connNote.value = null
  try {
    const res = await apiOf().mysqlTest(formPayload())
    if (res?.ok) {
      connNote.value = { ok: true, text: `连接成功：MySQL ${res.serverVersion} · ${res.elapsedMs}ms` }
    } else {
      connNote.value = { ok: false, text: res?.error || '连接失败' }
    }
  } catch (ex) {
    connNote.value = { ok: false, text: String(ex) }
  } finally {
    testing.value = false
  }
}

const saveProfile = async () => {
  saving.value = true
  connNote.value = null
  try {
    const res = await apiOf().mysqlProfileSave({
      id: selectedId.value || '',
      name: form.name,
      host: form.host, port: form.port, user: form.user, password: form.password,
      database: form.database, sslMode: form.sslMode, sslCa: form.sslCa,
      keepPassword: Boolean(selectedId.value) && !form.password.trim(),
    })
    if (!res?.ok) {
      connNote.value = { ok: false, text: res?.error || '保存失败' }
      return
    }
    connNote.value = { ok: true, text: '连接配置已保存' }
    await loadProfiles()
    selectedId.value = res.id
    applyProfile(res.id)
  } catch (ex) {
    connNote.value = { ok: false, text: String(ex) }
  } finally {
    saving.value = false
  }
}

const removeProfile = async () => {
  if (!selectedId.value) return
  const res = await apiOf().mysqlProfileDelete(selectedId.value)
  if (!res?.ok) {
    connNote.value = { ok: false, text: res?.error || '删除失败' }
    return
  }
  selectedId.value = ''
  applyProfile('')
  connNote.value = null
  await loadProfiles()
}

const doExec = async (confirmWrite) => {
  running.value = true
  try {
    const res = await apiOf().mysqlExec(formPayload(confirmWrite))
    if (!res?.ok && !res?.needConfirm) {
      result.value = { ok: false, error: res?.error || '执行失败' }
    } else if (res?.ok) {
      result.value = res
      // use 的作用只在本次连接里，连接用完即关；把库名写回弹框，后续执行才真的连这个库
      if (res.currentDatabase) {
        form.database = res.currentDatabase
        connNote.value = { ok: true, text: `已切换到库 ${res.currentDatabase}，后续执行都连这个库` }
      }
    }
    return res
  } catch (ex) {
    result.value = { ok: false, error: String(ex) }
    return { ok: false, error: String(ex) }
  } finally {
    running.value = false
  }
}

const run = async () => {
  if (!props.sql.trim()) {
    Message.warning('当前没有可执行的 SQL')
    return
  }
  result.value = null
  const first = await doExec(false)
  if (first?.needConfirm) {
    ArcoModal.confirm({
      title: '确认执行非查询语句',
      content: `首关键字 ${String(first.keyword || '').toUpperCase()}：执行后立即提交，无法回滚。确定执行？`,
      okText: '执行并提交',
      cancelText: '取消',
      onOk: async () => { await doExec(true) },
    })
    return
  }
}

watch(() => props.visible, (visible) => {
  if (!visible) return
  hasApi.value = typeof apiOf()?.mysqlExec === 'function'
  connNote.value = null
  result.value = null
  if (hasApi.value) loadProfiles()
}, { immediate: true })
</script>

<style scoped>
.desktop-only { padding: 8px 0 16px; }
.conn-row { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; }
.row-label { font-size: 13px; color: #4b5563; }
.conn-select { width: 260px; }
.form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 12px; }
.field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: #6b7280; }
.field span { padding-left: 2px; }
.ssl-row { display: flex; align-items: center; gap: 8px; margin-top: 10px; }
.ssl-select { width: 260px; }
.ssl-ca { flex: 1; }
.ssl-note { margin: 6px 0 0; font-size: 12px; color: #6b7280; line-height: 1.5; }
.conn-actions { display: flex; align-items: center; gap: 8px; margin-top: 10px; }
.conn-hint { font-size: 12px; color: #6b7280; line-height: 1.5; }
.conn-note { margin-top: 8px; padding: 6px 10px; border-radius: 4px; font-size: 12px; }
.conn-note.ok { background: #f0f9eb; color: #1d7a3e; }
.conn-note.bad { background: #fff2f0; color: #c0392b; }
.exec-head { display: flex; align-items: baseline; gap: 10px; margin: 16px 0 6px; }
.exec-kind { font-size: 12px; color: #1d7a3e; }
.exec-kind.write { color: #c0392b; font-weight: 600; }
.exec-sql { max-height: 140px; overflow: auto; padding: 10px 12px; margin: 0; background: #f7f8fa; border: 1px solid #e5e7eb; border-radius: 6px; font-family: 'JetBrains Mono', Consolas, monospace; font-size: 12px; line-height: 1.6; white-space: pre-wrap; word-break: break-all; color: #1f2328; }
.exec-actions { display: flex; align-items: center; gap: 10px; margin-top: 10px; }
.exec-hint { font-size: 12px; color: #6b7280; }
.result-wrap { margin-top: 14px; border-top: 1px dashed #e5e7eb; padding-top: 10px; }
.result-meta { font-size: 12px; margin-bottom: 8px; }
.result-meta .ok { color: #1d7a3e; }
.result-meta .bad { color: #c0392b; }
.result-table { max-height: 320px; overflow: auto; border: 1px solid #e5e7eb; border-radius: 6px; }
.result-table table { width: 100%; border-collapse: collapse; font-size: 12px; }
.result-table th { position: sticky; top: 0; background: #f7f8fa; text-align: left; padding: 6px 10px; border-bottom: 1px solid #e5e7eb; white-space: nowrap; }
.result-table td { padding: 6px 10px; border-bottom: 1px solid #f0f1f3; max-width: 240px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.no-rows { font-size: 12px; color: #4b5563; }
.truncate-note { margin-top: 6px; font-size: 12px; color: #b26a00; }
</style>
