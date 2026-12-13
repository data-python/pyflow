// mdimage 能力的桌面端实现：把笔记里的网络图片下载到本地 assets 并改写成相对路径
// （pyapp/samples/p17_md_image.py）。改写用户的 .md 属于写操作，必须先过面板确认。
// 键名必须与 pyapp/core/capabilities.py 的 actions 一致，tests/python/test_capabilities.py 会核对。

export const MDIMAGE_ACTIONS = ['mdimage_scan', 'mdimage_localize']

// 图片落地目录名，与 17-MarkdownImageLocalizePage 的默认值保持一致
const ASSETS = 'assets'

const failure = (code, message, extra = {}) =>
  JSON.stringify({ ok: false, code, message, ...extra })

const getApi = () => window.pywebview?.api
const hasApi = () => typeof getApi()?.mdImage === 'function'

// 后端错误 {kind, message, path?}，收成「消息（位置）」
const errorText = (outcome) => {
  const detail = outcome?.error
  if (!detail) return '操作失败'
  if (typeof detail === 'string') return detail
  const message = String(detail.message || detail.kind || '操作失败')
  return detail.path ? `${message}（${detail.path}）` : message
}

const summarizeWrite = (outcome) => {
  const reverted = Boolean(outcome?.reverted)
  return JSON.stringify({
    ok: Boolean(outcome?.ok),
    files: Number(outcome?.filesWritten || 0),
    images: Number(outcome?.doneImages || 0),
    assetsDir: outcome?.assetsDir || '',
    batchId: outcome?.batchId || '',
    reverted,
    // 用户在面板里点了撤销：改写确实发生过又退回去了，得让模型按"已撤销"说话
    message: outcome?.ok
      ? (reverted ? '用户随后撤销了本次改写，md 链接与本地图片都已退回原样' : '')
      : errorText(outcome),
  })
}

/**
 * @param {{
 *   askMdImage?: (payload: { dir: string, recursive: boolean, purpose: string }) => Promise<object|null>,
 * }} ui
 *   askMdImage：打开本地化面板，用户看过扫描结果并确认后返回后端结果；取消返回 null。
 */
export function createMdimageHandlers(ui = {}) {
  return {
    async mdimage_scan(args = {}) {
      const dir = typeof args.dir === 'string' ? args.dir.trim() : ''
      if (!dir) {
        return { ok: false, content: failure('INVALID_INPUT', '需要笔记目录的绝对路径') }
      }
      if (!hasApi()) {
        return { ok: false, content: failure('NO_UI', '当前环境没有桌面接口（只在桌面端可用），没有读文件') }
      }
      let res = null
      try {
        res = await getApi().mdImage('scan', { dir, recursive: Boolean(args.recursive), assets: ASSETS })
      } catch (error) {
        return { ok: false, content: failure('UI_ERROR', String(error?.message || error)) }
      }
      if (!res?.ok) {
        return { ok: false, content: failure('MDIMAGE_FAILED', errorText(res)) }
      }
      return {
        ok: true,
        content: JSON.stringify({
          ok: true,
          files: Number(res.totalFiles || 0),
          totalImages: Number(res.totalImages || 0),
          uniqueImages: Number(res.uniqueImages || 0),
          assetsDir: res.assetsDir || '',
        }),
      }
    },

    async mdimage_localize(args = {}) {
      const dir = typeof args.dir === 'string' ? args.dir.trim() : ''
      if (!dir) {
        return { ok: false, content: failure('INVALID_INPUT', '需要笔记目录的绝对路径') }
      }
      if (typeof ui?.askMdImage !== 'function') {
        return { ok: false, content: failure('NO_UI', '当前环境没有本地化面板（只在桌面端可用），没有改任何文件') }
      }

      let outcome = null
      try {
        outcome = await ui.askMdImage({
          dir,
          recursive: Boolean(args.recursive),
          purpose: typeof args.purpose === 'string' ? args.purpose.slice(0, 200) : '',
        })
      } catch (error) {
        return { ok: false, content: failure('UI_ERROR', String(error?.message || error)) }
      }
      if (!outcome) {
        return { ok: false, declined: true, content: failure('DECLINED', '用户在本地化面板里取消了，没有改任何文件') }
      }
      if (outcome.needConfirm) {
        // 面板没走完确认就回结果：一律不认，别让模型以为改写已经发生
        return { ok: false, content: failure('NEED_CONFIRM', '还没经过用户确认，没有改任何文件') }
      }
      return { ok: Boolean(outcome.ok), content: summarizeWrite(outcome) }
    },
  }
}
