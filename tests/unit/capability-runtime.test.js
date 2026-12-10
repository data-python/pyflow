import { describe, expect, it, vi } from 'vitest'
import { createCapabilityRuntime, mergeHandlers } from '../../src/core/capabilityRuntime.js'
import { createJson2csvHandlers, JSON2CSV_ACTIONS } from '../../src/core/json2csvActions.js'
import { createSqlfillHandlers, SQLFILL_ACTIONS } from '../../src/core/sqlfillActions.js'

describe('能力运行时：合并与分派', () => {
  it('多组 handler 合并成一张表，并记住每个工具来自哪个能力', () => {
    const merged = mergeHandlers({
      sqlfill: { sqlfill_collect: () => {} },
      json2csv: { json2csv_convert: () => {} },
    })
    expect(Object.keys(merged.handlers).sort()).toEqual(['json2csv_convert', 'sqlfill_collect'])
    expect(merged.sources.sqlfill_collect).toBe('sqlfill')
    expect(merged.duplicates).toEqual([])
  })

  it('重名不静默：后注册的生效，但把重名记下来', () => {
    const first = vi.fn()
    const second = vi.fn()
    const merged = mergeHandlers({
      a: { same_tool: first },
      b: { same_tool: second },
    })
    expect(merged.duplicates).toEqual(['same_tool'])
    expect(merged.handlers.same_tool).toBe(second)
  })

  it('非函数值直接忽略，不会污染分派表', () => {
    const merged = mergeHandlers({ a: { ok_tool: () => {}, bad_tool: 'nope' } })
    expect(Object.keys(merged.handlers)).toEqual(['ok_tool'])
  })

  it('handles() 能判断某个工具是否有实现', () => {
    const runtime = createCapabilityRuntime({ json2csv: { json2csv_convert: async () => ({ ok: true, content: '{}' }) } })
    expect(runtime.handles('json2csv_convert')).toBe(true)
    expect(runtime.handles('sqlfill_exec')).toBe(false)
  })

  it('dispatch 命中实现，未注册的工具回 UNKNOWN_TOOL 而不是抛异常', async () => {
    const runtime = createCapabilityRuntime({ json2csv: { json2csv_convert: async () => ({ ok: true, content: '{"ok":true}' }) } })
    expect(await runtime.dispatch('json2csv_convert', {})).toEqual({ ok: true, declined: false, content: '{"ok":true}' })

    const missing = await runtime.dispatch('not_registered', {})
    expect(missing.ok).toBe(false)
    expect(JSON.parse(missing.content).code).toBe('UNKNOWN_TOOL')
  })
})

describe('能力运行时：真实注册表自洽', () => {
  it('两个真实能力的 action 名全部有实现，且没有重名', () => {
    const runtime = createCapabilityRuntime({
      sqlfill: createSqlfillHandlers(),
      json2csv: createJson2csvHandlers(),
    })
    expect(runtime.duplicates).toEqual([])
    for (const name of [...SQLFILL_ACTIONS, ...JSON2CSV_ACTIONS]) {
      expect(runtime.handles(name), name).toBe(true)
    }
    expect(Object.keys(runtime.handlers).sort()).toEqual([...SQLFILL_ACTIONS, ...JSON2CSV_ACTIONS].sort())
  })

  it('不传任何能力时也能组装，分派一律 UNKNOWN_TOOL', async () => {
    const runtime = createCapabilityRuntime()
    expect(runtime.handles('sqlfill_collect')).toBe(false)
    expect(JSON.parse((await runtime.dispatch('sqlfill_collect', {})).content).code).toBe('UNKNOWN_TOOL')
  })
})
