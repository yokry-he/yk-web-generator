import assert from 'node:assert/strict'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.setDefaultTimeout(8000)
  const btn = name => page.getByRole('button', { name, exact: true })
  const modal = page.locator('.board-modal')
  const frames = modal.locator('.board-frame')
  const pos = () => frames.first().evaluate(el => el.style.left)
  await page.goto('http://localhost:5182/p1/')
  await page.getByText('山野建筑事务所', { exact: true }).first().click()
  await btn('进入设计器').click()
  const sheet = page.locator('.design-sheet')
  const hero = sheet.locator('.yk-canvas-section').filter({ has: page.locator('.yk-canvas-heading') }).first()
  await hero.evaluate(el => el.click())
  await btn('叠加背景').click()
  for (const [label, color] of [['叠加色','#237654'],['叠加终色','#e91d47']]) {
    const input = page.getByLabel(label+'十六进制值', {exact:true})
    await input.fill(color)
    await input.press('Enter')
  }
  assert.match(await hero.evaluate(el => el.style.backgroundImage), /35, 118, 84.*233, 29, 71.*url\(/)
  await btn('多画板').click()
  const box = await frames.first().boundingBox()
  const before = await pos()
  await page.mouse.move(box.x+10, box.y+8)
  await page.mouse.down()
  await page.mouse.move(box.x+60,box.y+18,{steps:6})
  await page.mouse.up()
  const after = await pos()
  assert.notEqual(after,before)
  await btn('关闭多画板').click()
  await modal.waitFor({state:'hidden'})
  await btn('多画板').click()
  assert.equal(await pos(),after)
  await btn('重新排列画板').click()
  assert.equal(await pos(),before)
  const source = await frames.first().innerText()
  await btn('跨页移动').click()
  await modal.locator('.board-grip').dragTo(frames.nth(1))
  await modal.locator('.board-transfer').waitFor({state:'hidden'})
  assert.match(await modal.locator('.board-active .board-name').innerText(),/产品系列/)
  assert.notEqual(await frames.first().innerText(),source)
  await modal.getByLabel('撤销',{exact:true}).click()
  assert.equal(await frames.first().innerText(),source)
  await btn('跨页移动').click()
  for (const width of [2560,1280,768,390,320]) {
    await page.setViewportSize({ width, height: 780 })
    for (const selector of ['.board-bar','.board-controls','.board-transfer']) {
      assert.ok(await modal.locator(selector).evaluate(el => el.scrollWidth <= el.clientWidth + 1), selector + ' ' + width)
    }
  }
  assert.deepEqual(errors,[])
  console.log('叠加终色、画板记忆、跨页拖放及撤销、320–2560px 工具栏通过')
} finally {
  await browser.close()
}
