import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'
import { database, demoSQL } from './business-catalog-db.mjs'
import { writer, writerSecret, prepareManagementExample, seedManagementTestMembers } from './management-catalog-db.mjs'

const origin = process.env.AUTH_PUBLIC_ORIGIN
const dir = process.env.YK_ACCEPT_DIR
const fixture = JSON.parse(await readFile(join(dir, 'business.json'), 'utf8'))
assert.equal(new URL(fixture.edit).origin, origin)
const id = new URL(fixture.edit).pathname.split('/').at(-1)
const manage = origin + '/manage/' + id + '/products'
const endpoint = '/api/manage/' + id + '/products'
const isolated = process.env.YK_CATALOG_SEED === '1'
if (isolated) { prepareManagementExample(); seedManagementTestMembers() }
const browser = await chromium.launch()
const desktop = {width:1440,height:960}
const author = await browser.newPage({ viewport:desktop })
const visitor = await browser.newPage({ viewport:{width:1240,height:930} })
for (const page of [author, visitor]) page.setDefaultTimeout(13000)
const rail = label => author.locator('.builder-tool-rail').getByRole('button',{name:label,exact:true})
const connectionName = '纸上图录 · 商品维护'
const actionName = '纸上图录 · 商品管理'

async function login(page, target, email, password) {
  await page.goto(target)
  await page.locator('#login-contact').fill(email)
  await page.locator('#login-password').fill(password)
  await page.getByTestId('login-submit').click()
  await page.waitForURL(u=>!u.pathname.includes('/login'))
  if(new URL(page.url()).pathname !== new URL(target).pathname) await page.goto(target)
}

async function select(page, selector, text) {
  await page.locator(selector+' .n-base-selection-label').click()
  const options=page.locator('.n-base-select-option:visible')
  await options.filter({hasText:text}).last().click()
  await options.first().waitFor({state:'hidden'})
}

async function state() {
  return author.evaluate(async docID=>{
    const {createBuilderApiClient}=await import('/src/features/builder/api/client.ts')
    const {createBusinessApi}=await import('/src/features/builder/business/api.ts')
    const api=createBuilderApiClient(), business=createBusinessApi()
    const snapshot=await api.getDocument(docID)
    const page=snapshot.document.pages.find(p=>p.key==='product-management')
    const container=page?.root.children.default[0]?.children.default[0]
    const host=container?.children.default.find(n=>n.componentType==='layout.grid') ?? container
    return {publication:await api.getPublication(docID), pageID:page?.id, containerID:container?.id, host:host?.id, widgets:host?.children.default.map(n=>({type:n.componentType,id:n.id,action:n.props.actionId}))??[],
      connections:(await business.connections(docID)).connections, actions:(await business.actions(docID)).actions}
  },id)
}

