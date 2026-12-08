<template>
  <Alert type="info" closable>
    贴 MyBatis 日志或 XML 里的<strong>静态</strong> SQL，只填 <code>#{参数}</code>。
    <code>#{name,jdbcType=BIGINT}</code> 里的类型后缀会被忽略，参数名按点号保留（<code>#{user.id}</code> 与 <code>#{user_id}</code> 是两回事）。
    遇到 <code>&lt;if&gt;</code> / <code>&lt;where&gt;</code> / <code>&lt;foreach&gt;</code> / <code>${...}</code>
    直接报错，不剥标签、不猜条件。生成的是 MySQL 单引号字面量，要求会话启用 <code>NO_BACKSLASH_ESCAPES</code>。
  </Alert>

  <SqlFillPanel
    mode="mybatis"
    hint="MyBatis：收 #{name} 与 #{name,jdbcType=...}，后缀只记录不参与生成"
    :sample="SAMPLE"
  />
</template>

<script setup>
import SqlFillPanel from '../components/SqlFillPanel.vue'
// 取自真实日志：带 jdbcType 的租户查询，演示后缀忽略与字符串拼接
import { MYBATIS_SAMPLE as SAMPLE } from './sqlSamples.js'
</script>
