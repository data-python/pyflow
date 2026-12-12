<template>
  <Card>
    <Space>
      <span>桌面能力自检</span>
      <Tag :color="hasApi ? 'green' : 'red'">{{ hasApi ? 'pywebview 已就绪' : '不在 pywebview 里' }}</Tag>
      <Tag v-if="caps.backend" color="arcoblue">后端 {{ caps.backend }}</Tag>
      <Tag v-if="caps.allowDownloads !== undefined" :color="caps.allowDownloads ? 'green' : 'orange'">
        下载放行 {{ caps.allowDownloads ? '开' : '关' }}
      </Tag>
    </Space>
    <div class="hint">
      演示 pywebview 官方 examples 第一批搬运的三项能力：保存对话框、下载放行、清除站点数据。
      方案与验收口径见仓库 <code>_todo/20261207-pw.md</code>。
    </div>
  </Card>

  <Card style="margin-top: 10px;">
    <template #title>保存对话框 saveFile</template>
    <Row :gutter="10">
      <Col flex="auto">
        <Input v-model="defaultName" placeholder="默认文件名，例如 大纲.csv">
          <template #prefix>另存为</template>
        </Input>
      </Col>
      <Col flex="150px">
        <Button type="primary" long :disabled="!hasApi" @click="saveWithContent">写一段文本</Button>
      </Col>
      <Col flex="120px">
        <Button type="outline" long :disabled="!hasApi" @click="pickOnly">只选路径</Button>
      </Col>
    </Row>
    <div class="hint">
      取消对话框返回 <code>null</code>，不报错。内容用 <code>writeFile</code> 落盘，
      写之前弹一次覆盖确认由系统对话框负责。
    </div>
  </Card>

  <Card style="margin-top: 10px;">
    <template #title>下载放行 ALLOW_DOWNLOADS</template>
    <Button type="outline" :disabled="!hasApi" @click="downloadText">下载一段文本</Button>
    <div class="hint">
      开关在 <code>pyapp/main.py</code> 里，赋值过 <code>webview.settings['ALLOW_DOWNLOADS'] = true</code>
      之后，页面触发的下载会弹一次系统保存框；关掉时浏览器层的下载会被静默取消，按钮点了没反应。
      <br />
      Linux（Qt 后端）这条现在是坏的：pywebview 6.2.1 的 <code>qt.py</code> 还在调 Qt5 的
      <code>setPath</code>，Qt6 里叫 <code>setDownloadDirectory</code> + <code>setDownloadFileName</code>，
      点下载会在 stderr 抛 AttributeError。要落盘就自己走 <code>saveFile</code> + <code>writeFile</code>。
    </div>
  </Card>

  <Card style="margin-top: 10px;">
    <template #title>清除站点数据 clearSiteData</template>
    <Space>
      <Popconfirm content="会清掉登录态、localStorage 与缓存，确定？" @ok="clearData">
        <Button type="outline" status="danger" :disabled="!hasApi">清除</Button>
      </Popconfirm>
      <span class="path">数据目录：{{ caps.storageDir || '—' }}</span>
    </Space>
    <div class="hint">
      cookie 当场清掉（Qt / macOS 后端除外：pywebview 那边没做线程 marshal，工作线程里调会
      把进程 SIGTRAP 掉，所以只删 profile 目录，重启后生效）。localStorage / IndexedDB 在
      profile 目录里，运行期被后端锁着时返回 <code>pending</code>，下次启动前补删
      （见 <code>pyapp/utils/site_data_utils.py</code>）。
    </div>
  </Card>
</template>

<script setup>
import { onMounted, reactive, ref } from 'vue'
import { Message } from '@arco-design/web-vue'

const hasApi = ref(false)
const defaultName = ref('pyflow-demo.txt')
const caps = reactive({})

// pywebview 的 api 对象先挂上、方法后注入，光判断 api 存在会在 onMounted 里拿到空壳
const ready = () => typeof window.pywebview?.api?.getDesktopCaps === 'function'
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

onMounted(async () => {
  hasApi.value = await waitApi()
  if (!hasApi.value) return
  Object.assign(caps, await window.pywebview.api.getDesktopCaps())
})

const saveWithContent = async () => {
  try {
    const path = await window.pywebview.api.saveFile(defaultName.value, ['Text (*.txt)', 'All files (*.*)'])
    if (!path) return Message.info('已取消')
    await window.pywebview.api.writeFile(path, `由 pyflow 写入\n${new Date().toLocaleString()}\n`)
    Message.success('已写入 ' + path)
  } catch (err) {
    Message.error(String(err))
  }
}

const pickOnly = async () => {
  const path = await window.pywebview.api.saveFile(defaultName.value)
  Message.info(path ? '选中的路径：' + path : '已取消')
}

// 下载由浏览器层触发，Python 侧只负责放行与弹框
const downloadText = () => {
  const blob = new Blob(['pyflow 下载放行示例\n'], { type: 'text/plain' })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = 'pyflow-download.txt'
  link.click()
  URL.revokeObjectURL(link.href)
  Message.info('已触发下载，若没弹保存框说明开关没生效')
}

const clearData = async () => {
  const res = await window.pywebview.api.clearSiteData()
  if (res?.storage === 'refused') {
    Message.warning('这个路径不像 pyflow 自己的站点目录，已拒绝删除，避免误伤别的应用')
    return
  }
  const cookieKept = res?.cookies === 'restart'
  const text = {
    purged: 'cookie 与本地数据已清空，重开需要重新登录',
    pending: cookieKept
      ? '本地数据目录被占用，cookie 与目录都要等下次启动才清'
      : 'cookie 已清，本地数据目录被占用，下次启动前补删',
    empty: cookieKept ? '没有独立的数据目录，cookie 等下次启动清' : '没有独立的数据目录，cookie 已清空',
  }[res?.storage] || '已清 cookie'
  Message.success(text)
}
</script>

<style scoped>
.hint {
  margin-top: 8px;
  color: var(--color-text-3);
  font-size: 12px;
  line-height: 1.6;
}

.path {
  color: var(--color-text-3);
  font-size: 12px;
}
</style>
