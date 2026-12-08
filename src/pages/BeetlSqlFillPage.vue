<template>
  <SqlFillPanel mode="beetlsql" :samples="BEETLSQL_SAMPLES"
    hint="只填 #{name}；-- @if / -- @else 可展开，-- @for 与 ${} 暂不支持，#name# 是 2.x 旧占位" />
</template>

<script setup lang="ts">
import SqlFillPanel from '../components/SqlFillPanel.vue'
import { BEETLSQL_SAMPLES } from './sqlSamples.js'
</script>
