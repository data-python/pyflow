<template>
  <div class="settings-page">
    <Card class="settings-card" :bordered="false">
      <template #title>
        <div class="settings-title">
          <span>AI 助手</span>
          <Tag v-if="!checking" :color="statusColor" size="small">{{ statusText }}</Tag>
        </div>
      </template>

      <Alert v-if="!checking && !available" type="warning" show-icon>
        浏览器预览模式无法读写本机配置。请启动 PyFlow 桌面端后再设置。
      </Alert>
      <Alert v-else-if="!checking && status.error" type="error" show-icon>
        {{ status.error }}
      </Alert>
      <Alert v-else-if="!checking && configured" type="success" show-icon>
        已启用。API key 保存在本机 SQLite，重启后继续生效，直到你点“清除”。
      </Alert>
      <Alert v-else-if="!checking" type="info" show-icon>
        尚未配置 API key。填写并保存后，抽屉里的助手就能使用。
      </Alert>

      <div class="settings-note">
        <p>API key 只提交给本机 Python 后端，经 AES-256-GCM 加密后写入 SQLite；前端不回显、不落 localStorage。</p>
        <p>主密钥与数据库分开存放：Windows 用 DPAPI 绑定当前用户，macOS/Linux 使用仅当前用户可读的密钥文件。</p>
      </div>

      <Form :model="form" layout="vertical" class="settings-form" :disabled="!available || checking">
        <FormItem label="DeepSeek API Key">
          <InputPassword
            v-model="form.apiKey"
            :placeholder="configured ? '已保存；留空表示不修改' : 'sk-...'"
            allow-clear
            autocomplete="off"
          />
          <div class="field-hint">{{ keyHint }}</div>
        </FormItem>

        <FormItem label="Base URL">
          <Input v-model="form.baseUrl" placeholder="https://api.deepseek.com" allow-clear />
          <div class="field-hint">兼容 OpenAI 协议的地址，末尾会自动去掉多余的 /。</div>
        </FormItem>

        <FormItem label="模型">
          <Input v-model="form.model" placeholder="deepseek-chat" allow-clear />
        </FormItem>
      </Form>

      <div class="settings-actions">
        <Button type="primary" :loading="saving" :disabled="!available || checking" @click="save">
          保存
        </Button>
        <Button
          status="danger"
          :disabled="!available || checking || saving || (!configured && status.keySource !== 'error')"
          :loading="clearing"
          @click="confirmClear"
        >
          清除本机保存的设置
        </Button>
        <span v-if="status.updatedAt" class="settings-time">最近保存 {{ formatTime(status.updatedAt) }}</span>
      </div>
    </Card>

    <Card class="settings-card" :bordered="false">
      <template #title>
        <div class="settings-title">
          <span>配置目录</span>
          <Tag :color="homeSourceColor" size="small">{{ homeSourceText }}</Tag>
        </div>
      </template>

      <div class="settings-note">
        <p>AI key、MySQL 连接、SQL 页签、重命名日志都在这个目录下，换目录就是换一整套配置。</p>
        <p>MCP 和桌面读同一份数据：切换会写一个指针文件，MCP 重启后自动跟过来；要临时覆盖再用 PYFLOW_HOME。</p>
      </div>

      <div class="home-row">
        <Input v-model="homeForm.path" placeholder="/home/you/.pyflow" allow-clear :disabled="!available || homeSaving" />
        <Button type="primary" :loading="homeSaving" :disabled="!available" @click="switchHome">切换</Button>
        <Button :disabled="!available || homeSaving || homeInfo.source !== 'runtime'" @click="resetHome">复位</Button>
      </div>
      <div class="field-hint">
        当前 {{ homeInfo.path }}；默认 {{ homeInfo.defaultPath }}<template v-if="homeInfo.envPath">，环境变量 {{ homeInfo.envPath }}</template>
      </div>
      <div class="field-hint">
        MCP 指针 {{ homeInfo.pointer || '未写入，走默认位置' }}<template v-if="homeInfo.pointerPath">（{{ homeInfo.pointerPath }}）</template>
      </div>
    </Card>

    <Card class="settings-card" :bordered="false">
      <template #title>
        <div class="settings-title">
          <span>契约上限</span>
          <Tag :color="limitState.maxTools > 20 ? 'orange' : 'green'" size="small">{{ limitState.maxTools }}</Tag>
        </div>
      </template>

      <div class="settings-note">
        <p>每个通道最多暴露多少工具。MCP 通道现在用了 {{ limitState.mcpUsed }} 个，上限 {{ limitState.maxTools }}。</p>
        <p>调低到低于实际用量时，契约自检会直接报红——这是故意的，用来逼着合并工具。</p>
      </div>

      <div class="home-row">
        <InputNumber
          v-model="limitForm.maxTools"
          :min="limitState.range[0]"
          :max="limitState.range[1]"
          :disabled="!available || limitSaving"
          data-testid="st-max-tools"
        />
        <Button type="primary" :loading="limitSaving" :disabled="!available" data-testid="st-limit-save" @click="saveLimit">保存上限</Button>
        <Button :disabled="!available || limitSaving" data-testid="st-limit-reset" @click="resetLimit">恢复默认 20</Button>
      </div>
      <div class="field-hint">可调范围 {{ limitState.range[0] }} – {{ limitState.range[1] }}，默认 20。</div>
    </Card>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import { Message, Modal } from '@arco-design/web-vue'

