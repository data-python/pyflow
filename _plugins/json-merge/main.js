/**
 * json-merge —— 第二个插件，用来验证三件事：
 *
 * 1. 多插件共存：它和 demo-json2csv 同时挂在壳里，各自的能力声明互不影响
 * 2. 读文件：`fs.pickFiles` 给路径，`fs.readFile` 给内容，插件全程不经手字节
 * 3. 写回：合并结果走 `fs.saveFile` + `fs.writeFile`，落的还是壳选的位置
 *
 * 合并规则故意做得简单（数组拼接 / 对象包成数组），
 * 复杂的是"多文件怎么合"，不是这个示例要证明的东西。
 */
import { invoke, status } from '../sdk/pyflow.js'

const $pick = document.querySelector('#pick')
const $clear = document.querySelector('#clear')
const $save = document.querySelector('#save')
const $list = document.querySelector('#list')
const $empty = document.querySelector('#empty')
const $preview = document.querySelector('#preview')
const $status = document.querySelector('#status')

/** [{ path, name, items }]，items 是解析出来的数组 */
let picked = []

function setStatus(text, isError = false) {
  $status.textContent = text
  $status.classList.toggle('is-error', isError)
}

function render() {
  $list.innerHTML = ''
  for (const [index, file] of picked.entries()) {
    const li = document.createElement('li')

    const name = document.createElement('span')
    name.className = 'file-name'
    name.textContent = file.name
    name.title = file.path

    const count = document.createElement('span')
    count.className = 'file-count'
    count.textContent = `${file.items.length} 条`

    const drop = document.createElement('button')
    drop.className = 'file-drop'
    drop.textContent = '×'
    drop.title = '移除'
    drop.addEventListener('click', () => {
      picked.splice(index, 1)
      render()
    })

    li.append(name, count, drop)
    $list.append(li)
  }

  $empty.hidden = picked.length > 0
  $clear.disabled = picked.length === 0
  $save.disabled = picked.length === 0

  if (picked.length === 0) {
    $preview.hidden = true
    $preview.textContent = ''
    return
  }

  const merged = picked.flatMap((file) => file.items)
  $preview.hidden = false
  $preview.textContent = JSON.stringify(merged.slice(0, 20), null, 2)
    + (merged.length > 20 ? `\n\n… 共 ${merged.length} 条，这里只显示前 20 条` : '')
}

/**
 * 每个文件都当"数组或单个对象"处理：数组就展开，对象就包一层。
 * 别的形状（数字、字符串、null）直接报错 —— 静默吞掉会让合并结果少数据。 */
function normalize(parsed, name) {
  if (Array.isArray(parsed)) return parsed
  if (parsed && typeof parsed === 'object') return [parsed]
  throw new Error(`${name} 的内容不是数组也不是对象`)
}

$pick.addEventListener('click', async () => {
  $pick.disabled = true
  setStatus('等待选择文件…')

  try {
    const paths = await invoke('fs.pickFiles')
    if (!paths || paths.length === 0) {
      setStatus('已取消')
      return
    }

    const added = []
    for (const path of paths) {
      const name = path.split(/[\\/]/).pop()
      try {
        const text = await invoke('fs.readFile', { path })
        added.push({ path, name, items: normalize(JSON.parse(text), name) })
      } catch (err) {
        // 一个文件坏了不该让整批失败，记下原因继续
        setStatus(`${name} 跳过：${err.message}`, true)
      }
    }

    picked = [...picked, ...added]
    render()
    if (added.length) setStatus(`已加载 ${added.length} 个文件`)
  } catch (err) {
    setStatus(`选择失败（${err.code || 'UNKNOWN'}）：${err.message}`, true)
  } finally {
    $pick.disabled = false
  }
})

$clear.addEventListener('click', () => {
  picked = []
  render()
  setStatus('未选文件')
})

$save.addEventListener('click', async () => {
  $save.disabled = true
  setStatus('等待选择保存位置…')

  try {
    const merged = picked.flatMap((file) => file.items)
    const path = await invoke('fs.saveFile', {
      defaultName: 'merged.json',
      fileTypes: ['JSON (*.json)'],
    })
    if (!path) {
      setStatus('已取消')
      return
    }

    await invoke('fs.writeFile', { path, content: JSON.stringify(merged, null, 2) })
    setStatus(`已保存 ${merged.length} 条：${path}`)
  } catch (err) {
    setStatus(`保存失败（${err.code || 'UNKNOWN'}）：${err.message}`, true)
  } finally {
    $save.disabled = false
  }
})

const { container } = status()
if (container === 'none') {
  setStatus('不在壳里，选文件和保存都不可用', true)
  $pick.disabled = true
} else {
  setStatus(`容器：${container}`)
}

render()
