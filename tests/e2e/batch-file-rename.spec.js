import { test, expect } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const name = `${'很长的文件名称WithoutSpaces'.repeat(14)}.txt`
    const file = { path: `E:\\samples\\${name}`, name, size: 1024, mtimeText: '2026-12-08 12:00' }
    const state = window.__renameTest = { files: [file], calls: [], pending: [], applied: [], opened: [], manual: false }
    window.pywebview = {
      api: {
        getTable: async () => null,
        renameBatches: async () => ({ batches: [] }),
        openFiles: async () => state.files.map((item) => item.path),
        renameExpand: async () => ({ files: state.files }),
        openPath: async (path) => {
          state.opened.push(path)
          return { ok: true }
        },
        renamePlan: async (options) => {
          state.calls.push(structuredClone(options))
          if (state.manual) return new Promise((resolve, reject) => state.pending.push({ resolve, reject }))
          return {
            ok: true,
            planId: `plan-${state.calls.length}`,
            entries: options.paths.map((src) => ({
              src,
              targetName: `${options.template}_${options.seqStart}.txt`,
              target: `E:\\samples\\${options.template}_${options.seqStart}.txt`,
              changed: true,
            })),
            changed: 1,
          }
        },
        renameApply: async (options) => {
          state.applied.push(options)
          return { ok: true, jobId: 'job', batchId: 'batch', total: 1 }
        },
        renameStatus: async () => ({ ok: true, state: 'done', total: 1, processed: 1 }),
      },
    }
  })
  await page.goto('/#/BatchFileRenamePage')
  await expect(page.getByRole('button', { name: '添加文件', exact: true })).toBeVisible()
  await page.clock.install()
  await page.clock.pauseAt(new Date(Date.now() + 1000))
})

const addFile = async (page) => {
  await page.getByRole('button', { name: '添加文件', exact: true }).click()
  await page.clock.runFor(300)
  await expect(page.locator('.file-row')).toHaveCount(1)
}

const useInputMode = async (page) => {
  await page.locator('.template-row .arco-radio').filter({ hasText: '输入框' }).click()
  return page.getByPlaceholder('{name}_{seq:3}')
}

const chooseConnector = async (page, label) => {
  await page.locator('.connector-controls .arco-radio-button').filter({ hasText: new RegExp(`^${label}$`) }).click()
}

test('添加文件自动预览，连续修改配置防抖且立即禁用旧计划', async ({ page }) => {
  await expect(page.getByRole('button', { name: '生成预览' })).toHaveCount(0)
  await addFile(page)
  const apply = page.getByRole('button', { name: '执行改名' })
  await expect(apply).toBeEnabled()
  await expect.poll(() => page.evaluate(() => window.__renameTest.calls.length)).toBe(1)

  const template = await useInputMode(page)
  await template.fill('first')
  await expect(apply).toBeDisabled()
  await page.clock.runFor(200)
  await template.fill('latest')
  await page.clock.runFor(299)
  expect(await page.evaluate(() => window.__renameTest.calls.length)).toBe(1)
  await page.clock.runFor(1)
  await expect(page.locator('.file-row .col-name').nth(1)).toHaveText('latest_1.txt')
  await expect(apply).toBeEnabled()
  expect(await page.evaluate(() => window.__renameTest.calls.length)).toBe(2)

  await page.getByPlaceholder('查找', { exact: true }).fill('查找词')
  await page.getByPlaceholder('替换为（可空）').fill('替换词')
  await page.getByText('去首尾空白', { exact: true }).click()
  await page.clock.runFor(300)
  const options = await page.evaluate(() => window.__renameTest.calls.at(-1))
  expect(options).toMatchObject({ trim: true, replacements: [{ from: '查找词', to: '替换词' }] })
  expect(await page.evaluate(() => window.__renameTest.calls.length)).toBe(3)
})