const form = reactive({
  apiKey: '',
  baseUrl: 'https://api.deepseek.com',
  model: 'deepseek-chat',
})

const status = reactive({
  configured: false,
  keySource: 'none',
  envConfigured: false,
  baseUrl: 'https://api.deepseek.com',
  model: 'deepseek-chat',
  updatedAt: 0,
  error: '',
})
const available = ref(false)
const checking = ref(true)
const saving = ref(false)
const clearing = ref(false)

const homeInfo = reactive({ path: '', source: 'default', defaultPath: '', envPath: '', pointerPath: '', pointer: '', writable: true })
const homeForm = reactive({ path: '' })
const homeSaving = ref(false)

const HOME_SOURCE = {
  runtime: { text: '本进程切换', color: 'arcoblue' },
  env: { text: '环境变量', color: 'orange' },
  default: { text: '默认位置', color: 'gray' },
}
const homeSourceText = computed(() => HOME_SOURCE[homeInfo.source]?.text || '未知')
const homeSourceColor = computed(() => HOME_SOURCE[homeInfo.source]?.color || 'gray')

const applyHome = (data) => {
  if (!data || typeof data !== 'object' || !data.ok) return
  homeInfo.path = data.path || ''
  homeInfo.source = data.source || 'default'
  homeInfo.defaultPath = data.defaultPath || ''
  homeInfo.envPath = data.envPath || ''
  homeInfo.pointerPath = data.pointerPath || ''
  homeInfo.pointer = data.pointer || ''
  homeInfo.writable = data.writable !== false
  homeForm.path = homeInfo.path
}

const refreshHome = async () => {
  const data = await getApi()?.homeInfo?.()
  if (!data?.ok) throw new Error(data?.message || '读取配置目录失败')
  applyHome(data)
}

const switchHome = async () => {
  if (homeSaving.value) return
  homeSaving.value = true
  try {
    const result = await getApi()?.homeSet?.(homeForm.path.trim())
    if (!result?.ok) throw new Error(result?.message || '切换失败')
    applyHome(result)
    notifyHomeChanged()
    Message.success('已切到新目录，页面已按新配置重载')
  } catch (error) {
    Message.error(error?.message || String(error))
  } finally {
    homeSaving.value = false
  }
}

