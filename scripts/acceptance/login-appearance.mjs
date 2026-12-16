import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const origin = process.env.AUTH_PUBLIC_ORIGIN
const messages = JSON.parse(await readFile(new URL('../../frontend/src/i18n/locales/zh-CN.json', import.meta.url), 'utf8'))
const label = key => messages['loginAppearance.' + key]
const catalog = JSON.parse(await readFile(new URL('../../backend/internal/authn/login-themes.json', import.meta.url), 'utf8'))
const ids = catalog.themes.map(theme => theme.id)
const target = ids.findLast(id => id !== catalog.defaultId)
const disabled = ids.find(id => id !== target && id !== catalog.defaultId)
const browser = await chromium.launch()
try {
  const admin = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const guest = await browser.newPage({ viewport: { width: 390, height: 844 } })
  const guestChoices = guest.locator('input[name="login-visual"]')
  const publicIds = () => guestChoices.evaluateAll(items => items.map(input => input.value))
  const checkWidth = async page => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))

  await admin.goto(origin + '/settings')
  await admin.locator('#login-contact').fill(process.env.PLATFORM_ADMIN_EMAIL)
  await admin.locator('#login-password').fill(process.env.PLATFORM_ADMIN_PASSWORD)
  await admin.getByTestId('login-submit').click()
  await admin.getByRole('button', { name: label('title'), exact: true }).click()
  const panel = admin.locator('.login-appearance')
  const select = id => panel.locator('.login-appearance__choice:has(input[value="' + id + '"])').click()
  await panel.getByTestId('appearance-apply').waitFor()
  assert.equal(await panel.locator('[name="appearance-theme"]').count(), ids.length)
  await panel.getByText(label('phone'), { exact: true }).click()
  await panel.getByText(label('error'), { exact: true }).click()
  await panel.getByText(label('desktop'), { exact: true }).click()
  await select(target)
  // 覆盖刚新增主题在停用与重新启用后的预览、排序及发布。
  await panel.getByRole('switch').click()
  await panel.getByRole('switch').click()
  await panel.locator('.login-preview__page img').evaluate(async img => { await img.decode() })
  await panel.getByRole('button', { name: label('setDefault') }).click()
  await panel.getByRole('button', { name: label('earlier') }).click()
  await select(disabled)
  await panel.getByRole('switch').click()
  await checkWidth(admin)
  await admin.setViewportSize({ width: 390, height: 844 })
  await checkWidth(admin)

  // 同一时间另一个匿名会话仍只能读到线上快照。
  await guest.goto(origin + '/login')
  await guestChoices.first().waitFor({ state: 'attached' })
  assert.deepEqual(await publicIds(), ids)
  assert.equal(await guest.locator('input[name="login-visual"]:checked').inputValue(), catalog.defaultId)

  const published = admin.waitForResponse(r => r.url().endsWith('/api/settings/login-appearance') && r.request().method() === 'PUT')
  await panel.getByTestId('appearance-apply').click()
  const response = await published
  assert.equal(response.status(), 200)
  const expected = ids.filter(id => id !== target)
  expected.splice(expected.length - 1, 0, target)
  expected.splice(expected.indexOf(disabled), 1)
  assert.deepEqual(await response.json(), { enabledIds: expected, defaultId: target, revision: 1 })
  await guest.reload()
  await guestChoices.first().waitFor({ state: 'attached' })
  assert.deepEqual(await publicIds(), expected)
  assert.equal(await guest.locator('input[name="login-visual"]:checked').inputValue(), target)
  await guest.locator('#login-contact').fill('guest@example.test')
  await guest.locator('.auth-brand-visual__choice:has(input[value="' + catalog.defaultId + '"])').click()
  await guest.waitForFunction(id => document.querySelector('[data-testid="login-brand-image"]')?.dataset.visual === id, catalog.defaultId)
  assert.equal(await guest.locator('#login-contact').inputValue(), 'guest@example.test')
  await checkWidth(guest)

  await admin.reload()
  await panel.locator('[name="appearance-theme"][value="' + target + '"]:checked').waitFor({ state: 'attached' })
  assert.equal(await panel.getByTestId('appearance-apply').isDisabled(), true)
  console.log('登录外观验收通过：草稿隔离、默认主题、启停、排序、双会话发布与窄屏切换。')
} finally {
  await browser.close()
}
