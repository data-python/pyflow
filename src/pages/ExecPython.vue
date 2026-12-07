<template>

  <Alert closable type="warning" title="tinydb不抗揍, 不要连续地点击删除任务。后期会用注解形式自动绑定参数到命令行。" />

  <Tabs :active-key="activeKey" destroy-on-hide style="margin-top: 10px;" @change="handleTabChange" editable
    :show-add-button="fileArgvList && fileArgvList.length < 50" @delete="handleTabDelete" @add="handleTabAdd"
    auto-switch>

    <TabPane destroy-on-hide :key="fileArgv._uid"
      v-for="(fileArgv, idx) of fileArgvList.filter(item => !item.isDeleted)" :title="fileArgv.taskName">

      <Space>
        <Input v-model="fileArgv.taskName" style="width: 150px;" placeholder="任务名称" allow-clear />

        <Button @click="openPyFile(fileArgv._uid)">选择脚本</Button>

        <Button @click="showArg = !showArg">{{ showArg ? '隐藏' : '显示' }}参数栏</Button>

        <Button @click="handleAdd(fileArgv._uid)">新增参数</Button>

        <Button type="outline" :disabled="!fileArgv.taskName" @click="saveConfig(fileArgv._uid)">保存配置</Button>

      </Space>



      <p v-if="fileArgv.pyFilePath">
        Python脚本路径:
        <Link target="_blank" :href="fileArgv.pyFilePath">{{ fileArgv.pyFilePath }}</Link>
      </p>

      <!-- <Divider /> -->

      <p v-show="showArg">
        <FormItem v-for="(arg, index) of fileArgv.argv" :field="`参数${index + 1}`" :label="`参数${index + 1}`"
          :key="index">
          <Input v-model="arg.value" allow-clear />

          <Button @click="handleDelete(fileArgv._uid, index)"
            :style="{ marginLeft: '10px' }">删除参数</Button>
          <Button @click="openFolder(fileArgv._uid, index)" :style="{ marginLeft: '10px' }">打开文件夹</Button>
          <Button @click="openFiles(fileArgv._uid, index)" :style="{ marginLeft: '10px' }">打开文件</Button>

        </FormItem>

        <!-- <Input v-model="argv" placeholder="参数1" allow-clear /> -->
      </p>

    </TabPane>

  </Tabs>

  <!-- 运行条：解释器来源可验证、超时可设、运行中可取消 -->
  <div class="run-bar">
    <Space>
      <span>解释器</span>
      <Select v-model="interpPath" style="width: 300px;" :loading="interpLoading">
        <Option value="">自动（{{ interpInfo.ok ? interpInfo.version : '不可用' }}）</Option>
        <Option v-for="item of interpOptions" :key="item.path" :value="item.path">
          {{ item.version }} · {{ item.path }}
        </Option>
      </Select>

      <Button :loading="interpLoading" @click="refreshInterpreters">刷新</Button>
      <Button :disabled="!hasApi" @click="chooseInterpreter">手动指定</Button>

      <span style="margin-left: 8px;">超时</span>
      <InputNumber v-model="timeoutSec" :min="1" :max="3600" style="width: 90px;" />
      <span>秒</span>

      <Button type="primary" :disabled="!canRun || running" :loading="running"
        @click="run(activeKey)">保存并执行代码</Button>
      <Button v-if="running" status="danger" @click="cancelRun">取消执行</Button>
    </Space>

    <div v-if="!interpInfo.ok" class="interp-error">{{ interpInfo.error }}</div>
  </div>

  <div class="editor-wrap">
    <PythonEditor v-if="renderEditor" v-model="code"></PythonEditor>
  </div>

  <!-- 执行结果：stdout / stderr / 退出码 / 截断提示 -->
  <div v-if="job" class="run-result">
    <Space>
      <Tag :color="stateTag.color">{{ stateTag.text }}</Tag>
      <span>退出码 {{ job.exitCode === null || job.exitCode === undefined ? '—' : job.exitCode }}</span>
      <span>耗时 {{ ((job.elapsedMs || 0) / 1000).toFixed(1) }}s</span>
      <span class="muted">{{ job.version }}</span>
      <span class="muted">{{ job.interpreter }}</span>
    </Space>

    <div v-if="job.error" class="interp-error">{{ job.error }}</div>

    <div class="pane">
      <div class="pane-head">stdout
        <span v-if="job.stdoutDropped" class="muted">（超出 64KB 上限，已丢弃 {{ job.stdoutDropped }} 字节）</span>
      </div>
      <pre>{{ job.stdout || '（空）' }}</pre>
    </div>

    <div v-if="job.stderr" class="pane">
      <div class="pane-head">stderr
        <span v-if="job.stderrDropped" class="muted">（超出 64KB 上限，已丢弃 {{ job.stderrDropped }} 字节）</span>
      </div>
      <pre class="err">{{ job.stderr }}</pre>
    </div>
  </div>

