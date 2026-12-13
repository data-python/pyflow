<template>
  <SqlFillPanel mode="beetlsql" :samples="BEETLSQL_SAMPLES"
    hint="只填 #{name}；-- @if / -- @else / -- @for / -- @where / -- @trim 可展开，${} 与 #name# 旧占位不支持" />
</template>

<script setup lang="ts">
import SqlFillPanel from '../components/SqlFillPanel.vue'
import { BEETLSQL_SAMPLES } from './sqlSamples.js'
</script>
