// 免登录模式使用新的浏览器上下文；账号模式仅对专用沙箱创建五个项目。
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { parseEnv } from 'node:util'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const live = process.argv.includes('--sandbox')
const url = live ? 'http://localhost:5183/studio/' : 'http://localhost:5182/p1/'
const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
context.setDefaultTimeout(12000)
const errors = []
let signedIn = false
const retries = new Set()
const rejected = []
context.on('page', (p) => p.on('pageerror', (e) => errors.push(e.message)))
context.on('response', (r) => {
  const path = new URL(r.url()).pathname
  if (!path.startsWith('/api/')) return
  if (!live) return errors.push('演示请求了业务接口')
  if (!signedIn && path === '/api/auth/session' && r.status() === 401) return
  if (path.startsWith('/api/studio/projects/') && r.request().method() === 'PUT') {
    // 独立预览恢复会话会轮换 CSRF，只接受明确的令牌失效且同一笔写入随后成功。
    if (r.status() === 403 && !retries.has(path)) {
      retries.add(path)
      rejected.push(
        r
          .json()
          .then((body) => body.code)
          .catch(() => null),
      )
      return
    }
    if (r.ok()) retries.delete(path)
  }
  if (r.status() >= 400) errors.push(r.status() + ' ' + path)
})
const page = await context.newPage()
const action = (name) => page.getByRole('button', { name, exact: true })
// 只修改本轮新建的案例。恢复也必须创建新修订，刷新后重新核对画布。
async function verifyRestore() {
  const forms = page.locator('.design-sheet .yk-canvas-form')
  const count = await forms.count()
  await page.locator('.design-viewport').click({ position: { x: 7, y: 9 } })
  await page.locator('.layer-tab-label').last().click()
  await action('添加表单').click()
  await forms.nth(count).waitFor()
  await page.locator('.design-status').filter({ hasText: '已保存' }).waitFor()
  await action('返回项目').click()
  await action('版本历史').click()
  await page.getByLabel('恢复差异').waitFor()
  await check(page, 320)
  if (process.argv.includes('--screenshots')) await page.screenshot({ path: '.run/studio-history-320.png' })
  await check(page, 1440)
  const restored = live
    ? page.waitForResponse(
        (r) => r.request().method() === 'PUT' && r.url().includes('/api/studio/projects/') && r.ok(),
      )
    : undefined
  await action('恢复为新版本').click()
  await action('确认恢复').click()
  if (restored) {
    const res = await restored
    assert.equal((await res.json()).revision, res.request().postDataJSON().revision + 1)
  }
  await action('恢复为新版本').waitFor({ state: 'hidden' })
  await action('进入设计器').click()
  await page.locator('.design-sheet').waitFor()
  await page.reload()
  await page.locator('.design-sheet').waitFor()
  assert.equal(await forms.count(), count)
  console.log('版本历史：差异、窄屏、恢复为新修订与刷新通过')
}
const check = async (p, width) => {
  await p.setViewportSize({ width, height: width < 768 ? 770 : 800 })
  await p.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  )
  await p.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth)
}
try {
  await page.goto(url + '#/resources')
  if (live) {
    const env = parseEnv(await readFile('.run/studio-sandbox.env', 'utf8'))
    assert.equal(env.STUDIO_SANDBOX_READY, '1')
    await page.locator('#login-contact').fill(env.PLATFORM_ADMIN_EMAIL)
    await page.locator('#login-password').fill(env.PLATFORM_ADMIN_PASSWORD)
    await page.getByTestId('login-submit').click()
    await page.waitForURL(/\/studio\//)
    signedIn = true
  }
  const cases = ['品牌官网', '动效作品集', '数据看板', '商品展示', '移动预约']
  for (const [i, label] of cases.entries()) {
    await page.goto(url + '#/resources')
    const create = page.getByRole('button', { name: '创建' + label + '案例', exact: true })
    await create.waitFor()
    if (!i) {
      await check(page, 320)
      await check(page, 1440)
    }
    await create.click()
    for (const reload of [false, true]) {
      if (reload) await page.reload()
      await page.locator('.design-sheet').waitFor()
      await page.locator('.design-status').filter({ hasText: '已保存' }).waitFor()
      await page.waitForFunction(
        () =>
          document.documentElement.scrollHeight <= innerHeight + 1 &&
          document.documentElement.scrollWidth <= innerWidth,
      )
    }
    if (!i) await verifyRestore()
    await page.getByRole('button', { name: '预览', exact: true }).click()
    const opened = context.waitForEvent('page')
    await page.getByRole('link', { name: '独立预览' }).click()
    const tab = await opened
    const surface = tab.locator('.project-preview .yk-canvas-surface').first()
    await surface.waitFor()
    // 商品、咖啡使用异步解码的内置图集，渲染首帧不代表素材已挂载。
    await tab.locator('.yk-canvas-missing').first().waitFor({ state: 'detached' })
    for (const width of [320, 390, 768, 1440, 1920]) {
      await check(tab, width)
      const bounds = await surface.boundingBox()
      assert(bounds.width >= width - 40 && bounds.height > 80, label + ' 在 ' + width + ' 下尺寸异常')
      assert((await surface.innerText()).trim().length > 20, label + ' 首屏内容缺失')
      assert.equal(await tab.locator('.yk-canvas-missing').count(), 0, label + ' 组件引用失败')
      if (process.argv.includes('--screenshots') && [390, 1440].includes(width)) {
        await tab.evaluate(() =>
          Promise.all(
            [...document.images]
              .filter((img) => img.getBoundingClientRect().top < innerHeight)
              .map((img) => img.decode()),
          ),
        )
        await tab.screenshot({ path: '.run/studio-showcase-' + i + '-' + width + '.png' })
      }
    }
    if (label === '商品展示') {
      await tab.getByRole('button', { name: '加入选购清单' }).click()
      await tab.getByRole('button', { name: '移除商品' }).click()
      await tab.getByRole('button', { name: '移除商品' }).waitFor({ state: 'hidden' })
    }
    console.log(label + '：成功重开并在五种宽度下独立预览')
    await tab.close()
  }
  for (const code of await Promise.all(rejected)) assert.equal(code, 'csrf_rejected')
  assert.equal(retries.size, 0, '存在未恢复的写入')
  assert.deepEqual(errors, [])
} catch (error) {
  if (errors.length) console.error(errors)
  throw error
} finally {
  await browser.close()
}
