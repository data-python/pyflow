import { test, expect } from '@playwright/test'

test.use({ viewport: { width: 1680, height: 1050 } })

const open = async (page) => {
  await page.goto('/#/JsonTypeGeneratePage')
  await expect(page.getByTestId('jtg-output')).toBeVisible()
}

// Arco 的输入组件把 data-testid 落在包装层，真正可写的是里面的 textarea / input
const fill = async (page, text) => {
  await page.getByTestId('jtg-input').locator('textarea').fill(text)
}

test('生成 TypeScript 后切 Schema，两个目标都能复制', async ({ page, context }) => {
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await open(page)

  await fill(page, '{"id":1,"name":"张三","tags":["a"],"profile":{"city":"北京"}}')
  await page.getByTestId('jtg-run').click()
  const output = page.getByTestId('jtg-output')
  await expect(output).toContainText('export interface Root {')
  await expect(output).toContainText('profile: Profile')
  await expect(output).toContainText('name: string')

  await page.getByTestId('jtg-copy').click()
  await expect(page.getByTestId('jtg-copied')).toHaveText('已复制')
  const copied = await page.evaluate(() => navigator.clipboard.readText())
  expect(copied).toBe(await output.textContent())

  // radio 本体是隐藏的 input，点可见的文字标签
  await page.getByTestId('jtg-target').getByText('JSON Schema', { exact: true }).click()
  await page.getByTestId('jtg-run').click()
  await expect(output).toContainText('"$schema": "http://json-schema.org/draft-07/schema#"')
  await expect(output).toContainText('"required"')

  await page.getByTestId('jtg-clear').click()
  await expect(output).toHaveText('点「生成」后结果放这里')
  await expect(page.getByTestId('jtg-copy')).toBeDisabled()
  expect(errors).toEqual([])
})

test('坏输入给出错误、不出脏结果，改对后能恢复', async ({ page }) => {
  await open(page)
  const output = page.getByTestId('jtg-output')
  const alert = page.getByTestId('jtg-error')

  await page.getByTestId('jtg-run').click()
  await expect(alert).toContainText('先粘贴一份 JSON 样本')
  await expect(output).toHaveText('点「生成」后结果放这里')

  await fill(page, '{"id": 1,')
  await page.getByTestId('jtg-run').click()
  await expect(alert).toContainText('不是合法 JSON')
  await expect(output).toHaveText('点「生成」后结果放这里')

  await fill(page, '{"id": 9007199254740993}')
  await page.getByTestId('jtg-run').click()
  await expect(alert).toContainText('超出安全整数')

  await fill(page, '{"id": 2}')
  await page.getByTestId('jtg-run').click()
  await expect(alert).toHaveCount(0)
  await expect(output).toContainText('id: number')
})

test('根名可改，空数组与 null 不伪造结构', async ({ page }) => {
  await open(page)
  await page.getByTestId('jtg-name').locator('input').fill('UserDto')
  await fill(page, '{"list":[],"deleted_at":null}')
  await page.getByTestId('jtg-run').click()
  const output = page.getByTestId('jtg-output')
  await expect(output).toContainText('export interface UserDto {')
  await expect(output).toContainText('list: unknown[]')
  await expect(output).toContainText('deleted_at: null')
})
