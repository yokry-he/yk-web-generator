// 新建独立演示上下文，所有交接回复均为本地构造，不使用账号数据或模型额度。
import assert from 'node:assert/strict'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
  })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === 'http://localhost:5182' && !url.pathname.startsWith('/api/')) return route.continue()
    errors.push('演示不应访问外站或账号 API')
    return route.abort()
  })
  page.setDefaultTimeout(9000)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const field = (name) => page.getByLabel(name, { exact: true })
  const dialog = page.getByRole('dialog')
  const closed = () => dialog.waitFor({ state: 'hidden' })
  const goal = '顾客在线预约咖啡品鉴，店员核销预约。'
  const checkWidth = async (selector) => {
    const overflow = await page.locator(selector).evaluate((el) => {
      const root = document.documentElement
      return Math.max(el.scrollWidth - el.clientWidth, root.scrollWidth - root.clientWidth)
    })
    assert.ok(overflow <= 1, selector + ' 不应横向溢出')
  }
  await page.goto('http://localhost:5182/p1/')
  await button('新建项目').first().click()
  await page.getByText('空白项目', { exact: true }).first().click()
  await field('项目名称').fill('松间咖啡')
  await page.locator('button[type="submit"]').click()
  await click('AI 蓝图')
  await field('需求描述').fill('请联系 test@example.org')
  await dialog.getByText(/个人联系方式/).waitFor()
  assert.ok(await button('预览草案').isDisabled())
  await field('需求描述').fill(goal)
  await click('预览草案')
  const choices = page.locator('.blueprint-choice')
  await button('采用所选 · 8').waitFor()
  await choices.first().click()
  await button('采用所选 · 7').waitFor()
  await choices.first().click()
  await click('采用所选 · 8')
  await closed()
  const draft = page.locator('.blueprint-form textarea').first()
  assert.equal(await draft.inputValue(), goal)

  await click('按蓝图生成页面')
  await click('手动导入')
  await field('提案 JSON').fill(JSON.stringify({
    pages: [{ name: '首页', blocks: [{ kind: 'hero', title: '仅一页', description: '' }] }],
  }))
  await click('审阅提案')
  await dialog.getByText(/页面数量、页名和顺序/).waitFor()
  assert.ok(await button('采用并创建').isDisabled())
  await click('快速草拟')
  await click('预览草案')
  const paper = page.locator('.plan-paper')
  await paper.locator('.yk-canvas-heading').first().waitFor()
  assert.match(await paper.innerText(), /预约日历/)
  await click('手机提案')
  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 810 })
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await checkWidth('.blueprint-site')
    assert.ok((await paper.boundingBox()).width <= width)
  }
  await page.keyboard.press('Escape')
  await closed()
  await page.waitForFunction(() => document.activeElement?.textContent?.trim() === '按蓝图生成页面')
  assert.equal(await draft.inputValue(), goal)
  await checkWidth('.blueprint-form')
  await page.setViewportSize({ width: 1440, height: 900 })
  await click('按蓝图生成页面')
  assert.equal(await paper.count(), 0)
  await click('预览草案')
  await click('采用并创建')

  const plan = page.locator('.project-overview .plan')
  await plan.waitFor()
  assert.match(await plan.innerText(), /预约须知/)
  assert.equal(await button('按蓝图生成页面').count(), 0)
  await click('AI 蓝图')
  await click('DSH 交接')
  const envelope = (await dialog.locator('.creation-request').innerText()).split('\n')
    .find((line) => line.startsWith('{"requestId":'))
  const { requestId } = JSON.parse(envelope)
  const proposal = { goal: '新的目标', pages: ['首页', '帮助'], roles: ['访客'], data: [], rules: '新规则' }
  await field('DSH 回复 JSON').fill(JSON.stringify({ requestId: '旧编号', proposal }))
  await click('审阅提案')
  await dialog.getByText(/请求编号不匹配/).waitFor()
  await field('DSH 回复 JSON').fill(JSON.stringify({ requestId, proposal }))
  await click('审阅提案')
  await click('采用所选 · 2')
  await closed()
  await button('撤销本次修改').waitFor()
  await click('取消')
  assert.doesNotMatch(await plan.innerText(), /帮助|访客|新的目标/)
  await click('AI 蓝图')
  await click('手动导入')
  await field('提案 JSON').fill(JSON.stringify(proposal))
  await click('审阅提案')
  await click('采用所选 · 2')
  await closed()
  await click('保存')
  await plan.getByText('帮助').waitFor()
  await page.reload()
  await plan.getByText('访客').waitFor()
  assert.ok((await plan.innerText()).includes(goal))
  assert.equal(await plan.getByText('首页', { exact: true }).count(), 1)
  await click('进入设计器')
  const sheet = page.locator('.design-sheet')
  await sheet.locator('.yk-canvas-heading').first().waitFor()
  assert.ok((await sheet.innerText()).includes(goal), '追加蓝图页不应覆盖已有设计')

  // 自动生成的上限不能影响蓝图本身，也不能默默裁掉第六页。
  await page.goto('http://localhost:5182/p1/')
  await button('新建项目').first().click()
  await page.getByText('空白项目', { exact: true }).first().click()
  await field('项目名称').fill('页面上限验收')
  await page.locator('button[type="submit"]').click()
  for (const size of [5, 6]) {
    await click('AI 蓝图')
    await click('手动导入')
    const pages = ['首页', '展览', '活动', '服务', '关于', '联系'].slice(0, size)
    await field('提案 JSON').fill(JSON.stringify({ goal: '画廊', pages, roles: [], data: [], rules: '' }))
    await click('审阅提案')
    await page.locator('.blueprint-footer').getByRole('button', { name: /采用所选/ }).click()
    await closed()
    assert.equal(await button('按蓝图生成页面').isDisabled(), size > 5)
  }
  await page.locator('.blueprint-form').getByRole('button', { name: '新建项目', exact: true }).click()
  await plan.getByText('联系', { exact: true }).waitFor()
  assert.deepEqual(errors, [])
  console.log('蓝图验收通过：差异采纳、导入校验、四档宽度、取消与焦点、DSH 编号、保存和设计保留')
} finally {
  await browser.close()
}
