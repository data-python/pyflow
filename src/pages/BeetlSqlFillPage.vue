<template>
  <SqlFillPanel mode="beetlsql" :samples="BEETLSQL_SAMPLES"
    hint="只填 #{name}；${} 是原样输出、-- @ 是模板指令、#name# 是 2.x 旧占位，一律拒绝" />
</template>

<script setup lang="ts">
import SqlFillPanel from '../components/SqlFillPanel.vue'
import { BEETLSQL_SAMPLES } from './sqlSamples.js'
</script>
