/**
 * 插件能力桥（壳侧）—— 插件想干活，只能从这里过。
 *
 * 一次 invoke 走完五步：查契约 → 查 manifest 声明 → 查 layer → 执行 → 留痕。
 * 任何一步不过就带着原因码拒绝，插件拿到的错误是可判断的，不是一句"失败"。
 *
 * 为什么不让插件直连 pywebview：插件是远程页面，一旦能直连就等于把本机文件系统
 * 和凭据交出去了。桥在这里，才有地方做白名单和记录。
 */
import WujieVue from 'wujie-vue3'

const api = () => window.pywebview?.api

/** 原语层：不碰业务逻辑，只做"选个目录""存个文件"这类动作 */
const PRIMITIVES = {
  'fs.pickDirectory': () => api().openFolder(),
  'fs.pickDirectories': () => api().openFolders(),
  'fs.pickFiles': () => api().openFiles(),
  'fs.openPath': (args) => api().openPath(args.path),
  'fs.saveFile': (args) => api().saveFile(args.defaultName ?? '', args.fileTypes ?? null),
  // 读文本给插件用。判断放在读完以后，是因为 readContent 没有"先问大小"的入口；
  // 二进制大文件不走这条路 —— 插件要处理那种文件就让壳去做，别把内存搬来搬去。
  'fs.readFile': async (args) => {
    const text = await api().readContent(args.path)
    if (typeof text === 'string' && text.length > 2 * 1024 * 1024) {
      throw new Error('文件超过 2MB，插件侧不适合整块读入')
    }
    return text
  },
  // 写文本。设上限是因为内容要跨一层消息通道，几十兆的表格会把窗口卡死；
  // 大文件应该由插件给出源路径，走 fs.* 让壳自己读，而不是把内容搬过来。
  'fs.writeFile': (args) => {
    if (typeof args.content !== 'string') throw new Error('content 必须是字符串')
    if (args.content.length > 2 * 1024 * 1024) throw new Error('内容超过 2MB，请改用路径方式')
    return api().writeFile(args.path, args.content)
  },
  'app.info': () => api().getDesktopCaps(),
  'app.capabilities': () => api().listCapabilities(),
}

/**
 * 契约 action 层：对应 capabilities.py 里那些 action。
 *
 * 注意：契约里的 action 大多带 requiresUi，形态是"模型发起 → 桌面端弹窗"。
 * 插件自己就是界面，不需要壳再弹一次，所以这里直接映射到底层方法，
 * 跳过 requiresUi 那一层。参数校验由各 api 方法自己做。
 */
const ACTIONS = {
  json2csv_convert: (args) => api().json2csv(args.path),
  excelmerge_preview: (args) => api().excelMerge('preview', args),
  excelmerge_merge: (args) => api().excelMerge('merge', args),
  pdfoutline_read: (args) => api().pdfOutlines(args.path),
}

/**
 * 目前对外只开这两张表里的能力。
 *
 * layer 隔离（core / sample）还没做完，先用"白名单在不在表里"代替：
 * 表里没有的一律拒绝，避免示例代码顺手调进来的能力被外部插件用上。
 * 等 P0 把 core/samples 拆完，这里改成查契约里的 layer 字段。
 */
export const OPEN_CAPABILITIES = [...Object.keys(PRIMITIVES), ...Object.keys(ACTIONS)]

const LOG_LIMIT = 200
const callLog = []

function record(entry) {
  callLog.push({ ...entry, at: new Date().toISOString() })
  if (callLog.length > LOG_LIMIT) callLog.shift()
}

/** 调用留痕，给"这个插件刚才干了什么"用 */
export function getCallLog(pluginId) {
  return pluginId ? callLog.filter((r) => r.plugin === pluginId) : callLog.slice()
}

function reject(pluginId, name, code, message) {
  record({ plugin: pluginId, name, code, ok: false })
  const err = new Error(message)
  err.code = code
  throw err
}

/**
 * 给一个插件造一份 bridge。每个插件一份，插件 id 闭在里面，留痕不用靠插件自觉上报。
 *
 * @param {{id: string, capabilities?: string[]}} manifest 插件清单
 */
export function createBridge(manifest) {
  const pluginId = manifest?.id || 'unknown'
  const declared = new Set(manifest?.capabilities || [])

  return {
    /** 插件 id，插件自查用 */
    plugin: pluginId,

    async invoke(name, args = {}) {
      if (typeof name !== 'string' || !name) {
        return reject(pluginId, String(name), 'BAD_CAPABILITY', '能力名不能为空')
      }

      // 1. 有没有这个能力
      const fn = PRIMITIVES[name] || ACTIONS[name]
      if (!fn) {
        return reject(pluginId, name, 'CAPABILITY_NOT_FOUND', `壳里没有能力 ${name}`)
      }

      // 2. 插件有没有声明过
      if (!declared.has(name)) {
        return reject(
          pluginId,
          name,
          'CAPABILITY_NOT_DECLARED',
          `插件 ${pluginId} 没在 manifest.json 的 capabilities 里声明 ${name}`,
        )
      }

      // 3. 壳在不在。浏览器里直接打开页面时没有 pywebview，得给出能看懂的原因
      if (!api()) {
        return reject(pluginId, name, 'NO_HOST', '不在 PyFlow 桌面包里，本机能力不可用')
      }

      try {
        const data = await fn(args ?? {})
        record({ plugin: pluginId, name, ok: true })
        return data
      } catch (err) {
        record({ plugin: pluginId, name, ok: false, code: 'HOST_ERROR', message: String(err?.message || err) })
        const wrapped = new Error(err?.message || '本机调用失败')
        wrapped.code = 'HOST_ERROR'
        throw wrapped
      }
    },

    /** 打日志：插件 console 进不了主应用控制台，走这里统一带前缀 */
    log(...args) {
      console.log(`[plugin:${pluginId}]`, ...args)
    },

    /** 向壳广播事件，壳用 WujieVue.bus.$on 收 */
    emit(event, payload) {
      WujieVue.bus.$emit(`plugin:${pluginId}:${event}`, payload)
    },

    /** 当前壳版本，插件可以据此判断要不要降级 */
    shell: {
      version: window.__PYFLOW_VERSION__ || '',
      capabilities: OPEN_CAPABILITIES,
    },
  }
}

/**
 * 壳侧总线：给所有插件广播同一件事（主题变了、要关闭了）。
 * Wujie 下同域，插件用 $wujie.bus 直接收；这里只是把入口收在一处。
 */
export function broadcast(event, payload) {
  WujieVue.bus.$emit(event, payload)
}
