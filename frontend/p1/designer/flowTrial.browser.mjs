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
  if (value === '2 · 三栏优势') {
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
  } else await text(value).filter({ visible: true }).last().click()
  await field(label).getByText(value, { exact: true }).waitFor()
}
const graph = page.locator('.graph')
const frame = i => graph.locator('.graph-result').nth(i - 1)
async function check() {
  assert.ok(await page.locator('.flow-body').evaluate(el =>
    document.documentElement.scrollWidth <= innerWidth &&
    [el, ...el.querySelectorAll('.graph, .graph-step, .graph-action, .graph-guard, .flow-step')].every(
      item => item.scrollWidth <= item.clientWidth + 1 && item.getBoundingClientRect().right <= innerWidth + 1,
    )), '流程图横向溢出')
  await button('编辑第 2 步条件').focus()
  await page.keyboard.press('Enter')
  assert.ok(await field('条件容器 2').evaluate(el => el.contains(document.activeElement)))
  await click('返回流程图第 2 步')
  assert.ok(await button('编辑第 2 步动作').evaluate(el => el === document.activeElement))
  await page.keyboard.press('Enter')
  assert.ok(await field('动作类型 2').evaluate(el => el.contains(document.activeElement)))
}

try {
  await page.goto(origin + '/p1/')
  await button('新建项目').first().click()
  await text('空白项目').first().click()
  await field('项目名称').fill('流程图试演')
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
  assert.ok(await button('单步').isDisabled())
  const target = '2 · 三栏优势'
  await choose('目标容器 1', target)
  await page.getByRole('group', { name: '第 2 步', exact: true }).getByRole('checkbox').click()
  await choose('条件容器 2', target)
  await click('添加动作')
  await choose('动作类型 3', '刷新容器数据')
  await choose('目标容器 3', target)
  await click('单步')
  assert.match(await frame(1).innerText(), /隐藏 → 可见/)
  assert.equal(await graph.locator('.graph-result').count(), 1)
  await click('全部试演')
  assert.match(await frame(2).innerText(), /模拟滚动/)
  assert.match(await frame(3).innerText(), /模拟刷新/)
  await check()
  await click('上移动作 2')
  assert.equal(await graph.locator('.graph-result').count(), 0)
  await click('全部试演')
  assert.match(await frame(1).innerText(), /跳过.*条件不满足/)
  await graph.getByRole('checkbox').click()
  await click('单步')
  assert.match(await frame(1).innerText(), /已执行/)
  await click('重置试演')
  await click('下移动作 1')
  await click('应用编排')
  await graph.waitFor({ state: 'hidden' })
  await click('撤销')
  assert.match(await button('交互编排').innerText(), /^交互编排$/)
  await click('重做')
  await page.setViewportSize({ width: 320, height: 700 })
  await click('属性面板')
  await click('交互编排')
  await click('全部试演')
  assert.match(await frame(1).innerText(), /隐藏 → 可见/)
  await check()
  await page.keyboard.press('Escape')
  await graph.waitFor({ state: 'hidden' })
  assert.deepEqual(errors, [])
  console.log('流程图：键盘双向定位、逐步试演、条件、刷新、调序、撤销重做及 1440/320px 通过')
} finally {
  await browser.close()
}
