<template>
  <Modal
    :visible="visible"
    :mask-closable="false"
    :closable="!busy"
    :footer="false"
    title="模拟手写图片"
    class="pyflow-handwrite-modal"
    data-testid="handwrite-modal"
    @cancel="close"
  >
    <div class="hw-body">
      <p v-if="purpose" class="hw-purpose" data-testid="handwrite-purpose">{{ purpose }}</p>

      <div v-if="!hasApi" class="hw-empty" data-testid="handwrite-no-desktop">
        当前不是桌面端（没有 pywebview），手写图只在桌面端可用。
      </div>

      <template v-else>
        <div class="hw-text" data-testid="handwrite-text">{{ text }}</div>

        <div class="hw-field">
          <label class="hw-label" for="handwrite-font">字体文件</label>
          <div class="hw-row">
            <Input id="handwrite-font" v-model="fontPath" placeholder=".ttf / .otf / .ttc 绝对路径" data-testid="handwrite-font" />
            <Button size="small" :disabled="busy" data-testid="handwrite-pick-font" @click="pickFont">选择…</Button>
          </div>
        </div>

        <div class="hw-field">
          <label class="hw-label" for="handwrite-dir">输出目录</label>
          <div class="hw-row">
            <Input id="handwrite-dir" v-model="outputDir" placeholder="默认桌面（或 6-4 页面存过的目录）" data-testid="handwrite-dir" />
            <Button size="small" :disabled="busy" data-testid="handwrite-pick-dir" @click="pickDir">选择…</Button>
          </div>
        </div>

        <div class="hw-hint">只输出第一页，长文本后面的页会被裁掉；同目录已有同名图片会失败，不覆盖。</div>

        <div v-if="resultPath" class="hw-result" data-testid="handwrite-result">
          <span class="hw-path">{{ resultPath }}</span>
          <Button size="mini" data-testid="handwrite-open" @click="openResult">打开</Button>
        </div>

        <div v-if="error" class="hw-error" data-testid="handwrite-error">{{ error }}</div>

        <div class="hw-actions">
          <Button size="small" :disabled="busy" data-testid="handwrite-cancel" @click="close">取消</Button>
          <Button
            type="primary"
            size="small"
            :loading="busy"
            :disabled="busy || !text.trim()"
            data-testid="handwrite-confirm"
            @click="runRender"
          >
            生成
          </Button>
        </div>
      </template>
    </div>
  </Modal>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { Button, Input, Modal } from '@arco-design/web-vue'

const props = defineProps({
  visible: { type: Boolean, default: false },
  text: { type: String, default: '' },
  fontPath: { type: String, default: '' },
  outputDir: { type: String, default: '' },
  purpose: { type: String, default: '' },
})

const emit = defineEmits(['update:visible', 'settle'])

const fontPath = ref('')
const outputDir = ref('')
const busy = ref(false)
const error = ref('')
const resultPath = ref('')
let saved = null

const getApi = () => window.pywebview?.api
const hasApi = computed(() => typeof getApi()?.handwrite === 'function')

// 字体和目录都存过表：用户没传就用上次的，别每次都从头选。
const loadSaved = async () => {
  if (saved !== null) return saved
  try {
    saved = (await getApi()?.getTable?.('HandWrite')) || {}
  } catch {
    saved = {}
  }
  return saved
}

watch(
  () => props.visible,
  async (visible) => {
    if (!visible) {
      busy.value = false
      return
    }
    busy.value = false
    error.value = ''
    resultPath.value = ''
    const store = await loadSaved()
    fontPath.value = props.fontPath || store.fontPath || ''
    outputDir.value = props.outputDir || store.outPath || ''
  },
)

const close = () => {
  if (busy.value) return
  emit('update:visible', false)
}

// 生成成功才结算：失败留在弹框里，用户能改字体或目录再试，不必重新触发能力。
const runRender = async () => {
  if (busy.value || !hasApi.value || !props.text.trim()) return
  busy.value = true
  error.value = ''
  resultPath.value = ''
  try {
    const path = await getApi().handwrite(props.text, fontPath.value.trim(), outputDir.value.trim())
    if (typeof path !== 'string' || !path.trim()) {
      error.value = '没有拿到输出路径，检查字体文件和输出目录'
      busy.value = false
      return
    }
    resultPath.value = path
    busy.value = false
    emit('settle', { ok: true, path, chars: props.text.length })
  } catch (err) {
    error.value = String(err?.message || err)
    busy.value = false
  }
}

const pickFont = async () => {
  if (busy.value) return
  const picked = await getApi()?.openFontFile?.()
  if (typeof picked === 'string' && picked.trim()) fontPath.value = picked
  else if (Array.isArray(picked) && picked.length) fontPath.value = String(picked[0])
}

const pickDir = async () => {
  if (busy.value) return
  const picked = await getApi()?.openFolder?.()
  if (typeof picked === 'string' && picked.trim()) outputDir.value = picked
  else if (Array.isArray(picked) && picked.length) outputDir.value = String(picked[0])
}

const openResult = () => {
  if (resultPath.value) getApi()?.openPath?.(resultPath.value)
}
</script>

<style>
/* 助手抽屉是 z-index 2002 的浮层：Arco 把 z-index 加在 mask 上，容器还在 1001，
   抽屉的 overlay 会盖住弹框按钮（e2e 里点不到就是这个原因）。抬容器而不是 mask。 */
.arco-modal-container.pyflow-handwrite-modal {
  z-index: 3000 !important;
}
</style>

<style scoped>
.hw-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.hw-purpose {
  margin: 0;
  color: var(--color-text-2);
}
.hw-empty {
  color: var(--color-text-3);
}
.hw-text {
  padding: 10px;
  border-radius: 4px;
  background: var(--color-fill-2);
  font-size: 13px;
  line-height: 1.6;
  word-break: break-all;
  max-height: 120px;
  overflow: auto;
}
.hw-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.hw-label {
  font-size: 12px;
  color: var(--color-text-2);
}
.hw-row {
  display: flex;
  gap: 8px;
  align-items: center;
}
.hw-hint {
  font-size: 12px;
  color: var(--color-text-3);
}
.hw-result {
  display: flex;
  gap: 8px;
  align-items: center;
  font-size: 12px;
  color: var(--color-text-2);
}
.hw-path {
  word-break: break-all;
}
.hw-error {
  padding: 8px 10px;
  border-radius: 4px;
  background: var(--color-danger-light-1);
  color: var(--color-danger-6);
  font-size: 12px;
}
.hw-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--color-border-2);
}
</style>
