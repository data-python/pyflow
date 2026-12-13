// handwrite 能力的桌面端实现：文本→手写图，确认与选目录交给弹窗，
// 渲染全在 Python（pyapp/utils/p15_handright_utils.py + handright）。
// 键名必须与 pyapp/capabilities.py 的 actions 一致，tests/python/test_capabilities.py 会核对。
//
// 只输出第一页：handright 会把长文拆成多张，引擎只落第一张。这个限制必须写进
// 工具返回里，否则模型会以为整段都写进去了。

export const HANDWRITE_ACTIONS = ['handwrite_render']

const MAX_TEXT = 300

const failure = (code, message, extra = {}) =>
  JSON.stringify({ ok: false, code, message, ...extra })

// 缺依赖是环境问题，不是文本写错了：单独给码，让模型换措辞提示用户装包。
const missingDeps = (message) => /handright|No module named/i.test(String(message || ''))

/**
 * @param {{
 *   askHandwrite?: (payload: {
 *     text: string,
 *     fontPath: string,
 *     outputDir: string,
 *     purpose: string,
 *   }) => Promise<object|null>,
 * }} ui
 *   askHandwrite：打开手写图弹窗，用户确认文本/字体/目录后生成；取消返回 null。
 */
export function createHandwriteHandlers(ui = {}) {
  return {
    async handwrite_render(args = {}) {
      const text = typeof args.text === 'string' ? args.text : ''
      if (!text.trim()) {
        return { ok: false, content: failure('INVALID_INPUT', '需要要写的文本') }
      }
      if (text.length > MAX_TEXT) {
        return {
          ok: false,
          content: failure('TEXT_TOO_LONG', `文本 ${text.length} 字，超过 ${MAX_TEXT} 字上限，先拆短一点`, {
            limit: MAX_TEXT,
            length: text.length,
          }),
        }
      }
      if (typeof ui?.askHandwrite !== 'function') {
        return { ok: false, content: failure('NO_UI', '当前环境没有手写图弹窗（只在桌面端可用），没有生成图片') }
      }

      let outcome = null
      try {
        outcome = await ui.askHandwrite({
          text,
          fontPath: typeof args.fontPath === 'string' ? args.fontPath : '',
          outputDir: typeof args.outputDir === 'string' ? args.outputDir : '',
          purpose: typeof args.purpose === 'string' ? args.purpose.slice(0, 200) : '',
        })
      } catch (error) {
        return { ok: false, content: failure('UI_ERROR', String(error?.message || error)) }
      }
      if (!outcome) {
        return { ok: false, declined: true, content: failure('DECLINED', '用户在弹窗里取消了，没有生成图片') }
      }
      if (outcome.needConfirm) {
        return { ok: false, content: failure('NEED_CONFIRM', '还没经过用户确认，没有生成图片') }
      }
      if (!outcome.ok) {
        const reason = String(outcome.error || outcome.message || '生成失败')
        const code = outcome.code || (missingDeps(reason) ? 'MISSING_DEPS' : 'RENDER_FAILED')
        const hint = code === 'MISSING_DEPS' ? '需要先装 pyapp/requirements-handright.txt' : undefined
        return { ok: false, content: failure(code, reason, hint ? { hint } : {}) }
      }
      return {
        ok: true,
        content: JSON.stringify({
          ok: true,
          path: outcome.path || '',
          chars: String(outcome.chars || text).length,
          pages: 1,
          note: '只输出第一页，长文本后面的页被裁掉了',
        }),
      }
    },
  }
}
