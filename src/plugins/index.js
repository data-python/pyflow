/**
 * 插件清单的加载与缓存。
 *
 * 抽出来是因为有两处要用：插件宿主页要渲染列表，动全局搜索要能搜到插件名。
 * 两处各拉一次不但浪费，还会出现「搜得到但页面还没加载」的不一致。
 *
 * 缓存只活在这个模块的内存里，刷新页面就没了 —— 清单的更新频率是"人 push 一次"，
 * 没必要做持久化，那样反而要处理过期。
 */

/**
 * 清单地址：
 *   1. VITE_PLUGIN_INDEX —— 调试线上插件时用它顶掉默认值
 *   2. dev 走本地插件服务（node _plugins/serve.mjs）
 *   3. 打包后走 Pages
 */
export const INDEX_URL =
  import.meta.env.VITE_PLUGIN_INDEX ||
  (import.meta.env.DEV
    ? 'http://localhost:5180/index.json'
    : 'https://data-python.github.io/pyflow-plugins/index.json')

/**
 * 把索引里的 base 和插件 id 拼成完整地址。
 *
 * base 可能写成绝对 URL（线上）或 /path/（同源部署），两种都要认。
 * 拼出来的必须能直接喂给 Wujie —— 它要一个完整地址自己去 fetch。
 */
export function entryUrl(base, id) {
  const abs = /^https?:\/\//.test(base || '') ? base : new URL(base || '/', window.location.origin).href
  return `${abs.endsWith('/') ? abs : `${abs}/`}${id}/`
}

/** 缓存的清单。null 表示还没拉过 —— 空数组是合法结果，不能当没拉过 */
let cached = null
let inflight = null

/**
 * 拉清单。并发调用共享同一次请求，重复调用走缓存。
 *
 * @param {object} options
 * @param {boolean} options.force 强制重拉，宿主页的"刷新"按钮用
 */
export async function loadPluginIndex({ force = false } = {}) {
  if (cached && !force) return cached
  if (inflight && !force) return inflight

  inflight = (async () => {
    const res = await fetch(INDEX_URL, { cache: 'no-store' })
    if (!res.ok) throw new Error(`清单返回 ${res.status}`)

    const data = await res.json()
    if (!Array.isArray(data.plugins)) throw new Error('清单格式不对，缺 plugins')

    cached = data.plugins.map((plugin) => ({ ...plugin, url: entryUrl(data.base, plugin.id) }))
    return cached
  })()

  try {
    return await inflight
  } finally {
    inflight = null
  }
}

/** 测试用：把缓存清掉 */
export function resetPluginIndexCache() {
  cached = null
  inflight = null
}