test('较早的预览返回不会覆盖最新计划或提前恢复执行按钮', async ({ page }) => {
  await addFile(page)
  await page.evaluate(() => { window.__renameTest.manual = true })
  const template = await useInputMode(page)
  await template.fill('old')
  await page.clock.runFor(300)
  await template.fill('new')
  await page.clock.runFor(300)
  await expect.poll(() => page.evaluate(() => window.__renameTest.pending.length)).toBe(2)

  await page.evaluate(() => window.__renameTest.pending[0].resolve({
    ok: true, planId: 'old', entries: [{ src: window.__renameTest.calls[0].paths[0], targetName: 'old.txt' }], changed: 1,
  }))
  await expect(page.getByRole('button', { name: '执行改名' })).toBeDisabled()
  await expect(page.locator('.file-row .col-name').nth(1)).toHaveText('—')
  await page.evaluate(() => window.__renameTest.pending[1].resolve({
    ok: true, planId: 'new', entries: [{ src: window.__renameTest.calls[0].paths[0], targetName: 'new.txt' }], changed: 1,
  }))
  await expect(page.locator('.file-row .col-name').nth(1)).toHaveText('new.txt')
  await expect(page.getByRole('button', { name: '执行改名' })).toBeEnabled()

  await template.fill('slower')
  await page.clock.runFor(300)
  await template.fill('fastest')
  await page.clock.runFor(300)
  await page.evaluate(() => window.__renameTest.pending[3].resolve({
    ok: true, planId: 'fastest', entries: [{ src: window.__renameTest.calls[0].paths[0], targetName: 'fastest.txt' }], changed: 1,
  }))
  await expect(page.locator('.file-row .col-name').nth(1)).toHaveText('fastest.txt')
  await page.evaluate(() => window.__renameTest.pending[2].resolve({ ok: false, errors: [{ message: '过期错误' }] }))
  await expect(page.locator('.errors')).toHaveCount(0)
  await expect(page.locator('.file-row .col-name').nth(1)).toHaveText('fastest.txt')
  await expect(page.getByRole('button', { name: '执行改名' })).toBeEnabled()
})

test('空模板和请求异常显示行内提示，配置修正后自动恢复', async ({ page }) => {
  await addFile(page)
  const template = await useInputMode(page)
  await template.fill('')
  await page.clock.runFor(300)
  await expect(page.locator('.errors')).toContainText('命名模板不能为空')
  await expect(page.getByRole('button', { name: '执行改名' })).toBeDisabled()
  expect(await page.evaluate(() => window.__renameTest.calls.length)).toBe(1)

  await page.evaluate(() => { window.__renameTest.manual = true })
  await template.fill('retry')
  await page.clock.runFor(300)
  await page.evaluate(() => window.__renameTest.pending[0].reject(new Error('连接中断')))
  await expect(page.locator('.errors')).toContainText('连接中断')
  await expect(page.getByRole('button', { name: '执行改名' })).toBeDisabled()

  await page.evaluate(() => { window.__renameTest.manual = false })
  await template.fill('fixed')
  await page.clock.runFor(300)
  await expect(page.locator('.errors')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '执行改名' })).toBeEnabled()
})

test('清空文件后忽略在途请求，离开页面取消待执行防抖', async ({ page }) => {
  await addFile(page)
  await page.evaluate(() => { window.__renameTest.manual = true })
  await (await useInputMode(page)).fill('pending')
  await page.clock.runFor(300)
  await page.getByRole('button', { name: '清空', exact: true }).click()
  await page.evaluate(() => window.__renameTest.pending[0].resolve({ ok: true, planId: 'stale', entries: [], changed: 0 }))
  await expect(page.locator('.file-row')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '执行改名' })).toBeDisabled()

  await page.getByRole('button', { name: '添加文件', exact: true }).click()
  await page.goto('/#/SysInfo')
  await expect(page.locator('.rules')).toHaveCount(0)
  await page.clock.runFor(500)
  expect(await page.evaluate(() => window.__renameTest.calls.length)).toBe(2)
})