</template>


<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import PythonEditor from '../components/PythonEditor.vue';
import { Notification } from "@arco-design/web-vue";
import { nanoid } from 'nanoid'

const tableName = "ExecPython"
const code = ref()
const showArg = ref(true)
const renderEditor = ref(false)
const activeKey = ref()
const hasApi = ref(false)

const fileArgvList = ref([])

// 运行相关
const interpPath = ref('')
const timeoutSec = ref(180)
const interpInfo = ref({ ok: false, version: '', path: '', error: '接口尚未就绪' })
const interpOptions = ref([])
const interpLoading = ref(false)
const job = ref(null)
const running = ref(false)
let pollTimer = null

const filteredActive = computed(() => fileArgvList.value.filter(item => item._uid === activeKey.value && !item.isDeleted))
const canRun = computed(() => {
  const item = filteredActive.value[0]
  return Boolean(hasApi.value && item && item.pyFilePath && code.value)
})

const stateTag = computed(() => {
  const state = job.value?.state
  const map = {
    running: { text: '运行中', color: 'arcoblue' },
    done: { text: '成功', color: 'green' },
    failed: { text: '失败', color: 'red' },
    canceled: { text: '已取消', color: 'orange' },
    timeout: { text: '超时中止', color: 'orangered' },
    starting: { text: '启动中', color: 'gray' },
  }
  return map[state] || { text: state || '—', color: 'gray' }
})

const ready = () => typeof window.pywebview?.api?.scriptStart === 'function'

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

const refreshInterpreters = async () => {
  if (!hasApi.value) return
  interpLoading.value = true
  try {
    const res = await window.pywebview.api.scriptInterpreters()
    interpInfo.value = res.current
    interpOptions.value = (res.candidates || []).filter(item => item.ok)
  } catch (err) {
    interpInfo.value = { ok: false, version: '', path: '', error: String(err) }
  } finally {
    interpLoading.value = false
  }
}

const chooseInterpreter = async () => {
  const res = await window.pywebview.api.chooseScriptInterpreter()
  if (!res || !res.path) return
  if (!res.ok) {
    Notification.error(`这个解释器跑不起来：${res.error}`)
    return
  }
  interpPath.value = res.path
  if (!interpOptions.value.some(item => item.path === res.path)) {
    interpOptions.value = interpOptions.value.concat(res)
  }
  interpInfo.value = res
  Notification.success(`已选用 Python ${res.version}`)
}

const handleAdd = (uid) => {
  showArg.value = true

  const filtered = getFiltered(uid)
  filtered[0].argv.push({ value: '' })
};

const handleDelete = (uid, index) => {
  showArg.value = true

  const filtered = getFiltered(uid)
  filtered[0].argv.splice(index, 1)
}

const clearPoll = () => {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
}

onMounted(async () => {
  hasApi.value = await waitApi()
  if (!hasApi.value) return

  await refreshInterpreters()

  const res = await window.pywebview.api.listTable(tableName)
  if (!res || res.length == 0) {
    handleTabAdd()
  } else {
    fileArgvList.value = res

    handleTabChange(fileArgvList.value[0]._uid)
  }
})

onBeforeUnmount(clearPoll)


const run = async (uid) => {
  const filtered = getFiltered(uid)
  if (!filtered || !filtered[0] || !filtered[0].pyFilePath) return

  clearPoll()
  job.value = null

  await window.pywebview.api.writeFile(filtered[0].pyFilePath, code.value)

  filtered[0].interpreter = interpPath.value
  filtered[0].timeoutSec = timeoutSec.value
  await window.pywebview.api.upsertTableByCondition(tableName, filtered[0], '_uid', uid)

  const argvv = filtered[0].argv.map(item => item.value)
  const res = await window.pywebview.api.scriptStart(
    filtered[0].pyFilePath, argvv, interpPath.value, timeoutSec.value,
  )

  if (!res || !res.ok) {
    const message = res?.error?.message || '启动失败'
    Notification.error(message)
    job.value = { state: 'failed', error: message, stdout: '', stderr: '', exitCode: null, elapsedMs: 0 }
    return
  }

  running.value = true
  job.value = { state: 'running', stdout: '', stderr: '', exitCode: null, elapsedMs: 0, version: res.version, interpreter: res.interpreter }

  pollTimer = setInterval(async () => {
    const st = await window.pywebview.api.scriptStatus(res.jobId)
    if (!st || !st.ok) {
      clearPoll()
      running.value = false
      return
    }
    job.value = st
    if (st.state !== 'running') {
      clearPoll()
      running.value = false
      if (st.state === 'done') Notification.success(`${filtered[0].taskName} 执行成功`)
      else if (st.state === 'timeout') Notification.error(`${filtered[0].taskName} 超过 ${timeoutSec.value} 秒被中止`)
      else if (st.state === 'canceled') Notification.info(`${filtered[0].taskName} 已取消`)
      else Notification.error(`${filtered[0].taskName} 执行失败，退出码 ${st.exitCode}`)
    }
  }, 400)
};

