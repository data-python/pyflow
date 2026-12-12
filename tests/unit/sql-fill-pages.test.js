import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/vue'
import { h } from 'vue'
import ArcoVue from '@arco-design/web-vue'
import MybatisPage from '../../src/pages/33-MybatisSqlFillPage.vue'
import BeetlPage from '../../src/pages/33-BeetlSqlFillPage.vue'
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
  it('MySQL 默认模式默认开启：反斜杠双写；关闭后提示风险', async () => {
    renderPage(Page)
    await fireEvent.input(input('displayName'), { target: { value: 'C:\\temp' } })
    expect(output()).toContain("'C:\\\\temp'")
    expect(document.querySelector('.identifier-warning')?.textContent || '').not.toContain('反斜杠')
    await fireEvent.click(screen.getByRole('button', { name: '类型设置' }))
    await fireEvent.click(document.querySelector('.mysql-mode-row .arco-switch'))
    expect(output()).toContain("'C:\\temp'")
    expect(document.querySelector('.identifier-warning')?.textContent).toContain('反斜杠')
  })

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

it('MyBatis 动态模板：条件按参数求值，开关可人工改，结果带假设清单', async () => {
  renderPage(MybatisPage)
  await fireEvent.input(screen.getByLabelText('原始 SQL'), { target: { value: 'SELECT 1<where><if test="a == 1"> AND a = #{a}</if></where>' } })
  expect(document.querySelector('.dynamic-fill')).not.toBeNull()
  await fireEvent.input(document.querySelector('.dyn-all-params input[aria-label="a"]'), { target: { value: '1' } })
  // 默认类型是文本，'1' == 1 不成立，条件为假
  expect(document.querySelector('.dyn-all-params .dyn-type')).not.toBeNull()
  expect(document.body.textContent).toContain('条件不成立')
  expect(output()).toBe('SELECT 1')
  // 人工打开开关后强制保留该段
  await fireEvent.click(document.querySelector('.dyn-row .arco-switch'))
  expect(output()).toContain("WHERE a = '1'")
  expect(document.querySelector('[aria-label=假设清单]')?.textContent).toContain('手动')
})

it('MyBatis 动态模板：判不了的条件默认关，打开才输出', async () => {
  renderPage(MybatisPage)
  await fireEvent.input(screen.getByLabelText('原始 SQL'), { target: { value: '<if test="x.flag() == 1">SELECT 1</if>' } })
  expect(output()).toBeUndefined()
  expect(document.body.textContent).toContain('无法判定')
  await fireEvent.click(document.querySelector('.dyn-row .arco-switch'))
  expect(output()).toBe('SELECT 1')
  expect(screen.getByRole('button', { name: '复制结果' }).disabled).toBe(false)
})

