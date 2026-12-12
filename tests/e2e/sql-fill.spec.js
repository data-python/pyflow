import { test, expect } from '@playwright/test'

test.use({ viewport: { width: 1680, height: 1050 } })
const output = page => page.getByTestId('sql-output')
const param = (page, name) => page.locator(`.inline-sql input[aria-label="${name}"]`)
const sample = async (page, label) => {
  await page.locator('.sample-select').click()
  await page.locator('.arco-select-option:visible').filter({ hasText: label }).click()
}
const editSql = async (page, sql) => {
  const editor = page.getByRole('textbox', { name: '原始 SQL', exact: true })
  await editor.focus()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.type(sql)
}

for (const mode of ['Mybatis', 'Beetl']) {
  test(`${mode}：默认增删改查、内联联动与真实复制`, async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.goto(`/#/${mode}SqlFillPage`)
    await expect(output(page)).toContainText("'O''Reilly'")
    await expect(output(page)).toContainText("remark = '', mobile = NULL")
    await param(page, 'userId').first().fill('777')
    for (const input of await param(page, 'userId').all()) await expect(input).toHaveValue('777')
    await expect(output(page)).toContainText('id = 777')
    await page.getByRole('button', { name: '复制结果' }).click()
    expect((await page.evaluate(() => navigator.clipboard.readText())).replaceAll(String.fromCharCode(13), '')).toBe(await output(page).textContent())
    await param(page, 'userId').first().fill('1e3')
    await expect(output(page)).toHaveCount(0)
    await expect(page.getByRole('button', { name: '复制结果' })).toBeDisabled()
    await page.getByRole('button', { name: '重置示例' }).click()
    await expect(param(page, 'userId').first()).toHaveValue('42')
  })

  test(`${mode}：逐个切换八组示例及类型控件`, async ({ page }) => {
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(`/#/${mode}SqlFillPage`)
    for (const label of ['新增 · 嵌套参数', '修改 · 空串与 NULL', '删除 · IN 多个占位', '批量新增 · 多行占位', '查询 · 日期与范围', '查询 · 重复与同名边界', mode === 'Mybatis' ? '查询 · jdbcType 后缀' : '查询 · 分页占位', '增删改查综合']) {
      await sample(page, label)
      await expect(output(page)).toBeVisible()
      await expect(page.locator('.scan-errors')).toHaveCount(0)
    }
    await page.getByRole('button', { name: '类型设置' }).click()
    const row = page.locator('.type-setting-row').filter({ has: page.locator('code', { hasText: /^displayName$/ }) })
    await row.locator('.arco-select-view').click()
    await page.locator('.arco-select-option:visible').filter({ hasText: '空值 NULL' }).click()
    await expect(output(page)).toContainText('user_name = NULL')
    await page.keyboard.press('Escape')
    await expect(page.locator('.arco-modal')).toBeHidden()
    await sample(page, '新增 · 嵌套参数')
    await expect(output(page)).toContainText('9007199254740993')
    await expect(output(page)).toContainText('128.50, FALSE')
    expect(errors).toEqual([])
  })

  test(`${mode}：页签可新建、切换、重命名与关闭`, async ({ page }) => {
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(`/#/${mode}SqlFillPage`)
    await expect(page.locator('.sql-tab')).toHaveCount(1)
    await expect(page.locator('.sql-tab.active .tab-title')).toHaveText('默认')
    await param(page, 'userId').first().fill('777')

    await page.getByRole('button', { name: '+ 新建页签' }).click()
    await expect(page.locator('.sql-tab')).toHaveCount(2)
    await expect(page.locator('.sql-tab.active .tab-title')).toHaveText('未命名 2')
    await expect(page.locator('.monaco-editor')).toHaveCount(1)
    await expect(page.locator('.empty-state')).toBeVisible()
    await expect(page.locator('.param-slot')).toHaveCount(0)
    await expect(output(page)).toHaveCount(0)

    await page.locator('.sql-tab').first().click()
    await expect(page.locator('.sql-tab').first()).toHaveClass(/active/)
    await expect(param(page, 'userId').first()).toHaveValue('777')

    await page.locator('.sql-tab.active .tab-title').dblclick()
    const rename = page.locator('.tab-rename')
    await rename.fill('查询一')
    await rename.press('Enter')
    await expect(page.locator('.sql-tab.active .tab-title')).toHaveText('查询一')
    await page.locator('.sql-tab.active .tab-title').dblclick()
    await page.locator('.tab-rename').fill('  ')
    await page.locator('.tab-rename').press('Enter')
    await expect(page.locator('.sql-tab.active .tab-title')).toHaveText('查询一')

    await page.locator('.sql-tab').nth(1).locator('.tab-close').click()
    await expect(page.locator('.sql-tab')).toHaveCount(1)
    await page.locator('.sql-tab .tab-close').click()
    await expect(page.locator('.sql-tab')).toHaveCount(1)
    await expect(page.locator('.empty-state')).toBeVisible()
    await expect(output(page)).toHaveCount(0)
    expect(errors).toEqual([])
  })

  test(`${mode}：粘贴 SQL 后实时替换，动态模板可展开且未知条件不硬填`, async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.goto(`/#/${mode}SqlFillPage`)
    await editSql(page, 'SELECT #{user.id}, #{user_id}, #{user.id};')
    await param(page, 'user.id').first().fill("O'Reilly")
    await param(page, 'user_id').fill('B')
    await expect(output(page)).toHaveText("SELECT 'O''Reilly', 'B', 'O''Reilly';")
    const dynamicSql = mode === 'Mybatis'
      ? '<if test="x">SELECT #{a}</if>'
      : '-- @if(x){' + String.fromCharCode(10) + 'SELECT #{a}' + String.fromCharCode(10) + '-- @}'
    // 用真实粘贴而不是逐字键入，避免 Monaco 自动补全多插一个 }
    await page.evaluate(text => navigator.clipboard.writeText(text), dynamicSql)
    await page.getByRole('textbox', { name: '原始 SQL', exact: true }).focus()
    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.press('ControlOrMeta+V')
    // 动态模板现在由展开器接管：x 没填 => 条件 unknown，默认关，不产出 SQL
    await expect(page.locator('.dyn-all-params')).toBeVisible()
    await expect(output(page)).toHaveCount(0)
    await expect(page.getByRole('button', { name: '复制结果' })).toBeDisabled()
  })
}