async function saveDraft() {
  await author.getByRole('button',{name:'保存',exact:true}).click()
  await author.locator('[data-save-status="saved"]').waitFor()
}
async function toggleSummary(text, open) {
  const summary=author.locator('summary').filter({hasText:text}).last()
  const expanded=await summary.evaluate(el=>el.parentElement.open)
  if(open!==expanded) await summary.click()
}
async function configure() {
  await login(author,fixture.edit,process.env.PLATFORM_ADMIN_EMAIL,process.env.PLATFORM_ADMIN_PASSWORD)
  await rail('数据').click()
  let saved=await state()
  const expectedPublication = saved.publication.versionId
  if(!saved.connections.some(c=>c.name===connectionName)) {
    await toggleSummary('数据库连接',true)
    for(const [key,value] of Object.entries({name:connectionName,host:'127.0.0.1',database,user:writer,secretRef:writerSecret})){
      await author.locator('[data-business-connection-field="'+key+'"] input').fill(value)
    }
    const port=author.locator('input[aria-label="MySQL 端口"]')
    await port.fill(process.env.MYSQL_PORT); await port.press('Tab')
    const done=author.waitForResponse(r=>r.url().endsWith('/business/connections')&&r.request().method()==='POST')
    await author.locator('[data-business-create-connection]').click()
    assert.equal((await done).status(),201)
    await toggleSummary('数据库连接',false)
  }
  if(!saved.actions.some(a=>a.name===actionName)){
    await toggleSummary('注册商品操作',true)
    await select(author,'[data-manage-connection]', connectionName)
    for(const [key,value] of Object.entries({name:actionName,table:'print_products',idColumn:'id',titleColumn:'title',priceColumn:'price_cents',listedColumn:'listed',revisionColumn:'row_revision'})){
      await author.locator('[data-manage-action-field="'+key+'"] input').fill(value)
    }
    const done=author.waitForResponse(r=>r.url().endsWith('/business/actions')&&r.request().method()==='POST')
    await author.locator('[data-manage-register]').click()
    assert.equal((await done).status(),201,'注册商品写操作')
    await toggleSummary('注册商品操作',false)
  }
  if(isolated){
    await toggleSummary('管理页成员',true)
    for(const [member, access] of [['reader','只读'],['operator','编辑']]){
      await author.locator('[data-manage-search] input').fill(member+'@catalog.example.test')
      await author.locator('[data-manage-find-members]').click()
      await select(author,'[data-manage-member]',member+'@catalog.example.test')
      await select(author,'[data-manage-access]',access)
      const done=author.waitForResponse(r=>r.url().includes('/business/members/test_catalog_')&&r.request().method()==='PUT')
      await author.locator('[data-manage-grant]').click()
      assert.ok((await done).ok())
    }
    await toggleSummary('管理页成员',false)
  }
  if(!saved.pageID) {
    await author.locator('[data-manage-create-page]').click()
    await saveDraft()
  } else {
    await rail('页面').waitFor()
    const row=author.locator('[data-page-id="'+saved.pageID+'"]')
    if(!await row.isVisible()) await rail('页面').click()
    await row.focus()
  }
  saved=await state()
  assert.ok(saved.host)
  if (saved.host === saved.containerID && saved.widgets.length === 2 && saved.publication.versionNumber === fixture.version + 1) {
    // 初版演示的两个组件已拖入纵向容器。明确移动到网格，并保留原版本、节点 ID 与绑定。
    await author.evaluate(async ({docID,host,pageID,widgets})=>{
      const {createBuilderApiClient}=await import('/src/features/builder/api/client.ts')
      const {createPersonalSitePackage}=await import('/src/features/builder/packages/personal-site/index.ts')
      const {createComponentNode}=await import('/src/features/builder/canvas/createComponentNode.ts')
      const api=createBuilderApiClient(), doc=await api.getDocument(docID)
      const grid=createComponentNode(createPersonalSitePackage().editorComponents.get('layout.grid'),'bnode_'+crypto.randomUUID())
      const commands=[{type:'InsertNode',parentId:host,slot:'default',index:0,node:grid},
        ...widgets.map((w,index)=>({type:'MoveNode',nodeId:w.id,parentId:grid.id,slot:'default',index}))]
      await api.applyCommands(docID,{baseRevision:doc.revision,pageId:pageID,basePageRevision:doc.pageRevisions[pageID],commands},doc.etag,crypto.randomUUID())
    },{docID:id,host:saved.host,pageID:saved.pageID,widgets:saved.widgets})
    await author.reload()
    await rail('页面').waitFor()
    const row=author.locator('[data-page-id="'+saved.pageID+'"]')
    if(!await row.isVisible()) await rail('页面').click()
    await row.focus()
    saved=await state()
  }
  for(const type of ['business.table','business.edit-form']){
    let widget=saved.widgets.find(n=>n.type===type)
    if(!widget){
      await rail('组件').click()
      const grip=author.locator('[data-palette-source="'+type+'"]')
      await grip.hover()
      const from=await grip.boundingBox(), x=from.x+from.width/2, y=from.y+from.height/2
      await author.mouse.move(x,y); await author.mouse.down(); await author.mouse.move(x+16,y,{steps:8})
      const target=author.locator('[data-palette-target="'+saved.host+'"]:not([data-before-node])')
      await target.scrollIntoViewIfNeeded()
      const to=await target.boundingBox()
      await author.mouse.move(to.x+to.width/2,to.y+to.height/2,{steps:24})
      await author.locator('[data-palette-target="'+saved.host+'"].builder-palette-target--over:not([data-before-node])').waitFor()
      await author.mouse.up()
      await author.locator('[data-dnd-dragging], [data-dnd-dropping]').first().waitFor({state:'detached'})
      await saveDraft()
      saved=await state()
      widget=saved.widgets.find(n=>n.type===type)
      assert.ok(widget,'应保存实际拖入的管理组件')
    }
    if(!widget.action){
      await rail('数据').click()
      await select(author,'[data-manage-node]',widget.type==='business.table' ? '商品表格' : '商品编辑表单')
      await select(author,'[data-manage-action]',actionName)
      await author.locator('[data-manage-bind]').click()
      await saveDraft()
    }
    saved=await state()
  }
  assert.deepEqual(saved.widgets.map(n=>n.type),['business.table','business.edit-form'])
  assert.ok(saved.widgets.every(n=>n.action===saved.actions.find(a=>a.name===actionName).id))
  await rail('组件').click()
  await author.locator('[data-product-table-preview]').getByText('信号色谱',{exact:true}).waitFor()
  await author.screenshot({path:join(dir,'management-builder.png')})
  return author.evaluate(async ({docID,expectedPublication})=>{
    const {createBuilderApiClient}=await import('/src/features/builder/api/client.ts')
    const api=createBuilderApiClient(), doc=await api.getDocument(docID), current=await api.getPublication(docID)
    const prior=await api.getVersion(docID,current.versionId)
    if(prior.document.pages.some(p=>p.key==='product-management') && prior.sourceRevision===doc.revision) return current
    if(current.versionId!==expectedPublication) throw Error('运行期间线上版本已更改')
    const version=await api.createVersion(docID,{baseRevision:doc.revision,label:'商品管理 · 价格与上下架'},doc.etag)
    return api.publishVersion(docID,{versionId:version.id,expectedVersionId:current.versionId})
  },{docID:id,expectedPublication})
}

