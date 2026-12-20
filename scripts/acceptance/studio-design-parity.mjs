// 仅连接 5182 演示和临时回环服务。P1 交付的是工程，离线回放包内 HTML 和模块，不伪造单文件导出。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, symlink } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const demo = 'http://localhost:5182'
const browser = await chromium.launch()
const errors = []
async function isolated(origin, options = {}) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', reducedMotion: 'no-preference', ...options,
  })
  context.setDefaultTimeout(8000)
  context.on('page', page => page.on('pageerror', error => errors.push(error.message)))
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin === origin && !url.pathname.startsWith('/api/')) return route.continue()
    errors.push('非预期请求：' + url.pathname)
    return route.abort()
  })
  return context
}

async function exportDemo() {
  const context = await isolated(demo)
  const page = await context.newPage()
  await page.goto(demo + '/p1/')
  await page.getByRole('button', { name: '新建项目', exact: true }).first().waitFor()
  const id = await page.evaluate(async () => {
    const { makeProject, persist } = await import('/p1/studio.ts')
    const { validateBackup } = await import('/p1/recovery/backup.ts')
    const project = makeProject('设计交付对照', 2, 'custom', 0, 'v2', true)
    const node = (id, kind, text, extra = {}) => ({ id, kind, text, style: {}, children: [], ...extra })
    const grid = node('cards', 'section', '服务', {
      style: { columns: 3, padding: 20, gap: 16 },
      tablet: { columns: 2, gap: 12 }, mobile: { columns: 2, padding: 10, gap: 8 },
      children: ['咨询', '设计', '交付'].map((name, index) =>
        node('card-' + index, 'text', name, { style: { padding: 8, background: '#eeeeee' } })),
    })
    const source = node('action', 'button', '收藏', {
      reusable: true,
      style: { background: '#122334', color: '#ffffff', buttonMode: 'toggle',
        selectedBackground: '#115533', disabledBackground: '#666666', fontSize: 18 },
      tablet: { fontSize: 16 }, mobile: { background: '#112233', fontSize: 14 },
      variants: [{ id: 'bright', name: '醒目', style: { background: '#3344aa', radius: 12 } }],
      motion: { trigger: 'click', clips: [
        { effect: 'rise', duration: 600, delay: 0, easing: 'ease-in' },
        { effect: 'pulse', duration: 800, delay: 200, easing: 'linear' },
      ] },
    })
    const copy = node('copy', 'instance', '', {
      sourceId: 'action', customText: '关注', variantId: 'bright',
      style: { radius: 6 }, mobile: { radius: 0 },
    })
    const disabled = node('disabled', 'instance', '', {
      sourceId: 'action', customText: '已结束', style: { buttonMode: 'disabled' },
    })
    const toggle = node('toggle', 'button', '查看详情', { steps: [
      { action: 'toggle', target: 'details' },
      { action: 'notice', target: '详情已展开', condition: { sectionId: 'details', state: 'visible' } },
    ] })
    const details = node('details', 'section', '详情', {
      hidden: true, children: [node('next', 'button', '继续', { href: '#end' })],
    })
    project.pages = ['首页', '完成页']
    project.design = {
      schemaVersion: 2, breakpoints: { mobile: 640, tablet: 900, stackAt: 480 },
      pages: [
        { id: 'home', name: '首页', nodes: [grid, source, copy, disabled, toggle, details] },
        { id: 'end', name: '完成页', nodes: [node('done', 'heading', '已完成')] },
      ],
    }
    validateBackup(project)
    if (!await persist(project)) throw new Error('无法保存隔离样本')
    return project.id
  })
  await page.reload()
  await page.goto(demo + '/p1/#/project/' + id)
  const opened = context.waitForEvent('page')
  await page.getByRole('link', { name: '独立预览' }).click()
  const preview = await opened
  await preview.locator('.project-preview [data-node-id="cards"]').waitFor()
  await page.getByRole('button', { name: '交付工程' }).click()
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: '下载源码包' }).click()
  return { preview, file: await (await pending).path() }
}

// 沿用包内 vite.config.mjs 的设计、素材和服务清单校验，仅借用本机同版本依赖。录制后关服再断网重开。
async function recordSite(file, dir) {
  const root = join(dir, 'studio-site')
  const har = join(dir, 'site.har')
  execFileSync('tar', ['-xf', file, '-C', dir, 'studio-site/src', 'studio-site/index.html',
    'studio-site/package.json', 'studio-site/vite.config.mjs', 'studio-site/server/forms.json',
    'studio-site/server/services.json'])
  const frontend = createRequire(new URL('../../frontend/package.json', import.meta.url))
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  for (const [name, version] of Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })) {
    const installed = frontend.resolve(name + '/package.json')
    assert.equal(frontend(installed).version, version, name + ' 与交付版本不符')
    const target = join(root, 'node_modules', name)
    await mkdir(dirname(target), { recursive: true })
    await symlink(dirname(installed), target, 'dir')
  }
  const cwd = process.cwd()
  let server
  try {
    process.chdir(root)
    server = await frontend('vite').createServer({
      root, cacheDir: join(dir, 'cache'), logLevel: 'error',
      server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
    })
    await server.listen()
    const url = 'http://127.0.0.1:' + server.httpServer.address().port
    const recording = await isolated(url, { recordHar: { path: har, mode: 'minimal', content: 'embed' } })
    try {
      const page = await recording.newPage()
      await page.goto(url + '/index.html')
      await page.locator('.site-body [data-node-id="cards"]').waitFor()
    } finally {
      await recording.close()
    }
    return url
  } finally {
    await server?.close()
    process.chdir(cwd)
  }
}

