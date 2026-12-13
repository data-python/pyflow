// 能力运行时：把各能力的 handler 集合合并成一个分派器，并守住「一个工具名只能有一个实现」。
// 新增能力时只在这里加一行注册，不用改回路本身。

import { createDispatcher } from './capabilityAgent.js'

/**
 * 合并多组 handler。重名不静默覆盖：后注册的生效，但把重名记下来给测试和调用方看见。
 * @param {Record<string, Record<string, Function>>} sets 形如 { sqlfill: {...}, json2csv: {...} }
 */
export function mergeHandlers(sets = {}) {
  const handlers = {}
  const duplicates = []
  const sources = {}
  for (const [label, set] of Object.entries(sets)) {
    for (const [name, handler] of Object.entries(set || {})) {
      if (typeof handler !== 'function') continue
      if (handlers[name]) duplicates.push(name)
      handlers[name] = handler
      sources[name] = label
    }
  }
  return { handlers, duplicates, sources }
}

/**
 * 组装能力运行时。
 * @returns {{handlers: object, duplicates: string[], sources: object, dispatch: Function, handles: (name: string) => boolean}}
 */
export function createCapabilityRuntime(sets = {}) {
  const merged = mergeHandlers(sets)
  return {
    ...merged,
    dispatch: createDispatcher(merged.handlers),
    handles: (name) => typeof merged.handlers[name] === 'function',
  }
}
