// 由 run.sh 准备临时 MySQL 和一次性账号，不使用日常开发库或模拟会话。
import assert from 'node:assert/strict'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const origin = process.env.AUTH_PUBLIC_ORIGIN
assert.equal(origin, 'http://localhost:15173')
assert.equal(process.env.MYSQL_DATABASE, 'yk_acceptance')
assert.equal(process.env.PLATFORM_ADMIN_EMAIL, 'acceptance@example.test')
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 632, height: 930 } })
  await page.goto(origin + '/studio-v2')
  await page.locator('#login-contact').waitFor()
  assert.equal(new URL(page.url()).searchParams.get('redirect'), '/studio-v2')

  // 代理不能改写任意请求的 Origin 来掩盖 API 来源配置错误。
  const denied = await page.request.post(origin + '/api/login', {
    headers: { Origin: 'http://localhost:15174' }, data: {},
  })
  assert.equal(denied.status(), 403)
  assert.equal((await denied.json()).code, 'cors_rejected')

  await page.locator('#login-contact').fill(process.env.PLATFORM_ADMIN_EMAIL)
  await page.locator('#login-password').fill(process.env.PLATFORM_ADMIN_PASSWORD)
  const login = page.waitForResponse(r => r.url() === origin + '/api/login' && r.request().method() === 'POST')
  await page.getByTestId('login-submit').click()
  assert.equal((await login).status(), 200)
  await page.waitForURL(origin + '/studio-v2')
  await page.locator('.v2-studio .folio').waitFor()
  await page.reload()
  await page.locator('.v2-studio .folio').waitFor()
  assert.equal(page.url(), origin + '/studio-v2')
  console.log('Studio 登录通过：来源拒绝、密码登录、编辑器回跳和刷新恢复。')
} finally {
  await browser.close()
}
