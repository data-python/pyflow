<template>


  <Button type="outline" @click="openPdfFile">选择PDF</Button>

  <p v-show="pdfPath">
    pdf路径:
    <Link class="open-link" @click="openTarget(pdfPath)">{{ pdfPath }}</Link>
  </p>

  <p v-show="outlinePath">
    大纲生成路径:
    <Link class="open-link" @click="openTarget(outlinePath)">{{ outlinePath }}</Link>
  </p>



</template>

<script setup>
import {ref} from "vue";

const pyFilePath = ref(null)
const pdfPath = ref(null)
const outlinePath = ref(null)

import { Notification } from "@arco-design/web-vue";

//
// 交给系统默认程序打开：webview 里 <a target="_blank"> 打本地 txt 会白屏
const openTarget = async (path) => {
  if (!path) {
    return
  }
  const res = await window.pywebview.api.openPath(path)
  if (res?.ok) {
    return
  }
  Notification.error({content: res?.error || '打开失败'})
}

const openPdfFile = async () => {
  const pdfFilePath = await window.pywebview.api.openPdfFile()
  if (!pdfFilePath) {
    return
  }

  pdfPath.value = pdfFilePath[0]

  const outlinesFilePath = await window.pywebview.api.genPdfOutlines(pdfFilePath[0])
  outlinePath.value = outlinesFilePath
};








</script>

<style scoped>
.open-link {
  cursor: pointer;
}
</style>
