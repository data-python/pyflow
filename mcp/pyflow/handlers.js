// MCP 工具的桌面端实现：全部复用 src/core 里的纯函数，不在 MCP 侧再写一套引擎。
// 只实现 channels 含 mcp 的动作；需要桌面弹窗的动作不会出现在 tools/list。

import { scan, render } from '../../src/core/sqlfill.js'
import { createJson2csvHandlers } from '../../src/core/json2csvActions.js'
import { createExecTool } from './exec/index.js'

const MODES = ['mybatis', 'beetlsql']

const fail = (code, message, extra = {}) => ({
  ok: false,
  dynamic: false,
  sql: null,
  assumptions: [],
  params: [],
  conditions: [],
  loops: [],
  errors: [{ code, message }],
  ...extra,
})

const checkSqlArgs = (args) => {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return fail('INVALID_INPUT', '参数必须是对象')
  if (!MODES.includes(args.mode)) return fail('INVALID_MODE', `mode 只支持 ${MODES.join(' / ')}`)
  if (typeof args.sql !== 'string' || !args.sql.trim()) return fail('EMPTY_SQL', 'sql 不能为空')
  return null
}

const publicScan = (result) => ({
  ok: result.ok,
  dynamic: result.dynamic,
  params: result.params,
  conditions: result.conditions,
  loops: result.loops,
  errors: result.errors,
})

const publicRender = (result) => ({
  ok: result.ok,
  sql: result.sql,
  assumptions: result.assumptions,
  errors: result.errors,
  params: result.params,
  conditions: result.conditions,
  loops: result.loops,
})

// json2csv 的摘要逻辑复用桌面端 handler，避免两处各写一份截断规则。
const json2csv = createJson2csvHandlers()

export function createMcpHandlers({ execTool = createExecTool() } = {}) {
  return {
    async sqlfill_scan(args = {}) {
      const invalid = checkSqlArgs(args)
      if (invalid) return invalid
      try {
        return publicScan(scan(args))
      } catch (error) {
        return fail('PARSE_ERROR', String(error?.message || error))
      }
    },

    async sqlfill_render(args = {}) {
      const invalid = checkSqlArgs(args)
      if (invalid) return invalid
      try {
        return publicRender(render(args))
      } catch (error) {
        return fail('PARSE_ERROR', String(error?.message || error))
      }
    },

    async sqlfill_profiles(args = {}) {
      return execTool.sqlfill_profiles(args)
    },

    async sqlfill_exec_confirm(args = {}) {
      return execTool.sqlfill_exec_confirm(args)
    },

    async json2csv_convert(args = {}) {
      const result = await json2csv.json2csv_convert(args)
      try {
        return JSON.parse(result.content)
      } catch {
        return { ok: false, code: 'BAD_HANDLER', message: 'json2csv 返回的不是 JSON' }
      }
    },
  }
}
