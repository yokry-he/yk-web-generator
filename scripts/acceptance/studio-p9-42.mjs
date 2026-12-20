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
    viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', reducedMotion: 'reduce', ...options,
  })
  context.setDefaultTimeout(8000)
  context.on('page', page => page.on('pageerror', error => errors.push(error.message)))
  // 并行编辑的 HMR 不应替换验收页面；提案只走手动导入。
  await context.routeWebSocket('**/*', () => {})
  await context.addInitScript(() => Object.defineProperty(window, 'LanguageModel', { value: undefined }))
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    if (route.request().method() === 'GET' && url.origin === origin && !url.pathname.startsWith('/api/')) return route.continue()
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
    const project = makeProject('周末版画工作坊', 2, 'custom', 0, 'v2', true)
    const node = (id, kind, text, extra = {}) => ({ id, kind, text, style: {}, children: [], ...extra })
    const heading = node('headline', 'heading', '周末活动', {
      style: { fontSize: 40, weight: 700, color: '#1a3545' },
      tablet: { fontSize: 32 }, mobile: { fontSize: 24 },
    })
    const hours = node('hours', 'text', '周六 10:00 开始，含工具、纸张及两次试印。', {
      style: { fontSize: 19, lineHeight: 1.4, color: '#304052' },
      mobile: { fontSize: 15 },
      textRuns: [
        { start: 0, end: 2, style: { weight: 700, color: '#944422' } },
        { start: 3, end: 8, style: { fontFamily: 'mono', background: '#fff2c0', textDecoration: 'underline' } },
      ],
    })
    const workshop = node('workshop', 'section', '课程安排', {
      style: {
        padding: 20, gap: 12, borderWidth: 2, borderColor: '#567866', borderLeftWidth: 4,
        radius: 16, radiusTopRight: 4, background: '#f5fffc', gradientAngle: 120,
        gradientMiddle: '#dce8fd', gradientStop: 42, gradientEnd: '#edfbef',
      },
      mobile: { padding: 12, radiusTopRight: 0 },
      children: [node('session', 'heading', '木刻入门', { style: { fontSize: 22 } }), hours],
    })
    const booking = node('booking', 'section', '报名', {
      style: { padding: 16, gap: 12, background: '#fff7eb', radius: 10 },
      children: [
        node('price', 'text', '每场限 8 人'),
        node('toggle', 'button', '参加须知', { steps: [{ action: 'toggle', target: 'notice' }] }),
        node('notice', 'section', '须知', {
          hidden: true, style: { padding: 8 },
          children: [node('note', 'text', '请提前十分钟到场签到。')],
        }),
      ],
    })
    const grid = node('courses', 'section', '场次', {
      style: { columns: 2, track1: 3, track2: 2, gap: 24 },
      tablet: { track1: 2, gap: 16 }, mobile: { columns: 0, gap: 12 },
      children: [workshop, booking],
    })
    const shell = node('studio', 'section', '版画工作室', {
      style: { padding: 32, gap: 20 }, tablet: { padding: 24 }, mobile: { padding: 12 },
      children: [heading, grid],
    })
    project.pages = ['首页']
    project.design = {
      schemaVersion: 2, breakpoints: { mobile: 600, tablet: 960 },
      pages: [{ id: 'home', name: '首页', nodes: [shell] }],
    }
    validateBackup(project)
    if (!await persist(project)) throw new Error('无法保存隔离样本')
    return project.id
  })
  await page.reload()
  await page.goto(demo + '/p1/#/project/' + id)
  const button = name => page.getByRole('button', { name, exact: true })
  const click = name => button(name).click()
  const layer = id => page.locator('.design-sheet [data-node-id="' + id + '"]')
  await click('进入设计器')

  // 保留局部富文本和手机覆盖，同时替换段落样式。
  await layer('hours').click()
  await click('文字样式库')
  await click('预览文字样式：阅读正文')
  await click('应用文字样式')
  await button('应用文字样式').waitFor({ state: 'hidden' })
  assert.equal(await layer('hours').evaluate(el => getComputedStyle(el).fontSize), '16px')

  await layer('workshop').click({ position: { x: 10, y: 10 } })
  if (await button('多层阴影').getAttribute('aria-expanded') === 'false') await click('多层阴影')
  await click('添加阴影')
  await click('添加阴影')
  await page.getByRole('switch', { name: '内阴影', exact: true }).click()
  await click('上移阴影')
  const shadow = await layer('workshop').evaluate(el => getComputedStyle(el).boxShadow)
  assert.match(shadow, /inset, /)

  const title = layer('headline')
  await title.click({ button: 'right' })
  await page.locator('[data-canvas-key-scope]').getByText('改写文案', { exact: true }).click()
  await page.getByText('手动导入', { exact: true }).click()
  await page.getByLabel('改写要求', { exact: true }).fill('点明周末版画课程主题')
  await page.getByLabel('提案 JSON', { exact: true }).fill(JSON.stringify({
    changes: [{ key: 'T1', text: '周末版画工作坊' }],
  }))
  await click('审阅提案')
  await page.getByText('T1 · 标题', { exact: true }).click()
  assert.equal(await title.innerText(), '周末活动')
  await click('应用所选 · 1')
  await title.filter({ hasText: '周末版画工作坊' }).waitFor()
  await click('撤销')
  assert.equal(await title.innerText(), '周末活动')
  await click('重做')
  assert.equal(await title.innerText(), '周末版画工作坊')
  await page.locator('.design-status').filter({ hasText: '已保存' }).waitFor()
  await click('返回项目')
  const opened = context.waitForEvent('page')
  await page.getByRole('link', { name: '独立预览' }).click()
  const preview = await opened
  await preview.locator('.project-preview [data-node-id="workshop"]').waitFor()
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
      await page.locator('.site-body [data-node-id="workshop"]').waitFor()
    } finally {
      await recording.close()
    }
    return url
  } finally {
    await server?.close()
    process.chdir(cwd)
  }
}