async function productCard(expected) {
  const response=await visitor.goto(fixture.url)
  assert.equal(response.status(),200)
  await visitor.getByRole('heading',{name:'纸上图录',exact:true}).waitFor()
  const card=visitor.locator('.personal-card').filter({has:visitor.getByRole('heading',{name:'信号色谱',exact:true})})
  if(expected) await card.getByText(expected,{exact:true}).waitFor()
  else assert.equal(await card.count(),0)
  const source=await response.text()
  const payload=source.match(/<script id="site-document" type="application\/json">([\s\S]*?)<\/script>/)[1]
  for(const key of ['/manage/products','business.edit-form','product-management','actionId','row_revision']) assert.equal(payload.includes(key),false)
}
async function chooseRow(page) {await page.locator('[data-product-row="102"]').click()}
async function editRow(page, price, listed, status=200) {
  await page.locator('[data-product-price]').fill(price)
  const toggle=page.locator('[data-product-listed]')
  if((await toggle.getAttribute('aria-checked')==='true')!==listed)await toggle.click()
  const done=page.waitForResponse(r=>r.url().endsWith(endpoint+'/102')&&r.request().method()==='POST')
  await page.locator('[data-product-save]').click()
  assert.equal((await done).status(),status)
  if(status===200)await page.locator('[data-product-notice]').waitFor()
}
async function loginAs(role) {
  const context=await browser.newContext({ viewport:desktop })
  const page=await context.newPage()
  await login(page,manage,role+'@catalog.example.test',process.env.PLATFORM_ADMIN_PASSWORD)
  return page
}
async function sessionRequest(page,url,method,body) {
  return page.evaluate(async ({url,method,body})=>{
    const {authSession}=await import('/src/features/auth/session.ts')
    const r=await authSession.request(url,{method,...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})})
    return {status:r.status,body:await r.json()}
  },{url,method,body})
}