test('BeetlSQL：日期时间保留时分秒，日历弹层可用', async ({ page }) => {
  await page.goto('/#/BeetlSqlFillPage')
  await sample(page, '查询 · 日期与范围')
  const dateInput = page.getByPlaceholder('startTime', { exact: true })
  await expect(dateInput).toHaveValue('2026-12-08 00:00:00')
  await dateInput.click()
  await expect(page.locator('.arco-picker-container:visible')).toBeVisible()
  await dateInput.fill('2026-12-08 12:34:56')
  await dateInput.press('Enter')
  await expect(output(page)).toContainText("create_time >= '2026-12-08 12:34:56'")
  await page.keyboard.press('Escape')
})

test('类型弹窗保持两列，参数名不会被下拉框挤成竖排', async ({ page }) => {
  await page.goto('/#/BeetlSqlFillPage')
  await page.getByRole('button', { name: '类型设置', exact: true }).click()
  const modal = page.locator('.arco-modal')
  await expect(modal).toBeVisible()
  await modal.screenshot({ path: '_temp/sql-fill-settings.png', animations: 'disabled' })
  for (const row of await page.locator('.type-setting-row').all()) {
    const sizes = await row.evaluate(el => ({
      name: el.querySelector('.param-name').getBoundingClientRect().width,
      select: el.querySelector('.type-select').getBoundingClientRect().width,
      height: el.getBoundingClientRect().height,
    }))
    expect(sizes.name).toBeGreaterThan(170)
    expect(sizes.select).toBeLessThanOrEqual(200)
    expect(sizes.height).toBeLessThan(70)
  }
})

test('布局：三块区域独立滚动，小窗与深色模式可用，页面重进无错误', async ({ page }) => {
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('/#/BeetlSqlFillPage')
  await expect(page.locator('.monaco-editor')).toBeVisible()
  await expect(output(page)).toBeVisible()
  await page.screenshot({ path: '_temp/sql-fill-beetl.png' })
  await page.getByRole('button', { name: '腹黑模式' }).click()
  await expect(output(page)).toBeVisible()
  await page.setViewportSize({ width: 900, height: 800 })
  await expect(page.getByRole('button', { name: '类型设置' })).toBeVisible()
  await output(page).scrollIntoViewIfNeeded()
  await expect(page.getByRole('button', { name: '复制结果' })).toBeVisible()
  await page.goto('/#/MybatisSqlFillPage')
  await expect(page.locator('.monaco-editor')).toBeVisible()
  await page.goto('/#/BeetlSqlFillPage')
  await expect(output(page)).toBeVisible()
  expect(errors).toEqual([])
})

test('MyBatis：粘贴整条 <select> 语句，剥壳后照常填参与出结果', async ({ page }) => {
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('/#/MybatisSqlFillPage')
  await editSql(page, `<select id="pageQuery" resultType="map">
select * from t_user
<where>
  <if test="userId != null">and id = #{userId}</if>
</where>
order by id
</select>`)

  await expect(page.getByTestId('wrapped-tag')).toContainText('已按整条')
  await expect(output(page)).toContainText('select * from t_user')
  await expect(output(page)).toContainText('order by id')
  await expect(page.locator('.result-sql')).not.toContainText('<select')

  await param(page, 'userId').first().fill('42')
  // 页面默认按 string 生成，带引号才是对的；类型切 number 才会出裸值
  await expect(output(page)).toContainText("id = '42'")
  expect(errors).toEqual([])
})

test('MyBatis：多条语句不静默取第一条，直接说清楚', async ({ page }) => {
  await page.goto('/#/MybatisSqlFillPage')
  await editSql(page, '<select id="a">select 1</select><select id="b">select 2</select>')
  await expect(output(page)).toHaveCount(0)
  await expect(page.locator('.result-placeholder')).toContainText('一次只解析一条语句')
  await expect(page.getByTestId('wrapped-tag')).toHaveCount(0)
})

test('BeetlSQL：不剥壳，粘贴注释模板照常出结果', async ({ page }) => {
  await page.goto('/#/BeetlSqlFillPage')
  await editSql(page, `select * from t where 1 = 1
-- @if(!isEmpty(id)){
and id = #{id}
-- @}`)
  await expect(page.getByTestId('wrapped-tag')).toHaveCount(0)
  await expect(output(page)).toContainText('where 1 = 1')
})
