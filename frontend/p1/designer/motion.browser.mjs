// 仅在独立 Chromium 上下文验证 5182 本机演示，不复用登录态或调用业务接口。
import assert from 'node:assert/strict'
import { chromium } from '../../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1440, height: 920 }, reducedMotion: 'no-preference' })
context.setDefaultTimeout(6500)
const errors = []
context.on('page', (tab) => tab.on('pageerror', (error) => errors.push(error.message)))
await context.route('**/api/**', (route) => {
  errors.push('演示触发了业务请求')
  return route.abort()
})
const page = await context.newPage()
const button = (name) => page.getByRole('button', { name, exact: true })
const click = (name) => button(name).click()
const panel = page.locator('.motion-panel')
const layer = page.locator('.design-sheet .yk-canvas-button')

async function checkPanel() {
  await panel.locator('.motion-track').first().waitFor()
  const geometry = await panel.evaluate((el) => {
    const bars = Array.from(el.querySelectorAll('.motion-bar'), (bar) => bar.getBoundingClientRect())
    return {
      overflow: Math.max(el.scrollWidth - el.clientWidth, document.documentElement.scrollWidth - innerWidth),
      ordered: bars[0].width > bars[1].width && bars[0].right <= bars[1].left + 1,
      tracks: el.querySelectorAll('.motion-track').length,
    }
  })
  assert.deepEqual(geometry, { overflow: 0, ordered: true, tracks: 2 })
}

async function checkPresets(apply) {
  await click('组合动画预设')
  await panel.locator('.motion-preset').last().click()
  assert.equal(await panel.locator('.motion-ruler').getAttribute('aria-valuemax'), '3300')
  assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth &&
    Array.from(el.querySelectorAll('.motion-preset')).every(item => item.scrollWidth <= item.clientWidth)))
  await click('重播动效')
  await click('重播动效')
  assert.equal(await layer.evaluate(el => el.getAnimations().filter(a => !(a instanceof CSSTransition)).length), 1)
  if (apply) {
    await click('追加 3 段')
    assert.equal(await panel.locator('.motion-track').count(), 5)
    await panel.locator('.motion-track:focus').press('ArrowDown')
    assert.match(await panel.locator('.motion-track:focus').getAttribute('aria-label'), /^第 4 段/)
    await click('从选中片段开始重播')
    assert.ok(Number(await panel.locator('.motion-ruler').getAttribute('aria-valuenow')) >= 2220)
    await click('撤销')
    await panel.locator('.motion-track').first().press('Home')
  } else {
    await panel.getByRole('button', { name: '取消', exact: true }).click()
  }
  await checkPanel()
  assert.equal(await panel.locator('.motion-ruler').getAttribute('aria-valuemax'), '1800')
}

async function dragTo(selector, distance, cancel = false) {
  const target = panel.locator(selector).first()
  // 等上一次选择的浮层真正退出命中区域，再用坐标拖动。
  await target.hover()
  const rect = await target.boundingBox()
  const x = rect.x + rect.width / 2
  const y = rect.y + rect.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + distance, y, { steps: 4 })
  if (cancel) await page.keyboard.press('Escape')
  await page.mouse.up()
}

async function checkEditing() {
  const delay = panel.getByLabel('开始延迟（毫秒）')
  const duration = panel.getByLabel('片段时长（毫秒）')
  await dragTo('.motion-bar', -10)
  assert.ok(Number(await delay.inputValue()) < 200)
  assert.equal(await duration.inputValue(), '1200')
  await click('撤销')
  assert.equal(await delay.inputValue(), '200')
  await dragTo('.motion-grip', -18)
  assert.ok(Number(await duration.inputValue()) < 1200)
  assert.equal(await delay.inputValue(), '200')
  await click('撤销')
  assert.equal(await duration.inputValue(), '1200')
  const first = panel.locator('.motion-track').first()
  await first.press('Shift+ArrowRight')
  await first.press('Shift+ArrowRight')
  assert.equal(await duration.inputValue(), '1220')
  await click('撤销')
  assert.equal(await duration.inputValue(), '1200')
}

async function checkSeek() {
  const ruler = panel.getByRole('slider', { name: '动效预览进度' })
  const position = async () => Number(await ruler.getAttribute('aria-valuenow'))
  await dragTo('.motion-ruler', -24)
  const ms = await position()
  assert.ok(ms > 0 && ms < 900)
  const clocks = await page.locator('.motion-sample, .design-sheet .yk-canvas-button').evaluateAll(
    els => els.map(el => {
      const animation = el.getAnimations().find(item => !(item instanceof CSSTransition))
      return [animation.playState, Math.round(animation.currentTime)]
    }),
  )
  assert.deepEqual(clocks, [['paused', ms], ['paused', ms]])
  await ruler.press('ArrowRight')
  assert.equal(await position(), ms + 1)
  await dragTo('.motion-ruler', 28, true)
  assert.equal(await position(), ms + 1)
  await ruler.press('End')
  assert.equal(await position(), 1800)
  await ruler.press('Home')
  assert.equal(await position(), 0)
  await click('继续播放')
  await page.waitForFunction(() => Number(document.querySelector('.motion-ruler').getAttribute('aria-valuenow')) > 0)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await panel.getByText('已启用减少动态效果').waitFor()
  assert.equal(await position(), 0)
  assert.equal(await ruler.getAttribute('aria-disabled'), 'true')
  assert.equal(await layer.evaluate(el => el.getAnimations().length), 0)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await panel.getByText('已启用减少动态效果').waitFor({ state: 'hidden' })
}

