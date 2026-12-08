import { describe, expect, it } from 'vitest'
import { fireEvent, render } from '@testing-library/vue'
import ArcoVue from '@arco-design/web-vue'
import MybatisPage from '../../src/pages/MybatisSqlFillPage.vue'
import BeetlPage from '../../src/pages/BeetlSqlFillPage.vue'

const renderPage = (Page) =>
  render(Page, { global: { plugins: [[ArcoVue, { componentPrefix: '' }]] } })

const clickButton = async (text) => {
  const button = [...document.querySelectorAll('button')].find((item) => item.textContent.trim() === text)
  expect(button, `找不到按钮：${text}`).toBeTruthy()
  await fireEvent.click(button)
}

// 参数行里的值输入框（排除类型下拉自带的 input）
const valueInputs = () =>
  [...document.querySelectorAll('.param-row')].map((row) =>
    [...row.querySelectorAll('input')].filter((el) => !el.closest('.arco-select')).at(-1))

const fillValues = async (list) => {
  const inputs = valueInputs()
  expect(inputs).toHaveLength(list.length)
  for (const [index, value] of list.entries()) {
    await fireEvent.input(inputs[index], { target: { value } })
  }
}

const lastTextarea = () => [...document.querySelectorAll('textarea')].at(-1)

describe('MyBatis 参数填充页', () => {
  it('示例只出 MyBatis 的三个参数，带 jdbcType 也能扫', async () => {
    renderPage(MybatisPage)
    await clickButton('示例')
    const keys = [...document.querySelectorAll('.param-row .col-key')].map((el) => el.textContent.trim())
    expect(keys).toEqual(['tenantId', 'status', 'keyword'])
    expect(document.body.textContent).toContain('MyBatis')
  })

  it('填值后生成整段 SQL，与预期逐字符一致', async () => {
    renderPage(MybatisPage)
    await clickButton('示例')
    await fillValues(['1001', '1', '张'])
    await clickButton('生成 SQL')

    expect(lastTextarea()?.value).toBe(`SELECT id, user_name, create_time
FROM sys_user
WHERE tenant_id = '1001'
  AND status = '1'
  AND user_name LIKE CONCAT('%', '张', '%')
ORDER BY id DESC LIMIT 20`)
  })

  it('空串是合法 string 值，不会被当成"没填"', async () => {
    renderPage(MybatisPage)
    await clickButton('示例')
    await fillValues(['1001', '', ''])
    await clickButton('生成 SQL')

    // 三个参数都选了 string，空串照常生成 ''，不报"未填"
    expect(lastTextarea()?.value).toBe(`SELECT id, user_name, create_time
FROM sys_user
WHERE tenant_id = '1001'
  AND status = ''
  AND user_name LIKE CONCAT('%', '', '%')
ORDER BY id DESC LIMIT 20`)
  })

  it('贴进 <if> 动态模板会被拦下来', async () => {
    renderPage(MybatisPage)
    const [input] = [...document.querySelectorAll('textarea')].filter((el) => !el.readOnly)
    await fireEvent.input(input, {
      target: { value: 'SELECT * FROM t WHERE <if test="x">a = #{a}</if>' },
    })
    await new Promise((resolve) => setTimeout(resolve, 700))

    const errors = [...document.querySelectorAll('.error-row')].map((el) => el.textContent)
    expect(errors.some((text) => text.includes('动态模板'))).toBe(true)
    expect(document.querySelectorAll('.param-row')).toHaveLength(0)
  })
})

describe('BeetlSQL 参数填充页', () => {
  it('示例只出 BeetlSQL 的五个参数，且没有类型后缀', async () => {
    renderPage(BeetlPage)
    await clickButton('示例')
    const keys = [...document.querySelectorAll('.param-row .col-key')].map((el) => el.textContent.trim())
    expect(keys).toEqual(['tenantId', 'status', 'startTime', 'keyword', 'limit'])
    expect(document.body.textContent).toContain('BeetlSQL')
  })

  it('填值后生成整段 SQL，日期与 LIKE 值原样带引号', async () => {
    renderPage(BeetlPage)
    await clickButton('示例')
    await fillValues(['1001', '1', '2026-01-01 00:00:00', '%张%', '50'])
    await clickButton('生成 SQL')

    expect(lastTextarea()?.value).toBe(`SELECT id, user_name, mobile, create_time
FROM sys_user
WHERE tenant_id = '1001'
  AND status = '1'
  AND create_time >= '2026-01-01 00:00:00'
  AND user_name LIKE '%张%'
ORDER BY create_time DESC
LIMIT '50'`)
  })

  it('带 jdbcType 后缀在 BeetlSQL 模式被拒绝', async () => {
    renderPage(BeetlPage)
    const [input] = [...document.querySelectorAll('textarea')].filter((el) => !el.readOnly)
    await fireEvent.input(input, { target: { value: 'SELECT #{a,jdbcType=VARCHAR}' } })
    await new Promise((resolve) => setTimeout(resolve, 700))

    const errors = [...document.querySelectorAll('.error-row')].map((el) => el.textContent)
    expect(errors.some((text) => text.includes('BeetlSQL'))).toBe(true)
  })

  it('@{...} 模板表达式被拦下来', async () => {
    renderPage(BeetlPage)
    const [input] = [...document.querySelectorAll('textarea')].filter((el) => !el.readOnly)
    await fireEvent.input(input, { target: { value: 'SELECT * FROM t WHERE id = @{id}' } })
    await new Promise((resolve) => setTimeout(resolve, 700))

    expect(document.body.textContent).toContain('模板语法')
  })
})
