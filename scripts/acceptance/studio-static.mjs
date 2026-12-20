// node scripts/acceptance/studio-static.mjs --offline
// 只使用 5182 免登录演示。访客在全新上下文中访问临时的 server/dist，不启动业务服务。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { extname, join, relative } from 'node:path'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const demo = 'http://localhost:5182'
const brand = '山野建筑事务所'
const headline = '山野建筑 · ' + crypto.randomUUID().slice(0, 6)
const names = ['首页', '产品系列', '关于我们', '联系']
const button = (page, name) => page.getByRole('button', { name, exact: true })
const folder = await mkdtemp(join(tmpdir(), 'studio-static-'))
const site = join(folder, 'studio-site')
const archive = join(folder, 'source.tar.gz')
const errors = []

async function isolatedPage(browser, origin, width) {
  const page = await browser.newPage({
    viewport: { width, height: 860 }, reducedMotion: 'reduce', serviceWorkers: 'block',
  })
  page.setDefaultTimeout(15000)
  page.on('pageerror', error => errors.push(error.message))
  const context = page.context()
  await context.route('**/*', route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin !== origin || request.method() !== 'GET' || /^\/api(?:\/|$)/.test(url.pathname)) {
      errors.push('拦截非站点资源或业务请求：' + request.resourceType())
      return route.abort()
    }
    return route.continue()
  })
  await context.routeWebSocket('**/*', socket => {
    const url = new URL(socket.url())
    if (origin === demo && url.origin === 'ws://localhost:5182' && url.pathname === '/') {
      socket.connectToServer()
    } else {
      errors.push('非预期的 WebSocket 连接')
      return socket.close()
    }
  })
  return page
}

async function download(browser) {
  const page = await isolatedPage(browser, demo, 1440)
  await page.goto(demo + '/p1/')
  await page.getByRole('navigation').getByRole('link', { name: brand, exact: true }).click()
  await button(page, '进入设计器').click()
  const sheet = page.locator('.design-sheet')
  await sheet.locator('.yk-canvas-heading').getByText(brand, { exact: true }).dblclick()
  const input = sheet.getByRole('textbox', { name: '标题', exact: true })
  await input.fill(headline)
  await input.press('Enter')
  await page.keyboard.press('ControlOrMeta+s')
  await page.getByRole('status').filter({ hasText: '已保存至本机' }).waitFor()
  await button(page, '返回项目').click()
  // 刷新后再下载，确保导出来自已持久化的设计，而非编辑器内存。
  await button(page, '交付工程').waitFor()
  await page.reload()
  await button(page, '交付工程').click()
  await page.getByText('纯静态', { exact: true }).waitFor()
  await page.getByText(names.length + ' 页', { exact: true }).waitFor()
  const [file] = await Promise.all([page.waitForEvent('download'), button(page, '下载源码包').click()])
  await file.saveAs(archive)
  await page.close()
  assert.deepEqual(errors, [])
}

async function unpack() {
  const tar = option => execFileSync('tar', [option, archive], { cwd: folder, encoding: 'utf8' }).trim().split('\n')
  const files = tar('-tzf')
  for (const path of ['OPERATIONS.md', 'BUSINESS.md', 'RELEASE.md', 'ops/view.html', 'ops/server.mjs']) {
    assert(files.includes('studio-site/' + path), '交付说明或运行文件缺失：' + path)
  }
  assert(tar('-tvzf').every(line => line.startsWith('-')), '源码包只应包含普通文件')
  assert.equal(new Set(files).size, files.length, '源码包文件重名')
  for (const file of files) {
    assert(/^studio-site\/(?:[\w-]+\/)*(?:[\w-][\w.-]*|\.gitignore)$/.test(file), '存在非法路径或隐藏文件')
    assert(!/\.(?:sqlite3?|db|sql|csv|pem|key|env|jsonl)$/i.test(file), '包含数据文件或凭据')
  }
  const configs = ['blueprint.json', 'delivery.json', 'server/forms.json', 'server/services.json', 'src/site.json']
  const expected = [...configs, 'package-lock.json', 'package.json', 'tsconfig.json']
  assert.deepEqual(files.filter(p => p.endsWith('.json')).sort(), expected.map(p => 'studio-site/' + p).sort())
  tar('-xzf')
  async function json(path) {
    return JSON.parse(await readFile(join(site, path), 'utf8'), (key, value) => {
      // 设计令牌 tokenId、tokenRefs 不是登录凭据。
      const sensitive = /password|secret|session|token$|ownerHash|keyHash|bookings|submissions/i
      assert(!sensitive.test(key) && !(key === 'key' && sensitive.test(value)), path + ' 含凭据或业务记录')
      if (key === 'kind') assert(value !== 'form' && value !== 'booking', '静态设计中不应有业务组件')
      return value
    })
  }
  assert((await json('delivery.json')).revision > 0, '交付清单未记录已保存版本')
  assert.deepEqual(await json('server/services.json'), { booking: false, forms: false })
  assert.deepEqual(await json('server/forms.json'), [])
  assert.deepEqual((await json('blueprint.json')).data, [])
  const pkg = await json('package.json')
  for (const [name, version] of Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })) {
    assert(!/studio/i.test(name) && !/^(?:file|link|workspace):/.test(version), '交付工程不应依赖工作台或本地模块')
  }
  const { name, design, builtins } = await json('src/site.json')
  assert.equal(name, brand)
  assert.deepEqual(design.pages.map(page => page.name), names)
  assert.deepEqual(builtins, ['cabin', 'hero', 'museum'])
  console.log('山野建筑事务所：已编辑、保存、刷新并下载，四页纯静态工程，无业务记录和密码配置')
  return design.pages
}

