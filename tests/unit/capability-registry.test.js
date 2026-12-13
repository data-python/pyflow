import { describe, expect, it, vi } from 'vitest'
import { buildRuntime, CAPABILITY_FACTORIES } from '../../src/core/capabilityRegistry.js'
import { EXCELMERGE_ACTIONS } from '../../src/core/excelmergeActions.js'
import { HANDWRITE_ACTIONS } from '../../src/core/handwriteActions.js'
import { JSON2CSV_ACTIONS } from '../../src/core/json2csvActions.js'
import { PDFOUTLINE_ACTIONS } from '../../src/core/pdfoutlineActions.js'
import { RENAME_ACTIONS } from '../../src/core/renameActions.js'
import { EXCELCSV_ACTIONS } from '../../src/core/excelCsvActions.js'
import { MDIMAGE_ACTIONS } from '../../src/core/mdimageActions.js'
import { PDF_ACTIONS } from '../../src/core/pdfActions.js'
import { SQLFILL_ACTIONS } from '../../src/core/sqlfillActions.js'

describe('能力注册表：契约 id → handler 工厂', () => {
  it('注册表键与能力 id 对齐，顺序无关', () => {
    expect(Object.keys(CAPABILITY_FACTORIES).sort()).toEqual(['excel2csv', 'excelmerge', 'handwrite', 'json2csv', 'mdimage', 'pdf', 'pdfoutline', 'rename', 'sqlfill'])
  })

  it('组装出的运行时覆盖全部 action，且没有重名', () => {
    const runtime = buildRuntime()
    expect(runtime.duplicates).toEqual([])
    for (const name of [...SQLFILL_ACTIONS, ...RENAME_ACTIONS, ...JSON2CSV_ACTIONS, ...EXCELMERGE_ACTIONS, ...PDF_ACTIONS, ...EXCELCSV_ACTIONS, ...MDIMAGE_ACTIONS]) {
      expect(runtime.handles(name), name).toBe(true)
    }
  })

  it('宿主只提供部分 ui 时也能组装（纯转换能力不需要弹框）', async () => {
    const runtime = buildRuntime({})
    const result = await runtime.dispatch('json2csv_convert', { json: '[{"a":1}]' })
    expect(result.ok).toBe(true)
  })

  it('ui 里的 askCollect 会透传给 sqlfill handler', async () => {
    const askCollect = vi.fn(async () => null)
    const runtime = buildRuntime({ askCollect })
    const sql = 'SELECT id FROM sys_user WHERE tenant_id = #{tenantId,jdbcType=BIGINT}'
    const result = await runtime.dispatch('sqlfill_collect', { mode: 'mybatis', sql })
    expect(askCollect).toHaveBeenCalledTimes(1)
    expect(result.declined).toBe(true)
  })
})
