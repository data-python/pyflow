<template>
  <div class="fgb" data-testid="fgb">
    <VueFlow
      :nodes="nodes"
      :edges="edges"
      :min-zoom="0.3"
      :max-zoom="1.8"
      :delete-key-code="['Delete', 'Backspace']"
      :nodes-draggable="true"
      :nodes-connectable="true"
      :edges-updatable="false"
      @connect="onConnect"
      @edges-change="onEdgesChange"
      @node-drag-stop="onDragStop"
    >
      <template #node-fg="props">
        <div class="fgb__node">
          <div class="fgb__head">
            <span class="fgb__id" :data-testid="`fgb-node-${props.data.id}`">{{ props.data.id }}</span>
            <span class="fgb__op">{{ props.data.op }}</span>
          </div>

          <div
            v-for="row in props.data.rows"
            :key="row.param"
            class="fgb__row"
            :data-testid="`fgb-row-${props.data.id}-${row.param}`"
          >
            <Handle
              type="target"
              :position="Position.Left"
              :id="`in:${row.param}`"
              class="fgb__handle fgb__handle--in"
            />
            <span class="fgb__param">{{ row.param }}</span>
            <span v-if="row.from" class="fgb__ref" :data-testid="`fgb-ref-${props.data.id}-${row.param}`">
              {{ row.from }}.{{ row.field }}
            </span>
            <span v-else-if="row.input" class="fgb__direct">← 输入.{{ row.input }}</span>
            <span v-else class="fgb__value">值</span>
          </div>

          <div class="fgb__outs" v-if="props.data.outs.length">
            <div
              v-for="field in props.data.outs"
              :key="field"
              class="fgb__out"
              :data-testid="`fgb-out-${props.data.id}-${field}`"
            >
              <span class="fgb__outfield">{{ field }}</span>
              <Handle
                type="source"
                :position="Position.Right"
                :id="`out:${field}`"
                class="fgb__handle fgb__handle--out"
              />
            </div>
          </div>
        </div>
      </template>
    </VueFlow>

    <div class="fgb__tip">
      拖节点挪位置（不保存，刷新回自动排列）；从右侧输出端口拉线到左侧参数端口建立 <code>$from</code>；选中线按 Delete 删掉引用。
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { Handle, Position, VueFlow } from '@vue-flow/core'
import { layoutFlow } from '../core/flowchart'
import '@vue-flow/core/dist/style.css'
import '@vue-flow/core/dist/theme-default.css'

const props = defineProps({
  flow: { type: Object, required: true },
  ops: { type: Array, default: () => [] },
  positions: { type: Object, default: () => ({}) },
})

const emit = defineEmits(['ref', 'move'])

// 初始 viewport 交给 flow 坐标本身：节点从左上角铺开，缩放靠滚轮。
// 试过 fit-view-on-init 和 useVueFlow().fitView，切 tab 时容器高度还是 0，量不出包围盒，
// 两种都会算出空视图；与其留一段无效调用，不如明确不自动 fit。
const opIndex = computed(() => {
  const map = {}
  for (const op of props.ops || []) map[op.name] = op
  return map
})

const refOf = (value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value
}

/**
 * 一行的三种状态：值 / $in / $from。参数清单优先取 action 的 parameters，
 * 取不到就退回 args 的 key —— 浏览器里没有 ops 时也要能看见已有参数。
 */
const rowsOf = (node) => {
  const spec = opIndex.value[node.op]
  const declared = Object.keys(spec?.parameters?.properties || {})
  const args = node.args && typeof node.args === 'object' ? node.args : {}
  const names = declared.length ? declared : Object.keys(args)
  const rows = []
  for (const param of names) {
    const raw = args[param]
    const ref = refOf(raw)
    if (ref && typeof ref.$from === 'string') {
      const at = ref.$from.indexOf('.')
      rows.push({
        param,
        from: at > 0 ? ref.$from.slice(0, at) : ref.$from,
        field: at > 0 ? ref.$from.slice(at + 1) : '',
      })
    } else if (ref && typeof ref.$in === 'string') {
      rows.push({ param, input: ref.$in })
    } else {
      rows.push({ param, value: true })
    }
  }
  return rows
}

const outsOf = (node) => Object.keys(opIndex.value[node.op]?.outputs || {})