const cancelRun = async () => {
  const jobId = job.value?.jobId
  if (!jobId) return
  await window.pywebview.api.scriptCancel(jobId)
}


const saveConfig = async (uid) => {
  const filtered = getFiltered(uid)
  filtered[0].interpreter = interpPath.value
  filtered[0].timeoutSec = timeoutSec.value

  await window.pywebview.api.upsertTableByCondition(tableName, filtered[0], '_uid', uid)
  Notification.success(`${filtered[0].taskName} 配置保存成功`)
}

const openPyFile = async (uid) => {
  const pyPath = await window.pywebview.api.openPyFile()
  if (!pyPath) {
    return
  }

  const filtered = getFiltered(uid)
  filtered[0].pyFilePath = pyPath[0]

  handleTabChange(uid)
}

const openFolder = async (uid, index) => {
  const res = await window.pywebview.api.openFolder()
  if (!res) {
    return
  }

  const filtered = getFiltered(uid)
  filtered[0].argv[index].value = res[0]
}


const openFiles = async (uid, index) => {
  const files = await window.pywebview.api.openFiles()
  if (!files) {
    return
  }

  const filtered = getFiltered(uid)
  filtered[0].argv[index].value = files.join(",")
}


const handleTabAdd = async () => {
  const number = fileArgvList.value.length;

  const item = {
    _uid: nanoid(),
    taskName: "任务" + (number + 1),
    argv: [{ value: '' }],
    pyFilePath: null,
  }
  fileArgvList.value = fileArgvList.value.concat(item)

  await window.pywebview.api.insertTable(tableName, item)
};

const handleTabDelete = async (uid) => {
  await window.pywebview.api.removeTableByCondition(tableName, "_uid", uid)

  const res = await window.pywebview.api.listTable(tableName)
  fileArgvList.value = res

  if (fileArgvList.value && fileArgvList.value.length > 0) {
    handleTabChange(fileArgvList.value[0]._uid)
  }
}

const getFiltered = (uid) => {
  return fileArgvList.value.filter(item => item._uid == uid)
}

const handleTabChange = async (uid) => {
  activeKey.value = uid

  const filtered = getFiltered(uid)
  interpPath.value = filtered?.[0]?.interpreter || ''
  timeoutSec.value = filtered?.[0]?.timeoutSec || 180

  reRenderEditor(uid)
}

const reRenderEditor = async (uid) => {
  renderEditor.value = false
  code.value = undefined

  const filtered = getFiltered(uid)
  if (!filtered || filtered.length === 0) {
    return
  }
  if (!filtered[0].pyFilePath) {
    return
  }
  const content = await window.pywebview.api.readContent(filtered[0].pyFilePath)
  if (!content) {
    return
  }
  code.value = content
  renderEditor.value = true
}




</script>


<style scoped>
.run-bar {
  margin-top: 10px;
  padding: 10px 12px;
  border: 1px solid var(--color-border-2);
  border-radius: 4px;
}

.interp-error {
  margin-top: 8px;
  color: rgb(var(--danger-6));
  font-size: 12px;
  line-height: 1.6;
}

.editor-wrap {
  height: calc(100% - 470px);
  min-height: 180px;
  margin-top: 10px;
}

.run-result {
  margin-top: 10px;
  max-height: 260px;
  overflow: auto;
}

.pane {
  margin-top: 8px;
  border: 1px solid var(--color-border-2);
  border-radius: 4px;
}

.pane-head {
  padding: 2px 8px;
  font-size: 12px;
  color: var(--color-text-2);
  border-bottom: 1px solid var(--color-border-2);
  background: var(--color-fill-1);
}

.pane pre {
  margin: 0;
  padding: 8px;
  max-height: 140px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-all;
  font-size: 12px;
  line-height: 1.5;
}

.pane pre.err {
  color: rgb(var(--danger-6));
}

.muted {
  color: var(--color-text-3);
  font-size: 12px;
}
</style>
