<template>
  <section v-if="visible && bar !== 'hidden'" class="execbar" data-testid="exec-bar" aria-label="确认执行">
    <div v-if="!hasApi" class="execbar__note" data-testid="exec-no-desktop">
      当前不是桌面端（没有 pywebview），SQL 不会执行；取消后自己复制走别的客户端。
    </div>
    <template v-else>
      <div class="execbar__head">
        <span class="execbar__title">{{ confirming ? '这条要你点头才执行' : '执行 SQL' }}</span>
        <span class="execbar__kind" :class="{ 'is-write': writeSql }" data-testid="exec-kind">{{ kindLabel }}</span>
      </div>
      <p v-if="purpose" class="execbar__purpose" data-testid="exec-purpose">{{ purpose }}</p>
      <pre class="execbar__sql" data-testid="exec-sql-preview">{{ sqlPreview }}</pre>

      <div class="execbar__conn">
        <select v-model="selectedId" class="execbar__select" data-testid="exec-profile-select" @change="onPick">
          <option value="">手动填连接</option>
          <option v-for="profile in profiles" :key="profile.id" :value="profile.id">{{ profile.name }}</option>
        </select>
        <button type="button" class="execbar__link" data-testid="exec-refresh" @click="loadProfiles">
          {{ loadingProfiles ? '读取中…' : '刷新' }}
        </button>
        <button
          v-if="!selectedId"
          type="button"
          class="execbar__link"
          data-testid="exec-save"
          :disabled="!canSave || saving"
          @click="saveConn"
        >
          {{ saving ? '保存中…' : '存为连接' }}
        </button>
        <button
          v-else-if="canDelete"
          type="button"
          class="execbar__link is-danger"
          data-testid="exec-delete"
          :disabled="busy || deleting"
          @click="removeConn"
        >
          {{ deleting ? '删除中…' : '删除' }}
        </button>
      </div>

      <div v-if="!selectedId" class="execbar__fields">
        <label><span>主机</span><input v-model="form.host" class="execbar__input" placeholder="127.0.0.1" aria-label="执行主机" /></label>
        <label><span>端口</span><input v-model="form.port" class="execbar__input" placeholder="3306" aria-label="执行端口" /></label>
        <label><span>用户</span><input v-model="form.user" class="execbar__input" placeholder="root" aria-label="执行用户" /></label>
        <label><span>密码</span><input v-model="form.password" class="execbar__input" type="password" placeholder="可留空" aria-label="执行密码" /></label>
        <label><span>库</span><input v-model="form.database" class="execbar__input" placeholder="可留空" aria-label="执行数据库" /></label>
        <label><span>名称</span><input v-model="form.name" class="execbar__input" placeholder="留空自动取名" aria-label="执行连接名" /></label>
      </div>
      <p class="execbar__hint" data-testid="exec-store-note">
        连接存在本机 ~/.pyflow/sqlfill.sqlite3，密码用主密钥 AES-256-GCM 加密；列表与下拉框只回连接名，不回密码。
      </p>
      <p v-if="!profiles.length" class="execbar__hint" data-testid="exec-no-profile">
        还没有保存的连接：直接填主机就能执行；点「存为连接」存到本机，下次从下拉框直接选。
      </p>
      <p v-else-if="keepPassword" class="execbar__hint">密码沿用已保存的，不回显。</p>
      <p v-if="saveNote" class="execbar__note-line" :class="saveNote.ok ? 'ok' : 'bad'" data-testid="exec-save-note">{{ saveNote.text }}</p>

      <p v-if="confirming" class="execbar__warn" data-testid="exec-confirm-bar">
        首关键字 {{ gate.state.keyword.toUpperCase() }}：执行后立即提交，无法回滚。
      </p>

      <p v-if="errorText" class="execbar__error" data-testid="exec-error">{{ errorText }}</p>

      <div class="execbar__actions">
        <button type="button" class="execbar__btn" data-testid="exec-cancel" :disabled="busy" @click="cancel">取消</button>
        <button
          type="button"
          class="execbar__btn execbar__btn--primary"
          :class="{ 'is-write': writeSql }"
          :disabled="busy || !canExec"
          data-testid="exec-run"
          @click="run"
        >
          {{ busy ? '执行中…' : '确认执行' }}
        </button>
      </div>
    </template>
  </section>
</template>

<script setup>
import { computed, reactive, ref, watch } from 'vue'
import { createConfirmGate } from '../core/confirmGate.js'
import { clearUiState, loadUiState, saveUiState } from '../store/uiState.js'

