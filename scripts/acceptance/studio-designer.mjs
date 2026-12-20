// 默认只访问演示页。--sandbox 只使用专用开发库，在个人空间创建一个验收项目。
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { parseEnv } from 'node:util'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const live = process.argv.includes('--sandbox')
const url = live ? 'http://localhost:5183/studio/' : 'http://localhost:5182/p1/'
const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
const page = await context.newPage()
const errors = []
context.on('page', (p) => p.on('pageerror', (e) => errors.push(e.message)))
page.on('pageerror', (e) => errors.push(e.message))
page.on('request', (r) => {
  if (!live && new URL(r.url()).pathname.startsWith('/api/')) errors.push('演示页面请求业务接口')
})
const btn = (name, p = page) => p.getByRole('button', { name, exact: true })
const heading = (p = page) => p.locator('.inspector-panel [aria-label="标题"]')
const saved = () => page.getByRole('status').filter({ hasText: '已保存' }).first().waitFor()
const design = page.locator('.design-sheet')
const title = '午后的一杯咖啡'
const entry = btn('进入设计器')
async function open() {
  await page.goto(url)
  if (live) {
    const env = parseEnv(await readFile('.run/studio-sandbox.env', 'utf8'))
    assert.equal(env.STUDIO_SANDBOX_READY, '1')
    await page.locator('#login-contact').fill(env.PLATFORM_ADMIN_EMAIL)
    await page.locator('#login-password').fill(env.PLATFORM_ADMIN_PASSWORD)
    await page.getByTestId('login-submit').click()
    await btn('新建项目').first().click()
    await page.getByText('选择模板', { exact: true }).first().click()
    await page.locator('.template-choice').first().click()
    await page.locator('[aria-label="项目名称"]').fill('设计器验收 · ' + Date.now().toString().slice(-6))
    await page.locator('button[type="submit"]').click()
    await btn('新建项目').last().click()
  } else await page.getByText('Mori 咖啡预约', { exact: true }).first().click()
  await entry.click()
  await design.waitFor()
  await saved()
}
async function checkWidth(width) {
  await page.setViewportSize({ width, height: 840 })
  await btn(width < 700 ? '移动端' : '桌面端').click()
  await page.mouse.move(0, 0)
  await page.waitForTimeout(180)
  const state = await page.evaluate(() => {
    const box = (s) => document.querySelector(s).getBoundingClientRect()
    const workspace = box('.design-viewport'),
      sheet = box('.design-sheet')
    const overflow = [
      '.designer',
      '.design-toolbar',
      '.design-left',
      '.design-right',
      '.design-sheet',
      '.design-viewport',
    ].filter((s) => {
      const e = document.querySelector(s)
      return e && e.scrollWidth > e.clientWidth + 1
    })
    return { overflow, width: sheet.width, available: workspace.width }
  })
  assert.deepEqual(state.overflow, [], '溢出 ' + width + ': ' + state.overflow)
  if (width >= 700) assert.ok(state.width / state.available > 0.89, '画布过窄 ' + width)
}
async function exercise() {
  const original = await heading().inputValue()
  const photo = design.locator('.yk-canvas-photo').first()
  await photo.waitFor()
  assert.equal(await photo.evaluate((el) => getComputedStyle(el).overflow), 'clip')
  await btn('移动端').click()
  const size = page.locator('input[aria-label="字号"]')
  const checkFont = async (value) => {
    await page.waitForFunction(
      (expected) => {
        const selected = document.querySelector('.yk-canvas-selected')
        return selected && getComputedStyle(selected).fontSize === expected
      },
      value,
      { timeout: 3000 },
    )
  }
  await checkFont('28px')
  await size.fill('25')
  await size.press('Enter')
  await size.blur()
  await checkFont('25px')
  await btn('桌面端').click()
  await checkFont('44px')
  await btn('移动端').click()
  await checkFont('25px')
  await btn('画布缩放').click()
  await page.getByText('75%', { exact: true }).click()
  assert.ok(Math.abs((await design.boundingBox()).width - 292.5) < 1)
  await btn('画布缩放').click()
  await page.getByText('100%', { exact: true }).first().click()
  await btn('桌面端').click()
  await heading().fill(title)
  await btn('撤销').click()
  assert.equal(await heading().inputValue(), original)
  await btn('重做').click()
  assert.equal(await heading().inputValue(), title)
  const count = await design.locator('.yk-canvas-node').count()
  await btn('复制图层').click()
  assert.equal(await design.locator('.yk-canvas-node').count(), count + 1)
  await btn('上移').click()
  await btn('删除图层').click()
  assert.equal(await design.locator('.yk-canvas-node').count(), count)
  await page.locator('.layer-tab-label').filter({ hasText: '添加' }).click()
  await btn('添加正文').dragTo(design.locator('.yk-canvas-heading').first())
  await design.getByText('在这里写下你的故事。', { exact: true }).waitFor({ timeout: 4000 })
  await btn('撤销').click()
  const first = design.locator('.yk-canvas-heading').first()
  await first.dblclick()
  await page.keyboard.insertText('画布直改')
  await page.keyboard.press('Enter')
  assert.equal(await heading().inputValue(), '画布直改')
  await btn('撤销').click()
  await saved()
  await page.reload()
  await design.waitFor()
  assert.equal(await heading().inputValue(), title)
  await heading().fill('新一轮编辑')
  await btn('撤销').click()
  assert.equal(await heading().inputValue(), title)
  await first.dblclick()
  await page.keyboard.insertText('未失焦直接离开')
  await page.goBack()
  await entry.click()
  await design.waitFor()
  assert.equal(await heading().inputValue(), '未失焦直接离开')
  for (const width of [2560, 1920, 1440, 1100, 1024, 768, 390, 320]) await checkWidth(width)
  await btn('属性面板').click()
  await heading().waitFor()
  await page.keyboard.press('Escape')
  await heading().waitFor({ state: 'hidden' })
  await btn('预览').click()
  await btn('预约到店').click()
  const form = page.locator('.booking-form')
  await form.getByText('14:00').click()
  await form.getByLabel('预约姓名').fill('小林')
  await btn('确认预约').click()
  await form.getByText(/刚刚约满/).waitFor()
  await form.getByText('10:00').click()
  await btn('确认预约').click()
  await form.getByText(/预约成功/).waitFor()
  await btn('取消预约').click()
  await form.getByText(/已取消/).waitFor()
  await btn('返回首页').click()
  await btn('退出预览').click()
  await checkWidth(1440)
  await first.click()
}
async function conflict() {
  const second = await context.newPage()
  await second.goto(page.url())
  await heading(second).waitFor()
  await heading().fill('先保存的内容')
  await saved()
  const denied = second.waitForResponse((r) => r.request().method() === 'PUT' && r.status() === 409)
  await heading(second).fill('保留本地输入')
  await denied
  await btn('下载副本', second).waitFor()
  assert.equal(await heading(second).inputValue(), '保留本地输入')
  await page.reload()
  await design.waitFor()
  assert.equal(await heading().inputValue(), '先保存的内容')
}
async function localConflict() {
  const second = await context.newPage()
  await second.goto(page.url())
  await heading(second).waitFor()
  await heading().fill('本机窗口已保存')
  await saved()
  await btn('返回项目', second).click()
  await second.locator('.project-heading').waitFor()
  await page.reload()
  await design.waitFor()
  assert.equal(await heading().inputValue(), '本机窗口已保存')
}
async function checkCopies() {
  const name = await page.locator('.design-info strong').innerText()
  const pages = page.getByRole('link', { name: '全部项目', exact: true })
  const menu = btn(name + ' · 更多操作')
  await btn('返回项目').click()
  await btn('编辑蓝图').click()
  await page.locator('textarea').last().fill('每天最多接待十位访客')
  await btn('撤销本次修改').click()
  assert.notEqual(await page.locator('textarea').last().inputValue(), '每天最多接待十位访客')
  await btn('取消').click()
  await pages.click()
  const response = page.waitForResponse((r) => r.url().endsWith('/api/studio/projects'))
  await page.reload()
  const list = await (await response).json()
  assert.ok(list.projects.every((row) => !Object.hasOwn(row.document, 'design')))
  await menu.click()
  await page.getByText('创建副本', { exact: true }).click()
  await entry.click()
  await design.waitFor()
  assert.equal(await heading().inputValue(), '先保存的内容')
  await heading().fill('副本单独编辑')
  await saved()
  await btn('返回项目').click()
  await pages.click()
  await menu.click()
  await page.getByText('归档项目', { exact: true }).click()
  await btn('归档项目').click()
  await menu.waitFor({ state: 'hidden' })
  await page.getByRole('link', { name: '已归档', exact: true }).click()
  await page.reload()
  await menu.click()
  await page.getByText('恢复', { exact: true }).click()
  await menu.waitFor({ state: 'hidden' })
  await pages.click()
  await page.reload()
  await page.locator('.project-link').getByText(name, { exact: true }).click()
  await entry.click()
  await design.waitFor()
  assert.equal(await heading().inputValue(), '先保存的内容')
}
try {
  page.setDefaultTimeout(9000)
  await open()
  await exercise()
  if (live) {
    await conflict()
    await checkCopies()
  } else await localConflict()
  assert.deepEqual(errors, [])
  console.log(
    '设计器通过：' +
      (live ? '真实登录、创建、保存、冲突保护' : '无业务请求') +
      '、编辑、撤销、拖放、重开、320–2560px、手机抽屉、预约冲突/成功/取消。',
  )
} finally {
  await browser.close()
}
