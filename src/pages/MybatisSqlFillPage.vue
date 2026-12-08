<template>
  <SqlFillPanel mode="mybatis" :samples="MYBATIS_SAMPLES"
    hint="支持 #{name} / #{name,jdbcType=...}；不支持 XML 动态标签或 ${...}" />
</template>

<script setup lang="ts">
import SqlFillPanel from '../components/SqlFillPanel.vue'
import { MYBATIS_SAMPLES } from './sqlSamples.js'
</script>
