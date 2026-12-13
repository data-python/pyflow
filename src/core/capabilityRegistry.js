// 能力注册表：契约里的每个能力 id，在这里映射到自己的 handler 工厂。
// 新增能力只改「契约 + 本文件」两处，AssistantChat 不需要知道有哪些能力。
// 契约 ⇄ 注册表的漂移由 tests/python/test_capabilities.py 扫本文件兜住。

import { createCapabilityRuntime } from './capabilityRuntime.js'
import { createExcelCsvHandlers } from './excelCsvActions.js'
import { createExcelmergeHandlers } from './excelmergeActions.js'
import { createHandwriteHandlers } from './handwriteActions.js'
import { createJson2csvHandlers } from './json2csvActions.js'
import { createMdimageHandlers } from './mdimageActions.js'
import { createPdfHandlers } from './pdfActions.js'
import { createPdfoutlineHandlers } from './pdfoutlineActions.js'
import { createRenameHandlers } from './renameActions.js'
import { createSqlfillHandlers } from './sqlfillActions.js'

// ui 是宿主提供的弹框能力（askCollect / askExec / askRename / askExcelMerge / askExcelCsv / askHandwrite / askPdf / askMdImage），按能力按需取用。
export const CAPABILITY_FACTORIES = {
  sqlfill: (ui) => createSqlfillHandlers(ui),
  rename: (ui) => createRenameHandlers(ui),
  json2csv: () => createJson2csvHandlers(),
  excelmerge: (ui) => createExcelmergeHandlers(ui),
  excel2csv: (ui) => createExcelCsvHandlers(ui),
  handwrite: (ui) => createHandwriteHandlers(ui),
  pdfoutline: () => createPdfoutlineHandlers(),
  pdf: (ui) => createPdfHandlers(ui),
  mdimage: (ui) => createMdimageHandlers(ui),
}

/**
 * 按注册表组装能力运行时。多传的 ui 方法由各能力自己决定用不用。
 * @param {{askCollect?: Function, askExec?: Function, askRename?: Function, askExcelMerge?: Function, askExcelCsv?: Function, askHandwrite?: Function, askPdf?: Function, askMdImage?: Function}} ui
 */
export function buildRuntime(ui = {}) {
  const sets = {}
  for (const [id, factory] of Object.entries(CAPABILITY_FACTORIES)) {
    sets[id] = factory(ui)
  }
  return createCapabilityRuntime(sets)
}