test('执行期间修改配置，完成后按本批计划同步原名再生成新预览', async ({ page }) => {
  await addFile(page)
  await page.getByRole('button', { name: '执行改名' }).click()
  expect(await page.evaluate(() => window.__renameTest.applied)).toEqual([{ planId: 'plan-1' }])
  await (await useInputMode(page)).fill('next')
  await page.clock.runFor(300)
  expect(await page.evaluate(() => window.__renameTest.calls.length)).toBe(1)
  await page.clock.runFor(100)
  await expect(page.locator('.file-row .col-name').first()).toHaveText('{name}_{seq:3}_1.txt')
  await expect(page.locator('.file-row input[type="checkbox"]')).toBeChecked()
  await page.clock.runFor(300)
  await expect(page.locator('.file-row .col-name').nth(1)).toHaveText('next_1.txt')
  expect(await page.evaluate(() => window.__renameTest.calls.at(-1).paths)).toEqual(['E:\\samples\\{name}_{seq:3}_1.txt'])
})

test('原名和新名换行且最多三行，悬停可查看完整内容', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 850 })
  await addFile(page)
  await (await useInputMode(page)).fill('VeryLongNameWithoutAnySpaces'.repeat(20))
  await page.clock.runFor(300)
  const names = page.locator('.file-row .col-name')
  for (const name of await names.all()) {
    const layout = await name.evaluate((element) => {
      const css = getComputedStyle(element)
      return {
        clamp: css.webkitLineClamp,
        whiteSpace: css.whiteSpace,
        overflow: css.overflow,
        height: element.clientHeight,
        contentHeight: element.scrollHeight,
        title: element.title,
        text: element.textContent.trim(),
      }
    })
    expect(layout.clamp).toBe('3')
    expect(layout.whiteSpace).toBe('normal')
    expect(layout.overflow).toBe('hidden')
    expect(layout.height).toBe(54)
    expect(layout.contentHeight).toBeGreaterThan(layout.height)
    expect(layout.title).toContain(layout.text)
  }
  await page.screenshot({ path: '_temp/batch-rename-auto-preview.png' })
})

test('默认全选，可逐行勾选和全选，预览与执行仅处理勾选项', async ({ page }) => {
  await page.evaluate(() => {
    const state = window.__renameTest
    state.files = ['first', 'second', 'third'].map((name) => ({
      ...state.files[0], name: `${name}.txt`, path: `E:\\${name}\\${name}.txt`,
    }))
  })
  const all = page.getByRole('checkbox', { name: '全选文件', exact: true })
  const apply = page.getByRole('button', { name: '执行改名' })
  await page.getByRole('button', { name: '添加文件', exact: true }).click()
  await expect(all).toBeChecked()
  await page.clock.runFor(300)
  expect(await page.evaluate(() => window.__renameTest.calls.at(-1).paths)).toHaveLength(3)

  await page.locator('.file-row .col-check').nth(0).click()
  await expect(apply).toBeDisabled()
  await expect(page.locator('.file-head .arco-checkbox')).toHaveClass(/arco-checkbox-indeterminate/)
  await page.locator('.file-row .col-check').nth(1).click()
  await page.clock.runFor(300)
  expect(await page.evaluate(() => window.__renameTest.calls.at(-1).paths)).toEqual(['E:\\third\\third.txt'])
  await expect(page.locator('.file-row .col-name').nth(1)).toHaveText('—')
  await expect(page.getByRole('button', { name: '打开文件夹' })).toHaveAttribute('title', /E:\\third\\/)

  await page.locator('.file-head .col-check').click()
  await page.clock.runFor(300)
  expect(await page.evaluate(() => window.__renameTest.calls.at(-1).paths)).toHaveLength(3)
  await page.locator('.file-head .col-check').click()
  await expect(apply).toBeDisabled()
  await expect(page.getByRole('button', { name: '打开文件夹' })).toBeDisabled()
  const count = await page.evaluate(() => window.__renameTest.calls.length)
  await page.clock.runFor(300)
  expect(await page.evaluate(() => window.__renameTest.calls.length)).toBe(count)

  await page.locator('.file-row .col-check').nth(1).click()
  await page.clock.runFor(300)
  const plan = await page.evaluate(() => ({
    id: `plan-${window.__renameTest.calls.length}`, paths: window.__renameTest.calls.at(-1).paths,
  }))
  expect(plan.paths).toEqual(['E:\\second\\second.txt'])
  await apply.click()
  expect(await page.evaluate(() => window.__renameTest.applied)).toEqual([{ planId: plan.id }])
  await expect(all).toBeDisabled()
  await page.clock.runFor(400)
  await expect(page.locator('.file-row').nth(1).getByRole('checkbox')).toBeChecked()
  await expect(page.locator('.file-row .col-name').first()).toHaveText('first.txt')
  await page.screenshot({ path: '_temp/batch-rename-selection.png' })
})

