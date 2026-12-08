import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/vue'
import { h } from 'vue'
import ArcoVue from '@arco-design/web-vue'
import MybatisPage from '../../src/pages/MybatisSqlFillPage.vue'
import BeetlPage from '../../src/pages/BeetlSqlFillPage.vue'
import { BEETLSQL_SAMPLES, MYBATIS_SAMPLES } from '../../src/pages/sqlSamples.js'
import { fillSql, scanSql } from '../../src/pages/sqlFill.js'

// Monaco 的真实编辑、布局和重进页面在 Playwright 验证。
vi.mock('../../src/components/SqlSourceEditor.vue', () => ({ default: {
  props: ['modelValue'], emits: ['update:modelValue'],
  setup: (props, { emit }) => () => h('textarea', {
    'aria-label': '原始 SQL', value: props.modelValue,
    onInput: event => emit('update:modelValue', event.target.value),
  }),
} }))
const renderPage = Page => render(Page, { global: { plugins: [[ArcoVue, { componentPrefix: '' }]] } })
const output = () => document.querySelector('[data-testid=sql-output]')?.textContent
const input = name => document.querySelector(`.inline-sql input[aria-label="${name}"]`)

describe.each([['MyBatis', MybatisPage], ['BeetlSQL', BeetlPage]])('%s 挖空填参页', (_, Page) => {
  it('默认展示增删改查与显式预填值，不用再点击生成', () => {
    renderPage(Page)
    expect(output()).toContain('SELECT id, user_name, enabled FROM sys_user')
    expect(output()).toContain("'O''Reilly'")
    expect(output()).toContain('UPDATE sys_user')
    expect(output()).toContain("remark = '', mobile = NULL")
    expect(output()).toContain('DELETE FROM sys_user')
    expect(document.querySelectorAll('.param-slot')).toHaveLength(14)
  })
  it('同名占位处联动并实时更新所有语句', async () => {
    renderPage(Page)
    await fireEvent.input(input('userId'), { target: { value: '777' } })
    const linked = document.querySelectorAll('.inline-sql input[aria-label="userId"]')
    expect([...linked].map(el => el.value)).toEqual(['777', '777', '777'])
    expect(output().match(/id = 777/g)).toHaveLength(3)
  })
  it('非法数字立即撤下旧结果且禁止复制，修复后恢复', async () => {
    renderPage(Page)
    await fireEvent.input(input('userId'), { target: { value: '1e3' } })
    expect(output()).toBeUndefined()
    expect(screen.getByRole('button', { name: '复制结果' }).disabled).toBe(true)
    expect(document.body.textContent).toContain('不是合法十进制数字')
    await fireEvent.input(input('userId'), { target: { value: '0' } })
    expect(output()).toContain('id = 0')
  })
  it('重置恢复值；清空后可粘贴自己的 SQL', async () => {
    renderPage(Page)
    await fireEvent.input(input('displayName'), { target: { value: '修改后' } })
    await fireEvent.click(screen.getByRole('button', { name: '重置示例' }))
    expect(input('displayName').value).toBe('张三')
    await fireEvent.click(screen.getByRole('button', { name: '清空' }))
    expect(output()).toBeUndefined()
    await fireEvent.input(screen.getByLabelText('原始 SQL'), { target: { value: 'SELECT #{user.id}, #{user_id}, #{__proto__}' } })
    await fireEvent.input(input('user.id'), { target: { value: 'A' } })
    await fireEvent.input(input('user_id'), { target: { value: 'B' } })
    await fireEvent.input(input('__proto__'), { target: { value: 'C' } })
    expect(output()).toBe("SELECT 'A', 'B', 'C'")
  })
  it('SQL 中的 HTML 只作为文本展示', async () => {
    renderPage(Page)
    await fireEvent.input(screen.getByLabelText('原始 SQL'), { target: { value: "SELECT '<img src=x onerror=alert(1)>', #{text}" } })
    expect(document.querySelectorAll('.inline-sql img, .result-sql img')).toHaveLength(0)
    expect(output()).toContain('<img src=x onerror=alert(1)>')
  })
})

it('MyBatis 动态标签阻止内联填参与复制', async () => {
  renderPage(MybatisPage)
  await fireEvent.input(screen.getByLabelText('原始 SQL'), { target: { value: '<if test="x">SELECT #{a}</if>' } })
  expect(document.body.textContent).toContain('不支持动态模板')
  expect(document.querySelector('.inline-sql')).toBeNull()
  expect(screen.getByRole('button', { name: '复制结果' }).disabled).toBe(true)
})

it('BeetlSQL 注释模板及类型后缀阻止生成', async () => {
  renderPage(BeetlPage)
  for (const sql of ['-- @ if(x){' + String.fromCharCode(10) + 'SELECT #{a}', 'SELECT #{a,jdbcType=VARCHAR}']) {
    await fireEvent.input(screen.getByLabelText('原始 SQL'), { target: { value: sql } })
    expect(document.body.textContent).toContain('BeetlSQL')
    expect(output()).toBeUndefined()
    expect(screen.getByRole('button', { name: '复制结果' }).disabled).toBe(true)
  }
})

describe.each([['mybatis', MYBATIS_SAMPLES], ['beetlsql', BEETLSQL_SAMPLES]])('%s 示例覆盖', (mode, samples) => {
  it.each(samples)('$label 的所有占位均配置演示值且可完整生成', sample => {
    const scan = scanSql(sample.sql, mode)
    expect(scan.ok).toBe(true)
    expect(new Set(scan.params.map(p => p.name))).toEqual(new Set(Object.keys(sample.values)))
    const values = Object.fromEntries(Object.entries(sample.values).map(([name, entry]) => [name, {
      ...entry, type: ['date', 'datetime'].includes(entry.type) ? 'string' : entry.type,
    }]))
    const result = fillSql(scan, values)
    expect(result.ok).toBe(true)
    expect(scanSql(result.sql, mode).params).toHaveLength(0)
  })
})

// BeetlSQL 上游语法（BeetlSQL3 手册）在页面上的表现：只对 BeetlSQL 页生效
describe('BeetlSQL 上游语法拦截', () => {
  const setSql = async (sql) => {
    const editor = document.querySelector('textarea[aria-label="原始 SQL"]')
    await fireEvent.input(editor, { target: { value: sql } })
    await new Promise((resolve) => setTimeout(resolve, 300))
  }

  it('-- @if / -- @} 模板指令阻断整页，不生成挖空槽', async () => {
    renderPage(BeetlPage)
    await setSql('SELECT * FROM sys_user WHERE 1=1\n-- @if(!isEmpty(name)){\n  AND name = #{name}\n-- @}')
    expect(document.body.textContent).toContain('-- @if')
    expect(document.body.textContent).toContain('-- @}')
    expect(document.querySelectorAll('.param-slot')).toHaveLength(0)
  })

  it('${} 提示"原样输出"，与 MyBatis 的字符串替换区分开', async () => {
    renderPage(BeetlPage)
    await setSql('SELECT * FROM sys_user ORDER BY ${orderColumn}')
    expect(document.body.textContent).toContain('原样输出')
  })

  it('BeetlSQL2 的 #name# 旧占位给出迁移提示', async () => {
    renderPage(BeetlPage)
    await setSql('SELECT * FROM sys_user WHERE id = #userId#')
    expect(document.body.textContent).toContain('BeetlSQL2')
  })
})
