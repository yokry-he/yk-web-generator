// 用只读夹具打开真实抽屉；不依赖本机账号、模板库数据或后端服务。
import assert from 'node:assert/strict'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'
import zh from '../../frontend/src/i18n/locales/zh-CN.json' with { type: 'json' }

const origin = new URL(process.env.YK_APPEARANCE_ORIGIN || 'http://localhost:5180')
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname))
const template = {
  id: 'scope-check', familyId: 'test', label: '浮层回归夹具', status: 'published',
  compatibility: [], compatibleIndustries: [], requiredPresets: [], variables: [],
  optionalVariables: [], presets: [], themes: [], files: [], quality: [], tags: [],
}
const responses = {
  '/api/auth/session': {
    user: { id: 'fixture', displayName: '只读测试', status: 'active' },
    role: { id: 'reader', name: 'reader' }, permissions: [],
    expiresAt: '2099-01-01T00:00:00Z', csrfToken: 'fixture-only',
  },
  '/api/stacks': {
    templates: [template], frontends: [], backends: [], features: [], templateFamilies: [],
    industryPacks: [], themes: [], presets: [], variables: [],
  },
  '/api/private-deployment/schema': {},
}

const browser = await chromium.launch()
try {
  const page = await browser.newPage({ reducedMotion: 'reduce' })
  page.setDefaultTimeout(8000)
  await page.route(url => url.pathname.startsWith('/api/'), route => {
    const json = responses[new URL(route.request().url()).pathname]
    return route.fulfill(json ? { json } : { status: 503, json: { code: 'fixture', message: '未提供夹具' } })
  })
  await page.addInitScript(() => localStorage.setItem('yk-generator-appearance', JSON.stringify({
    version: 1, value: { style: 'precision', density: 'compact', layout: 'sidebar' },
  })))
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto(new URL('/templates?type=source', origin).href)
    await page.locator('.studio-source-cards').getByRole('button', { name: zh.viewDetail }).first().click()
    const tabs = page.locator('.template-detail-drawer .studio-type-switch')
    await tabs.waitFor()
    assert.equal(await page.locator('body').evaluate(el => getComputedStyle(el).getPropertyValue('--wb-control')), '')
    assert.equal(await tabs.getByRole('button').count(), 3)
    for (const tab of await tabs.getByRole('button').all()) {
      await tab.click()
      assert.equal(await tab.getAttribute('aria-pressed'), 'true')
      const actual = await tab.evaluate(async el => {
        await Promise.all(el.getAnimations().map(animation => animation.finished))
        return { color: getComputedStyle(el).color, height: el.getBoundingClientRect().height }
      })
      assert.deepEqual(actual, { color: 'rgb(22, 73, 157)', height: 32 }, '紧凑抽屉的选中按钮')
    }
    await page.keyboard.press('Escape')
    await tabs.waitFor({ state: 'hidden' })

    await page.goto(new URL('/themes?type=source', origin).href)
    await page.locator('.theme-tab').last().click()
    await page.getByRole('button', { name: zh.createColorTheme, exact: true }).click()
    const picker = page.locator('.theme-editor-drawer .color-picker-trigger')
    await picker.waitFor()
    assert.deepEqual(await picker.evaluate(el => {
      const css = getComputedStyle(el)
      return [css.getPropertyValue('--accent').trim(), css.getPropertyValue('--wb-control').trim()]
    }), ['#16499d', '32px'])
    await picker.click()
    const popover = page.locator('.color-picker-popover')
    await popover.waitFor()
    assert.equal(await popover.evaluate(el => getComputedStyle(el).getPropertyValue('--wb-control').trim()), '32px')
    await page.locator('.theme-editor-drawer .theme-section-title').first().click()
    await popover.waitFor({ state: 'hidden' })
    await page.keyboard.press('Escape')
    await picker.waitFor({ state: 'hidden' })
  }
  await page.goto(new URL('/themes/preview', origin).href)
  const standalone = page.locator('.standalone-page')
  await standalone.waitFor()
  assert.equal(await standalone.evaluate(el => getComputedStyle(el).getPropertyValue('--wb-control')), '')
  assert.equal(await page.locator('.studio-shell').count(), 0)
  console.log('通过：桌面与窄屏抽屉的实际选中颜色、高度、关闭交互和独立页面隔离。')
} finally {
  await browser.close()
}