test('追加文件默认勾选，保留已有文件的取消勾选状态并去重', async ({ page }) => {
  await addFile(page)
  await page.locator('.file-head .col-check').click()
  await page.evaluate(() => {
    const state = window.__renameTest
    state.files.push({ ...state.files[0], name: 'new.txt', path: 'E:\\new\\new.txt' })
    state.files.push(state.files[1])
  })
  await page.getByRole('button', { name: '添加文件', exact: true }).click()
  await page.clock.runFor(300)
  await expect(page.locator('.file-row')).toHaveCount(2)
  await expect(page.locator('.file-row').first().getByRole('checkbox')).not.toBeChecked()
  await expect(page.locator('.file-row').nth(1).getByRole('checkbox')).toBeChecked()
  expect(await page.evaluate(() => window.__renameTest.calls.at(-1).paths)).toEqual(['E:\\new\\new.txt'])
})

test('打开首个勾选文件所在文件夹，无文件时禁用，失败时提示', async ({ page }) => {
  const open = page.getByRole('button', { name: '打开文件夹', exact: true })
  await expect(open).toBeDisabled()
  await addFile(page)
  await open.click()
  expect(await page.evaluate(() => window.__renameTest.opened)).toEqual(['E:\\samples\\'])

  await page.evaluate(() => {
    window.pywebview.api.openPath = async () => ({ ok: false, error: '路径不存在' })
  })
  await open.click()
  await expect(page.locator('.arco-message-content')).toContainText('路径不存在')
  await page.getByRole('button', { name: '清空', exact: true }).click()
  await expect(open).toBeDisabled()
})

test('打开文件夹正确保留 Windows 盘符根目录和 POSIX 根目录', async ({ page }) => {
  for (const path of ['C:\\root.txt', '/root.txt']) {
    await page.evaluate((path) => {
      const state = window.__renameTest
      state.files = [{ ...state.files[0], path, name: 'root.txt' }]
    }, path)
    await page.getByRole('button', { name: '添加文件', exact: true }).click()
    await page.getByRole('button', { name: '打开文件夹', exact: true }).click()
    await page.getByRole('button', { name: '清空', exact: true }).click()
  }
  expect(await page.evaluate(() => window.__renameTest.opened)).toEqual(['C:\\', '/'])
})

