import { describe, expect, it } from 'vitest'
import { collectRefs, layerNodes, layoutFlow } from '../../src/core/flowchart.js'

const flow = (nodes, inputs) => ({
  version: '1',
  id: 't',
  ...(inputs ? { inputs } : {}),
  nodes,
})

const chain = flow([
  { id: 'a', op: 'sqlfill_scan', args: { mode: 'mybatis', sql: { $in: 'sql' } } },
  { id: 'b', op: 'sqlfill_defaults', args: { mode: 'mybatis', sql: { $in: 'sql' } } },
  {
    id: 'c',
    op: 'sqlfill_render',
    args: { mode: 'mybatis', sql: { $in: 'sql' }, values: { $from: 'b.values' } },
  },
], { type: 'object', properties: { sql: { type: 'string' } }, required: ['sql'] })

describe('collectRefs', () => {
  it('把 $in 和 $from 拆成参数级引用', () => {
    const { deps, ins, froms } = collectRefs(chain)
    expect(ins.a).toEqual([{ param: 'sql', field: 'sql' }])
    expect(froms.c).toEqual([{ param: 'values', from: 'b', field: 'values' }])
    expect([...deps.c]).toEqual(['b'])
    expect([...deps.a]).toEqual([])
  })

  it('不是引用的普通字面值不算依赖', () => {
    const { deps } = collectRefs(flow([
      { id: 'x', op: 'sqlfill_scan', args: { sql: 'select 1', mode: 'mybatis' } },
    ]))
    expect([...deps.x]).toEqual([])
  })
})

describe('layerNodes：与后端 _kahn 同语义', () => {
  it('无依赖的节点同层，层内按 id 排序', () => {
    const { layers } = layerNodes(chain)
    expect(layers).toEqual([['a', 'b'], ['c']])
  })

  it('多上游取最晚的一层之后，不是只 +1 一条边', () => {
    const { layers } = layerNodes(flow([
      { id: 'a', op: 'o1', args: {} },
      { id: 'b', op: 'o2', args: { v: { $from: 'a.x' } } },
      { id: 'c', op: 'o3', args: { v: { $from: 'b.y' } } },
      { id: 'd', op: 'o4', args: { p: { $from: 'a.x' }, q: { $from: 'c.z' } } },
    ]))
    expect(layers).toEqual([['a'], ['b'], ['c'], ['d']])
  })

  it('环直接报错，不画出一张骗人的图', () => {
    const { error } = layerNodes(flow([
      { id: 'a', op: 'o1', args: { v: { $from: 'b.x' } } },
      { id: 'b', op: 'o2', args: { v: { $from: 'a.y' } } },
    ]))
    expect(error).toContain('存在环')
  })

  it('引用不存在的节点单独报错，不混成环', () => {
    const { error } = layerNodes(flow([
      { id: 'a', op: 'o1', args: { v: { $from: 'ghost.x' } } },
    ]))
    expect(error).toContain('不存在的节点')
    expect(error).not.toContain('存在环')
  })

  it('id 重复、空 id 都拒绝', () => {
    expect(layerNodes(flow([{ id: 'a' }, { id: 'a' }])).error).toContain('id 重复')
    expect(layerNodes(flow([{ id: '' }])).error).toContain('没写 id')
  })
})