async function measure(page) {
  return page.evaluate(async () => {
    await document.fonts.ready
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const box = el => {
      const { x, y, width, height } = el.getBoundingClientRect()
      return { x, y, width, height }
    }
    const read = el => {
      const css = getComputedStyle(el)
      const keys = [
        'display', 'gridTemplateColumns', 'rowGap', 'columnGap', 'padding', 'borderLeft', 'borderRadius',
        'backgroundColor', 'backgroundImage', 'boxShadow', 'fontSize', 'fontWeight', 'fontFamily',
        'lineHeight', 'textDecorationLine', 'color',
      ]
      return { ...box(el), ...Object.fromEntries(keys.map(key => [key, css[key]])) }
    }
    const nodes = {}
    for (const id of ['studio', 'headline', 'courses', 'workshop', 'session', 'hours', 'booking', 'price', 'toggle']) {
      const el = document.querySelector('[data-node-id="' + id + '"]')
      if (!el) throw Error('缺少图层：' + id)
      nodes[id] = { ...read(el), text: el.innerText }
    }
    const runs = Array.from(document.querySelectorAll('[data-node-id="hours"] .yk-canvas-run'),
      el => ({ text: el.innerText, ...read(el) }))
    return { nodes, runs, overflow: document.documentElement.scrollWidth > innerWidth }
  })
}

async function check(page) {
  const measurements = {}
  for (const width of [1440, 834, 320, 1024]) {
    await page.setViewportSize({ width, height: 900 })
    const mobile = width <= 600
    const desktop = width > 960
    const padding = desktop ? 32 : mobile ? 12 : 24
    const gap = desktop ? 24 : mobile ? 12 : 16
    await page.waitForFunction(padding => {
      const el = document.querySelector('[data-node-id="studio"]')
      return el && getComputedStyle(el).paddingLeft === padding + 'px'
    }, padding)
    const snapshot = await measure(page)
    const { nodes, runs, overflow } = snapshot
    const { headline, courses, workshop, hours, booking, session } = nodes
    const near = (value, target, name) =>
      assert.ok(Math.abs(value - target) < 1, width + 'px ' + name + '：' + value + '，预期 ' + target)
    assert.equal(overflow, false, width + 'px 横向溢出')
    for (const [key, node] of Object.entries(nodes)) {
      assert.ok(node.width > 0 && node.height > 0 && node.x >= -1 && node.x + node.width <= width + 1,
        width + 'px ' + key + ' 不可见或超出画布')
    }
    near(courses.width, width - 2 * padding, '网格可用宽度')
    near(courses.y, headline.y + headline.height + 20, '标题下间距')
    near(workshop.x, padding, '左侧卡片位置')
    near(workshop.width, mobile ? courses.width : (courses.width - gap) * (desktop ? 0.6 : 0.5), '第一轨宽度')
    near(booking.x + booking.width, width - padding, '右侧安全边距')
    near(booking.x, mobile ? padding : workshop.x + workshop.width + gap, '第二卡片横坐标')
    near(booking.y, mobile ? workshop.y + workshop.height + gap : workshop.y, '堆叠或同行')
    near(hours.x, workshop.x + 4 + (mobile ? 12 : 20), '嵌套正文左边距')
    near(hours.y, session.y + session.height + 12, '嵌套正文上间距')

    assert.equal(headline.text, '周末版画工作坊')
    assert.equal(headline.fontSize, desktop ? '40px' : mobile ? '24px' : '32px')
    assert.equal(hours.fontSize, mobile ? '15px' : '16px')
    near(parseFloat(hours.lineHeight), (mobile ? 15 : 16) * 1.8, '正文行高')
    assert.equal(runs.map(run => run.text).join(''), '周六 10:00 开始，含工具、纸张及两次试印。')
    assert.equal(runs[0].color, 'rgb(148, 68, 34)')
    assert.equal(runs[0].fontWeight, '700')
    const time = runs.find(run => run.text === '10:00')
    assert.match(time.fontFamily, /mono/i)
    assert.equal(time.backgroundColor, 'rgb(255, 242, 192)')
    assert.equal(time.textDecorationLine, 'underline')
    assert.match(workshop.backgroundImage, /^linear-gradient\(120deg, .*42%/)
    assert.equal(workshop.borderRadius, mobile ? '16px 0px 16px 16px' : '16px 4px 16px 16px')
    assert.match(workshop.boxShadow, /inset, /)
    measurements[width] = snapshot
  }
  const toggle = page.getByRole('button', { name: '参加须知', exact: true })
  const note = page.locator('[data-node-id="note"]')
  assert.equal(await note.isVisible(), false)
  await toggle.click()
  await note.waitFor()
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
  assert.equal(await note.innerText(), '请提前十分钟到场签到。')
  const rect = await note.boundingBox()
  const trigger = await toggle.boundingBox()
  assert.ok(rect.height > 0 && rect.y >= trigger.y + trigger.height)
  return { measurements, rect, trigger }
}

const dir = await mkdtemp(join(tmpdir(), 'studio-p9-42-'))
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
  console.log('P9.42 通过：嵌套网格、多层外观、文字样式与局部格式、手动提案、展开交互，独立预览与交付 HTML 三端离线一致。')
} finally {
  await browser.close()
  await rm(dir, { recursive: true, force: true })
}
