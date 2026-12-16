// 使用确定性的只读夹具测量同一批项目；不访问账号、不创建或导出项目。
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'

const origin = new URL(process.env.YK_APPEARANCE_ORIGIN || 'http://localhost:5180')
assert.ok(['localhost','127.0.0.1','[::1]'].includes(origin.hostname))
const output = process.env.YK_UX_SCREENSHOTS
if (output) await mkdir(output,{recursive:true})
const measure = process.argv.includes('--measure')
const names = ['山野设计工作室','城市影像档案','北岸建筑事务所','木作手记','山川编辑部','独立开发作品集']
const sites = names.map((name,i) => ({
  projectId:'project_'+i, documentId:'site_'+i, name, pageCount:3+i, latestVersion:i%3,
  templateName:['设计师作品集','摄影档案','个人主页'][i%3], updatedAt:'2026-11-'+(29-i)+'T10:30:00Z',
}))
const records = Array.from({length:18},(_,i)=>({
  ...sites[i%sites.length], id:'source_'+i, name:names[i%names.length]+' '+(i+1),
  templateLabel:'企业官网', frontend:'Vue',backend:'Go',fileCount:12,status:'ready',
}))
const session = {user:{id:'reader',displayName:'只读演示',status:'active'},role:{id:'reader',name:'reader'},
  permissions:[{code:'builder.read'}],expiresAt:'2099-01-01T00:00:00Z',csrfToken:'read-only-fixture'}
const browser = await chromium.launch()
try {
  const page = await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'})
  const errors = []
  page.on('pageerror',e=>errors.push(e.message))
  await page.route(url=>url.pathname.startsWith('/api/'), async route=>{
    const path = new URL(route.request().url()).pathname
    assert.equal(route.request().method(),'GET')
    const bodies = {'/api/auth/session':session, '/api/builder/projects':{projects:sites},'/api/projects':records,
      '/api/projects/source_0/blueprint':{id:'source_0',name:records[0].name,template:{label:'企业官网'},summary:'项目预览',quality:[],files:[]},
      '/api/projects/source_0/artifacts':{projectId:'source_0',fileCount:12}}
    await route.fulfill({json:bodies[path] || {}})
  })
  for (const width of [1440,1024,768,390,320]) {
    await page.setViewportSize({width,height:width>800?900:844})
    await page.goto(new URL('/projects',origin).href)
    const row = page.locator('.studio-project-row').first()
    await row.waitFor()
    const main = page.locator('.workspace-content')
    assert.ok(await main.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    const measureResult = await page.evaluate(()=>{
      const rect = selector=>document.querySelector(selector).getBoundingClientRect()
      const row = rect('.studio-project-row')
      return {rowHeight:Math.round(row.height), firstRowY:Math.round(row.y), menuHeight:rect('.topbar-nav-button').height}
    })
    console.log(width,measureResult)
    if (!measure && width<=768) assert.ok(measureResult.menuHeight>=44)
    if (!measure) {
      await page.locator('.library-refresh:not(:disabled) .library-icon').waitFor()
      assert.ok(measureResult.rowHeight < (width >= 1024 ? 85 : 110))
      const createBox = await page.locator('.library-create').boundingBox()
      assert.ok(createBox.height < 60)
    }
    if (output && [1440,390].includes(width)) await page.screenshot({path:resolve(output,'projects-'+width+'.png'),animations:'disabled'})
    const search = page.getByRole('searchbox')
    await search.fill('城市')
    assert.equal(await page.locator('.studio-project-row').count(),1)
    await search.press('Escape')
    assert.equal(await page.locator('.studio-project-row').count(),sites.length)
  }
  await page.setViewportSize({width:1280,height:720})
  await page.goto(new URL('/projects?type=source',origin).href)
  const first = page.locator('.studio-project-row').first().locator('a, button').first()
  await first.press('Enter')
  const detail = page.locator('#project-detail')
  await detail.waitFor()
  const top = Math.round((await detail.boundingBox()).y)
  console.log('first-blueprint-heading-y',top,'viewport-height',720)
  if (!measure) {
    await page.waitForFunction(()=>document.activeElement?.id === 'project-detail')
    const head = await page.locator('.workspace-breadcrumb').boundingBox()
    assert.ok(Math.abs(head.y)<1 && top >= head.height && top < 620)
    await page.getByRole('button',{name:'返回项目列表'}).click()
    assert.ok(await first.evaluate(el=>el===document.activeElement))
    for (const [style,lang] of [['paper','zh-CN'],['mint','ja'],['precision','en']]) {
      await page.evaluate(({style,lang})=>{
        localStorage.setItem('yk-generator-language',lang)
        localStorage.setItem('yk-generator-appearance',JSON.stringify({version:1,value:{style,layout:'top',density:'compact'}}))
      },{style,lang})
      await page.setViewportSize({width:320,height:640})
      await page.goto(new URL('/projects',origin).href)
      await page.locator('.library-entry').first().waitFor()
      assert.equal(await page.locator('.studio-shell').getAttribute('data-style'),style)
      const result = await page.evaluate(()=>{
        const main = document.querySelector('.workspace-content')
        function luminance(color) {
          const [r,g,b]=color.match(/[\d.]+/g).slice(0,3).map(Number).map(c=>c/255)
            .map(c=>c<=0.04045?c/12.92:((c+.055)/1.055)**2.4)
          return .2126*r+.7152*g+.0722*b
        }
        function contrast(selector) {
          const el=document.querySelector(selector)
          let bg=el
          while(bg && getComputedStyle(bg).backgroundColor === 'rgba(0, 0, 0, 0)') bg=bg.parentElement
          const a=luminance(getComputedStyle(el).color),b=luminance(getComputedStyle(bg).backgroundColor)
          return (Math.max(a,b)+.05)/(Math.min(a,b)+.05)
        }
        return {overflow:main.scrollWidth-main.clientWidth,
          minContrast:Math.min(...['.library-entry-title','.library-entry-subtitle','.library-field','.library-field--version','.library-date'].map(contrast))}
      })
      assert.ok(result.overflow<=1 && result.minContrast>=4.5,JSON.stringify({style,lang,...result}))
      console.log(style,lang,'320px',result)
    }
  }
  assert.deepEqual(errors,[])
} finally { await browser.close() }
