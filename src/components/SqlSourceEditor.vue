<template>
  <div ref="host" class="sql-source-editor"></div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as monaco from 'monaco-editor'
import EditorWorker from 'monaco-editor/editor/editor.worker?worker'

const props = defineProps<{ modelValue: string }>()
const emit = defineEmits<{ 'update:modelValue': [value: string] }>()
const host = ref<HTMLDivElement>()
let editor: monaco.editor.IStandaloneCodeEditor | undefined
let model: monaco.editor.ITextModel | undefined
let listener: monaco.IDisposable | undefined

onMounted(() => {
  // 沿用现有编辑器的 worker 分发，避免覆盖 JSON 页的 JsonWorker。
  if (!self.MonacoEnvironment) {
    self.MonacoEnvironment = { getWorker: () => new EditorWorker() }
  }
  model = monaco.editor.createModel(props.modelValue, 'sql')
  editor = monaco.editor.create(host.value!, {
    model, theme: 'vs-dark', automaticLayout: true,
    ariaLabel: '原始 SQL', minimap: { enabled: false },
    fontSize: 13, lineHeight: 23, tabSize: 2,
    padding: { top: 12, bottom: 12 },
    scrollBeyondLastLine: false, wordWrap: 'on',
  })
  listener = editor.onDidChangeModelContent(() => emit('update:modelValue', editor!.getValue()))
})
watch(() => props.modelValue, (value) => {
  if (editor && editor.getValue() !== value) editor.setValue(value)
})
onBeforeUnmount(() => {
  listener?.dispose()
  editor?.dispose()
  model?.dispose()
})
</script>

<style scoped>
.sql-source-editor { height: 100%; min-height: 280px; overflow: hidden; border-radius: 6px; }
</style>