test('默认 Tag 模式全部片段各显示一次，可高亮取消并防抖预览', async ({ page }) => {
  await addFile(page)
  const tags = page.locator('.template-token')
  await expect(page.getByRole('radio', { name: 'Tag 拖拽', exact: true })).toBeChecked()
  await expect(page.getByPlaceholder('{name}_{seq:3}')).toHaveCount(0)
  await expect(tags).toHaveText(['{name}', '{seq:3}', '{date:YYYYMMDD}', '{parent}'])
  for (const tag of await tags.all()) await expect(tag).toHaveAttribute('draggable', 'false')
  await expect(page.locator('.template-token[aria-pressed="true"]')).toHaveText(['{name}', '{seq:3}'])
  await page.getByRole('button', { name: '{parent}', exact: true }).click()
  await expect(page.locator('.template-summary')).toHaveText('当前模板：{name}_{seq:3}_{parent}')
  await expect(page.getByRole('button', { name: '执行改名' })).toBeDisabled()
  await page.clock.runFor(200)
  await page.getByRole('button', { name: '{name}', exact: true }).click()
  await page.clock.runFor(299)
  expect(await page.evaluate(() => window.__renameTest.calls.length)).toBe(1)
  await page.clock.runFor(1)
  expect(await page.evaluate(() => window.__renameTest.calls.at(-1).template)).toBe('{seq:3}_{parent}')
  await page.getByRole('button', { name: '{seq:3}', exact: true }).press('Enter')
  await page.getByRole('button', { name: '{parent}', exact: true }).press('Space')
  await page.clock.runFor(300)
  await expect(page.locator('.errors')).toContainText('命名模板不能为空')
  await expect(page.getByRole('button', { name: '执行改名' })).toBeDisabled()
  await expect(tags).toHaveCount(4)
})

test('拖拽与键盘重排保持 Tag 唯一和高亮状态，未高亮片段不参与命名', async ({ page }) => {
  await addFile(page)
  const tags = page.locator('.template-token')
  await tags.first().dragTo(tags.nth(1))
  await expect(tags).toHaveText(['{seq:3}', '{name}', '{date:YYYYMMDD}', '{parent}'])
  await expect(page.locator('.template-summary')).toHaveText('当前模板：{seq:3}_{name}')
  await page.clock.runFor(300)
  expect(await page.evaluate(() => window.__renameTest.calls.at(-1).template)).toBe('{seq:3}_{name}')
  const count = await page.evaluate(() => window.__renameTest.calls.length)
  await tags.nth(2).dragTo(tags.nth(3))
  await expect(page.getByRole('button', { name: '{date:YYYYMMDD}', exact: true })).toHaveAttribute('aria-pressed', 'false')
  await page.clock.runFor(300)
  expect(await page.evaluate(() => window.__renameTest.calls.length)).toBe(count)
  await page.getByRole('button', { name: '{name}', exact: true }).press('Alt+ArrowLeft')
  await expect(page.locator('.template-summary')).toHaveText('当前模板：{name}_{seq:3}')
  await expect(tags).toHaveCount(4)
  expect(new Set(await tags.allTextContents()).size).toBe(4)
  await expect(page.locator('.file-row')).toHaveCount(1)
})

test('拖拽结束或取消后的点击不会切换高亮，下一次主动点击仍正常', async ({ page }) => {
  const name = page.getByRole('button', { name: '{name}', exact: true })
  const seq = page.getByRole('button', { name: '{date:YYYYMMDD}', exact: true })
  await page.evaluate(() => { window.__tagNativeDrags = 0; document.addEventListener('dragstart', () => window.__tagNativeDrags++) })
  await name.dragTo(seq)
  expect(await page.evaluate(() => window.__tagNativeDrags)).toBe(0)
  await name.dispatchEvent('click')
  await seq.dispatchEvent('click')
  await expect(name).toHaveAttribute('aria-pressed', 'true')
  await expect(seq).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('.template-summary')).toHaveText('当前模板：{seq:3}_{name}')
  await seq.click()
  await expect(seq).toHaveAttribute('aria-pressed', 'true')
  await name.click()
  await expect(name).toHaveAttribute('aria-pressed', 'false')

  const box = await seq.boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 10, box.y + box.height / 2, { steps: 3 })
  await seq.dispatchEvent('pointercancel', { pointerId: 1 })
  await page.mouse.up()
  await seq.dispatchEvent('click')
  await expect(seq).toHaveAttribute('aria-pressed', 'true')
  await seq.click()
  await expect(seq).toHaveAttribute('aria-pressed', 'false')
})

