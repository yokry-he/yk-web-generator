// 使用独立浏览器会话，只读业务数据；偏好和测试草稿随会话清除。
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'
import zh from '../../frontend/src/i18n/locales/zh-CN.json' with { type: 'json' }

const origin = new URL(process.env.YK_APPEARANCE_ORIGIN || 'http://localhost:5180')
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname), '验收只允许本机工作台')
const output = process.env.YK_APPEARANCE_ARTIFACT_DIR
if (output) await mkdir(output, {recursive:true})
async function credentials() {
  if (process.env.PLATFORM_ADMIN_EMAIL && process.env.PLATFORM_ADMIN_PASSWORD) {
    return [process.env.PLATFORM_ADMIN_EMAIL, process.env.PLATFORM_ADMIN_PASSWORD]
  }
  // 开发启动脚本允许未加引号的密码包含 #，不使用 dotenv 的行内注释语义。
  const raw = await readFile(new URL('../../deployments/private.env', import.meta.url), 'utf8')
  return ['PLATFORM_ADMIN_EMAIL', 'PLATFORM_ADMIN_PASSWORD'].map(key =>
    raw.split(/\r?\n/).filter(line => line.startsWith(key + '=')).at(-1)?.slice(key.length + 1).replaceAll('"',''))
}
const browser = await chromium.launch()
try {
  const page = await browser.newPage({viewport:{width:1440,height:900}, reducedMotion:'reduce'})
  const issues = []
  page.on('pageerror', error => issues.push(error.message))
  page.setDefaultTimeout(10000)
  await page.goto(new URL('/projects?type=source', origin).href)
  const launch = page.getByRole('button', {name:zh['appearance.title'], exact:true})
  await launch.or(page.locator('#login-contact')).first().waitFor()
  if (!await launch.isVisible()) {
    assert.equal(new URL(page.url()).origin, origin.origin)
    const [contact,password] = await credentials()
    assert.ok(contact && password, '请提供本地验收账号配置')
    await page.locator('#login-contact').fill(contact)
    await page.locator('#login-password').fill(password)
    await page.getByTestId('login-submit').click()
  }
  await launch.waitFor()
  await page.goto(new URL('/generator', origin).href)
  const draft = page.locator('#generator input[name=name]')
  await draft.fill('appearance-check-draft')
  const shell = page.locator('.studio-shell')
  const language = page.locator('.language-launcher')
  await language.press('Enter')
  await language.press('Tab')
  await page.keyboard.press('Enter')
  await page.getByRole('dialog').waitFor()
  assert.equal(await language.getAttribute('aria-expanded'),'false')
  await page.keyboard.press('Escape')
  async function checkWidth() {
    assert.ok(await page.evaluate(() => {
      const main = document.querySelector('.workspace-content')
      return document.documentElement.scrollWidth <= innerWidth + 1 && main.scrollWidth <= main.clientWidth + 1
    }), '工作台或滚动区出现横向溢出：' + new URL(page.url()).pathname)
  }
  async function choose(field, value) {
    const radio = page.getByRole('radio',{name:zh['appearance.' + field + '.' + value],exact:true})
    await radio.locator('xpath=ancestor::label[1]').click()
    assert.equal(await shell.getAttribute('data-' + field), value)
  }
  await launch.click()
  const styles = ['paper','mint','precision']
  const layouts = ['sidebar','top','rail']
  const accents = new Set()
  for (const style of styles) {
    await choose('style', style)
    accents.add(await shell.evaluate(el => getComputedStyle(el).getPropertyValue('--accent').trim()))
    for (const layout of layouts) {
      await choose('layout',layout)
      for (const density of ['comfortable','compact']) {
        await choose('density',density)
        assert.equal(await draft.inputValue(), 'appearance-check-draft')
        await checkWidth()
      }
    }
  }
  assert.equal(accents.size,3)
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => document.querySelector('.studio-shell').dataset.style === 'paper')
  assert.equal(await shell.getAttribute('data-layout'),'sidebar')
  await page.waitForFunction(() => document.activeElement?.classList.contains('appearance-launcher'))
  await launch.click()
  await choose('style','mint')
  await choose('layout','top')
  await page.getByRole('button',{name:zh['appearance.apply'],exact:true}).click()
  await page.reload()
  await page.locator('.section-nav').waitFor()
  assert.equal(await shell.getAttribute('data-style'),'mint')
  const nav = page.locator('.section-nav')
  const group = nav.getByRole('button',{name:zh['studio.workspace'],exact:true})
  const resources = nav.getByRole('button',{name:zh['studio.resources'],exact:true})
  const links = nav.locator('.section-page-link')
  assert.equal(await links.count(),0)
  await resources.click()
  assert.equal(new URL(page.url()).pathname,'/generator')
  await group.click()
  assert.equal(await resources.getAttribute('aria-expanded'),'false')
  assert.equal(await nav.locator('[aria-current="page"]').getAttribute('href'),'/generator')
  await group.press('Tab')
  await page.waitForFunction(() => document.activeElement?.classList.contains('section-page-link'))
  await page.keyboard.press('Escape')
  assert.ok(await group.evaluate(el => el === document.activeElement))
  assert.equal(await links.count(),0)
  await group.press('Enter')
  const menuBox = await nav.locator('.section-page-list').boundingBox()
  const anchorBox = await group.boundingBox()
  assert.ok(menuBox && anchorBox && Math.abs(menuBox.x - anchorBox.x) < 12 && menuBox.y >= anchorBox.y + anchorBox.height - 2,
    JSON.stringify({menuBox,anchorBox}))
  await page.locator('.top-brand').click()
  assert.equal(await group.getAttribute('aria-expanded'),'false')
  await group.press('ArrowUp')
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('href')),'/generator')
  await page.keyboard.press('ArrowDown')
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('href')),'/projects')
  if (output) await page.screenshot({path:resolve(output,'workspace-top-dropdown.png'),animations:'disabled'})
  await page.keyboard.press('Enter')
  await page.waitForURL('**/projects')
  assert.equal(new URL(page.url()).pathname,'/projects')
  await checkWidth()
  if (output) await page.screenshot({path:resolve(output,'workspace-desktop.png')})
  await launch.click()
  if (output) await page.screenshot({path:resolve(output,'workspace-appearance.png'),animations:'disabled'})
  await page.getByRole('button',{name:zh['appearance.reset'],exact:true}).click()
  await page.getByRole('button',{name:zh['appearance.cancel'],exact:true}).click()
  assert.equal(await shell.getAttribute('data-style'),'mint')

  await page.goto(new URL('/projects?type=source',origin).href)
  const filter = page.getByRole('searchbox')
  await filter.fill('workbench-check')
  await launch.click()
  await choose('layout','rail')
  await choose('density','compact')
  await page.mouse.click(15,20)
  await page.waitForFunction(() => document.querySelector('.studio-shell').dataset.layout === 'top')
  assert.equal(await filter.inputValue(),'workbench-check')
  await launch.click()
  await choose('layout','rail')
  await page.getByRole('button',{name:zh['appearance.apply'],exact:true}).click()
  assert.equal(await filter.inputValue(),'workbench-check')
  await filter.press('Escape')
  assert.equal(await filter.inputValue(),'')
  await page.setViewportSize({width:1024,height:480})
  const lastMenu = page.locator('#app-sidebar .nav-item').last()
  await lastMenu.hover()
  const tip = page.getByRole('tooltip',{name:await lastMenu.getAttribute('aria-label'),exact:true})
  await tip.waitFor()
  await page.waitForFunction(() => {
    const tip = document.querySelector('[role="tooltip"]')?.getBoundingClientRect()
    const trigger = document.querySelector('#app-sidebar .nav-item:last-child:hover')?.getBoundingClientRect()
    return tip && trigger && tip.left >= trigger.right && tip.right <= innerWidth
  })
  await page.mouse.move(600,250)
  await tip.waitFor({state:'hidden'})
  await lastMenu.focus()
  await lastMenu.press('Shift+Tab')
  await page.keyboard.press('Tab')
  await page.waitForFunction(() => document.activeElement === [...document.querySelectorAll('#app-sidebar .nav-item')].at(-1))
  await tip.waitFor()
  await page.keyboard.press('Escape')
  await tip.waitFor({state:'hidden'})

  await page.setViewportSize({width:390,height:844})
  await page.locator('.topbar-nav-button').click()
  const navClose = page.locator('#app-sidebar .mobile-nav-button')
  await page.waitForFunction(() => document.activeElement === document.querySelector('#app-sidebar .mobile-nav-button'))
  await navClose.press('Shift+Tab')
  await page.waitForFunction(() => document.activeElement === [...document.querySelectorAll('#app-sidebar .nav-item')].at(-1))
  await page.keyboard.press('Tab')
  assert.ok(await navClose.evaluate(el => el === document.activeElement))
  await page.locator('#app-sidebar .nav-item[href="/templates"]').click()
  await page.waitForURL('**/templates')
  await checkWidth()
  await launch.click()
  const dialog = page.getByRole('dialog')
  await dialog.waitFor()
  const rect = await dialog.boundingBox()
  assert.ok(rect && Math.abs(rect.width - 390) <= 1)
  await choose('layout','sidebar')
  if (output) await page.screenshot({path:resolve(output,'workspace-mobile.png'),animations:'disabled'})
  await page.keyboard.press('Escape')
  assert.equal(await shell.getAttribute('data-layout'),'rail')
  await launch.click()
  await choose('style','precision')
  await page.goBack()
  await page.waitForURL('**/projects?type=source')
  await dialog.waitFor({state:'hidden'})
  assert.equal(await shell.getAttribute('data-style'),'mint')
  for (const path of ['/projects','/themes','/presets','/runs','/deployment','/settings']) {
    await page.goto(new URL(path,origin).href)
    await shell.waitFor()
    await checkWidth()
  }
  await page.goto(new URL('/themes/preview',origin).href)
  await page.locator('.standalone-page').waitFor()
  assert.equal(await shell.count(),0)
  assert.equal(await page.locator('.standalone-page').evaluate(el =>
    getComputedStyle(el).getPropertyValue('--wb-brand-ink').trim()),'')
  assert.deepEqual(issues,[])
  console.log('通过：18 种组合、草稿与搜索保留、取消与焦点归还、应用后刷新、顶栏路由、窄栏提示、移动导航焦点循环、页面宽度及独立预览隔离。')
} finally {
  await browser.close()
}