const resetHome = async () => {
  if (homeSaving.value) return
  homeSaving.value = true
  try {
    const result = await getApi()?.homeReset?.()
    if (!result?.ok) throw new Error(result?.message || '复位失败')
    applyHome(result)
    notifyHomeChanged()
    Message.success('已复位到默认目录，页面已按新配置重载')
  } catch (error) {
    Message.error(error?.message || String(error))
  } finally {
    homeSaving.value = false
  }
}

const configured = computed(() => Boolean(status.configured))
const statusText = computed(() => {
  if (status.keySource === 'error') return '配置异常'
  if (!configured.value) return '未配置'
  if (status.keySource === 'env') return '环境变量'
  return '已保存'
})
const statusColor = computed(() => {
  if (status.keySource === 'error') return 'red'
  if (!configured.value) return 'gray'
  if (status.keySource === 'env') return 'orange'
  return 'green'
})
const keyHint = computed(() => {
  if (status.keySource === 'local') {
    return status.envConfigured
      ? '本机已保存。留空保存只更新地址和模型；清除后会回退到环境变量。'
      : '本机已保存。留空保存只更新地址和模型。'
  }
  if (status.keySource === 'env') return '当前从环境变量读取；填写后会改为使用本机保存的 key。'
  return '保存后会自动加密落库。'
})
const clearConfirmText = computed(() =>
  status.envConfigured
    ? '清除后本机保存的 key 会立即失效，但仍会继续使用环境变量里的 key。'
    : '清除后助手会立即停用，重启也不会恢复；需要重新填写 API key。',
)

const getApi = () => window.pywebview?.api

// pywebview 6 的 api 对象先挂上、方法后注入，不能只看 api 是否存在。
const waitApi = () =>
  new Promise((resolve) => {
    const ready = () =>
      typeof getApi()?.aiConfigStatus === 'function' ||
      typeof getApi()?.aiStatus === 'function'
    if (ready()) return resolve(true)
    let tries = 0
    const tick = () => {
      if (ready()) return resolve(true)
      if (++tries > 30) return resolve(false)
      setTimeout(tick, 100)
    }
    window.addEventListener('pywebviewready', () => {
      if (ready()) resolve(true)
    }, { once: true })
    tick()
  })

const callStatus = () => {
  const api = getApi()
  return api?.aiConfigStatus?.() ?? api?.aiStatus?.()
}

const applyStatus = (data) => {
  if (!data || typeof data !== 'object') return
  status.configured = Boolean(data.configured)
  status.keySource = data.keySource || (data.configured ? 'local' : 'none')
  status.envConfigured = Boolean(data.envConfigured)
  status.baseUrl = data.baseUrl || 'https://api.deepseek.com'
  status.model = data.model || 'deepseek-chat'
  status.updatedAt = Number(data.updatedAt || 0)
  status.error = data.error || ''
  form.baseUrl = status.baseUrl
  form.model = status.model
}

const refresh = async () => {
  const api = getApi()
  if (!api) return
  const data = await callStatus()
  if (!data?.ok) throw new Error(data?.error?.message || data?.error || '读取设置失败')
  applyStatus(data)
}

const notifyChanged = () => {
  window.dispatchEvent(new CustomEvent('pyflow:ai-config-changed'))
}

// 换目录不是「AI 配置变了」而是「整套数据换了」：外层据此重建路由与助手会话
const notifyHomeChanged = () => {
  window.dispatchEvent(new CustomEvent('pyflow:home-changed'))
}

const formatTime = (timestamp) => {
  try {
    return new Date(timestamp).toLocaleString()
  } catch {
    return ''
  }
}

const save = async () => {
  if (!available.value || saving.value) return
  saving.value = true
  try {
    const payload = {
      baseUrl: form.baseUrl.trim(),
      model: form.model.trim(),
    }
    if (form.apiKey.trim()) payload.apiKey = form.apiKey.trim()
    const result = await getApi()?.aiConfigSave?.(payload)
    if (!result?.ok) throw new Error(result?.error?.message || '保存失败')
    applyStatus(result)
    form.apiKey = ''
    notifyChanged()
    if (result.configured) Message.success('已保存，助手现在可以使用')
    else Message.warning('已保存，但还没有可用的 API key')
  } catch (error) {
    Message.error(error?.message || String(error))
  } finally {
    saving.value = false
  }
}