it('MyBatis 动态示例默认生成两段 SQL，条件全部可算', async () => {
  renderPage(MybatisPage)
  const sample = MYBATIS_SAMPLES.find(item => item.id === 'dynamic')
  await fireEvent.input(screen.getByLabelText('原始 SQL'), { target: { value: sample.sql } })
  for (const [name, entry] of Object.entries(sample.values)) {
    const field = document.querySelector(`.dyn-all-params input[aria-label="${name}"]`)
    if (field && entry.type !== 'boolean') await fireEvent.input(field, { target: { value: entry.value } })
  }
  expect(output()).toContain("LIKE CONCAT('%', '张', '%')")
  expect(output()).toContain("SET display_name = '张三'")
  // 直接粘贴时参数默认文本类型，'1' == 1 不成立，choose 落到 otherwise
  expect(output()).toContain('AND o.order_status IS NOT NULL')
  // choose 未手动干预时下拉保持“自动选”，不被布尔值污染
  expect(document.querySelectorAll('.dyn-conditions .arco-select')).toHaveLength(1)
  expect(document.querySelector('.dyn-conditions .arco-select-view-value')?.textContent).toBe('自动选')
  expect(document.querySelectorAll('.assumption-row')).toHaveLength(3)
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
  it.each(samples.filter(sample => !['dynamic', 'foreach', 'fragment', 'trim'].includes(sample.id)))('$label 的所有占位均配置演示值且可完整生成', sample => {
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
describe('整条 mapper 语句', () => {
  const editor = () => screen.getByLabelText('原始 SQL')

  it('MyBatis 页粘贴 <select> 整条语句：剥壳后照常填参，并说明外壳已剥掉', async () => {
    renderPage(MybatisPage)
    const mapper = `<select id="pageQuery" resultType="map">
  select * from t_user
  <where>
    <if test="userId != null">and id = #{userId}</if>
  </where>
  order by id
</select>`
    await fireEvent.update(editor(), mapper)
    expect(document.querySelector('[data-testid=wrapped-tag]')?.textContent).toContain('select')
    expect(output()).toBeTruthy()
    expect(output()).toContain('select * from t_user')
    expect(output()).not.toContain('<select')
    expect(output()).not.toContain('</select>')
    expect(output()).toContain('order by id')

    await fireEvent.input(input('userId'), { target: { value: '42' } })
    expect(output()).toContain('id = 42')
  })

  it('多条语句直接说清楚，不静默只解析第一条', async () => {
    renderPage(MybatisPage)
    await fireEvent.update(editor(), '<select id="a">select 1</select><select id="b">select 2</select>')
    expect(output()).toBeUndefined()
    expect(document.querySelector('.result-placeholder')?.textContent).toContain('一次只解析一条语句')
    expect(document.querySelector('[data-testid=wrapped-tag]')).toBeNull()
  })

  it('BeetlSQL 页不用剥壳，行为不变', async () => {
    renderPage(BeetlPage)
    await fireEvent.update(editor(), 'select * from t where 1 = 1\n-- @if(!isEmpty(id)){\nand id = #{id}\n-- @}')
    expect(document.querySelector('[data-testid=wrapped-tag]')).toBeNull()
    expect(output()).toContain('where 1 = 1')
  })
})

describe('BeetlSQL 上游语法拦截', () => {
  const setSql = async (sql) => {
    const editor = document.querySelector('textarea[aria-label="原始 SQL"]')
    await fireEvent.input(editor, { target: { value: sql } })
    await new Promise((resolve) => setTimeout(resolve, 300))
  }

  it('-- @if / -- @} 可展开：条件成立保留、填空值改走 else', async () => {
    renderPage(BeetlPage)
    await setSql('SELECT * FROM sys_user WHERE 1=1\n-- @if(!isEmpty(name)){\n  AND name = #{name}\n-- @else{\n  AND name IS NULL\n-- @}')
    const nameInput = document.querySelector('.dyn-all-params input[aria-label="name"]')
    expect(output()).toContain('AND name IS NULL')
    await fireEvent.input(nameInput, { target: { value: 'x' } })
    expect(output()).toContain("AND name = 'x'")
    expect(output()).not.toContain('IS NULL')
    await fireEvent.input(nameInput, { target: { value: '' } })
    expect(output()).toContain('AND name IS NULL')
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

describe('动态模板的内联挖空', () => {
  it('保留静态页同款挖空槽：输入框直接嵌在 SQL 里，并与条件联动', async () => {
    renderPage(MybatisPage)
    await fireEvent.input(screen.getByLabelText('原始 SQL'), { target: { value: 'SELECT 1<where><if test="userName != \'\'"> AND name = #{userName}</if></where>' } })
    // 空值时条件不成立，内联区没有槽
    expect(document.querySelectorAll('.inline-sql .param-slot')).toHaveLength(0)
    await fireEvent.input(document.querySelector('.dyn-all-params input[aria-label="userName"]'), { target: { value: 'x' } })
    // 条件翻开后，槽位出现在内联 SQL 中
    expect(document.querySelectorAll('.inline-sql .param-slot')).toHaveLength(1)
    expect(output()).toContain("WHERE name = 'x'")
    // 在槽里清空，条件回落，槽与片段一起消失
    await fireEvent.input(document.querySelector('.inline-sql input[aria-label="userName"]'), { target: { value: '' } })
    expect(document.querySelectorAll('.inline-sql .param-slot')).toHaveLength(0)
    expect(output()).toBe('SELECT 1')
  })

  it('被挡住的分支也能在“全部参数”里先填，再把条件翻开', async () => {
    renderPage(MybatisPage)
    await fireEvent.input(screen.getByLabelText('原始 SQL'), { target: { value: 'SELECT 1<where><if test="amount > 100"> AND amount = #{amount}</if></where>' } })
    expect(document.querySelectorAll('.inline-sql .param-slot')).toHaveLength(0)
    const field = document.querySelector('.dyn-all-params input[aria-label="amount"]')
    await fireEvent.input(field, { target: { value: '500' } })
    // 文本 '500' 与数字 100 比较仍成立，条件翻开，槽出现
    expect(document.querySelectorAll('.inline-sql .param-slot')).toHaveLength(1)
    expect(output()).toContain("WHERE amount = '500'")
    expect(document.querySelector('.dyn-all-params .dyn-type')).not.toBeNull()
  })
})

describe('循环行编辑器', () => {
  it('每个循环默认一行，加行后按行展开，字段值各自独立', async () => {
    renderPage(MybatisPage)
    const sample = MYBATIS_SAMPLES.find(item => item.id === 'foreach')
    await fireEvent.input(screen.getByLabelText('原始 SQL'), { target: { value: sample.sql } })
    expect(document.querySelectorAll('.foreach-block')).toHaveLength(2)
    expect(document.querySelectorAll('.foreach-row')).toHaveLength(2)
    const first = document.querySelector('.foreach-row input[aria-label$="-0-name"]')
    await fireEvent.input(first, { target: { value: '研发部' } })
    expect(output()).toContain("'研发部'")
    expect(output().match(/\(\s*'/g)).toHaveLength(2)
    // 第一个循环加一行，INSERT 展开成两条
    const addButton = document.querySelectorAll('.foreach-block')[0].querySelector('.arco-btn')
    await fireEvent.click(addButton)
    expect(document.querySelectorAll('.foreach-block')[0].querySelectorAll('.foreach-row')).toHaveLength(2)
    expect(output().match(/\(\s*'/g)).toHaveLength(3)
    const second = document.querySelector('.foreach-block input[aria-label$="-1-name"]')
    await fireEvent.input(second, { target: { value: '测试部' } })
    expect(output()).toContain("'测试部'")
    // 重置回下拉里当前选中的示例（首个静态示例），循环块随之消失
    await fireEvent.click(screen.getByRole('button', { name: '重置示例' }))
    expect(document.querySelectorAll('.foreach-block')).toHaveLength(0)
  })
})

it('循环展开的每个占位在内联 SQL 里也是独立槽，改槽即改对应行', async () => {
  renderPage(MybatisPage)
  const sample = MYBATIS_SAMPLES.find(item => item.id === 'foreach')
  await fireEvent.input(screen.getByLabelText('原始 SQL'), { target: { value: sample.sql } })
  const slots = [...document.querySelectorAll('.inline-sql .param-slot')]
  // 第一段循环两个字段 + IN 循环一个字段
  expect(slots).toHaveLength(3)
  const slot = document.querySelector('.inline-sql input[aria-label="it.name"]')
  await fireEvent.input(slot, { target: { value: '研发部' } })
  // 行编辑器里的同一字段同步
  expect(document.querySelector('.foreach-editor input[aria-label="n1-0-name"]').value).toBe('研发部')
  expect(output()).toContain("'研发部'")
})

it('片段复用示例：sql 定义不输出，include 展开后参数仍可填', async () => {
  renderPage(MybatisPage)
  const sample = MYBATIS_SAMPLES.find(item => item.id === 'fragment')
  await fireEvent.input(screen.getByLabelText('原始 SQL'), { target: { value: sample.sql } })
  expect(output()).toContain('u.id, u.user_name, u.enabled')
  expect(output()).toContain('ORDER BY u.id DESC LIMIT')
  expect(output()).not.toContain('<sql')
  expect(document.querySelectorAll('.inline-sql .param-slot')).toHaveLength(2)
  await fireEvent.input(document.querySelector('.dyn-all-params input[aria-label="userName"]'), { target: { value: '张' } })
  expect(output()).toContain("WHERE u.user_name = '张'")
})
