// 独立浏览器上下文；账号模式仅允许本地专用沙箱，在其中创建一份验收项目。
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { parseEnv } from 'node:util'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'
import { verifyDesignTools } from './studio-designer-tools.mjs'
import { verifyDesignFlow } from './studio-designer-flow.mjs'
import { verifyDesignPrecision } from './studio-designer-precision.mjs'
import { verifyDesignNavigation } from './studio-designer-navigation.mjs'
import { benchmarkDesigner } from './studio-designer-performance.mjs'
import { verifyDesignSelection } from './studio-designer-selection.mjs'
import { verifyWriting } from './studio-designer-writing.mjs'
import { verifyCreation, verifyHandoff } from './studio-designer-creation.mjs'
import { verifyRevision } from './studio-designer-revision.mjs'
const live = process.argv.includes('--sandbox')
const benchmark = process.argv.includes('--performance')
assert.ok(!live || !benchmark, '性能验收只支持隔离演示')
const url = live ? 'http://localhost:5183/studio/' : 'http://localhost:5182/p1/'
const browser = await chromium.launch()
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  reducedMotion: 'reduce',
  hasTouch: process.argv.includes('--navigation'),
})
context.setDefaultTimeout(6000)
const errors = []
context.on('page', (p) => p.on('pageerror', (e) => errors.push(e.message)))
context.on('request', (req) => {
  if (!live && new URL(req.url()).pathname.startsWith('/api/')) errors.push('演示请求了业务接口')
})
const page = await context.newPage()
const btn = (name) => page.getByRole('button', { name, exact: true })
const click = (name) => btn(name).click()
const text = (name) => page.getByText(name, { exact: true })
const sheet = page.locator('.design-sheet')
const saved = () => page.locator('.design-status').filter({ hasText: '已保存' }).waitFor()
const action = async (name) => {
  await click('页面管理')
  await text(name).click()
}
const add = async (name) => {
  await page.locator('.layer-tab-label').last().click()
  await click(name)
}
const checkTitle = (name) => page.locator('.design-strip').filter({ hasText: name }).waitFor()
const named = async (operation, name) => {
  await action(operation)
  await page.getByLabel('页面名称', { exact: true }).fill(name)
  await click('确定')
  await page.getByLabel('页面名称', { exact: true }).waitFor({ state: 'hidden' })
  assert.deepEqual(errors, [], operation + '后设计器应能正常切换选区')
  await checkTitle(name)
}
const openPreview = async () => {
  await saved()
  await click('预览')
  const opened = context.waitForEvent('page')
  await page.getByRole('link', { name: '独立预览' }).click()
  const tab = await opened
  await tab.locator('.project-preview').waitFor()
  return tab
}
try {
  await page.goto(url)
  if (live) {
    const env = parseEnv(await readFile('.run/studio-sandbox.env', 'utf8'))
    assert.equal(env.STUDIO_SANDBOX_READY, '1')
    await page.locator('#login-contact').fill(env.PLATFORM_ADMIN_EMAIL)
    await page.locator('#login-password').fill(env.PLATFORM_ADMIN_PASSWORD)
    await page.getByTestId('login-submit').click()
  }
  await btn('新建项目').first().click()
  await text('空白项目').first().click()
  await page.locator('[aria-label="项目名称"]').fill('昼光工作室 · ' + Date.now().toString().slice(-6))
  await page.locator('button[type="submit"]').click()
  await btn('新建项目').last().click()
  await click('进入设计器')
  await btn('首屏封面').waitFor()
  const fixture = { page, btn, click, text, sheet, saved, add, named, openPreview }
  const flow = process.argv.includes('--flow')
  const precision = process.argv.includes('--precision')
  const navigation = process.argv.includes('--navigation')
  const selection = process.argv.includes('--selection')
  const writing = process.argv.includes('--writing')
  const creation = process.argv.includes('--creation')
  const handoff = process.argv.includes('--handoff')
  const revision = process.argv.includes('--revision')
  if (benchmark) await benchmarkDesigner(fixture)
  else if (revision) await verifyRevision(fixture, live)
  else if (handoff) await verifyHandoff(fixture)
  else if (creation) await verifyCreation(fixture, live)
  else if (writing) await verifyWriting(fixture)
  else if (selection) await verifyDesignSelection(fixture)
  else if (navigation) await verifyDesignNavigation(fixture)
  else if (precision) await verifyDesignPrecision(fixture)
  else if (flow) await verifyDesignFlow(fixture)
  else if (process.argv.includes('--tools')) await verifyDesignTools(fixture)
  else await verifyPages()
  assert.deepEqual(errors, [])
  if (revision) console.log('AI 局部改版及交互编排通过：差异、试演、替换保护、撤销、重开与独立预览。')
  else if (handoff) console.log('DSH 交接通过：窄屏、过期与非法回复、预览、应用、撤销和刷新。')
  else if (creation) console.log('AI 创作通过：页面、区块、选择采纳、窄屏、撤销、保存和刷新。')
  else if (writing) console.log('文案提案通过：手动与模拟模型、越界拒绝、逐条确认、窄屏、撤销、保存和刷新。')
  else if (selection) console.log('设计器通过：框选、跨容器批改、整组移动与取消、数据导入、筛选、排序、分页。')
  else if (!benchmark)
    console.log(
      navigation
        ? '设计器 P5.7 通过：面板滚动、画布导航和高频编辑。'
        : precision
          ? '设计器 P5.6 通过：自定义宽度、图层拖放、批量排列、吸附、布局检查、变体和按钮状态。'
          : flow
            ? '设计器 P5.5 通过：交互顺序与条件、跨页关联与解绑、响应式布局、重开与独立预览。'
            : process.argv.includes('--tools')
              ? '设计器工具通过：断点、画布变换、组合、锁定、跨页复制、组件、素材与预览。'
              : '多页设计器通过：项目数据、联动显隐、表单校验、增删复制页面、撤销重做、刷新恢复、独立预览 320–2560px。',
    )
} finally {
  await browser.close()
}

