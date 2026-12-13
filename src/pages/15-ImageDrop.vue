<template>
  <Card>
    <Space>
      <span>拖拽上传演示</span>
      <Tag :color="nativeDrop ? 'green' : 'orange'">
        {{ nativeDrop ? '原生路径：pywebviewFullPath' : 'base64 回退' }}
      </Tag>
      <Link target="_blank" href="https://pywebview.flowrl.com/guide/">pywebview</Link>
    </Space>
    <div class="hint">
      pywebview 5.0 起原生支持拖拽取真实路径：在 Python 侧给 DOM 节点绑 <code>drop</code> 事件，
      事件里的 <code>dataTransfer.files[n].pywebviewFullPath</code> 就是本地绝对路径（WebView2 通过
      <code>CoreWebView2File</code> 拿到，再按文件名回填）。前端 JS 的 File 对象依旧只有 blob，没有路径。
    </div>
  </Card>

  <Card style="margin-top: 10px;">
    <Row :gutter="10">
      <Col flex="auto">
        <Input v-model="dir" readonly placeholder="尚未选择，默认位置见下方">
          <template #prefix>保存到</template>
        </Input>
      </Col>
      <Col flex="130px">
        <Button type="primary" long @click="chooseDir">选择目录</Button>
      </Col>
      <Col flex="130px">
        <Button type="outline" long :disabled="!ready" @click="openDir">打开目录</Button>
      </Col>
    </Row>

    <div
      class="drop"
      :class="{ 'drop-active': dragging && ready, 'drop-disabled': !ready }"
      @dragenter.prevent="onDragEnter"
      @dragover.prevent="onDragEnter"
      @dragleave.prevent="dragging = false"
      @drop.prevent="onDrop"
    >
      <div class="drop-icon">{{ ready ? '⇩' : '🔒' }}</div>
      <div class="drop-title">
        {{ !ready ? '请先选择保存目录' : dragging ? '松手就上传' : '把图片拖到这里' }}
      </div>
      <div class="drop-sub">
        {{ ready ? '支持 png / jpg / gif / webp / bmp，单张 50MB 以内' : `默认位置：${defaultDir || '~/Pictures/pyflow-uploads'}` }}
      </div>
      <Button type="primary" :disabled="!ready" :loading="saving" @click="pickFiles">选择图片</Button>
    </div>

    <Alert v-if="!hasApi" type="warning" style="margin-top: 10px;">
      当前不在 pywebview 里运行（浏览器直接打开），只能看界面，落盘接口不可用。
    </Alert>
  </Card>

  <Card v-if="results.length" style="margin-top: 10px;" title="本次上传">
    <div v-for="(item, i) in results" :key="i" class="item">
      <img
        v-if="item.thumb"
        :src="item.thumb"
        class="thumb"
        :class="{ 'thumb-click': item.ok, 'thumb-busy': previewPath === item.path }"
        :title="item.ok ? '点击预览' : item.error"
        alt=""
        @click="item.ok && preview(item)"
      />
      <div v-else class="thumb thumb-empty">无预览</div>
      <div class="item-main">
        <div class="item-name">
          {{ item.name }}
          <Tag v-if="item.ok" color="green" size="small">已保存</Tag>
          <Tag v-else color="red" size="small">失败</Tag>
        </div>
        <div class="item-meta">
          <span v-if="item.ok">{{ item.width }}×{{ item.height }} · {{ prettySize(item.size) }}</span>
          <span v-else class="err">{{ item.error }}</span>
        </div>
        <div v-if="item.ok" class="item-path" :title="item.path">{{ item.path }}</div>
      </div>
    </div>
  </Card>

  <Card style="margin-top: 10px;">
    <template #title>目录里已有 {{ existing.length }} 张</template>
    <template #extra>
      <Space>
        <span class="dir-hint" :title="dir">{{ dir }}</span>
        <Link @click="refreshExisting">刷新</Link>
      </Space>
    </template>
    <div v-if="!existing.length" class="empty">还没有文件</div>
    <div v-for="f in existing.slice(0, 12)" :key="f.path" class="item">
      <img
        v-if="f.thumb"
        :src="f.thumb"
        class="thumb thumb-click"
        :class="{ 'thumb-busy': previewPath === f.path }"
        title="点击预览"
        alt=""
        @click="preview(f)"
      />
      <div v-else class="thumb thumb-empty thumb-click" :class="{ 'thumb-busy': previewPath === f.path }"
           title="点击预览" @click="preview(f)">IMG</div>
      <div class="item-main">
        <div class="item-name">{{ f.name }}</div>
        <div class="item-meta">{{ prettySize(f.size) }}</div>
        <div class="item-path" :title="f.path">{{ f.path }}</div>
      </div>
    </div>
  </Card>
