<template>
  <div class="jtg">
    <Card class="jtg__card" :bordered="false">
      <p class="jtg__lead">
        粘贴一份接口 JSON，生成能直接复制进项目的类型声明或 JSON Schema。只在本地计算，不联网、不落盘。
      </p>

      <div class="jtg__bar">
        <Space>
          <span class="jtg__label">输出</span>
          <RadioGroup v-model="target" type="button" size="small" data-testid="jtg-target">
            <Radio value="ts">TypeScript</Radio>
            <Radio value="schema">JSON Schema</Radio>
          </RadioGroup>
        </Space>
        <Space>
          <span class="jtg__label">根名</span>
          <Input v-model="rootName" class="jtg__name" size="small" placeholder="Root" data-testid="jtg-name" />
          <Button size="small" data-testid="jtg-sample" @click="fillSample">示例</Button>
          <Button size="small" data-testid="jtg-clear" @click="clearAll">清空</Button>
          <Button type="primary" size="small" :loading="working" data-testid="jtg-run" @click="run">生成</Button>
        </Space>
      </div>

      <div class="jtg__grid">
        <section class="jtg__pane">
          <div class="jtg__head">
            <strong>输入 JSON</strong>
            <span class="jtg__meta" data-testid="jtg-size">{{ inputMeta }}</span>
          </div>
          <Textarea
            v-model="input"
            class="jtg__input"
            placeholder='{"id": 1, "name": "张三", "tags": ["a"], "meta": null}'
            allow-clear
            data-testid="jtg-input"
          />
        </section>

        <section class="jtg__pane">
          <div class="jtg__head">
            <strong>{{ target === 'ts' ? 'TypeScript' : 'JSON Schema' }}</strong>
            <span class="jtg__meta" data-testid="jtg-summary">{{ summary }}</span>
          </div>
          <pre class="jtg__out" data-testid="jtg-output">{{ output || '点「生成」后结果放这里' }}</pre>
        </section>
      </div>

      <Alert v-if="error" class="jtg__alert" type="error" data-testid="jtg-error">{{ error }}</Alert>

      <div class="jtg__foot">
        <Space>
          <Button size="small" :disabled="!output" data-testid="jtg-copy" @click="copy">复制</Button>
          <span v-if="copied" class="jtg__copied" data-testid="jtg-copied">已复制</span>
        </Space>
        <p class="jtg__note">
          样本推断，不代表完整接口契约：缺字段按 optional、显式 null 按 nullable，日期与枚举不做猜测。
          上限 5 MiB / 深度 64 / 节点 2000，超限直接报错。
        </p>
      </div>
    </Card>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue'
import { generate, JsonTypeError, LIMITS } from './jsonType'

const SAMPLE = JSON.stringify({
  id: 1,
  name: '张三',
  active: true,
  score: 98.5,
  tags: ['vip', 'new'],
  profile: { city: '北京', level: 3 },
  history: [{ at: 1735689600, action: 'login' }],
  deleted_at: null,
}, null, 2)

const input = ref('')
const target = ref('ts')
const rootName = ref('Root')
const output = ref('')
const error = ref('')
const working = ref(false)
const copied = ref(false)
const size = ref(0)

const bytes = computed(() => new TextEncoder().encode(input.value).length)
const inputMeta = computed(() => (bytes.value ? `${(bytes.value / 1024).toFixed(1)} KiB` : '空'))
const summary = computed(() => {
  if (error.value) return '未生成'
  return output.value ? `${output.value.split('\n').length - 1} 行` : `上限 ${LIMITS.bytes / 1024 / 1024} MiB`
})

const fillSample = () => {
  input.value = SAMPLE
  copied.value = false
  run()
}

const clearAll = () => {
  input.value = ''
  output.value = ''
  error.value = ''
  copied.value = false
  size.value = 0
}

const run = () => {
  working.value = true
  copied.value = false
  error.value = ''
  try {
    const outcome = generate(input.value, target.value, { name: rootName.value || 'Root' })
    output.value = outcome.output
    size.value = bytes.value
  } catch (ex) {
    output.value = ''
    error.value = ex instanceof JsonTypeError ? ex.message : `生成失败：${ex?.message || ex}`
  } finally {
    working.value = false
  }
}

const copy = async () => {
  if (!output.value) return
  try {
    await navigator.clipboard.writeText(output.value)
    copied.value = true
  } catch {
    // 剪贴板不可用（无权限/非安全上下文）时不假装成功
    error.value = '复制失败：当前环境不允许写剪贴板，请手动选中文本复制'
  }
}
</script>

<style scoped>
.jtg { height: 100%; padding: 12px; }

.jtg__card { height: 100%; }

.jtg__lead { margin: 0 0 10px; color: var(--color-text-3); font-size: 12px; line-height: 1.6; }

.jtg__bar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}

.jtg__label { color: var(--color-text-3); font-size: 12px; }

.jtg__name { width: 120px; }

.jtg__grid { display: grid; gap: 10px; grid-template-columns: 1fr 1fr; }

@media (max-width: 1100px) {
  .jtg__grid { grid-template-columns: 1fr; }
}

.jtg__pane { display: flex; flex-direction: column; min-width: 0; }

.jtg__head {
  display: flex;
  gap: 8px;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 4px;
  font-size: 12px;
}

.jtg__meta { color: var(--color-text-3); font-size: 12px; }

.jtg__input,
.jtg__out {
  box-sizing: border-box;
  height: 340px;
  margin: 0;
  padding: 8px 10px;
  overflow: auto;
  color: var(--color-text-1);
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 12px;
  line-height: 1.6;
  white-space: pre;
  background: var(--color-fill-2);
  border-radius: 6px;
}

.jtg__out { border: 1px solid var(--color-border-2); }

.jtg__alert { margin-top: 10px; }

.jtg__foot { margin-top: 10px; }

.jtg__copied { color: #1d7a3e; font-size: 12px; }

.jtg__note { margin: 6px 0 0; color: var(--color-text-3); font-size: 12px; line-height: 1.6; }
</style>
