// 仅使用独立上下文中的本机演示数据，不复用账号或请求业务接口。
import assert from 'node:assert/strict'
import { chromium } from '../../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
const origin = 'http://localhost:5182'
const context = await browser.newContext({ viewport: { width: 1440, height: 920 }, reducedMotion: 'reduce' })
context.setDefaultTimeout(7500)
const errors = []
await context.route('**/*', route => {
  const url = new URL(route.request().url())
  if (url.origin === origin && !url.pathname.startsWith('/api/')) return route.continue()
  errors.push('演示请求了外部资源或业务接口')
  return route.abort()
})
const page = await context.newPage()
page.on('pageerror', error => errors.push(error.message))
const button = name => page.getByRole('button', { name, exact: true })
const click = name => button(name).click()
const field = name => page.getByLabel(name, { exact: true })
const text = value => page.getByText(value, { exact: true })
const add = async name => {
  await page.locator('.layer-tab-label').last().click()
  await click(name)
}
const choose = async (label, value) => {
  await field(label).click()
  await text(value).filter({ visible: true }).last().click()
}
async function checkDrawer() {
  const body = page.locator('.flow-body')
  assert.ok(await body.evaluate(el => {
    const items = el.querySelectorAll('.flow-checks, .flow-reason, .flow-toolbar, .flow-condition')
    return document.documentElement.scrollWidth <= innerWidth && el.scrollWidth <= el.clientWidth + 1 &&
      [...items].every(item => item.scrollWidth <= item.clientWidth + 1)
  }), '抽屉发生横向溢出')
  const link = button('定位第 5 步：跳转后不执行')
  await link.focus()
  await page.keyboard.press('Enter')
  const step = page.getByRole('group', { name: '第 5 步', exact: true })
  assert.ok(await field('动作类型 5').evaluate(el => el.contains(document.activeElement)), '定位未移动键盘焦点')
  assert.ok(await step.evaluate(el => {
    const reason = document.getElementById(el.getAttribute('aria-describedby'))
    const pos = el.getBoundingClientRect()
    return reason?.textContent.includes('第 4 步跳转') && pos.top >= 0 && pos.bottom < innerHeight
  }), '定位后看不到跳过原因')
}

try {
  await page.goto(origin + '/p1/')
  await button('新建项目').first().click()
  await text('空白项目').first().click()
  await field('项目名称').fill('编排检查')
  await page.locator('button[type="submit"]').click()
  await button('新建项目').last().click()
  await click('进入设计器')
  await click('首屏封面')
  await add('插入三栏优势')
  await field('初始隐藏').click()
  await page.locator('.design-sheet .yk-canvas-heading').first().click()
  await add('添加按钮')
  await click('交互编排')
  await click('显示并滚动')
  const target = '2 · 三栏优势'
  await choose('目标容器 1', target)
  await field('目标容器 2').getByText(target, { exact: true }).waitFor()
  assert.equal(await field('编排检查').count(), 0)
  await click('上移动作 2')
  await button('定位第 1 步：初始隐藏').waitFor()
  await click('下移动作 1')
  await click('复制动作 1')
  await button('定位第 2 步：重复显示').waitFor()
  await click('添加动作')
  await choose('动作类型 4', '跳转页面')
  await field('目标页面 4').click()
  await page.keyboard.press('Enter')
  await field('目标页面 4').getByText('首页', { exact: true }).waitFor()
  await click('复制动作 4')
  await choose('动作类型 5', '显示提示')
  await field('提示内容 5').fill('未执行')
  await page.getByRole('group', { name: '第 5 步', exact: true }).getByRole('checkbox').click()
  await field('条件容器 5').click()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await field('条件容器 5').getByText(target, { exact: true }).waitFor()
  await button('定位第 3 步：滚动取消').waitFor()
  await checkDrawer()
  assert.ok(await button('应用编排').isEnabled())
  await click('应用编排')
  await page.locator('.flow-body').waitFor({ state: 'hidden' })
  await page.setViewportSize({ width: 320, height: 700 })
  await click('属性面板')
  await click('交互编排')
  await checkDrawer()
  await click('上移动作 5')
  await button('定位第 5 步：跳转后不执行').waitFor({ state: 'hidden' })
  await page.keyboard.press('Escape')
  await page.locator('.flow-body').waitFor({ state: 'hidden' })
  await click('交互编排')
  await button('定位第 5 步：跳转后不执行').waitFor()
  assert.equal(await field('提示内容 5').inputValue(), '未执行')
  await click('取消')
  assert.deepEqual(errors, [])
  console.log('交互编排：快捷组合、诊断、键盘定位、调序、应用与取消、1440/320px 通过')
} finally {
  await browser.close()
}