async function checkFlow() {
  await click('交互编排')
  await click('提示后跳转')
  await click('复制动作 1')
  await page.getByLabel('提示内容 2').fill('草稿')
  await click('移动动作 3 到指定位置')
  await page.getByText('第 1 步 · 显示提示', { exact: true }).click()
  await page.getByLabel('目标页面 1', { exact: true }).waitFor()
  assert.equal(await page.getByLabel('提示内容 3').inputValue(), '草稿')
  assert.ok(await page.locator('.flow-body').evaluate(el => el.scrollWidth <= el.clientWidth))
  await click('取消')
  await page.locator('.flow-body').waitFor({ state: 'hidden' })
}

async function checkVisitor(target) {
  const item = target.locator('.yk-canvas-button')
  await item.getByRole('button').press('Enter')
  const state = await item.evaluate((el) => ({
    duration: el.getAnimations().find((a) => a instanceof Animation && !(a instanceof CSSTransition))
      ?.effect.getTiming().duration,
    transition: getComputedStyle(el).transitionDuration,
  }))
  assert.deepEqual(state, { duration: 1800, transition: '0.18s' })
  await target.emulateMedia({ reducedMotion: 'reduce' })
  await target.waitForFunction(() => document.querySelector('.yk-canvas-button')?.getAnimations().length === 0)
  await item.getByRole('button').press('Enter')
  assert.equal(await item.evaluate((el) => el.getAnimations().length), 0)
}

async function checkReentry() {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await click('退出预览')
  await layer.click()
  const height = page.locator('input[aria-label="最小高度"]')
  await height.fill('1500')
  await height.blur()
  await page.locator('.layer-tab-label').last().click()
  await click('添加正文')
  await click('动效与时间轴')
  await page.getByLabel('动效触发条件').click()
  await page.getByText('每次滚入视口', { exact: true }).click()
  const target = page.locator('.design-sheet .yk-canvas-text')
  const viewport = page.locator('.design-viewport')
  const toTop = () => viewport.evaluate(async (el) => {
    el.scrollTop = 0
    // 等滚出视口的异步交叉通知派发完，再进行下一次滚入。
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
  await toTop()
  await click('预览')
  await toTop()
  assert.ok((await target.boundingBox()).y > page.viewportSize().height)
  assert.equal(await target.evaluate((el) => el.getAnimations().length), 0)
  for (let pass = 0; pass < 2; pass++) {
    await viewport.evaluate((el) => { el.scrollTop = el.scrollHeight })
    await page.waitForFunction(() => document.querySelector('.design-sheet .yk-canvas-text')?.getAnimations().length)
    await target.evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished)))
    await toTop()
  }
}

try {
  await page.goto('http://localhost:5182/p1/')
  await button('新建项目').first().click()
  await page.getByText('空白项目', { exact: true }).first().click()
  await page.locator('[aria-label="项目名称"]').fill('动效验收')
  await page.locator('button[type="submit"]').click()
  await button('新建项目').last().click()
  await click('进入设计器')
  await button('首屏封面').waitFor()
  await page.locator('.layer-tab-label').last().click()
  await click('添加按钮')
  await click('动效与时间轴')
  await click('添加动效片段')
  await click('添加动效片段')
  for (const [label, value] of [['片段时长', '1200'], ['开始延迟', '200']]) {
    const input = page.getByLabel(label + '（毫秒）')
    await input.fill(value)
    await input.press('Enter')
    await page.getByRole('slider', { name: label }).waitFor()
  }
  await click('上移动效片段')
  await page.getByLabel('动效触发条件').click()
  await page.getByText('点按按钮', { exact: true }).click()
  await page.getByRole('switch', { name: '状态过渡' }).click()
  await checkPanel()
  await checkPresets(true)
  await checkEditing()
  await checkSeek()
  await click('重播动效')
  await click('暂停播放')
  assert.equal(await layer.evaluate((el) => el.getAnimations()[0].playState), 'paused')
  await click('继续播放')
  await click('停止播放')
  assert.equal(await layer.evaluate((el) => el.getAnimations().length), 0)
  await click('删除动效片段')
  await click('删除')
  await panel.locator('.motion-track:focus').waitFor()
  assert.equal(await panel.locator('.motion-track').count(), 1)
  await click('撤销')
  await checkPanel()
  await page.setViewportSize({ width: 360, height: 740 })
  await click('属性面板')
  await click('动效与时间轴')
  await checkPanel()
  await checkPresets(false)
  await dragTo('.motion-grip', -18, true)
  await checkPanel()
  assert.equal(await panel.getByLabel('片段时长（毫秒）').inputValue(), '1200')
  await checkSeek()
  await checkFlow()
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'hidden' })
  await page.setViewportSize({ width: 1440, height: 920 })
  await page.locator('.design-status').filter({ hasText: '已保存' }).waitFor()
  await click('预览')
  await checkVisitor(page)
  const opened = context.waitForEvent('page')
  await page.getByRole('link', { name: '独立预览' }).click()
  const tab = await opened
  await tab.locator('.project-preview').waitFor()
  await checkVisitor(tab)
  await tab.close()
  await checkReentry()
  const files = await page.evaluate(async () => Object.keys((await import('/p1/delivery/pack.ts')).runtime))
  for (const name of ['motion.ts', 'motionRuntime.ts', 'CanvasNode.vue']) {
    assert.ok(files.includes('../designer/' + name), '缺少交付依赖 ' + name)
  }
  assert.ok(!files.some((path) => /Motion.*\.vue$|motionComposer\.ts$|InspectorPanel\.vue$|\.test\.ts$/.test(path)))
  assert.deepEqual(errors, [])
  console.log('动效验收通过：桌面与窄屏、拖动与取消、定位、流程草稿、重播、撤销、键盘点按、重复滚入、独立预览、交付清单与减少动态效果。')
} finally {
  await browser.close()
}