test('Tag 模式四种连接符即时生效，垂直分割线位于 Tag 与控制器之间', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 850 })
  await addFile(page)
  for (const [label, value] of [['blank', ' '], ['null', ''], ['-', '-'], ['_', '_']]) {
    await chooseConnector(page, label)
    await expect(page.locator('.template-summary')).toHaveText(`当前模板：{name}${value}{seq:3}`)
    await expect(page.getByRole('radio', { name: label, exact: true })).toBeChecked()
    await page.clock.runFor(300)
    expect(await page.evaluate(() => window.__renameTest.calls.at(-1).template)).toBe(`{name}${value}{seq:3}`)
  }
  for (const width of [1100, 800]) {
    await page.setViewportSize({ width, height: 850 })
    const tags = await page.locator('.template-tags').boundingBox()
    const divider = await page.locator('.template-divider').boundingBox()
    const controls = await page.locator('.connector-controls').boundingBox()
    expect(divider.x).toBeGreaterThanOrEqual(tags.x + tags.width)
    expect(divider.x + divider.width).toBeLessThanOrEqual(controls.x)
    expect(divider.height).toBeGreaterThanOrEqual(32)
    await expect(page.locator('.template-divider')).toHaveClass(/arco-divider-vertical/)
    await page.screenshot({ path: `_temp/batch-rename-template-modes-${width}.png` })
  }
})

test('输入框模式保留手写模板，四种连接符识别并保留自定义占位符和前后缀', async ({ page }) => {
  const template = await useInputMode(page)
  await expect(page.locator('.template-token')).toHaveCount(0)
  await template.fill('前缀_{parent}-{name}-{seq:4}_后缀')
  await expect(page.getByRole('radio', { name: '-', exact: true })).toBeChecked()
  for (const [label, value] of [['blank', ' '], ['null', ''], ['_', '_'], ['-', '-']]) {
    await chooseConnector(page, label)
    await expect(template).toHaveValue(`前缀_{parent}${value}{name}${value}{seq:4}_后缀`)
    await expect(page.getByRole('radio', { name: label, exact: true })).toBeChecked()
  }
  await template.fill('{date:YYYY-MM-DD}_{name}_{name}_{seq:5}')
  await expect(page.getByRole('radio', { name: '_', exact: true })).toBeChecked()
  await chooseConnector(page, '-')
  await expect(template).toHaveValue('{date:YYYY-MM-DD}-{name}-{name}-{seq:5}')
  await template.fill('固定名称')
  await chooseConnector(page, 'blank')
  await expect(template).toHaveValue('固定名称')
})

test('输入框混合或多字符连接符时四项均不选，重新选择统一重置', async ({ page }) => {
  const template = await useInputMode(page)
  await chooseConnector(page, '-')
  for (const text of ['{name}-{seq:3}_{parent}', '{name}__{seq:3}__{parent}', '{name}自定义{seq:3}/{parent}']) {
    await template.fill(text)
    await expect(page.locator('.connector-controls input:checked')).toHaveCount(0)
    await expect(page.getByText('自定义连接符', { exact: true })).toBeVisible()
    await chooseConnector(page, '_')
    await expect(template).toHaveValue('{name}_{seq:3}_{parent}')
    await expect(page.getByRole('radio', { name: '_', exact: true })).toBeChecked()
  }
})

