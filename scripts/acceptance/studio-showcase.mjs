// 免登录模式使用新的浏览器上下文；账号模式仅对专用沙箱创建案例项目。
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
  const cases = ['品牌官网', '动效作品集', '数据看板', '商品展示', '移动预约', '后台管理', '内容博客']
  const search = page.getByRole('textbox', { name: '搜索设计案例' })
  await search.fill('无匹配案例')
  await action('清空搜索').click()
  await search.fill('博客 静态')
  assert.equal(await page.locator('.showcase-card').count(), 1)
  assert.equal(await page.locator('a.project-card').count(), 6)
  const preview = action('预览内容博客案例')
  await preview.press('Enter')
  await action('手机预览').click()
  await action('阅读全文：庭院里的钟').click()
  const frame = page.getByRole('region', { name: '案例预览 · 庭院里的钟' })
  await frame.waitFor()
  await check(page, 320)
  assert(await frame.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await page.keyboard.press('Escape')
  await frame.waitFor({ state: 'hidden' })
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '预览内容博客案例')
  await search.fill('')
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
    // 侧栏布局的画布不包含导航，整页宽度由外框决定。
    const surface = tab.locator('.project-preview .site-frame, .project-preview .yk-canvas-surface').first()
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
    if (label === '后台管理' || label === '内容博客') {
      const button = (name) => tab.getByRole('button', { name, exact: true })
      const field = (name) => tab.getByRole('textbox', { name })
      for (const width of [320, 1280]) {
        await check(tab, width)
        if (label === '后台管理') {
          await button('下一页').click()
          await tab.getByText(/F02.*便携闪光灯/).waitFor()
          await field('筛选数据').fill('A01')
          assert.equal(await tab.locator('tbody tr').count(), 1)
          await button('新建借用申请').click()
          await field('申请人').fill('演示人员')
          await field('联系邮箱').fill('demo@example.com')
          await field('设备编号').fill('A01')
          await field('借还日期与用途').fill('六月十日，棚拍一天')
          await button('提交借用申请').click()
          await button('我的记录').click()
          await button('模拟通过').click()
          await tab.getByText('已通过', { exact: true }).waitFor()
          await check(tab, width)
          await button('返回设备台账').click()
          await button('查看领还指南').click()
          await tab.getByRole('tab', { name: '归还' }).click()
          await tab.getByText(/请在到期日/).waitFor()
          await check(tab, width)
          await button('填写借用申请').click()
          await button('返回设备台账').click()
        } else {
          await button('阅读全文：庭院里的钟').click()
          await button('观察练习').click()
          await tab.getByText(/把纸放在同一个位置/).waitFor()
          await check(tab, width)
          await button('继续阅读：窗边一米').click()
          await tab.getByText(/第三次只挪了一米/).waitFor()
          await check(tab, width)
          await button('本期目录').click()
        }
      }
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
