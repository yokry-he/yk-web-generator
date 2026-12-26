// P1 单独开浏览器上下文，不携带用户会话，禁止访问业务接口。
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const origin = new URL(process.env.YK_STUDIO_ORIGIN || 'http://localhost:5182')
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname))
const url = new URL('/p1/', origin).href
const output = process.env.YK_UX_SCREENSHOTS
if (output) await mkdir(output, { recursive: true })
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text().slice(0, 160))
})
await page.route('**/api/**', (route) => {
  errors.push('不应请求业务 API：' + new URL(route.request().url()).pathname)
  return route.abort()
})
page.setDefaultTimeout(6000)
const btn = (name) => page.getByRole('button', { name, exact: true })
const link = (name) => page.getByRole('link', { name, exact: true })
const text = (label) => page.getByText(label, { exact: true })
const dialog = page.getByRole('dialog')
const radio = (name) => dialog.getByRole('radio', { name, exact: true })
const appearance = () => btn('外观与语言').click()
const prompt = page.locator('.yk-composer').getByRole('textbox')
const otherSearch = page.getByRole('textbox', { name: '搜索其他项目', exact: true })
const projectLinks = page.locator('.project-link')
const recentLinks = page.locator('.recent .project-link')
const otherLinks = page.locator('.card-grid:not(.recent) .project-link')
const heading = (name) => page.getByRole('heading', { name, exact: true }).waitFor()
const projectName = page.getByRole('textbox', { name: '项目名称' })
const goal = page.getByRole('textbox', { name: '项目目标' })
const attached = (selector) => page.locator(selector).first().waitFor({ state: 'attached' })
const close = async () => {
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
}
async function check(label) {
  await page.evaluate(() => document.fonts.ready)
  const issues = await page.evaluate(() => {
    const targets =
      'body, .shell, .toolbar, .navigation, .workspace-content, .page, .flow, .project-body, .project-cover, .plan, .section-line, .field, .project-meta, .actions, .filters, .template-picker, .studio-intro, .yk-composer, .yk-composer-row, .yk-composer-tools, .appearance-stack, .appearance-group, .yk-choice, .workspace-tabs, .gallery-caption'
    const overflow = [...document.querySelectorAll(targets)]
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => el.className)
    const composer = document.querySelector('.yk-composer')?.getBoundingClientRect()
    const submit = document.querySelector('.yk-composer-submit')?.getBoundingClientRect()
    const tools = document.querySelector('.yk-composer-tools')?.getBoundingClientRect()
    if (composer && submit && tools) {
      if (submit.right > composer.right || submit.bottom > composer.bottom)
        overflow.push('新建按钮超出输入框')
      if (tools.right > submit.left + 1 && tools.bottom > submit.top + 1)
        overflow.push('导入入口与新建按钮重叠')
    }
    const stage = document.querySelector('.recent .yk-orbit-stage')
    if (stage && recentCards().length === 3) {
      const area = stage.getBoundingClientRect()
      const cards = recentCards().sort((a, b) => a.left - b.left)
      const [left, center, right] = cards
      if (
        Math.abs(center.left + center.right - area.left - area.right) > 2 ||
        center.width <= Math.max(left.width, right.width) ||
        center.left - Math.max(left.left, area.left) < 32 ||
        Math.min(right.right, area.right) - center.right < 32
      ) {
        overflow.push('最近项目轮播未居中或两侧预览不可见')
      }
      const wings = [...stage.querySelectorAll('.yk-orbit-slide[data-current="false"]')]
      if (
        wings.some((wing) => {
          const matrix = new DOMMatrix(getComputedStyle(wing).transform)
          return matrix.m12 !== 0 || matrix.m13 !== 0 || matrix.m23 !== 0
        }) ||
        [left, right].some(
          (card) =>
            Math.abs(card.width / center.width - 0.76) > 0.01 ||
            Math.abs(card.top + card.bottom - center.top - center.bottom) > 2,
        )
      ) {
        overflow.push('最近项目侧卡倾斜、缩放或垂直对齐异常')
      }
      const front = stage.querySelector('.yk-orbit-slide[data-current="true"]')
      const layer = (el) => Number(getComputedStyle(el).zIndex)
      if (
        Math.min(left.right - center.left, center.right - right.left) < center.width * 0.15 ||
        wings.some(
          (wing) =>
            layer(wing) >= layer(front) ||
            getComputedStyle(wing.querySelector('.gallery-caption')).opacity !== '0',
        )
      ) {
        overflow.push('最近项目主卡未压住侧卡或侧卡文字未收起')
      }
      if (area.width > 960 && (left.left < area.left - 1 || right.right > area.right + 1)) {
        overflow.push('最近项目宽屏卡片被裁切')
      }
    }
    function recentCards() {
      return [...stage.querySelectorAll('.gallery-art')].map((el) => el.getBoundingClientRect())
    }
    const method = document.querySelector('.method-field')
    const workspace = document.querySelector('.workspace-content')
    const main = document.querySelector('.project-body, .library, .flow')?.getBoundingClientRect()
    if (workspace && main && workspace.clientWidth >= 900) {
      if (main.width < Math.min(workspace.clientWidth, 2240) * 0.9) overflow.push('主体没有随工作区展开')
    }
    const preview = document.querySelector('.project-cover')?.getBoundingClientRect()
    const plan = document.querySelector('.plan, .project-body > .form-stack')?.getBoundingClientRect()
    if (main && preview && plan) {
      if (main.width >= 900 && preview.left <= plan.right) overflow.push('宽屏蓝图与预览未分栏')
      if (main.width < 900 && preview.top <= plan.bottom) overflow.push('窄屏蓝图与预览未堆叠')
    }
    const name = document.querySelector('.name-field')
    if (method && name) {
      const bottom = Math.max(
        ...[...method.querySelectorAll('*')].map((el) => el.getBoundingClientRect().bottom),
      )
      if (bottom > name.getBoundingClientRect().top) overflow.push('项目名称被遮挡')
    }
    return overflow
  })
  assert.deepEqual(issues, [], label + ' ' + issues.join('、'))
  if (output) await page.screenshot({ path: resolve(output, 'p1-' + label + '.png'), animations: 'disabled' })
}
async function waitForSlide(index, screen = page) {
  await screen.waitForFunction((index) => {
    const slide = document.querySelector('.recent [data-current="true"]')
    return (
      Number(slide?.dataset.orbitIndex) === index && Number(slide.style.getPropertyValue('--orbit-x')) === 0
    )
  }, index)
}

