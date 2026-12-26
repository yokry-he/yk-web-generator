// node scripts/acceptance/studio-p10.mjs；只使用本机演示、npm 缓存和临时工程。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const demo = 'http://localhost:5182'
const feed = '/api/public/datasets/devices'
const admin = { label: '后台管理', name: '光栈设备管理', pages: ['设备台账', '借用申请', '领还指南'] }
const blog = { label: '内容博客', name: '折页志', pages: ['本期目录', '庭院里的钟', '窗边一米'] }
const button = (page, name) => page.getByRole('button', { name, exact: true })
const json = async path => JSON.parse(await readFile(path, 'utf8'))

async function isolated(browser, origin, run, mock) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', reducedMotion: 'reduce',
  })
  const errors = []
  try {
    context.setDefaultTimeout(15000)
    await context.routeWebSocket('**/*', socket => {
      const url = new URL(socket.url())
      if (origin === demo && url.origin === 'ws://localhost:5182' && url.pathname === '/') {
        socket.connectToServer()
      } else {
        errors.push('意外的 WebSocket 连接')
        return socket.close()
      }
    })
    await context.route('**/*', async route => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin === origin && request.method() === 'GET') {
        if (mock && request.url() === origin + feed) {
          const headers = await request.allHeaders()
          if (headers.cookie || headers.authorization || headers.referer) errors.push('公开数据请求携带身份或来源')
          return route.fulfill(mock())
        }
        if (!/^\/api(?:\/|$)/.test(url.pathname)) return route.continue()
      }
      errors.push('拦截意外请求：' + request.method() + ' ' + request.resourceType())
      return route.abort()
    })
    const page = await context.newPage()
    page.on('pageerror', error => errors.push(error.message))
    page.on('response', response => {
      if (!response.ok() && !(mock && response.url() === origin + feed)) {
        errors.push('资源加载失败：' + response.status() + ' ' + response.request().resourceType())
      }
    })
    const result = await run(page)
    assert.deepEqual(errors, [])
    return result
  } finally {
    await context.close()
  }
}

async function download(browser, template, archive) {
  return isolated(browser, demo, async page => {
    await page.goto(demo + '/p1/#/resources')
    await button(page, '创建' + template.label + '案例').click()
    await page.locator('.design-status').filter({ hasText: '已保存' }).waitFor()
    await button(page, '返回项目').click()
    await button(page, '交付工程').waitFor()
    await page.reload()
    await button(page, '交付工程').click()
    await page.getByText(template === admin ? '表单收件' : '纯静态', { exact: true }).waitFor()
    const [file] = await Promise.all([page.waitForEvent('download'), button(page, '下载源码包').click()])
    await file.saveAs(archive)
    return new URL(page.url()).hash.split('/').at(-1)
  })
}

function unpack(folder, archive) {
  const tar = flag => execFileSync('tar', [flag, archive], { cwd: folder, encoding: 'utf8' }).trim().split('\n')
  const names = tar('-tzf')
  assert.equal(new Set(names).size, names.length, '交付包存在重名文件')
  assert(names.every(name => /^studio-site\/(?:[\w-]+\/)*(?:[\w-][\w.-]*|\.gitignore)$/.test(name)), '非法归档路径')
  assert(tar('-tvzf').every(line => line.startsWith('-')), '交付包应仅包含普通文件')
  tar('-xzf')
  return join(folder, 'studio-site')
}

function build(folder, site, install) {
  // 不传入工作台凭据，不允许 npm 在缓存缺失时回源。
  const env = {
    PATH: process.env.PATH, HOME: folder, TMPDIR: folder,
    npm_config_offline: 'true', npm_config_update_notifier: 'false', npm_config_logs_dir: folder,
    npm_config_cache: process.env.npm_config_cache ?? join(homedir(), '.npm'),
  }
  const npm = args => execFileSync('npm', args, { cwd: site, env, stdio: 'inherit', timeout: 150000 })
  if (install) npm(['ci', '--offline', '--no-fund', '--no-audit'])
  npm(['run', 'build'])
}

async function visit(browser, site, run, mock) {
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp' }
  const server = createServer(async (req, res) => {
    const path = req.url === '/' ? '/index.html' : req.url
    if (req.method !== 'GET' || !/^\/(?:index\.html|assets\/[\w.-]+\.(?:css|js)|media\/[a-z]+\.webp)$/.test(path))
      return res.writeHead(404).end()
    try {
      const body = await readFile(join(site, 'server/dist', path))
      res.writeHead(200, { 'Content-Type': types[extname(path)] }).end(body)
    } catch (error) {
      res.writeHead(error.code === 'ENOENT' ? 404 : 500).end()
    }
  })
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const origin = 'http://127.0.0.1:' + server.address().port
    await isolated(browser, origin, async page => {
      await page.goto(origin)
      await run(page)
    }, mock)
  } finally {
    if (server.listening) await new Promise(resolve => server.close(resolve))
  }
}

