<template>
  <Alert type="info" closable>
    贴 BeetlSQL 里的<strong>静态</strong> SQL，只填 <code>#{name}</code>。
    <code>#{name,jdbcType=...}</code> 这种带类型后缀的写法在本模式直接报错——BeetlSQL 的类型声明不走这套；
    <code>@{...}</code>、<code>@if</code> / <code>@for</code> / <code>@else</code> 是模板指令，出现即拒绝。
    生成的是 MySQL 单引号字面量，要求会话启用 <code>NO_BACKSLASH_ESCAPES</code>。
  </Alert>

  <SqlFillPanel
    mode="beetlsql"
    hint="BeetlSQL：只认 #{name}，不接受类型后缀与模板指令"
    :sample="SAMPLE"
  />
</template>

<script setup>
import SqlFillPanel from '../components/SqlFillPanel.vue'
// 带 limit / 时间范围的分页查询，演示纯静态占位与字符串参数
import { BEETLSQL_SAMPLE as SAMPLE } from './sqlSamples.js'
</script>
