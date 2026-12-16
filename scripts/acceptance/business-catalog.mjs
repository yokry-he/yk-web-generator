import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'
import { database, user, secretRef, demoSQL, seedDatabase } from './business-catalog-db.mjs'

const dir = process.env.YK_ACCEPT_DIR
const catalog = JSON.parse(await readFile(join(dir,'catalog.json'),'utf8'))
const edit = new URL(catalog.edit)
const documentId = edit.pathname.split('/').at(-1)
if (edit.origin !== process.env.AUTH_PUBLIC_ORIGIN) throw Error('验收项目与当前工作台不一致')
if (process.env.YK_CATALOG_SEED === '1') seedDatabase(await readFile(join(dir,'catalog.html'),'utf8'))
const browser = await chromium.launch()
const page = await browser.newPage({viewport:{width:1450,height:1000}})
const visitor = await browser.newPage({viewport:{width:1240,height:950}})
page.setDefaultTimeout(12000)
visitor.setDefaultTimeout(12000)
const rail = name => page.locator('.builder-tool-rail').getByRole('button',{name,exact:true})
const name = '已上架印刷品'
const connName = '纸上图录业务库'
async function selectOption(selector, label) {
  await page.locator(selector+' .n-base-selection-label').click()
  await page.locator('.n-base-select-option:visible').filter({hasText:new RegExp('^'+label+'$')}).last().click()
  await page.locator('.n-base-select-option:visible').first().waitFor({state:'hidden'})
}
async function snapshot() {
  return page.evaluate(async id=>{
    const {createBuilderApiClient}=await import('/src/features/builder/api/client.ts')
    const {createBusinessApi}=await import('/src/features/builder/business/api.ts')
    const api=createBuilderApiClient()
    const business=createBusinessApi()
    const state=await api.getDocument(id)
    const {findBuilderNode}=await import('/src/features/builder/core/commands.ts')
    const cards=findBuilderNode(state.document,'print-grid').children.default
    const {queries}=await business.catalog(id)
    const {connections}=await business.connections(id)
    return {cards:cards.map(c=>({id:c.id,type:c.componentType,repeat:c.props.repeat})),queries,connections,pub:await api.getPublication(id)}
  },documentId)
}
async function configure() {
  await page.goto(edit.origin+'/projects')
  await page.locator('#login-contact').fill(process.env.PLATFORM_ADMIN_EMAIL)
  await page.locator('#login-password').fill(process.env.PLATFORM_ADMIN_PASSWORD)
  await page.getByTestId('login-submit').click()
  await page.waitForURL(url=>url.pathname==='/projects')
  await page.goto(edit.href)
  await page.locator('.personal-card').first().waitFor()
  let state=await snapshot()
  assert.equal(state.cards[0].id,'print-card')
  if(state.cards.length===2){
    assert.equal(state.cards[1].type,'project.instance')
    // v2 的第二张手填示例卡将由查询第二行替代。只更改专用示例页中的这一实例。
    assert.equal(await page.locator('.personal-card .personal-heading').nth(1).innerText(),'信号色谱')
    await page.evaluate(async ({id,nodeId})=>{
      const {createBuilderApiClient}=await import('/src/features/builder/api/client.ts')
      const api=createBuilderApiClient(), state=await api.getDocument(id)
      const home=state.document.pages.find(p=>p.routePath==='/')
      await api.applyCommands(id,{baseRevision:state.revision,pageId:home.id,basePageRevision:state.pageRevisions[home.id],commands:[{type:'RemoveNode',nodeId}]},state.etag,crypto.randomUUID())
    },{id:documentId,nodeId:state.cards[1].id})
    await page.reload()
  }
  await page.locator('.personal-card').first().click({position:{x:6,y:6}})
  await rail('数据').click()
  await page.locator('[data-business-management]').waitFor()
  const summary=txt=>page.locator('[data-business-management] summary').filter({hasText:txt})
  if(!state.connections.some(c=>c.name===connName)){
    await summary('数据库连接').click()
    for (const [key,val] of Object.entries({name:connName,host:'127.0.0.1',database,user,secretRef})) await page.locator('[data-business-connection-field="'+key+'"] input').fill(val)
    const port=page.getByRole('spinbutton',{name:'MySQL 端口'}).or(page.locator('input[aria-label="MySQL 端口"]')).first()
    await port.fill(process.env.MYSQL_PORT)
    await port.press('Tab')
    await page.locator('[data-business-create-connection]').click()
    await page.locator('[data-business-toggle]').waitFor()
    await summary('数据库连接').click()
  }
  if(!state.queries.some(q=>q.name===name)){
    await summary('注册查询').click()
    for (const [key,val] of Object.entries({name,table:'print_products',columns:'id,title,price_cents,cover,alt',filterColumn:'listed',filterValue:'1',orderColumn:'id'})) await page.locator('[data-business-query-field="'+key+'"] input').fill(val)
    await page.locator('[data-business-public]').click()
    await page.locator('[data-business-create-query]').click()
    await page.getByText('共读取 3 条',{exact:false}).waitFor()
    await summary('注册查询').click()
  }
  state=await snapshot()
  const query=state.queries.find(q=>q.name===name)
  assert.ok(query?.public)
  if(!state.cards[0].repeat){
    if (!(await page.locator('[data-business-column="text"]').count())) await selectOption('[data-business-query]',name+' · 公开')
    for(const [key,col] of Object.entries({text:'title',text2:'price_cents',src:'cover',alt:'alt'})) await selectOption('[data-business-column="'+key+'"]',col)
    await selectOption('[data-business-format="text2"]','人民币（分转元）')
    await page.locator('[data-business-apply]').click()
    await page.locator('.personal-card').nth(2).waitFor()
    await page.getByRole('button',{name:'保存',exact:true}).click()
    await page.locator('[data-save-status="saved"]').waitFor()
  }
  await page.reload()
  await page.locator('.personal-card').nth(2).waitFor()
  await page.locator('.personal-card').first().click({position:{x:6,y:6}})
  await rail('数据').click()
  await page.locator('[data-business-apply]').waitFor()
  await page.screenshot({path:join(dir,'business-editor.png')})
  return page.evaluate(async ({id,previous})=>{
    const {createBuilderApiClient}=await import('/src/features/builder/api/client.ts')
    const api=createBuilderApiClient(), doc=await api.getDocument(id), pub=await api.getPublication(id)
    if(pub?.versionId !== previous) {
      const v=await api.getVersion(id,pub.versionId)
      if(v.sourceRevision !== doc.revision) throw Error('线上版本已另行修改')
      return pub
    }
    const v=await api.createVersion(id,{baseRevision:doc.revision,label:'MySQL 实时印刷品目录'},doc.etag)
    return api.publishVersion(id,{versionId:v.id,expectedVersionId:previous})
  },{id:documentId,previous:catalog.second})
}
async function checkRows(prices,titles) {
  const response=await visitor.goto(catalog.url)
  assert.equal(response.status(),200)
  await visitor.locator('.personal-card').first().waitFor()
  assert.deepEqual(await visitor.locator('.personal-card .personal-heading').allTextContents(),titles)
  assert.deepEqual(await visitor.locator('.personal-card .personal-paragraph').allTextContents(),prices)
  const html=await response.text()
  const payload=html.match(/<script id="site-document" type="application\/json">([\s\S]*?)<\/script>/)[1]
  for(const privateText of [secretRef,'queryId','price_cents',database,'信号色谱 · 校样']) assert.equal(payload.includes(privateText),false, '访客数据包含了非展示字段 '+privateText)
}
const table=database+'.print_products'
const titles=['田野图谱','信号色谱','田野图谱 · 典藏版']
const prices=['¥128.00','¥96.50','¥168.80']
try {
  const published=await configure()
  await checkRows(prices,titles)
  const offline=await page.evaluate(async id=>{
    const {createBuilderApiClient}=await import('/src/features/builder/api/client.ts')
    const {buildVisitorSite}=await import('/src/features/builder/visitor/export.ts')
    const api=createBuilderApiClient(), pub=await api.getPublication(id)
    return buildVisitorSite((await api.getVersion(id,pub.versionId)).document)
  },documentId)
  const offlineFile=join(dir,'business-catalog.html')
  await writeFile(offlineFile,offline)
  assert.equal(demoSQL("SELECT COUNT(*) FROM "+table+" WHERE id=901"),'0')
  let inserted=false
  try {
    demoSQL("UPDATE "+table+" SET price_cents=9850 WHERE id=102 AND price_cents=9650")
    // SQL 在新行复制已经验证的图片；随后删除的只有这条验收记录。
    demoSQL("INSERT INTO "+table+" (id,title,price_cents,cover,alt,listed) SELECT 901,'临时验收样张',725,cover,alt,1 FROM "+table+" WHERE id=102")
    inserted=true
    await checkRows(['¥128.00','¥98.50','¥168.80','¥7.25'],[...titles,'临时验收样张'])
    const file=await browser.newPage()
    await file.route(/^https?:/,route=>route.abort())
    await file.goto(new URL('file://'+offlineFile).href)
    await file.getByText('¥96.50',{exact:true}).waitFor()
    assert.equal(await file.locator('.personal-card').count(),3)
    await file.close()
  } finally {
    demoSQL("UPDATE "+table+" SET price_cents=9650 WHERE id=102 AND price_cents=9850")
    if(inserted) demoSQL("DELETE FROM "+table+" WHERE id=901 AND title='临时验收样张'")
  }
  await checkRows(prices,titles)
  if (process.env.YK_CATALOG_SEED === '1') {
    // 仅在一次性验收环境验证空列表、权限撤销和回切，实际展示站始终可用。
    try {
      demoSQL("UPDATE "+table+" SET listed=0 WHERE id IN (101,102,103)")
      await visitor.goto(catalog.url)
      await visitor.getByRole('heading',{name:'纸上图录',exact:true}).waitFor()
      assert.equal(await visitor.locator('.personal-card').count(),0)
    } finally {
      demoSQL("UPDATE "+table+" SET listed=1 WHERE id IN (101,102,103)")
    }
    const testState=await snapshot()
    const connection=testState.connections.find(c=>c.name===connName)
    const enable=enabled=>page.evaluate(async ({id,conn,enabled})=>{
      const {createBusinessApi}=await import('/src/features/builder/business/api.ts')
      await createBusinessApi().setConnectionEnabled(id,conn,enabled)
    },{id:documentId,conn:connection.id,enabled})
    const publish=(target,expected)=>page.evaluate(async ({id,target,expected})=>{
      const {createBuilderApiClient}=await import('/src/features/builder/api/client.ts')
      return createBuilderApiClient().publishVersion(id,{versionId:target,expectedVersionId:expected})
    },{id:documentId,target,expected})
    try {
      await enable(false)
      assert.equal((await visitor.goto(catalog.url)).status(),503)
      await publish(catalog.second,published.versionId)
      await visitor.goto(catalog.url)
      await visitor.locator('.personal-card').nth(1).waitFor()
      assert.equal(await visitor.locator('.personal-card').count(),2)
      await assert.rejects(()=>publish(published.versionId,catalog.second))
      assert.equal((await snapshot()).pub.versionId,catalog.second)
    } finally {
      await enable(true)
      await publish(published.versionId,(await snapshot()).pub.versionId)
    }
    await checkRows(prices,titles)
  }
  await visitor.screenshot({path:join(dir,'business-desktop.png'),fullPage:true})
  await visitor.setViewportSize({width:390,height:844})
  await visitor.screenshot({path:join(dir,'business-mobile.png'),fullPage:true})
  assert.ok(await visitor.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  const current=await snapshot()
  assert.equal(current.pub.versionId,published.versionId)
  await writeFile(join(dir,'business.json'),JSON.stringify({edit:edit.href,url:catalog.url,version:published.versionNumber,rows:3}))
  console.log('已验证管理员配置、字段映射、真实价格转换、上架筛选、增删行、同一发布版本实时更新和离线快照。')
} catch (err) {
  await page.screenshot({path:join(dir,'business-check-error.png')}).catch(()=>{})
  console.error('业务验收未通过',String(err).slice(0,1700))
  process.exitCode=1
} finally {await browser.close()}