test('Tag 内下拉切换序号位数和日期格式，保持高亮顺序并防抖预览', async ({ page }) => {
  await addFile(page)
  const format = async (label, option) => {
    await page.getByRole('button', { name: label, exact: true }).click()
    await page.clock.runFor(200)
    await page.locator('.arco-dropdown-option:visible').filter({ hasText: option }).click()
    await page.clock.runFor(200)
  }
  await page.evaluate(() => { window.__tagNativeDrags = 0; document.addEventListener('dragstart', () => window.__tagNativeDrags++) })
  await format('序号位数', /^4 位/)
  await expect(page.locator('.template-token[aria-pressed="true"]')).toHaveText(['{name}', '{seq:4}'])
  await expect(page.locator('.template-summary')).toHaveText('当前模板：{name}_{seq:4}')
  await page.clock.runFor(100)
  expect(await page.evaluate(() => window.__renameTest.calls.at(-1).template)).toBe('{name}_{seq:4}')
  await format('序号位数', /^不补零/)
  await expect(page.getByRole('button', { name: '{seq}', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.clock.runFor(100)
  expect(await page.evaluate(() => window.__renameTest.calls.at(-1).template)).toBe('{name}_{seq}')

  const count = await page.evaluate(() => window.__renameTest.calls.length)
  await format('日期格式', /^YYYY-MM-DD$/)
  const date = page.getByRole('button', { name: '{date:YYYY-MM-DD}', exact: true })
  await expect(date).toHaveAttribute('aria-pressed', 'false')
  await page.clock.runFor(300)
  expect(await page.evaluate(() => window.__renameTest.calls.length)).toBe(count)
  await date.click({ position: { x: 18, y: 10 } })
  await date.dragTo(page.locator('.template-token').first())
  await expect(page.locator('.template-summary')).toHaveText('当前模板：{date:YYYY-MM-DD}_{name}_{seq}')
  await format('日期格式', /^YYYYMMDD_HHmmss$/)
  await expect(page.locator('.template-token').first()).toHaveText('{date:YYYYMMDD_HHmmss}')
  await expect(page.locator('.template-token[aria-pressed="true"]')).toHaveText(['{date:YYYYMMDD_HHmmss}', '{name}', '{seq}'])
  await page.clock.runFor(100)
  expect(await page.evaluate(() => window.__renameTest.calls.at(-1).template)).toBe('{date:YYYYMMDD_HHmmss}_{name}_{seq}')
  expect(await page.evaluate(() => window.__tagNativeDrags)).toBe(0)
  await expect(page.locator('.template-token')).toHaveCount(4)
  const template = await useInputMode(page)
  await expect(template).toHaveValue('{date:YYYYMMDD_HHmmss}_{name}_{seq}')
  await template.fill('手写_{parent}')
  await page.locator('.template-row .arco-radio').filter({ hasText: 'Tag 拖拽' }).click()
  await expect(page.locator('.template-summary')).toHaveText('当前模板：{date:YYYYMMDD_HHmmss}_{name}_{seq}')
  await page.screenshot({ path: '_temp/batch-rename-tag-formats.png' })
})

test('两种模式切换保留各自模板、Tag 顺序高亮和连接符', async ({ page }) => {
  await page.getByRole('button', { name: '{parent}', exact: true }).click()
  await page.getByRole('button', { name: '{parent}', exact: true }).dragTo(page.locator('.template-token').first())
  await chooseConnector(page, '-')
  const summary = '当前模板：{parent}-{name}-{seq:3}'
  await expect(page.locator('.template-summary')).toHaveText(summary)
  const template = await useInputMode(page)
  await expect(template).toHaveValue('{parent}-{name}-{seq:3}')
  const custom = '前_{name}__{name}/{date:YYYY-MM-DD}_后'
  await template.fill(custom)
  await page.locator('.template-row .arco-radio').filter({ hasText: 'Tag 拖拽' }).click()
  await expect(page.locator('.template-summary')).toHaveText(summary)
  await expect(page.locator('.template-token').first()).toHaveText('{parent}')
  await expect(page.locator('.template-token[aria-pressed="true"]')).toHaveText(['{parent}', '{name}', '{seq:3}'])
  await expect(page.getByRole('radio', { name: '-', exact: true })).toBeChecked()
  await useInputMode(page)
  await expect(template).toHaveValue(custom)
  await expect(page.locator('.connector-controls input:checked')).toHaveCount(0)
  await chooseConnector(page, 'null')
  await expect(template).toHaveValue('前_{name}{name}{date:YYYY-MM-DD}_后')
})