describe('layoutFlow', () => {
  it('层号决定横坐标，同层纵向排开不重叠', () => {
    const { ok, nodes } = layoutFlow(chain)
    expect(ok).toBe(true)
    const byId = Object.fromEntries(nodes.map((n) => [n.id, n]))
    expect(byId.a.x).toBe(byId.b.x)
    expect(byId.c.x).toBeGreaterThan(byId.b.x)
    expect(byId.a.y).not.toBe(byId.b.y)
    expect(byId.a.y + byId.a.h).toBeLessThanOrEqual(byId.b.y)
  })

  it('节点高度随引用条数增长，装得下每条 $from 文案', () => {
    const { nodes } = layoutFlow(chain)
    const c = nodes.find((n) => n.id === 'c')
    expect(c.h).toBeGreaterThan(nodes.find((n) => n.id === 'a').h)
  })

  it('$from 生成一条带参数名的边，端点落在两个节点上', () => {
    const { edges } = layoutFlow(chain)
    expect(edges).toHaveLength(1)
    expect(edges[0]).toMatchObject({ from: 'b', to: 'c', param: 'values', field: 'values' })
    expect(edges[0].d.startsWith('M ')).toBe(true)
    expect(Number.isFinite(edges[0].lx)).toBe(true)
  })

  it('有 $in 时画输入节点并连虚线，没有就不画', () => {
    const withIn = layoutFlow(chain)
    expect(withIn.inputNode.fields).toEqual(['sql'])
    expect(withIn.inputEdges).toHaveLength(3)
    expect(withIn.inputNode.x).toBeLessThan(Math.min(...withIn.nodes.map((n) => n.x)))

    const noIn = layoutFlow(flow([{ id: 'a', op: 'o1', args: { sql: 'select 1' } }]))
    expect(noIn.inputNode).toBeNull()
    expect(noIn.inputEdges).toEqual([])
    expect(noIn.nodes[0].x).toBeGreaterThan(0)
  })

  it('画布尺寸包住所有节点，不留被裁掉的边', () => {
    const { nodes, width, height } = layoutFlow(chain)
    for (const n of nodes) {
      expect(n.x + n.w).toBeLessThanOrEqual(width)
      expect(n.y + n.h).toBeLessThanOrEqual(height)
    }
  })

  it('空 flow、坏节点都返回可读错误而不是空白画布', () => {
    expect(layoutFlow({}).error).toBe('没有节点可画')
    expect(layoutFlow({ nodes: [] }).error).toBe('没有节点可画')
    expect(layoutFlow(flow([{ id: 'a' }, { id: 'a' }])).error).toContain('id 重复')
  })
})

describe('跨层路由', () => {
  const deep = flow([
    { id: 'a', op: 'o1', args: {} },
    { id: 'b', op: 'o2', args: { v: { $from: 'a.x' } } },
    { id: 'c', op: 'o3', args: { v: { $from: 'b.y' }, w: { $from: 'a.x' } } },
  ])

  it('层差 1 走曲线，层差 > 1 走直角通道', () => {
    const { edges, nodes } = layoutFlow(deep)
    const near = edges.find((e) => e.from === 'a' && e.to === 'b')
    const far = edges.find((e) => e.from === 'a' && e.to === 'c')
    expect(near.crossLayer).toBe(false)
    expect(near.d).toContain('C')
    expect(far.crossLayer).toBe(true)
    expect(far.d).toContain('V')

    // 通道在整张图下面，不从节点身上压过去
    const bottom = Math.max(...nodes.map((n) => n.y + n.h))
    expect(far.ly).toBeGreaterThan(bottom)
  })

  it('多条跨层边各占一条通道，不重叠', () => {
    const { edges } = layoutFlow(flow([
      { id: 'a', op: 'o1', args: {} },
      { id: 'b', op: 'o2', args: { v: { $from: 'a.x' } } },
      { id: 'c', op: 'o3', args: { v: { $from: 'b.y' }, w: { $from: 'a.x' } } },
      { id: 'd', op: 'o4', args: { p: { $from: 'c.z' }, q: { $from: 'a.y' } } },
    ]))
    const lanes = edges.filter((e) => e.crossLayer).map((e) => e.ly)
    expect(lanes.length).toBeGreaterThan(1)
    expect(new Set(lanes).size).toBe(lanes.length)
  })

  it('画布高度会把通道算进去，不被裁掉', () => {
    const { edges, height } = layoutFlow(deep)
    for (const e of edges) expect(e.ly).toBeLessThan(height)
  })
})

describe('节点高度估算', () => {
  const ops = [
    { name: 'o1', parameters: { properties: { a: {}, b: {} } }, outputs: { x: {}, y: {} } },
    { name: 'o2', parameters: { properties: { a: {} } }, outputs: {} },
  ]
  const graph = flow([
    { id: 'p', op: 'o1', args: { a: '1', b: '2' } },
    { id: 'q', op: 'o2', args: { a: '1' } },
  ])

  it('有 outputs 的节点要留出输出区高度，否则会压到下一个节点', () => {
    const withOps = layoutFlow(graph, ops)
    const without = layoutFlow(graph)
    const p1 = withOps.nodes.find((n) => n.id === 'p')
    const p2 = without.nodes.find((n) => n.id === 'p')
    expect(p1.h).toBeGreaterThan(p2.h)
    expect(p1.h - p2.h).toBeGreaterThanOrEqual(30)
  })

  it('同层节点按估算高度排开，不重叠', () => {
    const { nodes } = layoutFlow(graph, ops)
    const [first, second] = nodes.slice().sort((a, b) => a.y - b.y)
    expect(first.y + first.h).toBeLessThanOrEqual(second.y)
  })
})
