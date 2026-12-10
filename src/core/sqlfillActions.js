// sqlfill 能力的桌面端实现：收集参数在弹窗里做，渲染复用 headless core；
// 执行交给桌面端弹窗（用户选连接 + 二次确认），本层只做入参校验与结果摘要。
// 键名必须与 pyapp/capabilities.py 的 actions 一致，tests/unit/sqlfill-actions.test.js 钉住。

import { collect, render } from './sqlfill.js'

export const SQLFILL_ACTIONS = ['sqlfill_collect', 'sqlfill_exec']

// 模型只拿到渲染结果，不拿整段超长 SQL：超出上限截断并标记，避免把上下文打爆。
const MAX_SQL_CHARS = 2400
// 执行结果只回样本行：整表倒给模型既费上下文也没必要，行数用 rowsOmitted 交代。
const MAX_EXEC_ROWS = 10
const MAX_EXEC_CHARS = 2600

const summarize = (result) => {
  const sql = typeof result.sql === 'string' ? result.sql : ''
  const truncated = sql.length > MAX_SQL_CHARS
  return {
    ok: Boolean(result.ok),
    sql: truncated ? `${sql.slice(0, MAX_SQL_CHARS)}…` : sql,
    sqlTruncated: truncated,
    sqlChars: sql.length,
    assumptions: result.assumptions || [],
    params: result.params || [],
    conditions: result.conditions || [],
    loops: result.loops || [],
    errors: (result.errors || []).map((error) => ({
      code: error.code,
      message: error.message,
      line: error.line,
    })),
  }
}

const failure = (code, message, extra = {}) =>
  JSON.stringify({ ok: false, code, message, ...extra })

const execBody = (result, connection, rows) => ({
  ok: Boolean(result.ok),
  kind: result.kind,
  keyword: result.keyword,
  applied: Boolean(result.applied),
  connection: {
    host: connection.host || '',
    database: connection.database || '',
  },
  columns: (result.columns || []).map((column) => column?.name).filter(Boolean),
  rows,
  rowCount: Number(result.rowCount || 0),
  rowsOmitted: Math.max(Number(result.rowCount || 0) - rows.length, 0),
  affectedRows: Number(result.affectedRows || 0),
  truncated: Boolean(result.truncated),
  elapsedMs: result.elapsedMs,
  currentDatabase: result.currentDatabase,
  error: result.ok ? undefined : (result.error || '执行失败'),
  errorCode: result.errorCode,
})

/**
 * 执行结果摘要：列名 + 最多 10 条样本行，超长再逐步减行，保证 tool 结果不撑爆上下文。
 * @param {{result: object, connection?: object}} outcome 由执行弹窗回传
 */
const summarizeExec = (outcome) => {
  const result = outcome?.result || {}
  const connection = outcome?.connection || {}
  const raw = Array.isArray(result.rows) ? result.rows : []
  let take = Math.min(raw.length, MAX_EXEC_ROWS)
  let body = execBody(result, connection, raw.slice(0, take))
  while (take > 0 && JSON.stringify(body).length > MAX_EXEC_CHARS) {
    take = Math.floor(take / 2)
    body = execBody(result, connection, raw.slice(0, take))
  }
  return JSON.stringify(body)
}

/**
 * 生成 sqlfill 的 handler 集合。
 * @param {{
 *   askCollect?: (payload: {schema: object, defaults: object, mode: string}) => Promise<object|null>,
 *   askExec?: (payload: {sql: string, purpose: string}) => Promise<{result: object, connection?: object}|null>,
 * }} ui
 *   askCollect：打开收集弹框，用户确认返回 answer，取消返回 null。
 *   askExec：打开执行弹框，用户执行后返回后端结果，取消（或没执行就关掉）返回 null。
 */
export function createSqlfillHandlers(ui = {}) {
  return {
    async sqlfill_collect(args = {}) {
      const mode = typeof args.mode === 'string' ? args.mode : ''
      const sql = typeof args.sql === 'string' ? args.sql : ''
      if (!mode || !sql.trim()) {
        return { ok: false, content: failure('INVALID_INPUT', '需要 mode（mybatis / beetlsql）和完整 sql 原文') }
      }

      const built = collect({ mode, sql })
      if (!built.ok) {
        return { ok: false, content: failure('SCAN_FAILED', '模板扫描不通过，没有开始收集参数', { errors: built.errors } ) }
      }

      const hasUi = typeof ui?.askCollect === 'function'
      // 没有可收集的内容（纯文本模板）直接渲染，不必打扰用户
      if (!built.schema.sections.length || !hasUi) {
        const rendered = render({ mode, sql, ...built.defaults })
        return { ok: rendered.ok, content: JSON.stringify(summarize(rendered)) }
      }

      let answer = null
      try {
        answer = await ui.askCollect({ schema: built.schema, defaults: built.defaults, mode, dynamic: built.dynamic })
      } catch (error) {
        return { ok: false, content: failure('UI_ERROR', String(error?.message || error)) }
      }
      if (!answer) {
        return { ok: false, declined: true, content: failure('DECLINED', '用户在参数弹窗里取消了操作，没有再生成 SQL') }
      }

      const rendered = render({
        mode,
        sql,
        values: answer.values || {},
        decisions: answer.decisions || {},
        rows: answer.rows || {},
      })
      return { ok: rendered.ok, content: JSON.stringify(summarize(rendered)) }
    },

    async sqlfill_exec(args = {}) {
      const sql = typeof args.sql === 'string' ? args.sql : ''
      const purpose = typeof args.purpose === 'string' ? args.purpose.slice(0, 200) : ''
      if (!sql.trim()) {
        return { ok: false, content: failure('INVALID_INPUT', '需要一条要执行的 SQL 原文') }
      }
      if (typeof ui?.askExec !== 'function') {
        // 浏览器预览等没有执行弹框的环境：直接说没执行，别让模型以为跑过了
        return { ok: false, content: failure('NO_UI', '当前环境没有执行弹框（只在桌面端可用），SQL 没有执行') }
      }

      let outcome = null
      try {
        outcome = await ui.askExec({ sql, purpose })
      } catch (error) {
        return { ok: false, content: failure('UI_ERROR', String(error?.message || error)) }
      }
      if (!outcome) {
        return { ok: false, declined: true, content: failure('DECLINED', '用户在执行弹窗里取消了，SQL 没有执行') }
      }
      const result = outcome.result || {}
      if (result.needConfirm) {
        // 弹框实现没走二次确认流程：坚决不认，回给模型让它说明“需要用户确认”
        return {
          ok: false,
          content: failure('NEED_CONFIRM', '写语句还没经过用户二次确认，SQL 没有执行', { keyword: result.keyword }),
        }
      }
      return { ok: Boolean(result.ok), content: summarizeExec(outcome) }
    },
  }
}
