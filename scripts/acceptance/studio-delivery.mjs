// 从页面触发真实下载，所有提交、服务、凭据和业务记录只存在于临时目录。
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const browser = await chromium.launch()
const folder = await mkdtemp(join(tmpdir(), 'studio-handoff-'))
const site = join(folder, 'studio-site')
const gitEnv = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  npm_config_registry: 'https://registry.npmjs.org',
  STUDIO_RELEASE_DIR: join(folder, 'releases'),
}
for (const key of [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_COMMON_DIR',
  'STUDIO_STAFF_PASSWORD',
  'STUDIO_DATA_DIR',
])
  delete gitEnv[key]
const run = (bin, args, cwd = site) =>
  execFileSync(bin, args, {
    cwd,
    env: gitEnv,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 150000,
  }).trim()
const release = (...args) => JSON.parse(run(process.execPath, ['release.mjs', ...args]))
const git = (...args) =>
  run('git', ['-c', 'user.name=StudioTest', '-c', 'user.email=studio@example.invalid', ...args])
const errors = []
const button = (p, name) => p.getByRole('button', { name, exact: true })
const pageAt = async (width) => {
  const page = await browser.newPage({ viewport: { width, height: 860 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(12000)
  page.on('pageerror', (err) => errors.push(err.message))
  return page
}
const capture = async (page, name) => {
  if (process.argv.includes('--screenshots'))
    await page.screenshot({ path: resolve('.run', 'studio-' + name + '.png') })
}
let service
async function start() {
  const port = createServer().listen(0, '127.0.0.1')
  await once(port, 'listening')
  const address = '127.0.0.1:' + port.address().port
  await new Promise((done) => port.close(done))
  const origin = 'http://' + address
  const password = crypto.randomUUID()
  service = spawn(process.execPath, ['release.mjs', 'start'], {
    cwd: site,
    env: { ...gitEnv, STUDIO_ADDR: address, STUDIO_STAFF_PASSWORD: password },
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  for (let i = 0; i < 100 && service.exitCode === null; i++) {
    if ((await fetch(origin + '/healthz').catch(() => null))?.ok) return { origin, password }
    await wait(120)
  }
  throw Error('未能启动独立服务')
}
async function download() {
  const studio = await pageAt(1440)
  await studio.goto('http://localhost:5182/p1/')
  await studio.getByText('Mori 咖啡预约', { exact: true }).first().click()
  await button(studio, '进入设计器').click()
  await studio.locator('.design-sheet').waitFor()
  await studio.locator('.design-viewport').click({ position: { x: 7, y: 9 } })
  await studio.locator('.layer-tab-label').last().click()
  await button(studio, '添加表单').click()
  await studio.locator('.design-sheet .yk-canvas-form').first().click()
  await studio.getByLabel('绑定业务记录').click()
  await studio.getByLabel('记录集名称').fill('到店申请')
  await studio.getByText('提交人可查', { exact: true }).click()
  await studio.getByText('店员审核', { exact: true }).click()
  await studio.getByText('待审核 → 通过 / 拒绝', { exact: false }).waitFor()
  await capture(studio, 'binding')
  await studio.locator('.design-status').filter({ hasText: '已保存' }).waitFor()
  await button(studio, '返回项目').click()
  await button(studio, '交付工程').click()
  await studio.getByText('预约管理、表单收件').waitFor()
  await studio.waitForFunction(() =>
    document
      .getAnimations()
      .every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity),
  )
  await capture(studio, 'delivery')
  await studio.setViewportSize({ width: 320, height: 710 })
  await button(studio, '下载源码包').waitFor()
  await studio.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth)
  assert((await button(studio, '下载源码包').boundingBox()).width <= 320)
  const getting = studio.waitForEvent('download')
  await button(studio, '下载源码包').click()
  const archive = join(folder, 'source.tar.gz')
  await (await getting).saveAs(archive)
  await studio.close()
  const files = run('tar', ['-tzf', archive], folder).split('\n')
  assert(files.every((p) => p.startsWith('studio-site/') && !p.includes('..') && !p.includes('.env')))
  run('tar', ['-xzf', archive], folder)
  console.log('独立源码包：' + files.length + ' 个文件')
}
async function runBusiness(origin, password) {
  const first = await pageAt(375)
  const second = await pageAt(320)
  const staff = await pageAt(1100)
  for (const page of [first, second]) {
    await page.goto(origin)
    await button(page, '预约日历').click()
    const last = page.getByText(/14:00 · 余1位/).first()
    await last.waitFor()
    assert(
      await page
        .locator('.reservation')
        .evaluate((el) => el.clientWidth >= innerWidth - 40 && document.documentElement.scrollWidth <= innerWidth),
    )
    assert((await page.locator('.time-option').first().boundingBox()).height < 70)
    await last.click()
    await page.getByLabel('预约姓名').fill(page === first ? '林清' : '谢晨')
  }
  await capture(first, 'mobile')
  const results = await Promise.all(
    [first, second].map(async (p) => {
      const post = p.waitForResponse(
        (res) => res.url().endsWith('/api/bookings') && res.request().method() === 'POST',
      )
      await button(p, '确认预约').click()
      return (await post).status()
    }),
  )
  assert.deepEqual([...results].sort(), [201, 409])
  const [owner, other] = results[0] === 201 ? [first, second] : [second, first]
  await owner.getByText('待确认', { exact: true }).waitFor()
  await other
    .getByText(/已约满/)
    .first()
    .waitFor()
  const list = async (p) => (await (await p.request.get(origin + '/api/bookings')).json()).bookings
  assert.equal((await list(other)).length, 0)
  const id = (await list(owner))[0].id
  assert.equal((await other.request.post(origin + '/api/bookings/' + id + '/cancel', { data: {} })).status(), 404)
  await other.goto(origin)
  const form = other.getByRole('form', { name: '访客表单' })
  await form.getByRole('textbox').nth(0).fill('小林')
  await form.getByRole('textbox').nth(1).fill('lin@example.com')
  await form.getByRole('textbox').nth(2).fill('需要儿童座椅')
  await button(other, '提交留言').click()
  await other.getByText('感谢你的留言！').waitFor()
  await button(other, '我的记录').click()
  await other.locator('.records-row').getByText('待审核').waitFor()
  await other.locator('.records-row').getByText('需要儿童座椅').waitFor()
  const formId = JSON.parse(await readFile(join(site, 'server', 'forms.json'), 'utf8'))[0].id
  const isolated = await owner.request.get(origin + '/api/forms?formId=' + encodeURIComponent(formId))
  assert.deepEqual((await isolated.json()).forms, [])
  await staff.goto(origin + '/api/staff/')
  await staff.locator('#password').fill(password)
  await staff.locator('#submit').click()
  await staff.locator('.submission').first().click()
  await staff.getByText('需要儿童座椅').waitFor()
  await button(staff, '通过申请').click()
  await button(staff, '确认通过').click()
  await staff.getByText('到店申请 · 已通过').waitFor()
  await button(other, '刷新记录').click()
  await other.locator('.records-row').getByText('已通过').waitFor()
  await other.locator('.records-row').scrollIntoViewIfNeeded()
  assert(await other.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await capture(other, 'records')
  await staff
    .getByRole('button', { name: owner === first ? /^确认预约 林清 .*14:00/ : /^确认预约 谢晨 .*14:00/ })
    .click()
  await staff.locator('.record .confirmed').waitFor()
  await capture(staff, 'staff')
  await owner.reload()
  await owner.getByText('已确认', { exact: true }).waitFor()
  console.log('真实服务：手机排版、抢最后一个名额、隔离数据、表单收件、店员确认通过')
  return owner
}

try {
  await download()
  run('npm', [
    'ci',
    process.argv.includes('--offline') ? '--offline' : '--prefer-offline',
    '--no-audit',
    '--no-fund',
  ])
  run('npm', ['run', 'build'])
  run('go', ['test', './...'], join(site, 'server'))
  git('init', '-q')
  git('add', '.')
  git('commit', '-qm', '第一版')
  const v1 = release('build').commit
  assert.equal(release('deploy').current, v1)
  const { origin, password } = await start()
  const owner = await runBusiness(origin, password)
  const stale = await pageAt(375)
  await stale.goto(origin)
  const fields = stale.getByRole('form', { name: '访客表单' }).getByRole('textbox')
  await fields.nth(0).fill('林清')
  await fields.nth(1).fill('lin@example.com')
  await fields.nth(2).fill('希望坐在窗边')
  const source = join(site, 'src', 'site.json')
  const doc = JSON.parse(await readFile(source, 'utf8'))
  doc.name += ' 第二版'
  const config = join(site, 'server', 'forms.json')
  const forms = JSON.parse(await readFile(config, 'utf8'))
  const form = doc.design.pages[0].nodes.find((n) => n.id === forms[0].id)
  form.form.fields[0].label = '联系人'
  await writeFile(source, JSON.stringify(doc))
  assert.throws(() => run('npm', ['run', 'build']), /表单或服务配置与站点设计不一致/)
  forms[0].fields = form.form.fields
  await writeFile(config, JSON.stringify(forms))
  git('add', 'src/site.json', 'server/forms.json')
  git('commit', '-qm', '第二版')
  const v2 = release('build').commit
  assert.equal(release('deploy').current, v2)
  const refused = stale.waitForResponse((r) => r.url().endsWith('/api/forms/session'))
  await button(stale, '提交留言').click()
  assert.equal((await refused).status(), 409)
  await stale.getByRole('alert').filter({ hasText: '表单已更新' }).waitFor()
  assert.equal(await fields.nth(2).inputValue(), '希望坐在窗边')
  await button(stale, '预约日历').click()
  await stale.getByLabel('预约姓名').waitFor()
  console.log('版本兼容：拒绝前后端配置不一致的构建，旧表单保留输入，旧页面可首次进入预约')
  await owner.reload()
  await owner.getByText('已确认', { exact: true }).waitFor()
  assert((await owner.title()).endsWith('第二版'))
  assert.throws(() => release('deploy', '0'.repeat(40)))
  assert.equal(release('status').current, v2)
  await button(owner, '取消预约').click()
  await button(owner, '取消预约').last().click()
  await owner.getByText('已取消', { exact: true }).waitFor()
  assert.equal(release('rollback').current, v1)
  await owner.reload()
  await owner.getByText('已取消', { exact: true }).waitFor()
  assert(!(await owner.title()).endsWith('第二版'))
  assert.equal(release('list').history.length, 3)
  assert.deepEqual(errors, [])
  console.log('Git 本机发布：v1 → v2 → 拒绝未知版本 → 回退 v1，保留 v2 取消记录')
} finally {
  await browser.close()
  if (service && service.exitCode === null && !service.signalCode) {
    const done = once(service, 'exit')
    service.kill('SIGTERM')
    await done
  }
  await rm(folder, { recursive: true, force: true })
}