const props = defineProps({
  visible: { type: Boolean, default: false },
  sql: { type: String, default: '' },
  purpose: { type: String, default: '' },
})
const emit = defineEmits(['settle', 'phase'])

const LAST_KEY = 'pyflow.exec.profile'
const READ_KEYWORDS = /^(select|show|desc|describe|explain|help|with)\b/i
// 后端按首关键字判读，`SELECT … INTO OUTFILE` 会被当成查询直接跑；这里先拦住问一句
const RISKY = /\binto\s+(outfile|dumpfile)\b/i

const apiOf = () => window.pywebview?.api
const hasApi = ref(false)
const profiles = ref([])
const loadingProfiles = ref(false)
const selectedId = ref('')
const keepPassword = ref(false)
const saving = ref(false)
const deleting = ref(false)
const saveNote = ref(null)
const errorText = ref('')
// hidden：读语句探测时已经跑完，不留痕迹；confirm：等用户点头；error / setup：要人处理
const bar = ref('hidden')
const form = reactive({ host: '', port: '3306', user: 'root', password: '', database: '', name: '' })

const sqlText = computed(() => String(props.sql || '').trim())
// 首关键字要跳过行注释与块注释，否则 `-- 备注\nDELETE` 会被当成注释开头的“读”
const sqlBody = computed(() =>
  sqlText.value.replace(/^\s*(?:--[^\n]*\n|#[^\n]*\n|#[^\n]*$|\/\*[\s\S]*?\*\/|\s)*/, '').trim(),
)
const sqlPreview = computed(() => {
  if (!sqlText.value) return '（没有可执行的 SQL）'
  return sqlText.value.length > 300 ? `${sqlText.value.slice(0, 300)}…` : sqlText.value
})
// 只做文案提示：要不要确认看 gate 状态，读语句根本走不到确认条上
const writeSql = computed(() => Boolean(sqlBody.value) && !READ_KEYWORDS.test(sqlBody.value))
const kindLabel = computed(() => (confirming.value || writeSql.value ? '非查询语句 · 需确认' : '查询语句'))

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

// 读语句不打扰人：探测这一下就把结果跑完；只有后端回 needConfirm 才把按钮摆到气泡下面。
const gate = createConfirmGate({
  probe: () =>
    RISKY.test(sqlBody.value)
      ? Promise.resolve({ needConfirm: true, keyword: 'select … into outfile' })
      : apiOf().mysqlExec(payload(false)),
  commit: () => apiOf().mysqlExec(payload(true)),
})
const busy = computed(() => gate.state.phase === 'running')
const confirming = computed(() => bar.value === 'confirm' && gate.state.phase === 'confirming')
const canExec = computed(() => hasApi.value && Boolean(sqlText.value) && Boolean(selectedId.value || form.host.trim()))
// 只有手填的新连接能存；已有配置走「更新」，这里不掺和，避免把已存密码覆盖成空
const canSave = computed(() =>
  hasApi.value
  && !selectedId.value
  && Boolean(form.host.trim())
  && typeof apiOf()?.mysqlProfileSave === 'function',
)
const canDelete = computed(() => hasApi.value && Boolean(selectedId.value) && typeof apiOf()?.mysqlProfileDelete === 'function')

const settle = (result) => {
  bar.value = 'hidden'
  emit('settle', {
    result,
    connection: { host: form.host, database: result.currentDatabase || form.database },
  })
}

const loadProfiles = async () => {
  if (typeof apiOf()?.mysqlProfiles !== 'function') return profiles.value
  loadingProfiles.value = true
  try {
    const res = await apiOf().mysqlProfiles()
    if (res?.ok) profiles.value = res.profiles || []
  } catch {
    profiles.value = []
  } finally {
    loadingProfiles.value = false
  }
  return profiles.value
}

const applyProfile = (id) => {
  const profile = profiles.value.find((item) => item.id === id)
  keepPassword.value = false
  if (!profile) {
    selectedId.value = ''
    Object.assign(form, { host: '', port: '3306', user: 'root', password: '', database: '', name: '' })
    return
  }
  selectedId.value = profile.id
  Object.assign(form, {
    host: profile.host,
    port: String(profile.port),
    user: profile.user,
    password: '',
    database: profile.database || '',
  })
  keepPassword.value = Boolean(profile.hasPassword)
  localStorage.setItem(LAST_KEY, profile.id)
  // 回到 sqlite 才是「装新包 / 清站点数据也不丢」的那份
  saveUiState('execProfile', profile.id)
}

/** 把手填的连接存到本机：密码由后端用主密钥加密，前端只传明文一次 */
const saveConn = async () => {
  if (!canSave.value || saving.value) return
  saving.value = true
  saveNote.value = null
  try {
    const res = await apiOf().mysqlProfileSave({
      name: form.name,
      host: form.host,
      port: form.port,
      user: form.user,
      password: form.password,
      database: form.database,
    })
    if (!res?.ok) {
      saveNote.value = { ok: false, text: res?.error || '保存失败' }
      return
    }
    await loadProfiles()
    if (res.id) applyProfile(res.id)
    saveNote.value = { ok: true, text: '已加密存到本机，下次从下拉框直接选' }
  } catch (ex) {
    saveNote.value = { ok: false, text: `保存失败：${ex?.message || ex}` }
  } finally {
    saving.value = false
  }
}

const removeConn = async () => {
  const id = selectedId.value
  if (!id || !canDelete.value || deleting.value) return
  deleting.value = true
  saveNote.value = null
  try {
    const res = await apiOf().mysqlProfileDelete(id)
    if (!res?.ok) {
      saveNote.value = { ok: false, text: res?.error || '删除失败' }
      return
    }
    if (localStorage.getItem(LAST_KEY) === id) {
      localStorage.removeItem(LAST_KEY)
      clearUiState('execProfile')
    }
    gate.reset()
    errorText.value = ''
    keepPassword.value = false
    selectedId.value = ''
    Object.assign(form, { host: '', port: '3306', user: 'root', password: '', database: '', name: '' })
    await loadProfiles()
    // 还有别的连接就接上下一条，没有就退回手填（否则下拉框指着一个已删的 id）。
    // 这里不重跑探测：删配置不是执行指令，换成哪条连接得让人自己看一眼再点
    const next = profiles.value[0]
    if (next) {
      applyProfile(next.id)
      bar.value = 'confirm'
    } else {
      bar.value = 'setup'
    }
    saveNote.value = { ok: true, text: next ? '已删除该连接，已切到下一条' : '已删除该连接' }
  } catch (ex) {
    saveNote.value = { ok: false, text: `删除失败：${ex?.message || ex}` }
  } finally {
    deleting.value = false
  }
}

/** 先探一次：读语句直接跑完收口，后端说需要确认才把条露出来 */
const begin = async () => {
  errorText.value = ''
  bar.value = 'hidden'
  await gate.start()
  if (gate.state.error) {
    errorText.value = gate.state.error
    bar.value = 'error'
    return
  }
  if (gate.state.phase === 'confirming') {
    bar.value = 'confirm'
    emit('phase', '等待你确认执行…')
    return
  }
  const result = gate.state.result
  if (result?.ok) return settle(result)
  if (result) {
    errorText.value = result.error || '执行失败'
    bar.value = 'error'
  }
}

const cancel = () => {
  bar.value = 'hidden'
  emit('settle', null)
}

const run = async () => {
  if (busy.value || !canExec.value) return
  if (!confirming.value) return begin()

  errorText.value = ''
  await gate.accept()
  if (gate.state.error) {
    errorText.value = gate.state.error
    bar.value = 'error'
    return
  }
  const result = gate.state.result
  if (result?.ok) return settle(result)
  errorText.value = result?.error || '执行失败'
  bar.value = 'error'
}

// 换连接要把探测重来一遍：写语句的探测不落库，读语句直接按新连接跑
const onPick = async () => {
  applyProfile(selectedId.value)
  if (bar.value === 'hidden' || bar.value === 'setup') return
  await begin()
}

watch(() => props.visible, async (visible) => {
  if (!visible) return
  gate.reset()
  errorText.value = ''
  bar.value = 'hidden'
  keepPassword.value = false
  selectedId.value = ''
  Object.assign(form, { host: '', port: '3306', user: 'root', password: '', database: '', name: '' })
  saveNote.value = null
  deleting.value = false
  profiles.value = []
  hasApi.value = typeof apiOf()?.mysqlExec === 'function'
  if (!hasApi.value) {
    bar.value = 'setup'
    return
  }
  await loadProfiles()
  // 上次用的连接存在 sqlite（<配置目录>/ui_state.sqlite3）：换新包、清站点数据都还在
  // 执行栏是用户点开后才出现的，桥此时早已注入；不要为等注入而卡住探测
  const saved = await loadUiState('execProfile', apiOf(), { wait: false })
  let last = localStorage.getItem(LAST_KEY) || ''
  if (saved.ok && !saved.fresh) {
    last = typeof saved.value === 'string' ? saved.value : ''
  } else if (saved.ok && saved.fresh && last) {
    // 库里还没有：把 localStorage 里那份推上去，老用户的选择不至于白丢
    saveUiState('execProfile', last)
  }
  const pick = profiles.value.find((item) => item.id === last) || profiles.value[0]
  if (!pick) {
    // 一条连接都没有：这时候必须让人填，否则连探测都发不出去
    bar.value = 'setup'
    return
  }
  applyProfile(pick.id)
  await begin()
}, { immediate: true })
</script>

<style scoped>
.execbar {
  flex: none;
  max-height: 46vh;
  overflow: auto;
  margin: 0 2px 10px;
  padding: 10px 12px;
  background: var(--color-bg-2);
  border: 1px solid var(--color-border-2);
  border-left: 3px solid rgb(var(--primary-6, 22, 93, 255));
  border-radius: 8px;
}

.execbar__note { color: var(--color-text-3); font-size: 12px; line-height: 1.6; }
.execbar__head { display: flex; gap: 8px; align-items: baseline; margin-bottom: 6px; }
.execbar__title { color: var(--color-text-1); font-size: 13px; font-weight: 600; }
.execbar__kind { color: #1d7a3e; font-size: 12px; }
.execbar__kind.is-write { color: rgb(var(--danger-6, 245, 63, 63)); font-weight: 600; }

.execbar__purpose {
  margin: 0 0 8px;
  padding: 5px 8px;
  color: var(--color-text-2);
  font-size: 12px;
  line-height: 1.6;
  background: var(--color-fill-2);
  border-radius: 4px;
}

.execbar__sql {
  max-height: 96px;
  overflow: auto;
  margin: 0 0 8px;
  padding: 7px 9px;
  color: var(--color-text-1);
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-all;
  background: var(--color-fill-2);
  border-radius: 6px;
}

.execbar__conn { display: flex; gap: 8px; align-items: center; margin-bottom: 8px; }

.execbar__select,
.execbar__input {
  box-sizing: border-box;
  padding: 3px 6px;
  color: var(--color-text-1);
  font: inherit;
  font-size: 12px;
  background: var(--color-bg-2);
  border: 1px solid var(--color-border-2);
  border-radius: 4px;
  outline: none;
}

.execbar__select { flex: 1; min-width: 0; }

.execbar__link {
  flex: none;
  padding: 3px 8px;
  color: rgb(var(--primary-6, 22, 93, 255));
  font-size: 12px;
  background: transparent;
  border: 1px solid var(--color-border-2);
  border-radius: 4px;
  cursor: pointer;
}

.execbar__link.is-danger { color: rgb(var(--danger-6, 245, 63, 63)); }

.execbar__note-line { margin: 0 0 8px; font-size: 12px; line-height: 1.6; }
.execbar__note-line.ok { color: #1d7a3e; }
.execbar__note-line.bad { color: rgb(var(--danger-6, 245, 63, 63)); }

.execbar__fields { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 8px; margin-bottom: 8px; }
.execbar__fields label { display: flex; gap: 4px; align-items: center; color: var(--color-text-3); font-size: 12px; }
.execbar__fields label span { flex: none; width: 26px; }
.execbar__input { flex: 1; min-width: 0; }

.execbar__hint { margin: 0 0 8px; color: var(--color-text-3); font-size: 12px; line-height: 1.6; }

.execbar__warn {
  margin: 0 0 8px;
  padding: 5px 8px;
  color: rgb(var(--danger-6, 245, 63, 63));
  font-size: 12px;
  line-height: 1.6;
  background: #fff2f0;
  border-radius: 4px;
}

.execbar__error { margin: 0 0 8px; color: rgb(var(--danger-6, 245, 63, 63)); font-size: 12px; line-height: 1.6; }

.execbar__actions { display: flex; gap: 8px; justify-content: flex-end; }

.execbar__btn {
  padding: 5px 14px;
  color: var(--color-text-1);
  font-size: 13px;
  background: var(--color-bg-2);
  border: 1px solid var(--color-border-2);
  border-radius: 5px;
  cursor: pointer;
}

.execbar__btn--primary {
  color: #fff;
  background: rgb(var(--primary-6, 22, 93, 255));
  border-color: rgb(var(--primary-6, 22, 93, 255));
}

.execbar__btn--primary.is-write {
  background: rgb(var(--danger-6, 245, 63, 63));
  border-color: rgb(var(--danger-6, 245, 63, 63));
}

.execbar__btn:disabled { cursor: not-allowed; opacity: 0.55; }
</style>
