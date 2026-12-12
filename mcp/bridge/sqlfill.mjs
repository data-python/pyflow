// SQL 动态解析的唯一实现在 src/pages/sqlDynamic.js + sqlFill.js，
// 浏览器里的 SqlFillPanel 靠它做实时渲染，Python 进程没法直接 import。
// 所以这个桥只做一件事：把 stdin 的 JSON 交给同一份引擎，结果写回 stdout。
// 用法：node mcp/bridge/sqlfill.mjs scan|render < payload.json
// stdout 只放结果 JSON，任何诊断信息走 stderr。

import { scan, render, collect } from '../../src/core/sqlfill.js'

const readStdin = () => new Promise((resolve) => {
  const chunks = []
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', (chunk) => chunks.push(chunk))
  process.stdin.on('end', () => resolve(chunks.join('')))
})

const reply = (payload) => process.stdout.write(JSON.stringify(payload))

const ops = { scan, render, collect }
const op = process.argv[2]
if (!ops[op]) {
  console.error(`未知操作：${op}，只支持 scan / render / collect`)
  process.exit(2)
}

const raw = await readStdin()
let input
try {
  input = JSON.parse(raw || '{}')
} catch (error) {
  reply({ ok: false, code: 'BAD_INPUT', message: `参数不是 JSON：${error.message}` })
  process.exit(0)
}

try {
  reply(ops[op](input))
} catch (error) {
  reply({ ok: false, code: 'PARSE_ERROR', message: String(error?.message || error) })
}
