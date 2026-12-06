<template>
  <div class="editor" ref="dom"></div>
</template>

<script setup>
import { onMounted, onBeforeUnmount, ref } from 'vue';
import * as monaco from 'monaco-editor';

import EditorWorker from 'monaco-editor/editor/editor.worker?worker';

self.MonacoEnvironment = {
  getWorker() {
    return new EditorWorker();
  },
};

const props = defineProps({
  modelValue: String,
});

const emit = defineEmits(['update:modelValue']);

const dom = ref();

let instance;

onMounted(() => {
  const pythonModel = monaco.editor.createModel(props.modelValue, 'python');

  instance = monaco.editor.create(dom.value, {
    // readOnly: true,
    model: pythonModel,
    tabSize: 2,
    automaticLayout: true,
    scrollBeyondLastLine: false,
  });

  instance.onDidChangeModelContent(() => {
    const value = instance.getValue();
    emit('update:modelValue', value);
  });
});

onBeforeUnmount(() => {
  // monaco 实例与 model 不手动销毁会常驻内存
  instance?.getModel()?.dispose();
  instance?.dispose();
});
</script>

<style scoped>
.editor {
  height: 100%;
}
</style>