let active=author
try {
  const published=await configure()
  await author.goto(manage)
  await chooseRow(author)
  const live=await sessionRequest(author,endpoint,'GET')
  assert.deepEqual(live.body.columns,{base:1,tablet:1,desktop:2})
  if(isolated){
    const anon=await visitor.request.get(origin+endpoint)
    assert.equal(anon.status(),401)
    const outsider=await loginAs('outsider')
    assert.equal((await sessionRequest(outsider,endpoint,'GET')).status,403)
    const reader=await loginAs('reader')
    await chooseRow(reader)
    assert.equal(await reader.locator('[data-product-save]').count(),0)
    const {body}=await sessionRequest(reader,endpoint,'GET')
    const row=body.rows.find(row=>row.id==='102')
    assert.equal(body.canEdit,false)
    assert.equal((await sessionRequest(reader,endpoint+'/102','POST',{actionId:body.actionId,expectedRevision:row.revision,priceCents:'9900',listed:true})).status,403)
    active=await loginAs('operator')
    await chooseRow(active)
    await author.locator('[data-product-price]').fill('99.00')
  }
  await productCard('¥96.50')
  try {
    await editRow(active,'98.50',true)
    await productCard('¥98.50')
    if(isolated){
      await editRow(author,'99.00',true,409)
      assert.equal(await author.locator('[data-product-price]').inputValue(),'99.00')
      await author.locator('[data-product-reload]').click()
      await author.waitForFunction(()=>document.querySelector('[data-product-price]')?.value==='98.50')
    }
    await editRow(active,'98.50',false)
    await productCard(null)
    await active.reload(); await chooseRow(active)
    assert.equal(await active.locator('[data-product-listed]').getAttribute('aria-checked'),'false')
  } finally {
    // 恢复专用演示商品，正常恢复也走管理表单，版本号随每次修改继续递增。
    await active.reload(); await chooseRow(active)
    const price=await active.locator('[data-product-price]').inputValue()
    const listed=await active.locator('[data-product-listed]').getAttribute('aria-checked')
    if(price!=='96.50' || listed!=='true') await editRow(active,'96.50',true)
  }
  await productCard('¥96.50')
  await active.screenshot({path:join(dir,'management-desktop.png')})
  await active.setViewportSize({width:390,height:844})
  await active.screenshot({path:join(dir,'management-mobile.png'),fullPage:true})
  assert.ok(await active.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  const sql=demoSQL('SELECT price_cents,listed FROM yk_print_catalog_demo.print_products WHERE id=102')
  assert.equal(sql,'9650\t1')
  if(isolated){
    const oldVersion=await author.evaluate(async ({id,previous})=>{
      const {createBuilderApiClient}=await import('/src/features/builder/api/client.ts')
      const api=createBuilderApiClient(), {versions}=await api.listVersions(id)
      return versions.find(v=>v.versionNumber===previous).id
    },{id,previous:fixture.version})
    const publish=(target,expected)=>author.evaluate(async ({id,target,expected})=>{
      const {createBuilderApiClient}=await import('/src/features/builder/api/client.ts')
      return createBuilderApiClient().publishVersion(id,{versionId:target,expectedVersionId:expected})
    },{id,target,expected})
    await publish(oldVersion,published.versionId)
    try {
      assert.equal((await sessionRequest(active,endpoint,'GET')).status,404)
      await productCard('¥96.50')
    } finally { await publish(published.versionId,oldVersion) }
  }
  await writeFile(join(dir,'management.json'),JSON.stringify({manage,edit:fixture.edit,url:fixture.url,version:published.versionNumber}))
  console.log('已验证内置表格和表单真实拖入、操作绑定、改价、下架、重新上架、MySQL 持久化及访客刷新。')
  if(isolated) console.log('已验证匿名、非成员、只读及编辑成员的访问权限，以及并发修改冲突和保留输入。')
} catch(error){
  console.error(String(error).slice(0,1500))
  await active.screenshot({path:join(dir,'management-test-failure.png')}).catch(()=>{})
  process.exitCode=1
} finally { await browser.close() }
