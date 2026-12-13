/**
 * flow 只读画布的布局计算：把 nodes + args 里的 $in / $from 变成坐标和连线。
 *
 * 分层语义必须和 pyapp/core/flow.py 的 _kahn 一致：每轮把所有入度归零的节点放同一层，
 * 层内按 id 排序。否则「校验」给的分层和画布画的分层会对不上，用户没法互相对照。
 *
 * 不落库：布局每次按依赖关系现算，不写进 flow payload，也不新增表。
 */

const NODE_W = 216
const HEAD_H = 46
const ROW_H = 22
const OUT_H = 18
const COL_GAP = 104
const ROW_GAP = 30
const PAD_X = 24
const PAD_Y = 24
const INPUT_W = 156

const str = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v))

const refOf = (value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  if (typeof value.$from === 'string') return { kind: '$from', raw: value.$from }
  if (typeof value.$in === 'string') return { kind: '$in', raw: value.$in }
  return null
}

const splitFrom = (raw) => {
  const at = raw.indexOf('.')
  if (at <= 0 || at === raw.length - 1) return { node: raw, field: '' }
  return { node: raw.slice(0, at), field: raw.slice(at + 1) }
}

/** 收集每个节点引用了哪些上游节点。返回 {deps: {id: Set}, ins: {id: [{param, field}]}, froms: {id: [{param, from, field}]}} */
export const collectRefs = (flow) => {
  const nodes = Array.isArray(flow?.nodes) ? flow.nodes : []
  const deps = {}
  const ins = {}
  const froms = {}
  for (const node of nodes) {
    const id = str(node?.id)
    deps[id] = new Set()
    ins[id] = []
    froms[id] = []
    const args = node?.args && typeof node.args === 'object' ? node.args : {}
    for (const [param, value] of Object.entries(args)) {
      const ref = refOf(value)
      if (!ref) continue
      if (ref.kind === '$in') {
        ins[id].push({ param, field: ref.raw })
        continue
      }
      const { node: up, field } = splitFrom(ref.raw)
      froms[id].push({ param, from: up, field })
      deps[id].add(up)
    }
  }
  return { deps, ins, froms }
}

/** 与后端 _kahn 同构的分层；有环或引用不存在的节点时返回 {error}。 */
export const layerNodes = (flow) => {
  const nodes = Array.isArray(flow?.nodes) ? flow.nodes : []
  const ids = nodes.map((n) => str(n?.id))
  const dup = ids.filter((id, i) => ids.indexOf(id) !== i)
  if (dup.length) return { error: `节点 id 重复：${[...new Set(dup)].join('、')}` }
  const empty = ids.filter((id) => !id)
  if (empty.length) return { error: `有节点没写 id：${nodes.length} 个节点里 ${empty.length} 个空 id` }

  const { deps } = collectRefs(flow)
  const known = new Set(ids)
  const unknown = []
  for (const [id, set] of Object.entries(deps)) {
    for (const up of set) if (!known.has(up)) unknown.push(`${id} ← ${up}`)
  }
  if (unknown.length) return { error: `引用了不存在的节点：${unknown.join('；')}` }

  const indegree = {}
  const children = {}
  for (const id of ids) {
    indegree[id] = deps[id] ? deps[id].size : 0
    children[id] = children[id] || []
  }
  for (const id of ids) {
    for (const up of deps[id] || []) children[up].push(id)
  }

  let ready = ids.filter((id) => indegree[id] === 0).sort()
  const layers = []
  const done = new Set()
  while (ready.length) {
    layers.push(ready)
    ready.forEach((id) => done.add(id))
    const next = []
    for (const id of ready) {
      for (const child of children[id] || []) {
        indegree[child] -= 1
        if (indegree[child] === 0) next.push(child)
      }
    }
    ready = next.sort()
  }
  const leftover = ids.filter((id) => !done.has(id))
  if (leftover.length) return { error: `存在环：${leftover.sort().join('、')}` }
  return { layers }
}

/** 估算真实渲染高度：头部 + 每行参数 + 输出区。和组件 CSS 的行高保持一致，否则节点会叠。 */
const nodeHeight = (inCount, outCount) =>
  HEAD_H + ROW_H * inCount + (outCount ? 6 + OUT_H * outCount : 0) + 10

const outsCountOf = (ops, opName) => {
  const hit = (ops || []).find((op) => op.name === opName)
  return Object.keys(hit?.outputs || {}).length
}

/**
 * 计算只读画布。返回：
 * { ok, error?, nodes, edges, inputNode, inputEdges, width, height }
 * nodes[i] = { id, op, layer, x, y, w, h, inputs, froms }
 * edges[i] = { from, to, param, field, label, d }
 */
