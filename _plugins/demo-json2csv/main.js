/**
 * demo-json2csv —— 第一个被测插件，用来验证 Wujie 容器 + 能力桥这条链路。
 *
 * 它故意很简单：转换逻辑本来就不该问壳要能力，插件自己算；
 * 只有"存到本机"这一步是壳独有的（浏览器拿不到真实路径），才走 invoke。
 * 如果连这一步都能通，说明 props → bridge → pywebview 整条路是活的。
 */
import { invoke, status } from '../sdk/pyflow.js'

const $src = document.querySelector('#src')
const $run = document.querySelector('#run')
const $save = document.querySelector('#save')
const $status = document.querySelector('#status')
const $out = document.querySelector('#out')

let lastCsv = ''

function csvCell(value) {
  if (value === null || value === undefined) return ''
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value)
  // 逗号、引号、换行都得裹起来，否则列会错位
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

function toCsv(rows) {
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('要一个非空数组')

  // 表头取所有键的并集，避免第一条缺字段就整体少一列
  const headers = []
  const seen = new Set()
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (!seen.has(key)) {
        seen.add(key)
        headers.push(key)
      }
    }
  }

  const lines = [headers.map(csvCell).join(',')]
  for (const row of rows) lines.push(headers.map((h) => csvCell(row[h])).join(','))
  return lines.join('\r\n')
}

function setStatus(text) {
  $status.textContent = text
}

$run.addEventListener('click', () => {
  try {
    lastCsv = toCsv(JSON.parse($src.value))
    const lineCount = lastCsv.split('\r\n').length
    $out.textContent = lastCsv
    $save.disabled = false
    setStatus(`转换完成，${lineCount} 行`)
  } catch (err) {
    lastCsv = ''
    $save.disabled = true
    $out.textContent = ''
    setStatus(`转换失败：${err.message}`)
  }
})

$save.addEventListener('click', async () => {
  if (!lastCsv) return
  $save.disabled = true
  setStatus('等待选择保存位置…')

  try {
    // 壳弹系统保存框，返回真实路径；插件全程只经手字符串
    const path = await invoke('fs.saveFile', { defaultName: 'data.csv', fileTypes: ['CSV (*.csv)'] })
    if (!path) {
      setStatus('已取消')
      return
    }

    await invoke('fs.writeFile', { path, content: lastCsv })
    setStatus(`已保存：${path}`)
  } catch (err) {
    // 拒绝原因码是给插件判断用的，别只弹一句话
    setStatus(`保存失败（${err.code || 'UNKNOWN'}）：${err.message}`)
  } finally {
    $save.disabled = false
  }
})

// 容器信息打到状态栏，一眼能看出是 Wujie 还是裸 iframe
const { container } = status()
setStatus(container === 'none' ? '不在壳里，保存功能不可用' : `容器：${container}`)
if (container === 'none') $save.disabled = true