</template>

<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import { Message } from '@arco-design/web-vue'
// viewer.js 的 Vue 3 封装；browser 入口自带 viewerjs 样式，不用再单独 import css
import { useViewer } from 'v-viewer'

const tableName = 'ImageDrop'
const MAX = 50 * 1024 * 1024

const hasApi = ref(typeof window !== 'undefined' && !!window.pywebview?.api)
const dir = ref('')
const defaultDir = ref('')
const ready = computed(() => !!dir.value)
const nativeDrop = ref(false)
const dragging = ref(false)
const saving = ref(false)
const results = ref([])
const existing = ref([])

const prettySize = (n) => {
  if (!n && n !== 0) return '-'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

// —— 点缩略图看大图（viewer.js 的 Vue 3 封装）——
// 只取被点的那一张：目录里十几张原图全预取，内存和 IPC 都不值当。
// 缩略图只有 96px，直接喂给 viewer 是糊的，所以由 Python 现读一份大图 data URL。
const previewPath = ref('')
const previewImages = ref([])
const { show: openViewer } = useViewer({
  images: () => previewImages.value,
  options: {
    navbar: false,
    title: true,
    // viewer 要等 CSS 过渡的 transitionend 才 bind 键盘和工具栏，过渡没跑起来就只剩
    // 「能看不能点」，为一次淡入赌这个不值当，直接关掉
    transition: false,
    maxZoomRatio: 8,
    toolbar: {
      zoomIn: 1,
      zoomOut: 1,
      oneToOne: 1,
      reset: 1,
      rotateLeft: 1,
      rotateRight: 1,
      flipHorizontal: 1,
      flipVertical: 1,
    },
  },
})

// viewer.js 自带 Esc 关闭和点空白关闭，keyboard 默认开，不用自己补
const preview = async (item) => {
  if (!hasApi.value) return Message.warning('不在 pywebview 里运行，读不到原图')
  if (!item?.path) return Message.warning('没有本地路径，预览不了')
  if (previewPath.value) return
  previewPath.value = item.path
  try {
    const res = await window.pywebview.api.previewImage(item.path)
    if (!res?.ok) return Message.error(res?.error || '读取原图失败')
    // 尺寸 viewer 自己会补在标题后面，这里只给文件名和大小，别写重
    previewImages.value = [{ src: res.src, alt: `${res.name} · ${prettySize(item.size)}` }]
    openViewer(0)
  } catch (err) {
    Message.error(String(err))
  } finally {
    previewPath.value = ''
  }
}

const refreshExisting = async () => {
  if (!hasApi.value || !ready.value) return
  try {
    const res = await window.pywebview.api.listUploadImages(dir.value)
    existing.value = res?.files || []
  } catch (err) {
    // 列表刷新失败不该把上传结果一起吞掉，留着上一次的结果并给出提示
    console.warn('[ImageDrop] 列目录失败', err)
    Message.warning('刷新目录失败：' + String(err))
  }
}

// pywebview 的 api 是页面加载后才注入的：早于 pywebviewready 调用只会拿到 undefined，
// 而且事件有可能在监听挂上之前就发过，所以用轮询兜底
const waitApi = () =>
  new Promise((resolve) => {
    if (window.pywebview?.api) return resolve(true)
    let tries = 0
    const tick = () => {
      if (window.pywebview?.api) return resolve(true)
      if (++tries > 30) return resolve(false)
      setTimeout(tick, 100)
    }
    window.addEventListener('pywebviewready', () => resolve(true), { once: true })
    tick()
  })

const loadDir = async () => {
  hasApi.value = await waitApi()
  if (!hasApi.value) return
  defaultDir.value = await window.pywebview.api.getUploadDir()
  nativeDrop.value = await window.pywebview.api.supportsNativeDrop()
  const saved = await window.pywebview.api.getTable(tableName)
  // 只恢复上次明确选过的目录，不拿默认值自动填：没选过就一直保持拖拽区禁用
  if (saved?.dir) {
    dir.value = saved.dir
    await refreshExisting()
  }
}

// Python 侧拿到真实路径后通过 evaluate_js 回调这里
const onNativeDrop = async (files) => {
  if (!ready.value) {
    return Message.warning('请先选择保存目录')
  }
  const paths = (files || []).map((f) => f.path).filter(Boolean)
  if (!paths.length) {
    return Message.warning('没拿到本地路径（拖的是文件夹？），请改用「选择图片」')
  }
  await savePaths(paths)
}

const savePaths = async (paths) => {
  saving.value = true
  try {
    const res = await window.pywebview.api.saveLocalImages(dir.value, paths)
    const list = res?.results || []
    results.value = [...list, ...results.value].slice(0, 50)
    const okCount = list.filter((r) => r.ok).length
    // 全部失败时别报"已保存 0 张"这种废话，直接把第一条原因说出来
    if (!okCount) {
      Message.error(list[0]?.error || '没有文件被保存')
    } else if (okCount < list.length) {
      Message.warning(`已保存 ${okCount} 张，${list.length - okCount} 个被跳过`)
    } else {
      Message.success(`已保存 ${okCount} 张到 ${res?.dir || dir.value}`)
    }
    await refreshExisting()
    // 记住目录是锦上添花，失败不能让"已保存"的结果白瞎
    try {
      await rememberDir()
    } catch (err) {
      console.warn('[ImageDrop] 记录目录失败', err)
    }
  } catch (err) {
    Message.error(String(err))
  } finally {
    saving.value = false
  }
}

onMounted(async () => {
  window.__pyflowNativeDrop = onNativeDrop
  await loadDir()
})

onBeforeUnmount(() => {
  delete window.__pyflowNativeDrop
})

const rememberDir = async () => {
  if (hasApi.value) await window.pywebview.api.upsertTable(tableName, { dir: dir.value }, 0)
}

const chooseDir = async () => {
  if (!hasApi.value) return Message.warning('不在 pywebview 里运行')
  const picked = await window.pywebview.api.chooseUploadDir(dir.value || defaultDir.value)
  if (!picked) return
  dir.value = picked
  await rememberDir()
  await refreshExisting()
}

const openDir = async () => {
  if (!hasApi.value || !ready.value) return
  await window.pywebview.api.openUploadDir(dir.value)
}

const onDragEnter = () => {
  // 没选目录时不亮高亮，drop 也直接忽略
  if (ready.value) dragging.value = true
}

const toBase64 = (buffer) => {
  const bytes = new Uint8Array(buffer)
  const chunk = 0x8000
  let binary = ''
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

const onDrop = async (e) => {
  dragging.value = false
  if (!ready.value) {
    return Message.warning('请先选择保存目录')
  }
  // 原生路径模式下由 Python 的 DOM 事件接管，JS 这里只负责视觉与 preventDefault
  if (nativeDrop.value) {
    if (!e.dataTransfer?.files?.length) {
      Message.warning('只接受图片文件（文件夹拖不进来）')
    }
    return
  }

  const files = Array.from(e.dataTransfer?.files || [])
  const images = files.filter((f) => f.type.startsWith('image/'))
  if (!images.length) {
    return Message.warning(files.length ? '只接受图片文件' : '没有识别到文件')
  }
  const tooBig = images.filter((f) => f.size > MAX)
  if (tooBig.length) Message.warning(`${tooBig[0].name} 超过 50MB，已跳过`)
  const accepted = images.filter((f) => f.size <= MAX)
  if (!accepted.length) return

  if (!hasApi.value) {
    return Message.warning('不在 pywebview 里运行，无法落盘')
  }

  saving.value = true
  try {
    const items = await Promise.all(
      accepted.map(async (f) => ({
        name: f.name,
        data: `data:${f.type || 'image/png'};base64,${toBase64(await f.arrayBuffer())}`,
      }))
    )
    const res = await window.pywebview.api.saveDroppedImages(dir.value, items)
    const list = res?.results || []
    results.value = [...list, ...results.value].slice(0, 50)
    const okCount = list.filter((r) => r.ok).length
    if (!okCount) Message.error(list[0]?.error || '没有文件被保存')
    else if (okCount < list.length) Message.warning(`已保存 ${okCount} 张，${list.length - okCount} 个被跳过`)
    else Message.success(`已保存 ${okCount} 张到 ${res?.dir || dir.value}`)
    await refreshExisting()
    try {
      await rememberDir()
    } catch (err) {
      console.warn('[ImageDrop] 记录目录失败', err)
    }
  } catch (err) {
    Message.error(String(err))
  } finally {
    saving.value = false
  }
}

const pickFiles = async () => {
  if (!hasApi.value) return Message.warning('不在 pywebview 里运行')
  if (!ready.value) return Message.warning('请先选择保存目录')
  const paths = await window.pywebview.api.openPicFiles()
  if (!paths?.length) return
  await savePaths(paths)
}
</script>

<style scoped>
.hint {
  margin-top: 8px;
  color: var(--color-text-2);
  font-size: 13px;
  line-height: 1.7;
}

.hint code {
  background: var(--color-fill-2);
  padding: 0 4px;
  border-radius: 3px;
}

.drop {
  margin-top: 12px;
  padding: 28px 16px;
  border: 1px dashed var(--color-border-2);
  border-radius: 6px;
  text-align: center;
  transition: all 0.15s;
  background: var(--color-fill-1);
}

.drop-active {
  border-color: rgb(var(--primary-6));
  background: var(--color-primary-light-1);
}

.drop-disabled {
  cursor: not-allowed;
  opacity: 0.75;
  background: var(--color-fill-2);
}

.drop-disabled .drop-icon,
.drop-disabled .drop-title {
  color: var(--color-text-3);
}

.drop-icon {
  font-size: 30px;
  color: var(--color-text-3);
  line-height: 1;
}

.drop-title {
  margin: 10px 0 4px;
  font-size: 15px;
  font-weight: 500;
}

.drop-sub {
  margin-bottom: 14px;
  color: var(--color-text-3);
  font-size: 12px;
}

.item {
  display: flex;
  gap: 12px;
  padding: 8px 0;
  border-top: 1px solid var(--color-border-1);
}

.item:first-child {
  border-top: none;
}

.thumb {
  width: 56px;
  height: 56px;
  object-fit: cover;
  border-radius: 4px;
  flex: none;
}

.thumb-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--color-fill-2);
  color: var(--color-text-3);
  font-size: 12px;
}

.thumb-click {
  cursor: zoom-in;
  transition: opacity 0.15s;
}

.thumb-click:hover {
  opacity: 0.82;
}

.thumb-busy {
  cursor: progress;
  opacity: 0.4;
}

.item-main {
  min-width: 0;
  flex: auto;
}

.item-name {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
}

.item-meta {
  color: var(--color-text-3);
  font-size: 12px;
  margin-top: 2px;
}

.item-path {
  color: var(--color-text-3);
  font-size: 12px;
  margin-top: 2px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.err {
  color: rgb(var(--danger-6));
}

.empty {
  color: var(--color-text-3);
  font-size: 13px;
}

.dir-hint {
  display: inline-block;
  max-width: 420px;
  overflow: hidden;
  color: var(--color-text-3);
  font-size: 12px;
  text-overflow: ellipsis;
  vertical-align: middle;
  white-space: nowrap;
}
</style>