export const layoutFlow = (flow, ops) => {
  const nodes = Array.isArray(flow?.nodes) ? flow.nodes : []
  if (!nodes.length) return { ok: false, error: '没有节点可画' }
  const layered = layerNodes(flow)
  if (layered.error) return { ok: false, error: layered.error }

  const { ins, froms } = collectRefs(flow)
  const inputFields = Object.keys(flow?.inputs?.properties || {})
  const usesInput = Object.values(ins).some((list) => list.length)
  const originX = usesInput ? PAD_X + INPUT_W + COL_GAP : PAD_X

  const placed = {}
  const out = []
  let maxRight = 0
  let maxBottom = 0

  layered.layers.forEach((layer, li) => {
    let y = PAD_Y
    for (const id of layer) {
      const node = nodes.find((n) => str(n?.id) === id) || {}
      const nodeIns = ins[id] || []
      const nodeFroms = froms[id] || []
      const h = nodeHeight(nodeIns.length + nodeFroms.length, outsCountOf(ops, node.op))
      const x = originX + li * (NODE_W + COL_GAP)
      const box = {
        id,
        op: str(node.op),
        layer: li,
        x,
        y,
        w: NODE_W,
        h,
        inputs: nodeIns,
        froms: nodeFroms,
      }
      placed[id] = box
      out.push(box)
      maxRight = Math.max(maxRight, x + NODE_W)
      maxBottom = Math.max(maxBottom, y + h)
      y += h + ROW_GAP
    }
  })

  // 同一个节点收到多条边时，端点按槽位均分，避免所有线挤在中点看起来只有一条。
  const slotTotal = {}
  const outTotal = {}
  for (const box of out) {
    slotTotal[box.id] = box.froms.length + box.inputs.length
  }
  for (const box of out) {
    for (const ref of box.froms) outTotal[ref.from] = (outTotal[ref.from] || 0) + 1
  }
  const outUsed = {}
  const at = (box, index, total) => box.y + (box.h * (index + 1)) / (total + 1)

  // 跨层的边（层号差 > 1）走节点下方的横向通道，别让线从中间那列节点身上压过去。
  let lanes = 0
  const laneY = () => maxBottom + 28 + lanes * 14
  const curve = (x1, y1, x2, y2) => {
    const bend = Math.max(28, (x2 - x1) / 2)
    return `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`
  }
  const route = (fromLayer, toLayer, x1, y1, x2, y2) => {
    if (toLayer - fromLayer <= 1) {
      return { d: curve(x1, y1, x2, y2), lx: (x1 + x2) / 2, ly: (y1 + y2) / 2 - 6 }
    }
    const laneX1 = x1 + COL_GAP / 2
    const laneX2 = x2 - COL_GAP / 2
    const ly = laneY()
    lanes += 1
    return {
      d: `M ${x1} ${y1} H ${laneX1} V ${ly} H ${laneX2} V ${y2} H ${x2}`,
      lx: (laneX1 + laneX2) / 2,
      ly: ly + 13,
    }
  }

  const edges = []
  for (const box of out) {
    const total = slotTotal[box.id]
    box.froms.forEach((ref, k) => {
      const up = placed[ref.from]
      if (!up) return
      const oi = outUsed[ref.from] || 0
      outUsed[ref.from] = oi + 1
      const x1 = up.x + up.w
      const y1 = at(up, oi, outTotal[ref.from])
      const x2 = box.x
      const y2 = at(box, k, total)
      const path = route(up.layer, box.layer, x1, y1, x2, y2)
      edges.push({
        from: up.id,
        to: box.id,
        param: ref.param,
        field: ref.field,
        label: ref.param,
        crossLayer: box.layer - up.layer > 1,
        ...path,
      })
    })
  }

  const inputEdges = []
  let inputNode = null
  if (usesInput) {
    const targets = out.filter((b) => b.inputs.length)
    const top = Math.min(...targets.map((b) => b.y))
    const bottom = Math.max(...targets.map((b) => b.y + b.h))
    const h = HEAD_H + 14 * inputFields.length + 8
    const y = (top + bottom) / 2 - h / 2
    inputNode = { x: PAD_X, y, w: INPUT_W, h, fields: inputFields }
    const total = targets.reduce((sum, b) => sum + b.inputs.length, 0)
    let k = 0
    for (const box of targets) {
      const slots = slotTotal[box.id]
      box.inputs.forEach((ref, i) => {
        const x1 = inputNode.x + INPUT_W
        const y1 = at(inputNode, k, total)
        const x2 = box.x
        const y2 = at(box, box.froms.length + i, slots)
        const path = route(-1, box.layer, x1, y1, x2, y2)
        inputEdges.push({
          to: box.id,
          field: ref.field,
          param: ref.param,
          crossLayer: box.layer > 0,
          ...path,
        })
        k += 1
      })
    }
  }

  return {
    ok: true,
    nodes: out,
    edges,
    inputNode,
    inputEdges,
    width: Math.max(maxRight + PAD_X, 480),
    height: Math.max(maxBottom + PAD_Y + (lanes ? lanes * 14 + 20 : 0), 220),
    lanes,
    layers: layered.layers.length,
  }
}