async function check(page) {
  const grid = page.locator('[data-node-id="cards"]')
  const copy = page.locator('[data-node-id="copy"] .yk-canvas-button')
  const button = name => page.getByRole('button', { name, exact: true })
  const paint = el => el.evaluate(node => getComputedStyle(node).backgroundColor)
  const measurements = {}
  // 500px 减两侧各 10px，恰好触发内容宽度 480px 的单列；反向拉宽也要恢复。
  for (const width of [1440, 901, 900, 641, 640, 501, 500, 320, 834]) {
    await page.setViewportSize({ width, height: 900 })
    const mobile = width <= 640
    const columns = width > 900 ? 3 : width > 500 ? 2 : 1
    const gap = width > 900 ? 16 : mobile ? 8 : 12
    const padding = mobile ? 10 : 20
    await page.waitForFunction(({ columns, gap }) => {
      const el = document.querySelector('[data-node-id="cards"]')
      return el && getComputedStyle(el).rowGap === gap + 'px' &&
        (columns === 1 ? el.dataset.flow === 'column' : Number(el.dataset.columns) === columns)
    }, { columns, gap })
    const boxes = await grid.locator(':scope > .yk-canvas-text').evaluateAll(items => items.map(el => {
      const { x, y, width, height } = el.getBoundingClientRect()
      return { x, y, width, height }
    }))
    assert.equal(boxes.length, 3)
    const cell = (width - 2 * padding - (columns - 1) * gap) / columns
    boxes.forEach((box, i) => {
      const x = padding + (i % columns) * (cell + gap)
      const y = padding + Math.floor(i / columns) * (boxes[0].height + gap)
      assert.ok(box.height > 0 && Math.abs(box.x - x) < 1 && Math.abs(box.y - y) < 1 &&
        Math.abs(box.width - cell) < 1, width + 'px 第 ' + (i + 1) + ' 项几何异常：' + JSON.stringify(box))
    })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    const style = await copy.evaluate(el => {
      const css = getComputedStyle(el)
      return [css.backgroundColor, css.borderTopLeftRadius, css.fontSize]
    })
    assert.deepEqual(style, ['rgb(51, 68, 170)', mobile ? '0px' : '6px', width > 900 ? '18px' : mobile ? '14px' : '16px'])
    measurements[width] = { boxes, style, button: await copy.boundingBox() }
  }
  assert.ok(await button('已结束').isDisabled())
  assert.equal(await paint(page.locator('[data-node-id="disabled"] .yk-canvas-button')), 'rgb(102, 102, 102)')
  await button('关注').click()
  assert.equal(await button('收藏').getAttribute('aria-pressed'), 'false')
  assert.equal(await button('关注').getAttribute('aria-pressed'), 'true')
  assert.equal(await paint(copy), 'rgb(17, 85, 51)')
  const frames = await copy.evaluate(el => {
    const animation = el.getAnimations().find(a => !(a instanceof CSSTransition))
    if (!animation) throw new Error('点击未触发实例动效')
    animation.pause()
    const keys = animation.effect.getKeyframes()
    animation.currentTime = 300
    const translate = getComputedStyle(el).translate
    animation.currentTime = 1200
    const scale = getComputedStyle(el).scale
    return { duration: animation.effect.getTiming().duration, translate, scale, keys }
  })
  assert.equal(frames.duration, 1600)
  assert.deepEqual(frames.keys.map(k => k.computedOffset), [0, 0.1875, 0.375, 0.5, 0.75, 1])
  assert.equal(frames.keys[0].easing, 'ease-in')
  assert.equal(frames.translate, '0px -12px')
  assert.equal(frames.scale, '1.045')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.waitForFunction(() => !document.querySelector('[data-node-id="copy"] .yk-canvas-button').getAnimations().length)
  await button('关注').press('Enter')
  assert.equal(await button('关注').getAttribute('aria-pressed'), 'false')
  assert.equal(await copy.evaluate(el => el.getAnimations().length), 0)
  assert.equal(await button('继续').isVisible(), false)
  await button('查看详情').press('Space')
  await page.getByText('详情已展开', { exact: true }).waitFor()
  assert.equal(await button('查看详情').getAttribute('aria-expanded'), 'true')
  await button('继续').click()
  await page.getByText('已完成', { exact: true }).waitFor()
  return { measurements, frames }
}

const dir = await mkdtemp(join(tmpdir(), 'studio-parity-'))
try {
  const { preview, file } = await exportDemo()
  const expected = await check(preview)
  const url = await recordSite(file, dir)
  const offline = await isolated(null, { offline: true })
  await offline.routeFromHAR(join(dir, 'site.har'), { notFound: 'fallback' })
  const page = await offline.newPage()
  await page.goto(url + '/index.html')
  assert.equal(await page.evaluate(() => navigator.onLine), false)
  assert.deepEqual(await check(page), expected)
  assert.deepEqual(errors, [])
  console.log('独立预览与交付工程 HTML 离线回放一致：三端九档、自动单列与恢复、变体、关键帧、减少动效、显隐及跨页。')
} finally {
  await browser.close()
  await rm(dir, { recursive: true, force: true })
}