function build() {
  // 不继承工作台账号、业务目录、发布配置或用户 npm 凭据，只复用依赖缓存。
  const env = {
    PATH: process.env.PATH, HOME: folder, TMPDIR: folder,
    npm_config_cache: process.env.npm_config_cache ?? join(homedir(), '.npm'),
    npm_config_logs_dir: folder, npm_config_update_notifier: 'false',
    npm_config_registry: 'https://registry.npmjs.org',
  }
  const npm = args => execFileSync('npm', args, { cwd: site, env, timeout: 150000, stdio: 'inherit' })
  npm(['ci', process.argv.includes('--offline') ? '--offline' : '--prefer-offline', '--no-audit', '--no-fund'])
  npm(['run', 'build'])
}

async function serve(server) {
  const dist = join(site, 'server/dist')
  const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.webp': 'image/webp' }
  const assets = new Map()
  for (const entry of await readdir(dist, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue
    const path = join(entry.parentPath, entry.name)
    const key = '/' + relative(dist, path)
    assert(entry.isFile() && /^\/(?:index\.html|assets\/[\w.-]+\.(?:css|js)|media\/[a-z]+\.webp)$/.test(key),
      '静态目录出现非访客资源：' + key)
    assets.set(key, await readFile(path))
  }
  // 只提供构建清单中的资源，既不代理 API，也不回退到工作台或源码目录。
  server.on('request', (request, response) => {
    const key = request.url === '/' ? '/index.html' : request.url
    if (request.method !== 'GET' || !assets.has(key)) return response.writeHead(404).end()
    response.writeHead(200, { 'Content-Type': types[extname(key)] }).end(assets.get(key))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return 'http://127.0.0.1:' + server.address().port
}

async function visit(browser, origin, pages, width) {
  const page = await isolatedPage(browser, origin, width)
  const loaded = new Set()
  page.on('response', response => {
    const path = new URL(response.url()).pathname
    if (!response.ok()) errors.push(width + 'px 资源异常：' + response.status() + ' ' + path)
    if (path.startsWith('/assets/Booking-')) errors.push(width + 'px 纯静态页面加载了预约模块')
    if (response.headers()['content-type'] === 'image/webp') loaded.add(path)
  })
  page.on('requestfailed', request => errors.push(width + 'px 加载失败：' + request.resourceType()))
  async function check(current) {
    const region = page.getByRole('region', { name: current.name, exact: true })
    const name = current === pages[0] ? headline : current.name
    const heading = region.getByRole('heading', { name, exact: true })
    await heading.waitFor()
    assert.equal(await page.title(), current.name + ' · ' + brand)
    assert.equal(await page.locator('form, input, .yk-canvas-missing').count(), 0)
    const cover = await heading.evaluate(el => getComputedStyle(el.closest('.yk-canvas-section')).backgroundImage)
    assert(cover.includes(origin + '/media/hero.webp'), current.name + ' 未使用随包封面')
    const fits = await region.evaluate(root => document.documentElement.scrollWidth <= innerWidth &&
      [...root.querySelectorAll('button, [role="heading"], img')].every(el => {
        const box = el.getBoundingClientRect()
        return box.left >= -1 && box.right <= innerWidth + 1 && box.width > 0 && box.height > 0
      }))
    assert(fits, width + 'px ' + current.name + ' 存在溢出或不可见内容')
  }
  await page.goto(origin)
  await page.getByRole('heading', { name: headline, exact: true }).waitFor()
  await page.waitForFunction(() => performance.getEntriesByName(location.origin + '/media/hero.webp').length > 0)
  await page.evaluate(async () => {
    const cover = new Image()
    cover.src = '/media/hero.webp'
    await cover.decode()
  })
  const [first, second] = await Promise.all(['木色室内', '庭院与光线'].map(alt =>
    page.getByAltText(alt, { exact: true }).evaluate(async image => {
      await image.decode()
      return image.getBoundingClientRect().toJSON()
    }),
  ))
  await check(pages[0])
  assert(width <= 700 ? first.bottom <= second.top : first.right <= second.left, width + 'px 图库排列异常')
  assert.deepEqual([...loaded].sort(), ['/media/cabin.webp', '/media/hero.webp', '/media/museum.webp'])
  for (const current of [...pages.slice(1), pages[0]]) {
    // 首页的首屏按钮与导航中的「产品系列」同名，导航在前。
    const target = button(page, current.name).first()
    if (current === pages[1]) {
      await page.keyboard.press('Tab')
      await page.keyboard.press('Tab')
      assert(await target.evaluate(el => document.activeElement === el), '键盘无法到达产品系列导航')
      await page.keyboard.press('Enter')
    } else await target.click()
    await check(current)
    assert.equal(new URL(page.url()).hash, '#/page/' + encodeURIComponent(current.id))
    if (current === pages[1]) {
      await page.reload()
      await check(current)
    }
  }
  assert.equal((await page.context().cookies()).length, 0)
  assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0)
  await page.close()
}

const server = createServer()
let browser
try {
  browser = await chromium.launch()
  await download(browser)
  const pages = await unpack()
  build()
  const origin = await serve(server)
  await Promise.all([320, 1440].map(width => visit(browser, origin, pages, width)))
  assert.deepEqual(errors, [])
  console.log('静态站验收通过：320px、1440px 四页导航、键盘切页、深链刷新、图片和布局，无 Studio 或业务请求')
} finally {
  try {
    await browser?.close()
  } finally {
    if (server.listening) await new Promise(resolve => server.close(resolve))
    await rm(folder, { recursive: true, force: true })
  }
}
