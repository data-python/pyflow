/**
 * PyFlow 插件 SDK —— 插件侧只需要引这一个文件。
 *
 * 插件永远不直接碰 pywebview、也不碰 Python。所有能力都必须问壳要，壳负责：
 * 查契约 → 查 manifest 声明 → 查 layer === core → 执行 → 回结果 → 留痕。
 *
 * 两种容器，一套调用：
 *   - Wujie（官方插件，trust=official）：`$wujie.props.pyflow` 是同域对象，
 *     函数直接引用，返回值直接是 Promise，不序列化、不走消息通道。
 *   - 裸 iframe（社区插件）：跨域，只能 postMessage，SDK 帮你包成 Promise。
 *
 * 插件作者写 `invoke('fs.saveFile', {...})` 就行，不需要知道自己被哪个容器装的。
 */

const CALL_TIMEOUT = 30000

/** 消息通道的请求序号，只在裸 iframe 下用得上 */
let seq = 0
const pending = new Map()

/** 事件监听表：两种容器共用同一份，SDK 内部负责对接各自的传输 */
const listeners = new Map()

const isWujie = () => Boolean(window.$wujie && window.$wujie.props)

/**
 * Wujie 注入的 bridge。壳在 setupApp 时以 props 传给子应用，
 * 子应用通过 `window.$wujie.props.pyflow` 拿到。
 */
function wujieBridge() {
  const bridge = isWujie() ? window.$wujie.props.pyflow : null
  return bridge && typeof bridge.invoke === 'function' ? bridge : null
}

/** 裸 iframe：父窗口地址。跨域时读不到具体值，只能作为 postMessage 的目标 */
function parentOrigin() {
  try {
    return window.parent.location.origin
  } catch {
    // 跨域访问父窗口 location 会抛 SecurityError，这时用 * 让浏览器按来源投递
    return '*'
  }
}

function dispatch(event, payload) {
  const set = listeners.get(event)
  if (!set) return
  for (const fn of set) {
    try {
      fn(payload)
    } catch (err) {
      console.error(`[pyflow] 事件 ${event} 的处理器抛错`, err)
    }
  }
}

// 裸 iframe 的响应监听只注册一次，模块加载时就挂上
if (typeof window !== 'undefined' && !isWujie()) {
  window.addEventListener('message', (e) => {
    const data = e.data
    if (!data || data.__pyflow !== true) return

    if (data.type === 'result') {
      const task = pending.get(data.id)
      if (!task) return
      pending.delete(data.id)
      clearTimeout(task.timer)
      if (data.ok) task.resolve(data.data)
      else task.reject(Object.assign(new Error(data.error || '插件调用失败'), { code: data.code }))
      return
    }

    if (data.type === 'event') dispatch(data.event, data.payload)
  })
}

/**
 * 调一个能力。
 *
 * @param {string} name  能力名，必须在插件 manifest.json 的 capabilities 里声明过
 * @param {object} args  参数。只传路径字符串，不要传文件内容——大块数据走消息通道会卡死
 * @returns {Promise<any>} 壳的返回值；壳拒绝时 reject，err.code 是拒绝原因码
 */
export function invoke(name, args = {}, timeout = CALL_TIMEOUT) {
  const bridge = wujieBridge()
  if (bridge) return bridge.invoke(name, args, timeout)

  if (window.parent === window) {
    return Promise.reject(new Error('当前页面不在 PyFlow 容器里，invoke 不可用'))
  }

  return new Promise((resolve, reject) => {
    const id = `c${++seq}`
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error(`调用 ${name} 超时（${timeout}ms）`))
    }, timeout)

    pending.set(id, { resolve, reject, timer })
    window.parent.postMessage({ __pyflow: true, type: 'invoke', id, name, args }, parentOrigin())
  })
}

/**
 * 订阅壳发来的事件。Wujie 下走官方 bus（同域共享内存），裸 iframe 下走 postMessage。
 */
export function on(event, handler) {
  if (wujieBridge() && window.$wujie.bus) {
    window.$wujie.bus.$on(event, handler)
    return () => window.$wujie.bus.$off(event, handler)
  }

  if (!listeners.has(event)) listeners.set(event, new Set())
  listeners.get(event).add(handler)
  return () => listeners.get(event)?.delete(handler)
}

/**
 * 向壳广播一个事件。壳那边用 `bus.$on` / message 监听。
 * 用于「插件干完了」「插件要关自己」这类通知，不用于请求-响应。
 */
export function emit(event, payload) {
  const bridge = wujieBridge()
  if (bridge) {
    // Wujie 同域，壳把 bus 也挂在 bridge 上，这里直接转发
    if (typeof bridge.emit === 'function') return bridge.emit(event, payload)
    if (window.$wujie.bus) return window.$wujie.bus.$emit(event, payload)
    return undefined
  }

  window.parent.postMessage({ __pyflow: true, type: 'event', event, payload }, parentOrigin())
  return undefined
}

/** 当前被谁装着，插件排查问题时打日志用 */
export function status() {
  if (wujieBridge()) return { container: 'wujie', alive: Boolean(window.$wujie?.alive) }
  if (window.parent !== window) return { container: 'iframe' }
  return { container: 'none' }
}

/** 壳是不是已经就绪。插件可以在 mounted 里 await 一下再渲染 */
export function ready() {
  return Promise.resolve(status().container !== 'none')
}

// 非模块场景（插件写纯 HTML）直接拿全局
if (typeof window !== 'undefined') {
  window.PyFlow = { invoke, on, emit, status, ready }
}