async function verifyPages() {
  assert.ok(
    await sheet.evaluate((el) => el.querySelector('.yk-canvas-design').clientHeight >= el.clientHeight - 1),
    '空白画布的落点没有覆盖整张页面',
  )
  await click('首屏封面')
  const heading = sheet.locator('.yk-canvas-heading').first()
  await heading.click()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Delete')
  assert.equal(await heading.count(), 1, '焦点离开选中图层时不应删除')
  await heading.focus()
  await page.keyboard.down('Delete')
  await page.keyboard.down('Delete')
  await page.keyboard.up('Delete')
  assert.equal(await sheet.locator('.yk-canvas-heading').count(), 0)
  assert.equal(await sheet.locator('.yk-canvas-section').count(), 1, '长按删除误删父容器')
  await click('撤销')
  await sheet.locator('.yk-canvas-selected.yk-canvas-heading').waitFor()
  await action('复制页面')
  await checkTitle('首页 副本')
  await click('撤销')
  await sheet.locator('.yk-canvas-selected.yk-canvas-heading').waitFor()
  await checkTitle('首页')
  if (!live) {
    await saved()
    // 只在无痕演示上下文模拟一次写满，不能将失败内容留在项目列表中。
    await page.evaluate(() => {
      const set = Storage.prototype.setItem
      Storage.prototype.setItem = function (key, value) {
        if (key !== 'yk-p1-design-v1') return set.call(this, key, value)
        Storage.prototype.setItem = set
        throw new DOMException('容量不足', 'QuotaExceededError')
      }
    })
    await action('复制页面')
    await click('重试保存')
    await saved()
    await page.reload()
    await page.locator('[aria-label="选择页面"]').click()
    await text('首页 副本').click()
    await checkTitle('首页 副本')
    await action('删除页面')
    await click('确认删除')
    await saved()
    await checkTitle('首页')
  }
  await click('项目数据')
  assert.equal(await page.getByLabel('字段名 1').isEditable(), false)
  await page.getByLabel('字段值 1').fill('日光设计')
  await click('添加字段')
  await page.getByLabel('字段名 2').fill('brand')
  assert.equal(await btn('应用数据').isDisabled(), true)
  await page.getByLabel('字段名 2').fill('office')
  await page.getByLabel('字段值 2').fill('杭州')
  await click('应用数据')
  const brand = sheet.getByText('日光设计', { exact: true })
  await brand.waitFor()
  await click('撤销')
  await brand.waitFor({ state: 'hidden' })
  await click('重做')
  await brand.waitFor()
  await add('插入三栏优势')
  await sheet.locator('[data-columns="3"]').waitFor()
  await click('移动端')
  await sheet.locator('[data-columns="1"]').waitFor()
  await click('桌面端')
  await page.locator('[aria-label="初始隐藏"]').click()
  await add('插入联系表单')
  await sheet.locator('.yk-canvas-form').click()
  const label = page.getByLabel('字段 1 标签')
  await label.fill('称呼')
  await label.blur()
  await sheet.getByText('让好想法，落在实处。').click()
  await add('添加按钮')
  await text('切换显隐').click()
  await page.locator('[aria-label="目标容器"]').click()
  await text('2 · 三栏优势').click()
  await named('新增页面', '关于')
  await named('重命名页面', '团队')
  await click('联系表单')
  await sheet.locator('.yk-canvas-form').click()
  await named('新增页面', '临时页')
  await click('撤销')
  await sheet.locator('.yk-canvas-selected.yk-canvas-form').waitFor()
  await checkTitle('团队')
  await action('复制页面')
  await checkTitle('团队 副本')
  await action('上移页面')
  await action('删除页面')
  await click('确认删除')
  await click('撤销')
  await checkTitle('团队 副本')
  await click('重做')
  await saved()
  await page.reload()
  await brand.waitFor()
  await click('预览')
  const feature = sheet.getByText('理解需求', { exact: true })
  await feature.waitFor({ state: 'hidden' })
  await click('了解更多')
  await feature.waitFor()
  await click('了解更多')
  await feature.waitFor({ state: 'hidden' })
  const form = sheet.getByRole('form', { name: '样例表单' })
  await click('提交留言')
  await form.getByText('此项为必填项').first().waitFor()
  await form.getByLabel('称呼').fill('林')
  await form.getByLabel('邮箱').fill('invalid')
  await form.getByLabel('留言').fill('拟订项目计划')
  await click('提交留言')
  await form.getByText('请输入有效的邮箱地址').waitFor()
  await form.getByLabel('邮箱').fill('demo@example.org')
  await click('提交留言')
  await sheet.getByText('感谢你的留言！').waitFor()
  await click('再次填写')
  assert.equal(await form.getByLabel('称呼').inputValue(), '')
  await click('预览页面')
  await text('团队').click()
  await sheet.getByText('聊聊你的项目').waitFor()
  assert.equal(await brand.count(), 0)
  await click('退出预览')
  await checkTitle('团队')
  await page.reload()
  await brand.waitFor()
  const preview = await openPreview()
  await preview.getByText('日光设计', { exact: true }).waitFor()
  assert.equal(await preview.locator('.design-toolbar,.layer-panel').count(), 0)
  await preview.getByRole('button', { name: '了解更多' }).click()
  for (const width of [320, 390, 700, 768, 1280, 1920, 2560]) {
    await preview.setViewportSize({ width, height: 800 })
    const grid = preview.locator('[data-columns="' + (width <= 700 ? 1 : 3) + '"]').first()
    await grid.waitFor()
    const dims = await grid.evaluate((el) => ({
      root: document.documentElement.scrollWidth,
      inner: el.scrollWidth,
      width: el.clientWidth,
    }))
    assert.ok(
      dims.root <= width && dims.inner <= dims.width + 1 && dims.width >= width - 2,
      JSON.stringify({ width, dims }),
    )
  }
  await preview.close()
  await click('退出预览')
  await click('返回项目')
  const quick = page.getByRole('link', { name: '独立预览' })
  await quick.waitFor()
  for (const width of [1440, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await page.locator(width === 320 ? '.layout-mobile' : '.shell:not(.layout-mobile)').waitFor()
    // 媒体查询切换后等待浏览器提交新导航的布局，再测量实际可操作区域。
    await page.evaluate(async () => {
      await document.fonts.ready
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    })
    const dimensions = await quick.evaluate((el) => ({
      right: el.getBoundingClientRect().right,
      scroll: document.documentElement.scrollWidth,
      content: el.closest('.workspace-content').scrollWidth,
      viewport: innerWidth,
    }))
    assert.ok(
      dimensions.right <= width &&
        dimensions.scroll <= width &&
        dimensions.content <= width &&
        dimensions.viewport === width,
      JSON.stringify(dimensions),
    )
  }
  const opened = context.waitForEvent('page')
  await quick.click()
  const direct = await opened
  await direct.getByText('日光设计', { exact: true }).waitFor()
  await direct.close()
}