async function checkTouchCarousel() {
  const touch = await browser.newPage({
    viewport: { width: 390, height: 760 },
    isMobile: true,
    hasTouch: true,
  })
  touch.setDefaultTimeout(6000)
  await touch.route('**/api/**', (route) => {
    errors.push('触屏轮播不应请求业务 API')
    return route.abort()
  })
  await touch.goto(url)
  const frontArt = touch.locator('.recent [data-current="true"] .gallery-art')
  const cdp = await touch.context().newCDPSession(touch)
  // 用真实的触摸输入覆盖子链接隐式捕获指针、再交给轮播容器的过程。
  async function swipe(dx, dy) {
    const box = await frontArt.boundingBox()
    const send = (type, t) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints:
          type === 'touchEnd'
            ? []
            : [{ x: box.x + box.width / 2 + t * dx, y: box.y + box.height / 2 + t * dy }],
      })
    await send('touchStart', 0)
    for (let i = 1; i <= 8; i++) await send('touchMove', i / 8)
    await send('touchEnd', 1)
  }
  await waitForSlide(0, touch)
  await swipe(-112, 0)
  await waitForSlide(1, touch)
  await swipe(0, -120)
  await touch.waitForFunction(() => document.querySelector('.workspace-content').scrollTop > 0)
  await waitForSlide(1, touch)
  await touch.close()
}

// 用浏览器实际变换矩阵检查首尾交接，防止序号正确但画面反转。
async function checkWrap(direction) {
  const from = direction === 1 ? 2 : 0
  const to = direction === 1 ? 0 : 2
  await waitForSlide(from)
  const samples = await page.locator('.recent').evaluate(async (carousel, direction) => {
    const slides = carousel.querySelectorAll('.yk-orbit-slide')
    const x = (el) => new DOMMatrix(getComputedStyle(el).transform).m41
    const outgoing = slides[direction === 1 ? 2 : 0]
    const incoming = slides[direction === 1 ? 0 : 2]
    const positions = [[x(outgoing), x(incoming)]]
    const buttons = carousel.querySelectorAll('.yk-orbit-controls .icon-tool')
    buttons[direction === 1 ? 1 : 0].click()
    for (let i = 0; i < 100; i++) {
      await new Promise(requestAnimationFrame)
      positions.push([x(outgoing), x(incoming)])
      if (incoming.dataset.current === 'true' && x(incoming) === 0) break
    }
    return positions
  }, direction)
  assert.ok(samples.length > 2, '缺少旋转中间帧')
  for (let i = 1; i < samples.length; i++) {
    for (const axis of [0, 1]) {
      assert.ok((samples[i][axis] - samples[i - 1][axis]) * direction <= 0.1, '首尾交接出现反向运动')
    }
  }
  await waitForSlide(to)
}