const clearKey = async () => {
  if (clearing.value) return
  clearing.value = true
  try {
    const result = await getApi()?.aiConfigClear?.()
    if (!result?.ok) throw new Error(result?.error?.message || '清除失败')
    applyStatus(result)
    form.apiKey = ''
    notifyChanged()
    if (result.keySource === 'env') Message.warning('已清除本机保存的 key；当前仍在用环境变量')
    else Message.success('已清除本机保存的 API key')
  } catch (error) {
    Message.error(error?.message || String(error))
  } finally {
    clearing.value = false
  }
}

const confirmClear = () => {
  Modal.confirm({
    title: '清除本机保存的 AI 配置？',
    content: clearConfirmText.value,
    okText: '清除',
    cancelText: '取消',
    okButtonProps: { status: 'danger' },
    onOk: clearKey,
  })
}

const limitState = reactive({
  maxTools: 20,
  mcpUsed: 0,
  range: [1, 64],
})
const limitForm = reactive({ maxTools: 20 })
const limitSaving = ref(false)

const loadLimits = async () => {
  if (!available.value) return
  try {
    const res = await window.pywebview.api.contractLimits()
    if (res?.ok) {
      limitState.maxTools = res.limits.max_tools
      limitState.range = res.ranges.max_tools || [1, 64]
      limitForm.maxTools = res.limits.max_tools
    }
    const meta = await window.pywebview.api.capabilityMeta()
    limitState.mcpUsed = meta?.channels?.mcp?.length || 0
  } catch {
    /* 上限只是附加信息，读不到不影响设置页其它功能 */
  }
}

const saveLimit = async () => {
  limitSaving.value = true
  try {
    const res = await window.pywebview.api.contractLimitSet('max_tools', limitForm.maxTools)
    if (res?.ok) {
      limitState.maxTools = res.value
      limitForm.maxTools = res.value
      Message.success(`上限已改为 ${res.value}`)
    } else {
      Message.error(res?.error || '保存失败')
    }
  } catch (error) {
    Message.error(String(error?.message || error))
  } finally {
    limitSaving.value = false
  }
}

const resetLimit = async () => {
  limitForm.maxTools = 20
  await saveLimit()
}

onMounted(async () => {
  available.value = await waitApi()
  checking.value = false
  if (!available.value) return
  await loadLimits()
  try {
    await refresh()
  } catch (error) {
    status.error = error?.message || String(error)
  }
  try {
    await refreshHome()
  } catch {
    // 老后端没有配置目录接口时静默降级，不影响 AI 设置
  }
})
</script>

<style scoped>
.settings-page {
  max-width: 760px;
}

.settings-card {
  border-radius: 10px;
}

.settings-title {
  display: flex;
  gap: 10px;
  align-items: center;
}

.settings-note {
  margin: 4px 0 20px;
  padding: 12px 14px;
  color: var(--color-text-2);
  font-size: 12px;
  line-height: 1.7;
  background: var(--color-fill-2);
  border-radius: 8px;
}

.settings-note p {
  margin: 0;
}

.settings-note p + p {
  margin-top: 4px;
}

.settings-form {
  max-width: 560px;
  margin-top: 8px;
}

.field-hint {
  margin-top: 4px;
  color: var(--color-text-3);
  font-size: 12px;
  line-height: 1.6;
}

.settings-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
}

.settings-time {
  color: var(--color-text-3);
  font-size: 12px;
}

.home-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  max-width: 620px;
  margin-top: 8px;
}

.home-row :deep(.arco-input-wrapper) {
  flex: 1 1 260px;
}
</style>
