/**
 * 能力的中文名。
 *
 * 插件 manifest 里写的是 `fs.readFile` 这种标识符，用户不会这么搜。
 * 这张表把标识符翻成动作描述，搜索时才能"输入『写入文件』列出会写盘的插件"。
 *
 * 为什么不放进契约（capabilities.py）：契约描述的是"模型能调什么"，
 * 这张表描述的是"壳开放给插件什么"，两边的集合本来就不一样
 * （插件只能拿到 core 的原语，拿不到契约里那堆业务 action）。
 *
 * 新增对外能力时，这里要跟着加；漏了不会出错，只是搜不到中文名，
 * 会退化成用标识符匹配。tests/unit/search.test.js 里有一条断言全部覆盖。
 */
export const CAPABILITY_LABELS = {
  'fs.pickDirectory': '选择目录',
  'fs.pickDirectories': '选择多个目录',
  'fs.pickFiles': '选择文件',
  'fs.openPath': '打开文件位置',
  'fs.saveFile': '选择保存位置',
  'fs.readFile': '读取文件',
  'fs.writeFile': '写入文件',
  'app.info': '应用信息',
  'app.capabilities': '能力清单',
  json2csv_convert: 'JSON 转 CSV',
  pdfoutline_read: '读取 PDF 目录',
}

/** 取中文名，没有就退回标识符本身 —— 不认识的不能变成空串，否则等于静默丢掉 */
export function capabilityLabel(name) {
  return CAPABILITY_LABELS[name] || String(name || '')
}

/** 一组能力翻成「读取文件、写入文件」 */
export function describeCapabilities(names) {
  return (names || []).map(capabilityLabel).join('、')
}