async function verifyFocus(label) {
  await page.waitForFunction((label) => document.activeElement?.getAttribute('aria-label') === label, label)
}
async function discardDraft() {
  await btn('放弃草稿').click()
  await dialog.getByRole('button', { name: '放弃草稿' }).click()
  await heading('最近打开')
}
async function changeLanguage(name, locale) {
  await dialog.locator('.appearance-language').click()
  await page.locator('.appearance-language').filter({ hasText: name }).click()
  await attached('html[lang="' + locale + '"]')
}
try {
  await page.goto(url)
  await heading('最近打开')
  await attached('html[data-palette="peach-apricot"] .layout-top')
  await heading('今天想做点什么？')
  assert.equal(await btn('外观与语言').count(), 1)
  assert.equal(await recentLinks.count(), 3)
  assert.equal(await otherLinks.count(), 4)
  assert.equal(new Set(await projectLinks.evaluateAll((links) => links.map((link) => link.href))).size, 7)
  await check('home')
  await btn('上一个项目').click()
  await checkWrap(1)
  await checkWrap(-1)
  await btn('下一个项目').click()
  await waitForSlide(0)
  await page.locator('.recent [data-orbit-index="1"]').click()
  await waitForSlide(1)
  await btn('上一个项目').press('ArrowLeft')
  await waitForSlide(0)
  await btn('Mori 咖啡预约 · 更多操作').click()
  await text('重命名').waitFor()
  await page.keyboard.press('Escape')
  await appearance()
  await page.locator('#studio-appearance').waitFor()
  const colors = await dialog
    .locator('.yk-choice-swatches .yk-choice-body')
    .evaluateAll((items) => items.map((item) => item.firstElementChild?.getBoundingClientRect().width ?? 0))
  assert.equal(colors.length, 10)
  assert.ok(
    colors.every((width) => width >= 20),
    '色板必须可见',
  )
  await check('home-appearance')
  await radio('侧栏').click()
  await close()
  await check('home-sidebar')
  await appearance()
  await radio('图标轨').click()
  await close()
  await check('home-rail')

  // 窄栏的提示和子菜单互斥，菜单跨过浮层间隙后仍可选；回车仍可进入父路由。
  const rail = page.locator('.layout-rail .navigation')
  const railLink = (name) => rail.getByRole('link', { name, exact: true })
  const hint = (name) => page.getByRole('tooltip').filter({ hasText: name })
  for (const name of ['工作台', '全部项目', '已归档', '工作区设置', '资源库']) {
    const target = name === '工作区设置' ? btn(name) : railLink(name)
    await target.hover()
    await hint(name).first().waitFor()
    assert.equal(await target.getAttribute('title'), null)
  }
  await page.keyboard.press('Escape')
  await hint('资源库').first().waitFor({ state: 'hidden' })
  await railLink('工作台').hover()
  await railLink('我的收藏').hover()
  await railLink('资源库').hover()
  await hint('资源库').first().waitFor()
  // 从可见文字向外找首个不透明背景，验证最终渲染效果，避免依赖组件库的内部类名。
  const checkHintColor = async (label) => {
    const tip = hint(label).first()
    await tip.waitFor()
    const colors = await tip.evaluate((el) => {
      const root = getComputedStyle(document.documentElement)
      const rgb = (token) => {
        const hex = root.getPropertyValue(token).trim()
        return 'rgb(' + [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ') + ')'
      }
      let panel = el
      while (panel && getComputedStyle(panel).backgroundColor === 'rgba(0, 0, 0, 0)')
        panel = panel.parentElement
      return {
        expected: [rgb('--tooltip-surface'), rgb('--tooltip-text')],
        rendered: [getComputedStyle(panel).backgroundColor, getComputedStyle(el).color],
      }
    })
    assert.deepEqual(colors.rendered, colors.expected)
    return colors.rendered[0]
  }
  const warmHint = await checkHintColor('资源库')
  await check('rail-tooltip')
  await page.keyboard.press('Escape')
  await hint('资源库').first().waitFor({ state: 'hidden' })
  const favorites = railLink('我的收藏')
  const submenu = page.getByRole('menu', { name: '我的收藏' })
  await favorites.hover()
  await submenu.waitFor()
  assert.equal(await submenu.getByRole('menuitem').count(), 3)
  await hint('我的收藏').first().waitFor({ state: 'hidden' })
  const firstFavorite = submenu.getByRole('menuitem', { name: 'Mori 咖啡预约' })
  await firstFavorite.hover()
  await check('rail-menu')
  const menuBounds = await submenu.boundingBox()
  assert.ok(
    menuBounds.width >= 216 && menuBounds.x >= (await rail.boundingBox()).width,
    JSON.stringify(menuBounds),
  )
  const icon = await firstFavorite.locator('.rail-project-mark').boundingBox()
  const title = await firstFavorite.locator('.rail-project-name').boundingBox()
  assert.ok(icon.x + icon.width + 3 <= title.x, '子菜单图标不能挤压项目名称')
  await firstFavorite.click()
  // 键盘独立测试时，将鼠标移出浮层，以免再次展开时指针预选第一项。
  await page.mouse.move(700, 80)
  await heading('Mori 咖啡预约')
  await submenu.waitFor({ state: 'hidden' })
  await railLink('全部项目').focus()
  await page.keyboard.press('Tab')
  await submenu.waitFor()
  await page.keyboard.press('Escape')
  await submenu.waitFor({ state: 'hidden' })
  await verifyFocus('我的收藏')
  await page.keyboard.press('Enter')
  await heading('我的收藏')
  await railLink('全部项目').focus()
  await page.keyboard.press('Tab')
  await submenu.waitFor()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await heading('Mori 咖啡预约')
  await railLink('工作台').click()
  await heading('最近打开')
  await appearance()
  await radio('晨雾天蓝').click()
  await close()
  await railLink('资源库').hover()
  const blueHint = await checkHintColor('资源库')
  assert.notEqual(blueHint, warmHint)
  await check('rail-tooltip-blue')
  await appearance()
  await radio('深色').click()
  await close()
  await railLink('资源库').hover()
  assert.notEqual(await checkHintColor('资源库'), blueHint)
  await check('rail-tooltip-dark')
  await appearance()
  await radio('顶栏').click()
  await radio('跟随系统').click()
  await page.emulateMedia({ colorScheme: 'dark' })
  await attached('html[data-theme="ink"][data-mode="system"]')
  await page.emulateMedia({ colorScheme: 'light' })
  await attached('html[data-theme="paper"][data-mode="system"]')
  await radio('背景图').click()
  const upload = dialog.locator('.appearance-wallpaper input[type="file"]')
  await upload.setInputFiles({ name: '错误.png', mimeType: 'image/png', buffer: Buffer.from('invalid') })
  await dialog.getByRole('alert').waitFor()
  await upload.setInputFiles(resolve('frontend/p1/assets/knowledge.webp'))
  await page.waitForFunction(() =>
    document.documentElement.style.getPropertyValue('--wallpaper').includes('data:image/jpeg'),
  )
  await btn('按配图取色').click()
  await text('来自配图').first().waitFor()
  await close()
  await check('wallpaper')
  await appearance()
  await btn('恢复默认').click()
  await close()
  await page.setViewportSize({ width: 390, height: 844 })
  await attached('.layout-mobile')
  await check('home-phone')
  const front = await page.locator('.recent [data-current="true"] .gallery-art').boundingBox()
  const x = front.x + front.width / 2
  const y = front.y + front.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - 105, y, { steps: 8 })
  await page.mouse.up()
  await waitForSlide(1)
  await heading('最近打开')
  await btn('上一个项目').click()
  await waitForSlide(0)
  await page.setViewportSize({ width: 1440, height: 900 })
  await attached('.layout-top')

  // 其他项目只筛选最近打开以外的内容，搜索无结果时仍能继续上次的工作。
  await otherSearch.fill('Orbit')
  await link('Orbit 团队协作').waitFor()
  assert.equal(await otherLinks.count(), 1)
  await otherSearch.fill('没有此项目-123')
  await text('没有匹配的项目').waitFor()
  assert.equal(await recentLinks.count(), 3)
  await btn('清除筛选').click()
  assert.equal(await otherSearch.inputValue(), '')
  assert.equal(await otherLinks.count(), 4)

  // 布局和语言切换不能重挂载工作台，用户尚未提交的内容应保持原样。
  const brief = '春季课程预约\n用户可在线预约课程'
  const file = page.locator('.yk-composer input[type="file"]')
  await prompt.fill('春季课程预约')
  await file.setInputFiles({ name: '超长.txt', mimeType: 'text/plain', buffer: Buffer.from('a'.repeat(601)) })
  await page.locator('.brief-error').waitFor()
  assert.equal(await prompt.inputValue(), '春季课程预约')
  await file.setInputFiles({
    name: '课程.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('用户可在线预约课程'),
  })
  await page.locator('.brief-error').waitFor({ state: 'hidden' })
  assert.equal(await prompt.inputValue(), brief)
  await appearance()
  await radio('顶栏').press('ArrowRight')
  await attached('.layout-rail')
  assert.equal(await radio('图标轨').getAttribute('aria-checked'), 'true')
  await changeLanguage('English', 'en')
  await close()
  await heading('What will you build today?')
  assert.equal(await prompt.inputValue(), brief)
  await check('home-rail-en')
  await railLink('Resources').hover()
  await hint('Resources').first().waitFor()
  await btn('Appearance and language').click()
  await changeLanguage('日本語', 'ja')
  await close()
  await heading('今日は何を作りますか？')
  await btn('外観と言語').click()
  await changeLanguage('简体中文', 'zh-CN')
  await radio('顶栏').click()
  await close()
  await verifyFocus('外观与语言')
  assert.equal(await prompt.inputValue(), brief)
  await prompt.press('Control+Enter')
  await projectName.waitFor()
  assert.equal(await projectName.inputValue(), '春季课程预约')
  assert.equal(await goal.inputValue(), brief)
  await discardDraft()
  await page.setViewportSize({ width: 1800, height: 1038 })
  await btn('下一个项目').click()
  await waitForSlide(1)
  await link('继续工作 · Pulse 运营看板').click()
  await heading('Pulse 运营看板')
  await check('project-top-wide')
  await btn('编辑蓝图').click()
  await check('edit-top-wide')
  await page.setViewportSize({ width: 320, height: 780 })
  await attached('.layout-mobile')
  await check('edit-mobile')
  await btn('取消').click()
  await check('project-mobile')
  await page.setViewportSize({ width: 1440, height: 900 })
  await attached('.layout-top')
  await appearance()
  await radio('侧栏').click()
  await attached('.layout-sidebar')
  await close()
  await check('project-sidebar')
  await page.locator('.back-link').click()
  await heading('最近打开')
  await page.locator('.recent-heading').getByRole('link', { name: '全部项目' }).click()
  await heading('全部项目')
  await btn('排序').click()
  await text('名称排序').click()
  await btn('项目类型').click()
  await text('品牌官网').last().click()
  assert.equal(await projectLinks.count(), 2)
  await btn('网格视图').click()
  assert.equal(await page.locator('.card-grid:not(.recent) .project-card').count(), 2)
  await appearance()
  await radio('图标轨').click()
  await radio('晴空薄荷').click()
  await attached('html[data-palette="sky-mint"] .layout-rail')
  await close()
  await verifyFocus('外观与语言')
  await attached('html[data-palette="sky-mint"] .layout-rail')
  await appearance()
  await radio('顶栏').click()
  await radio('深色').click()
  await btn('页面质感').click()
  await radio('紧凑').click()
  await attached('html[data-mode="dark"][data-density="compact"] .layout-top')
  await check('drawer')
  await btn('关闭').click()
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await otherLinks.count(), 2)
  await page.reload()
  await attached('html[data-mode="dark"][data-density="compact"][data-palette="sky-mint"] .layout-top')
  await link('我的收藏').click()
  await heading('我的收藏')
  await appearance()
  await btn('恢复默认').click()
  await attached(
    'html[data-mode="light"][data-density="comfortable"][data-palette="peach-apricot"] .layout-top',
  )
  await close()
  await link('全部项目').click()
  await heading('全部项目')
  await page.keyboard.press('Control+k')
  await verifyFocus('搜索项目或资源')
  const selected = dialog.getByRole('option', { selected: true })
  const initial = await selected.getAttribute('id')
  await page.keyboard.press('ArrowDown')
  assert.notEqual(await selected.getAttribute('id'), initial)
  await page.keyboard.press('ArrowUp')
  assert.equal(await selected.getAttribute('id'), initial)
  await page.keyboard.type('Mori')
  await page.keyboard.press('Enter')
  await heading('Mori 咖啡预约')
  await btn('编辑蓝图').click()
  await page.locator('textarea').last().fill('当日预约不得超过 12 人')
  await btn('保存').click()
  await text('当日预约不得超过 12 人').waitFor()
  await link('全部项目').click()
  await btn('Mori 咖啡预约 · 更多操作').click()
  await text('归档项目').click()
  await btn('归档项目').click()
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await projectLinks.count(), 6)
  await btn('个人偏好').click()
  await text('已归档').click()
  await heading('已归档')
  await btn('Mori 咖啡预约 · 更多操作').click()
  await text('恢复').click()
  await text('暂无归档项目').waitFor()
  await btn('切换工作区').click()
  await text('个人工作区').click()
  await heading('创建第一个项目')
  await check('first')
  await appearance()
  await radio('图标轨').click()
  await close()
  await favorites.hover()
  await hint('我的收藏').first().waitFor()
  assert.equal(await submenu.count(), 0)
  await appearance()
  await radio('顶栏').click()
  await close()
  await btn('新建项目').click()
  await btn('下一步').click()
  await text('请填写项目名称').waitFor()
  await projectName.fill('春日预约')
  await goal.fill('到店预约和顾客核销')
  await page.locator('.back-link').click()
  await page.reload()
  await btn('继续创建').click()
  assert.equal(await projectName.inputValue(), '春日预约')
  await btn('下一步').click()
  await text('预约日历').waitFor()
  await page.reload()
  await text('预约日历').waitFor()
  await check('plan')
  await btn('新建项目').click()
  await heading('春日预约')
  await link('资源库').click()
  await text('家居品牌官网').click()
  assert.equal(await projectName.inputValue(), '家居品牌官网')
  await btn('下一步').click()
  await btn('新建项目').click()
  await heading('家居品牌官网')
  await text('产品系列').waitFor()
  for (const method of ['手动配置', '空白项目']) {
    await link('全部项目').click()
    await btn('新建项目').click()
    await text(method).click()
    await projectName.fill(method + '示例')
    await btn('下一步').click()
    await btn('新建项目').click()
    await heading(method + '示例')
  }
  await link('全部项目').click()
  assert.equal(await projectLinks.count(), 4)
  await btn('切换工作区').click()
  await text('示例工作区').click()
  await heading('最近打开')
  assert.equal(await projectLinks.count(), 7)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await attached('html[data-motion="reduce"]')
  await btn('上一个项目').click()
  await waitForSlide(2)
  await btn('下一个项目').click()
  await waitForSlide(0)
  for (const width of [1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 780 })
    await page.waitForFunction(
      (mobile) => !!document.querySelector('.layout-mobile') === mobile,
      width <= 980,
    )
    await check('home-' + width)
    if (width <= 980) {
      await btn('展开导航').click()
      await link('我的收藏').waitFor()
      await check('menu-' + width)
      await close()
      await verifyFocus('展开导航')
    }
    await btn('新建项目').click()
    await projectName.waitFor()
    await check('create-' + width)
    await discardDraft()
  }
  await appearance()
  await radio('樱雾粉霞').click()
  await attached('html[data-palette="sakura-mist"]')
  await check('appearance-mobile')
  await close()
  await page.goto(url + '#/project/missing')
  await link('返回工作台').click()
  await heading('最近打开')
  await checkTouchCarousel()
  assert.deepEqual(errors, [])
  // 新上下文触发真实的异步分包加载，确保失败不会覆盖工作台或已保存数据。
  const offline = await browser.newPage()
  offline.setDefaultTimeout(6000)
  await offline.route(
    /\/p1\/Create\.vue|\/assets\/Create-.*\.js/,
    async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 480))
      await route.abort('failed')
    },
    { times: 1 },
  )
  await offline.goto(url)
  await offline.getByRole('button', { name: '新建项目' }).click()
  await offline.getByText('正在打开…').waitFor()
  await offline.getByRole('button', { name: '重新加载' }).click()
  await offline.getByRole('textbox', { name: '项目名称' }).waitFor()
  await offline.close()
  const badData = await browser.newPage()
  await badData.addInitScript(() => localStorage.setItem('yk-p1-design-v1', '{'))
  await badData.goto(url)
  await badData.getByText('浏览器无法保存', { exact: false }).waitFor({ timeout: 6000 })
  assert.equal(await badData.evaluate(() => localStorage.getItem('yk-p1-design-v1')), '{')
  await badData.close()
  console.log(
    'P1 工作台通过：4 种创建方式、草稿、编辑、搜索、收藏视图、归档恢复、工作区隔离、需求预填、三种布局、中英日切换、外观持久化、键盘、轮播透视及首尾方向、触屏滑动、320–1800px；无业务接口请求。',
  )
} finally {
  await browser.close()
}