const shape = computed(() => {
  const nodes = []
  const edges = []
  const auto = layoutFlow(props.flow, props.ops)
  const at = {}
  if (auto.ok) for (const box of auto.nodes) at[box.id] = { x: box.x, y: box.y }

  for (const node of props.flow?.nodes || []) {
    const pos = props.positions[node.id] || at[node.id] || { x: 40, y: 40 }
    nodes.push({
      id: node.id,
      type: 'fg',
      position: { x: pos.x, y: pos.y },
      data: { id: node.id, op: node.op || '（没选动作）', rows: rowsOf(node), outs: outsOf(node) },
    })
    const args = node.args && typeof node.args === 'object' ? node.args : {}
    for (const [param, raw] of Object.entries(args)) {
      const ref = refOf(raw)
      if (!ref || typeof ref.$from !== 'string') continue
      const at2 = ref.$from.indexOf('.')
      const source = at2 > 0 ? ref.$from.slice(0, at2) : ref.$from
      const field = at2 > 0 ? ref.$from.slice(at2 + 1) : ''
      edges.push({
        id: `e:${node.id}:${param}`,
        source,
        sourceHandle: `out:${field}`,
        target: node.id,
        targetHandle: `in:${param}`,
        label: param,
        animated: false,
        data: { to: node.id, param, from: `${source}.${field}` },
      })
    }
  }
  return { nodes, edges }
})

const nodes = computed(() => shape.value.nodes)
const edges = computed(() => shape.value.edges)

const onConnect = (connection) => {
  const sh = String(connection.sourceHandle || '')
  const th = String(connection.targetHandle || '')
  if (!sh.startsWith('out:') || !th.startsWith('in:')) return
  const field = sh.slice(4)
  const param = th.slice(3)
  if (!field || !param) return
  emit('ref', { node: connection.target, param, from: `${connection.source}.${field}` })
}

/** 边 id 是 e:<节点>:<参数>；只处理 remove，位置和选中变化不管。 */
const onEdgesChange = (changes) => {
  for (const change of changes || []) {
    if (change?.type !== 'remove') continue
    const parts = String(change.id || '').split(':')
    if (parts.length < 3 || parts[0] !== 'e') continue
    emit('ref', { node: parts[1], param: parts.slice(2).join(':'), from: null })
  }
}

const onDragStop = (event) => {
  const id = event?.node?.id
  const position = event?.node?.position
  if (!id || !position) return
  emit('move', { id, x: Math.round(position.x), y: Math.round(position.y) })
}
</script>

<style scoped>
.fgb {
  position: relative;
  flex: 1;
  display: flex;
  min-height: 0;
  background: var(--color-fill-1);
}
.fgb :deep(.vue-flow) {
  flex: 1;
  height: 100%;
  min-height: 0;
}
.fgb :deep(.vue-flow__node) {
  padding: 0;
  border: none;
  background: transparent;
  font-size: 12px;
}
.fgb :deep(.vue-flow__edge-text) {
  font-size: 11px;
  fill: var(--color-text-3);
}
.fgb :deep(.vue-flow__edge-textbg) {
  fill: var(--color-fill-1);
}
.fgb__node {
  width: 216px;
  padding: 6px 0 8px;
  border: 1px solid var(--color-border-2);
  border-radius: 6px;
  background: var(--color-bg-2);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.04);
}
.fgb__head {
  padding: 0 10px 6px;
  border-bottom: 1px dashed var(--color-border-2);
}
.fgb__id {
  display: block;
  font-family: var(--font-mono, monospace);
  font-size: 12px;
  font-weight: 600;
  color: var(--color-text-1);
}
.fgb__op {
  font-family: var(--font-mono, monospace);
  font-size: 11px;
  color: var(--color-text-3);
}
.fgb__row {
  position: relative;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 3px 10px;
  line-height: 1.4;
}
.fgb__row:hover {
  background: var(--color-fill-1);
}
.fgb__param {
  font-family: var(--font-mono, monospace);
  font-size: 11px;
  color: var(--color-text-2);
}
.fgb__ref {
  margin-left: auto;
  font-family: var(--font-mono, monospace);
  font-size: 10px;
  color: rgb(var(--primary-6));
}
.fgb__direct {
  margin-left: auto;
  font-size: 10px;
  color: var(--color-text-3);
}
.fgb__value {
  margin-left: auto;
  font-size: 10px;
  color: var(--color-text-3);
}
.fgb__outs {
  margin-top: 4px;
  padding-top: 4px;
  border-top: 1px dashed var(--color-border-2);
}
.fgb__out {
  position: relative;
  display: flex;
  justify-content: flex-end;
  padding: 2px 10px;
  font-family: var(--font-mono, monospace);
  font-size: 10px;
  color: var(--color-text-3);
}
.fgb :deep(.fgb__handle) {
  width: 8px;
  height: 8px;
  border: 1px solid var(--color-bg-2);
  background: var(--color-text-3);
}
.fgb :deep(.fgb__handle--in) {
  left: -4px;
  top: 50%;
}
.fgb :deep(.fgb__handle--out) {
  right: -4px;
  top: 50%;
  background: rgb(var(--primary-6));
}
.fgb__tip {
  position: absolute;
  left: 8px;
  bottom: 6px;
  max-width: 92%;
  padding: 2px 8px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.86);
  font-size: 11px;
  color: var(--color-text-3);
  line-height: 1.5;
  pointer-events: none;
}
.fgb__tip code {
  font-family: var(--font-mono, monospace);
}
</style>
