/**
 * 通道自检 —— 专门用来验证裸 iframe 这条通道。
 *
 * 它不做事，只问问题：
 *   1. 我被告知是哪种容器？（应该是 iframe）
 *   2. 调一个 manifest 里声明过的能力，壳有回应吗？
 *   3. 调一个没声明的，拒绝码是 CAPABILITY_NOT_DECLARED 吗？
 *
 * 第 2 条最关键：浏览器里没有 pywebview，正常结果是 NO_HOST。
 * 能收到这个码，就说明消息出去、壳拒了、响应回来了 —— 双向通道通了。
 * 收不到的话页面会一直卡在"等待响应"直到超时。
 */
import { invoke, status } from '../sdk/pyflow.js'

const out = document.querySelector('#out')
const { container } = status()

let lines = []

function log(text, tone = '') {
  const time = new Date().toLocaleTimeString('zh-CN', { hour12: false })
  lines.push({ text: `[${time}] ${text}`, tone })
  out.textContent = lines.map((line) => line.text).join('\n')
  // 用 class 标颜色需要逐行建节点，这里简单起见整块重绘后按 tone 补一次
  out.className = tone
}

log(`容器：${container}`)

if (container !== 'iframe') {
  log('注意：这个插件期望被裸 iframe 装着，当前不是', 'bad')
}

document.querySelector('#declared').addEventListener('click', async () => {
  log('调 app.info …')
  try {
    const info = await invoke('app.info')
    log(`app.info 成功：${JSON.stringify(info)}`, 'ok')
  } catch (err) {
    // 浏览器里期望 NO_HOST；桌面里期望成功
    log(`app.info 被拒（${err.code || 'UNKNOWN'}）：${err.message}`, err.code === 'NO_HOST' ? 'ok' : 'bad')
  }
})

document.querySelector('#undeclared').addEventListener('click', async () => {
  log('调 fs.writeFile（manifest 没声明）…')
  try {
    const res = await invoke('fs.writeFile', { path: '/tmp/x', content: 'x' })
    log(`居然成功了，白名单没生效：${JSON.stringify(res)}`, 'bad')
  } catch (err) {
    const expected = err.code === 'CAPABILITY_NOT_DECLARED'
    log(`被拒（${err.code || 'UNKNOWN'}）：${err.message}`, expected ? 'ok' : 'bad')
  }
})

document.querySelector('#clear').addEventListener('click', () => {
  lines = []
  out.textContent = ''
  out.className = ''
})
