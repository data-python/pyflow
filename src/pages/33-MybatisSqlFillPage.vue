<template>
  <SqlFillPanel mode="mybatis" :samples="MYBATIS_SAMPLES"
    hint="支持 #{name} / #{name,jdbcType=...}；动态标签支持 if / choose / where / set / trim / foreach / sql / include，片段外 ${...} 不支持" />
</template>

<script setup lang="ts">
import SqlFillPanel from '../components/SqlFillPanel.vue'
import { MYBATIS_SAMPLES } from './sqlSamples.js'
</script>
