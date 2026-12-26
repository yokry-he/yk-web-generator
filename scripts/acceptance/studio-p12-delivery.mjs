// 默认只检查演示站和两个真实下载包；显式 --run 才离线构建并运行临时独立站。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const origin = 'http://localhost:5182'
const button = (page, name) => page.getByRole('button', { name, exact: true })
const agency = '山野建筑事务所'
const headline = '山野建筑 · P12 交付'

async function design(page, admin) {
  await page.goto(origin + (admin ? '/p1/#/resources' : '/p1/'))
  if (admin) {
    await button(page, '创建后台管理案例').click()
    await page.locator('.design-sheet .yk-canvas-widget').first().click()
    await button(page, '管理数据集').click()
    await page.getByLabel('公开数据源标识', { exact: true }).fill('devices')
    await button(page, '应用数据集').click()
    await page.locator('.dataset-modal').waitFor({ state: 'hidden' })
  } else {
    await page.getByText(agency, { exact: true }).filter({ visible: true }).first().click()
    await button(page, '进入设计器').click()
    const sheet = page.locator('.design-sheet')
    await sheet.locator('.yk-canvas-heading').getByText(agency, { exact: true }).dblclick()
    const input = sheet.getByRole('textbox', { name: '标题', exact: true })
    await input.fill(headline)
    await input.press('Enter')
  }
  await page.keyboard.press('ControlOrMeta+s')
  await page.getByRole('status').filter({ hasText: '已保存至本机' }).waitFor()
  await button(page, '返回项目').click()
  await button(page, '交付工程').waitFor()
  await page.reload()
  await button(page, '交付工程').press('Enter')
}

async function download(page, admin) {
  const saved = () => page.evaluate(() => localStorage.getItem('yk-p1-design-v1'))
  const before = await saved()
  const panel = page.getByRole('region', { name: '运行环境', exact: true })
  const get = button(page, '下载源码包')
  await page.getByText(admin ? '表单收件' : '纯静态', { exact: true }).waitFor()
  const port = panel.getByLabel('本机端口')
  await port.fill('')
  await port.press('Tab')
  await panel.getByRole('alert').filter({ hasText: '65535' }).waitFor()
  assert(await get.isDisabled())
  await port.fill('8096')
  await port.press('Enter')
  if (admin) {
    const check = panel.getByRole('checkbox', { name: /devices/ })
    assert.equal(await check.isChecked(), false)
    await check.press('Space')
    await panel.getByText(/STUDIO_PUBLIC_DATASETS=devices/).waitFor()
    await button(page, '复检').click()
    const report = page.getByRole('region', { name: '智能交付检查' })
    await report.getByRole('status').filter({ hasText: '复检完成' }).waitFor()
    if (await report.getByLabel('问题类别').count()) {
      await report.getByLabel('问题类别').click()
      await page.getByText('运行环境 · 1', { exact: true }).click()
    }
    await report.getByText('核对公开快照 · 10 行').waitFor()
    await panel.getByText(/1 张表单需要店员审核/).waitFor()
  } else assert.equal(await panel.getByRole('checkbox').count(), 0)
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await panel.scrollIntoViewIfNeeded()
    assert(await panel.evaluate(el => [el, el.closest('.delivery-body'), document.documentElement]
      .every(node => node.scrollWidth <= node.clientWidth + 1)), '交付面板横向溢出：' + width)
    const box = await get.boundingBox()
    assert(box && box.x >= 0 && box.x + box.width <= width + 1 && box.y >= 0 && box.y + box.height <= 801)
  }
  const [file] = await Promise.all([page.waitForEvent('download'), get.click()])
  await button(page, '再次下载').waitFor()
  assert.equal(await saved(), before, '配置和打包不应回写项目')
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'hidden' })
  return file.path()
}

function inspect(archive, admin) {
  const tar = (...args) => execFileSync('tar', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
  const names = tar('-tf', archive).trim().split('\n')
  assert.equal(names.length, new Set(names).size)
  assert(names.every(name => /^studio-site\/(?:[\w-]+\/)*(?:[\w-][\w.-]*|\.gitignore)$/.test(name)))
  assert(tar('-tvf', archive).trim().split('\n').every(line => line.startsWith('-')))
  const read = path => tar('-xOf', archive, 'studio-site/' + path)
  for (const path of ['server/snapshots.go', 'server/snapshots_test.go', 'src/delivery/publicSnapshots.ts',
    'src/designer/feedRows.ts', 'package-lock.json', 'README.md']) assert(read(path).length > 0, path)
  assert(!names.some(name => /(?:\.runtime|server\/dist|public-datasets\.json|\.env)/.test(name)))
  assert.equal(read('runtime.example'), 'STUDIO_ADDR=127.0.0.1:8096\nSTUDIO_PUBLIC_DATASETS=' + (admin ? 'devices' : '') + '\n')
  assert.deepEqual(JSON.parse(read('server/services.json')), { booking: false, forms: admin })
  const site = JSON.parse(read('src/site.json'))
  assert.equal(site.name, admin ? '光栈设备管理' : agency)
  assert.equal(site.design.pages.length, admin ? 3 : 4)
  assert.equal(JSON.parse(read('server/forms.json')).length, admin ? 1 : 0)
  assert(JSON.parse(read('delivery.json')).revision > 0)
  if (admin) assert.match(read('src/site.json'), /"feed": "devices"/)
  else assert(read('src/site.json').includes(headline))
  console.log(site.name + '：保存、重开、环境预检、320–1440px、键盘操作和源码包检查通过')
}

const browser = await chromium.launch()
try {
  for (const admin of [false, true]) {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', serviceWorkers: 'block',
    })
    page.setDefaultTimeout(12000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/*', route => {
      const url = new URL(route.request().url())
      if (url.origin === origin && !/^\/api(?:\/|$)/.test(url.pathname) && route.request().method() === 'GET')
        return route.continue()
      errors.push('意外的非演示请求')
      return route.abort()
    })
    await page.routeWebSocket('**/*', socket => {
      const url = new URL(socket.url())
      if (url.origin === 'ws://localhost:5182' && url.pathname === '/') return socket.connectToServer()
      errors.push('意外的 WebSocket 连接')
      return socket.close()
    })
    await design(page, admin)
    const archive = await download(page, admin)
    inspect(archive, admin)
    assert.deepEqual(errors, [])
    if (process.argv.includes('--run')) {
      const { runSite } = await import('./studio-p12-delivery-run.mjs')
      await runSite(browser, archive, admin, headline)
    }
    await page.context().close()
  }
} finally {
  await browser.close()
}
