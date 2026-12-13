import { test, expect } from '@playwright/test'

test.setTimeout(120_000)

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const state = {
      configured: false,
      keySource: 'none',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      updatedAt: 0,
      maxTools: 20,
    }
    const status = () => ({ ok: true, ...state })
    window.pywebview = {
      api: {
        aiStatus: async () => status(),
        aiConfigStatus: async () => status(),
        aiConfigSave: async (payload) => {
          state.baseUrl = payload.baseUrl
          state.model = payload.model
          state.configured = true
          state.keySource = 'local'
          state.updatedAt = 1
          return status()
        },
        aiConfigClear: async () => {
          state.configured = false
          state.keySource = 'none'
          return status()
        },
        aiChat: async ({ messages }) => ({ ok: true, content: `代理回复：${messages.at(-1).content}` }),
        contractLimits: async () => ({
          ok: true,
          limits: { max_description: 400, max_prompt_chars: 2000, max_tools: state.maxTools, max_required: 6 },
          ranges: { max_tools: [1, 64] },
        }),
        contractLimitSet: async (name, value) => {
          if (name !== 'max_tools') return { ok: false, error: `${name} 不允许调整` }
          if (!Number.isInteger(value) || value < 1 || value > 64) {
            return { ok: false, error: 'max_tools 要在 1..64 之间' }
          }
          state.maxTools = value
          return { ok: true, name, value, limits: { max_tools: value } }
        },
        capabilityMeta: async () => ({
          channels: {
            mcp: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l'],
            desktop: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'],
          },
        }),
      },
    }
  })
})

test('设置页可从菜单进入并保存 API key', async ({ page }) => {
  await page.goto('/')
  await page.locator('.arco-menu').getByText('[1]工具资源').click()
  await page.locator('.arco-menu').getByText('[1-6]应用设置').click()
  await expect(page).toHaveURL(/#\/Settings$/)

  await page.getByText('AI 助手', { exact: true }).waitFor()
  await expect(page.getByText('未配置', { exact: true })).toBeVisible()

  const inputs = page.locator('.settings-form input')
  await inputs.nth(0).fill('sk-e2e-secret-1234')
  await inputs.nth(1).fill('https://api.deepseek.com/v1')
  await page.getByRole('button', { name: '保存', exact: true }).click()

  await expect(page.getByText('已启用。API key 保存在本机 SQLite', { exact: false })).toBeVisible()
  await expect(inputs.nth(0)).toHaveValue('')
  await expect(page.getByText('已保存', { exact: true }).first()).toBeVisible()
})

test('助手未配置时可以直接跳到设置页', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: '打开助手' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('尚未配置 DeepSeek API key', { exact: false })).toBeVisible()

  await dialog.getByRole('button', { name: '去设置' }).click()

  await expect(page).toHaveURL(/#\/Settings$/)
  await expect(dialog).toBeHidden()
})

test('清除后立即停用，并重新显示未配置', async ({ page }) => {
  await page.goto('/#/Settings')
  const inputs = page.locator('.settings-form input')
  await inputs.nth(0).fill('sk-e2e-clear-1234')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByText('已启用。API key 保存在本机 SQLite', { exact: false })).toBeVisible()

  await page.getByRole('button', { name: '清除本机保存的设置' }).click()
  await page.getByRole('button', { name: '清除', exact: true }).click()

  await expect(page.getByText('未配置', { exact: true })).toBeVisible()
  await expect(page.getByText('尚未配置 API key', { exact: false })).toBeVisible()
})

test('契约上限默认 20，能改也能恢复', async ({ page }) => {
  await page.goto('/')
  await page.locator('.arco-menu').getByText('[1]工具资源').click()
  await page.locator('.arco-menu').getByText('[1-6]应用设置').click()
  await expect(page).toHaveURL(/#\/Settings$/)

  await expect(page.getByText('MCP 通道现在用了 12 个，上限 20')).toBeVisible()
  const box = page.getByTestId('st-max-tools').locator('input')
  await expect(box).toHaveValue('20')

  await box.fill('30')
  await page.getByTestId('st-limit-save').click()
  await expect(page.getByText('上限已改为 30')).toBeVisible()
  await expect(box).toHaveValue('30')

  await page.getByTestId('st-limit-reset').click()
  await expect(page.getByText('上限已改为 20')).toBeVisible()
  await expect(box).toHaveValue('20')
})
