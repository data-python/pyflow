<template>
  <Alert type="info" closable>
    在本机发一次 HTTP 请求，绕过浏览器 CORS；可用来看 401/500 的真实响应。
    只支持 http/https；响应按解压后实际读取字节封顶 5 MiB，超了标 truncated。
    HTTPS 默认验证证书，自签证书需要勾掉下面那行开关——只对本次请求生效。
  </Alert>

  <div class="bar">
    <Select v-model="method" class="method" size="small" data-testid="hd-method">
      <Option v-for="item of methods" :key="item" :value="item">{{ item }}</Option>
    </Select>
    <Input v-model="url" class="url" size="small" placeholder="http://127.0.0.1:8000/api/ping"
      data-testid="hd-url" @press-enter="send" />
    <Button type="primary" size="small" :disabled="sending" data-testid="hd-send" @click="send">发送</Button>
    <Button v-if="sending" status="danger" size="small" data-testid="hd-cancel" @click="cancel">取消</Button>
    <Checkbox v-model="verify" size="small" data-testid="hd-verify">验证证书</Checkbox>
    <Checkbox v-model="follow" size="small" data-testid="hd-follow">跟随重定向</Checkbox>
  </div>

  <Alert v-if="!verify" type="warning" class="warn" data-testid="hd-note">
    本次请求不验证证书，只对这一次生效，不会改全局设置。
  </Alert>

  <div class="grid">
    <section class="pane">
      <div class="head">
        <strong>请求</strong>
        <span class="hint">{{ method === 'GET' || method === 'HEAD' ? '这个方法不带 body' : 'body 上限 1 MiB' }}</span>
      </div>
      <span class="label">Headers（每行 Name: Value）</span>
      <Textarea v-model="headers" class="box box--small" placeholder="Content-Type: application/json"
        data-testid="hd-headers" />
      <span class="label">Body</span>
      <Textarea v-model="body" class="box" :disabled="method === 'GET' || method === 'HEAD'"
        placeholder='{"name":"pyflow"}' data-testid="hd-body" />
    </section>

    <section class="pane">
      <div class="head">
        <strong>响应</strong>
        <span class="hint" data-testid="hd-meta">{{ meta }}</span>
      </div>
      <div v-if="error" class="error-text" data-testid="hd-error">{{ error }}</div>
      <pre v-if="result" class="box header-box" data-testid="hd-headers-out">{{ headerText }}</pre>
      <pre v-if="result" class="box" data-testid="hd-body-out">{{ bodyText }}</pre>
      <div v-if="!result" class="empty">发送后这里显示状态码、响应头与内容</div>
      <div v-if="result?.truncated" class="warn-text" data-testid="hd-truncated">
        内容超过 5 MiB，只保留了前 5 MiB，后面的字节没有读。
      </div>
    </section>
  </div>

  <div v-if="!hasApi" class="error-text">接口尚未就绪，请稍候重试。</div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Message } from '@arco-design/web-vue'

const hasApi = ref(false)
const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']
const method = ref('GET')
const url = ref('')
const headers = ref('')
const body = ref('')
const verify = ref(true)
const follow = ref(false)
const sending = ref(false)
const error = ref('')
const result = ref(null)
let pollTimer = null
let jobId = ''

const meta = computed(() => {
  if (!result.value) return '上限 5 MiB'
  const parts = []
  if (result.value.status) parts.push(`${result.value.status}`)
  if (result.value.redirects?.length) parts.push(`${result.value.redirects.length} 次跳转`)
  parts.push(`${(result.value.bytes / 1024).toFixed(1)} KiB`)
  parts.push(`${result.value.elapsedMs} ms`)
  return parts.join(' · ')
})

const headerText = computed(() => {
  if (!result.value) return ''
  const lines = (result.value.headers || []).map(([name, value]) => `${name}: ${value}`)
  if (result.value.redirects?.length) {
    lines.push('')
    lines.push('跳转链：')
    for (const hop of result.value.redirects) {
      lines.push(`  ${hop.status} → ${hop.location}`)
    }
  }
  return lines.join('\n')
})

const bodyText = computed(() => {
  if (!result.value) return ''
  if (result.value.base64) {
    return `（二进制响应，前 ${(result.value.base64.length * 0.75 / 1024).toFixed(0)} KiB 以 base64 展示）\n\n${result.value.base64}`
  }
  return result.value.text || '（空响应体）'
})

const ready = () => typeof window.pywebview?.api?.httpRequestStart === 'function'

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

const clearPoll = () => {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
}

onMounted(async () => {
  hasApi.value = await waitApi()
})

onBeforeUnmount(clearPoll)

const parseHeaders = () => {
  const items = []
  for (const raw of headers.value.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const at = line.indexOf(':')
    if (at <= 0) throw new Error(`header 这行看不懂：${line}`)
    items.push({ name: line.slice(0, at).trim(), value: line.slice(at + 1).trim() })
  }
  return items
}

const send = async () => {
  error.value = ''
  let items
  try {
    items = parseHeaders()
  } catch (err) {
    error.value = err.message
    return
  }

  const res = await window.pywebview.api.httpRequestStart({
    method: method.value,
    url: url.value,
    headers: items,
    body: method.value === 'GET' || method.value === 'HEAD' ? '' : body.value,
    verify: verify.value,
    follow: follow.value,
  })
  if (!res.ok) {
    error.value = res.error?.message || '发送失败'
    return
  }

  jobId = res.jobId
  sending.value = true
  result.value = null
  pollTimer = setInterval(async () => {
    let snapshot
    try {
      snapshot = await window.pywebview.api.httpRequestState(jobId)
    } catch (err) {
      clearPoll()
      sending.value = false
      Message.error(`查询结果失败：${err}`)
      return
    }
    if (!snapshot.ok) {
      clearPoll()
      sending.value = false
      return
    }
    if (snapshot.state === 'running') return

    clearPoll()
    sending.value = false
    result.value = snapshot
    if (snapshot.state === 'failed') {
      error.value = snapshot.error?.message || '请求失败'
    } else if (snapshot.state === 'canceled') {
      Message.info('已取消')
    }
    if (snapshot.note) Message.warning(snapshot.note)
  }, 200)
}

const cancel = async () => {
  if (!jobId) return
  await window.pywebview.api.httpRequestCancel(jobId)
}
</script>

<style scoped>
.bar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 10px 0; }
.method { width: 100px; }
.url { flex: 1 1 320px; min-width: 240px; }
.warn { margin-bottom: 8px; }
.grid { display: grid; gap: 10px; grid-template-columns: 1fr 1fr; }
@media (max-width: 1100px) { .grid { grid-template-columns: 1fr; } }
.pane { display: flex; flex-direction: column; min-width: 0; }
.head { display: flex; gap: 8px; align-items: baseline; justify-content: space-between; margin-bottom: 4px; font-size: 12px; }
.label { margin: 4px 0; color: var(--color-text-3); font-size: 12px; }
.hint { color: var(--color-text-3); font-size: 12px; }
.box {
  box-sizing: border-box;
  height: 220px;
  margin: 0 0 6px;
  padding: 8px 10px;
  overflow: auto;
  color: var(--color-text-1);
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-all;
  background: var(--color-fill-2);
  border-radius: 6px;
}
.box--small { height: 110px; }
.header-box { height: 130px; }
.empty { color: var(--color-text-3); font-size: 12px; }
.error-text { margin: 6px 0; color: rgb(var(--danger-6)); font-size: 12px; }
.warn-text { margin-top: 6px; color: rgb(var(--warning-6)); font-size: 12px; }
</style>