async function checkPage(page, name) {
  await page.getByRole('region', { name, exact: true }).waitFor()
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + ' 横向溢出')
  assert.equal(await page.locator('.yk-canvas-missing').count(), 0)
}

async function readBlog(page) {
  for (const width of [1440, 320]) {
    await page.setViewportSize({ width, height: 820 })
    await checkPage(page, '本期目录')
    const pictures = await page.locator('img').evaluateAll(async images => {
      await Promise.all(images.map(image => image.decode()))
      return images.map(image => new URL(image.src).pathname).sort()
    })
    assert.deepEqual(pictures, ['/media/cabin.webp', '/media/museum.webp'])
    await button(page, '阅读全文：庭院里的钟').click()
    await checkPage(page, '庭院里的钟')
    await button(page, '观察练习').click()
    await page.getByText(/把纸放在同一个位置/).waitFor()
    await button(page, '继续阅读：窗边一米').click()
    await checkPage(page, '窗边一米')
    await page.reload()
    await page.getByText(/第三次只挪了一米/).waitFor()
    await button(page, '本期目录').click()
  }
}

function layers(nodes) {
  return nodes.flatMap(node => [node, ...layers(node.children)])
}

async function checkRows(page, rows) {
  const table = page.getByRole('table', { name: '表格' })
  await table.waitFor()
  assert.deepEqual(await table.locator('thead th').allTextContents(), ['编号与名称', '状态'])
  const values = await table.locator('tbody tr').evaluateAll(list =>
    list.map(row => Array.from(row.cells, cell => cell.textContent.trim())))
  assert.deepEqual(values, rows)
}

async function verifyAdmin(browser, folder, site, config) {
  const [table] = layers(config.design.pages[0].nodes).filter(node => node.widget?.kind === 'table')
  const { items, dataset } = table.widget
  assert.equal(dataset.feed, undefined)
  const snapshot = items.map(item => [item.label, item.value])
  const first = snapshot.slice(0, dataset.pageSize)
  assert(first.length > 1 && snapshot.length > first.length)
  await visit(browser, site, async page => {
    await checkPage(page, '设备台账')
    await checkRows(page, first)
    assert.equal(await button(page, '刷新数据').count(), 0)
    await button(page, '新建借用申请').click()
    await checkPage(page, '借用申请')
    await page.getByRole('form', { name: '访客表单' }).waitFor()
    await button(page, '返回设备台账').click()
    await button(page, '查看领还指南').click()
    await checkPage(page, '领还指南')
  })
  console.log('后台管理：下载原包离线构建，台账、访客表单与领还指南均可打开，未请求公开数据')

  // 仅修改临时解压的设计配置，第二次使用同一工程、依赖和访客源码。
  dataset.feed = 'devices'
  await writeFile(join(site, 'src/site.json'), JSON.stringify(config, null, 2) + '\n')
  build(folder, site, false)
  const sample = [{ '编号与名称': '设备样品', '状态': '在库' }]
  let requests = 0
  const mock = () => ++requests === 2 ? { status: 503, json: [] } : { status: 200, json: sample }
  await visit(browser, site, async page => {
    const status = text => page.getByRole('status').filter({ hasText: text }).waitFor()
    await status('公开数据')
    assert.equal(requests, 1)
    await checkRows(page, [['设备样品', '在库']])
    await page.setViewportSize({ width: 320, height: 820 })
    await button(page, '刷新数据').click()
    // 先等失败反馈，避免把请求尚未返回时的首帧快照当成降级成功。
    await status('更新失败，显示发布快照')
    assert.equal(requests, 2)
    await checkPage(page, '设备台账')
    await checkRows(page, first)
    await button(page, '下一页').click()
    await checkRows(page, snapshot.slice(dataset.pageSize, dataset.pageSize * 2))
    await button(page, '刷新数据').click()
    await status('公开数据')
    await checkRows(page, [['设备样品', '在库']])
    assert.equal(requests, 3)
  }, mock)
  console.log('设备台账：同源 GET 返回两列样品；503 回退发布快照并分页；刷新恢复公开数据')
}

async function verify(browser, template) {
  const folder = await mkdtemp(join(tmpdir(), 'studio-p10-'))
  try {
    const archive = join(folder, 'source.tar.gz')
    const id = await download(browser, template, archive)
    const site = unpack(folder, archive)
    const delivery = await json(join(site, 'delivery.json'))
    assert.equal(delivery.projectId, id)
    assert(delivery.revision > 0)
    const config = await json(join(site, 'src/site.json'))
    assert.equal(config.name, template.name)
    assert.deepEqual(config.design.pages.map(page => page.name), template.pages)
    assert.deepEqual(await json(join(site, 'server/services.json')), { booking: false, forms: template === admin })
    build(folder, site, true)
    if (template === admin) return await verifyAdmin(browser, folder, site, config)
    await visit(browser, site, readBlog)
    console.log('内容博客：下载原包离线构建，桌面和手机三页阅读、图片解码、深链刷新通过')
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

const browser = await chromium.launch()
try {
  await verify(browser, blog)
  await verify(browser, admin)
} finally {
  await browser.close()
}
