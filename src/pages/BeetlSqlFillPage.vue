<template>
  <SqlFillPanel mode="beetlsql" :samples="BEETLSQL_SAMPLES"
    hint="仅支持 #{name}；不支持 jdbcType 后缀或 BeetlSQL 动态模板指令" />
</template>

<script setup lang="ts">
import SqlFillPanel from '../components/SqlFillPanel.vue'
import { BEETLSQL_SAMPLES } from './sqlSamples.js'
</script>
