import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { parseEnv } from 'node:util'

const feed = '/api/public/datasets/devices'
const button = (page, name) => page.getByRole('button', { name, exact: true })

async function visit(browser, origin, admin, headline) {
  const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce' })
  const errors = []
  page.setDefaultTimeout(10000)
  page.on('pageerror', error => errors.push(error.message))
  page.on('response', response => {
    if (!response.ok()) errors.push('非预期响应：' + response.status())
  })
  await page.route('**/*', async route => {
    const req = route.request()
    const url = new URL(req.url())
    const form = admin && ['/api/forms', '/api/forms/session'].includes(url.pathname)
    if (url.origin !== origin || (!form && (req.method() !== 'GET' ||
      (url.pathname.startsWith('/api/') && !(admin && url.pathname === feed))))) {
      errors.push('拦截非独立站请求')
      return route.abort()
    }
    if (url.pathname === feed) {
      const headers = await req.allHeaders()
      if (headers.cookie || headers.authorization || headers.referer) errors.push('快照请求携带身份或来源')
    }
    return route.continue()
  })
  await page.routeWebSocket('**/*', socket => {
    errors.push('意外的 WebSocket 请求')
    return socket.close()
  })
  try {
    for (const width of [1440, 320]) {
      await page.setViewportSize({ width, height: 860 })
      await page.goto(origin + '/')
      if (admin) {
        const status = page.getByRole('status').filter({ hasText: '公开数据' })
        await status.waitFor()
        const response = page.waitForResponse(origin + feed)
        await button(page, '刷新数据').click()
        assert.equal((await response).status(), 200)
        await status.waitFor()
        const table = page.getByRole('table', { name: '表格' })
        await table.getByText(/A01.*全画幅相机/).waitFor()
        await button(page, '下一页').click()
        await table.getByText(/S02.*无线领夹麦/).waitFor()
        await button(page, '新建借用申请').click()
        const form = page.getByRole('form', { name: '访客表单' })
        await form.waitFor()
        if (width === 320) {
          for (const [name, value] of [
            ['申请人', '交付验收'], ['联系邮箱', 'p12@example.invalid'], ['设备编号', 'A01'], ['借还日期与用途', '临时验收'],
          ]) await form.getByLabel(name).fill(value)
          const submitted = page.waitForResponse(r => r.url() === origin + '/api/forms' && r.request().method() === 'POST')
          await button(form, '提交借用申请').click()
          assert.equal((await submitted).status(), 201)
          await page.getByText(/申请已进入审核/).first().waitFor()
        }
      } else {
        await page.getByRole('heading', { name: headline, exact: true }).waitFor()
        for (const alt of ['木色室内', '庭院与光线'])
          await page.getByAltText(alt).evaluate(image => image.decode())
        await button(page, '产品系列').first().click()
        await page.getByRole('region', { name: '产品系列' }).waitFor()
        await page.reload()
        await page.getByRole('region', { name: '产品系列' }).waitFor()
      }
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    }
    assert.deepEqual(errors, [])
  } finally {
    await page.context().close()
  }
}

// 只启动当前临时目录中的新二进制，不沿用示例端口或任何工作台运行变量。
async function serve(browser, folder, binary, env, admin, headline, cms) {
  const probe = createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const address = '127.0.0.1:' + probe.address().port
  await new Promise(resolve => probe.close(resolve))
  const origin = 'http://' + address
  const child = spawn(binary, [], {
    cwd: folder, stdio: 'inherit',
    env: { STUDIO_ADDR: address, STUDIO_DATA_DIR: join(folder, 'records'), STUDIO_PUBLIC_DATASETS: env.STUDIO_PUBLIC_DATASETS,
      STUDIO_CMS_USERS: cms ? JSON.stringify(cms.users) : '' },
  })
  const closed = once(child, 'close')
  const request = (path, method = 'GET') => fetch(origin + path, {
    method, redirect: 'error', signal: AbortSignal.timeout(2000),
  })
  try {
    for (let attempt = 0; ; attempt++) {
      if (child.exitCode !== null || attempt >= 100) throw Error('临时独立站未能启动')
      try {
        assert.deepEqual(await (await request('/healthz')).json(), { ok: true })
        break
      } catch (error) {
        if (error.cause?.code !== 'ECONNREFUSED') throw error
        await delay(50)
      }
    }
    for (const path of ['/blueprint.json', '/runtime.example', '/public-datasets.json', '/api/public/datasets/unknown'])
      assert.equal((await request(path)).status, 404, path)
    if (cms) return await cms.verify(browser, origin)
    const result = await request(feed)
    assert.equal(result.status, admin ? 200 : 404)
    if (admin) {
      assert.equal((await request(feed, 'POST')).status, 405)
      const rows = await result.json()
      assert.equal(rows.length, 10)
      assert.deepEqual(rows[0], { 编号与名称: 'A01   全画幅相机', 状态: '在库' })
    }
    await visit(browser, origin, admin, headline)
    if (admin) {
      const after = await request(feed)
      assert.equal(after.status, 200)
      assert.doesNotMatch(await after.text(), /p12@example|交付验收|临时验收/)
    }
    console.log(admin ? '独立设备站：公开接口、分页、刷新和临时申请通过' : '独立官网：图片、导航、刷新和接口关闭通过')
  } finally {
    child.kill('SIGTERM')
    const timer = setTimeout(() => child.kill('SIGKILL'), 12000)
    await closed.finally(() => clearTimeout(timer))
  }
}

export async function runSite(browser, archive, admin, headline, cms) {
  const folder = await mkdtemp(join(tmpdir(), 'studio-p12-delivery-'))
  const site = join(folder, 'studio-site')
  const env = {
    PATH: process.env.PATH, HOME: folder, TMPDIR: folder, GOTOOLCHAIN: 'local', GOPROXY: 'off', GOWORK: 'off',
    npm_config_cache: process.env.npm_config_cache ?? join(homedir(), '.npm'),
    npm_config_offline: 'true', npm_config_update_notifier: 'false', npm_config_logs_dir: folder,
  }
  const run = (file, args, cwd = site) => execFileSync(file, args, { cwd, env, stdio: 'inherit', timeout: 180000 })
  try {
    run('tar', ['-xf', archive], folder)
    const options = parseEnv(await readFile(join(site, 'runtime.example'), 'utf8'))
    run('npm', ['ci', '--offline', '--no-audit', '--no-fund'])
    run('npm', ['run', 'build'])
    const server = join(site, 'server')
    const binary = join(folder, 'studioapp')
    run('go', ['test', './...'], server)
    run('go', ['build', '-o', binary, '.'], server)
    await serve(browser, folder, binary, options, admin, headline, cms)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}
