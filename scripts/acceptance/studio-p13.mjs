import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { chromium } from '../../templates/admin-system-vue-nest/source/node_modules/playwright/index.mjs'
import { runSite } from './studio-p12-delivery-run.mjs'

const users = ['admin','editor','viewer'].map(role => ({
  user:role, role, password:randomBytes(24).toString('hex'),
  collections: role === 'admin' ? ['devices','hidden','page-copy'] : ['devices'],
}))
const btn = (p, name) => p.getByRole('button',{name,exact:true})
const errors = []
function monitor(p) {
  p.setDefaultTimeout(8500)
  p.on('pageerror', e => errors.push(e.message))
}
async function verify(browser, origin) {
  const p = await browser.newPage({viewport:{width:320,height:800}})
  monitor(p)
  const get = path => p.request.get(origin+path)
  const feed = '/api/public/datasets/devices'
  const records = '/cms/api/records/devices'
  const post = (url,data) => p.request.post(origin+url,{data,headers:{'X-Studio-CMS':'1'}})
  assert.equal((await get(records)).status(),401)
  assert.equal((await get('/collections.json')).status(),404)
  assert.equal((await get(feed+'?test')).status(),404)
  assert.deepEqual(await (await get(feed)).json(),[])
  await p.goto(origin+'/cms/')
  await p.fill('#username','admin')
  await p.fill('#password',users[0].password)
  await p.click('#signIn')
  await p.click('#create')
  await p.fill('#field-title','实时设备')
  await p.fill('#field-state','可用')
  await p.fill('#field-private','内部信息')
  await p.click('#save')
  await p.locator('.entry.item').first().waitFor()
  assert.deepEqual(await (await get(feed)).json(),[])
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  const row = (await (await get(records)).json()).rows[0]
  const stale = {id:row.id,version:row.version,values:row.values,published:false}
  await p.locator('.entry.item').first().click()
  await p.click('#publish')
  await p.click('#proceed')
  await p.locator('.entry.item .live').waitFor()
  assert.equal((await post(records,stale)).status(),409)
  assert.deepEqual(await (await get(feed)).json(),[{title:'实时设备',state:'可用'}])
  const copy={id:'',version:0,published:true,values:{variable:'banner',copy:'后台发布的文案'}}
  assert.equal((await post('/cms/api/records/page-copy',copy)).status(),200)
  assert.equal((await post('/cms/api/records/page-copy',copy)).status(),409)
  await p.click('#logout')
  await p.locator('#signIn').waitFor()
  assert.equal((await get(records)).status(),401)
  for (const {user,password} of users.slice(1)) {
    assert.equal((await post('/cms/api/login',{user,password})).status(),200)
    const session = await (await get('/cms/api/session')).json()
    assert.deepEqual(session.models.map(m=>m.key),['devices'])
    assert.equal((await get('/cms/api/records/hidden')).status(),403)
    assert.equal((await post(records,{...stale,version:2})).status(),403)
    assert.equal((await p.request.post(origin+records,{data:stale})).status(),403)
    assert.equal((await post('/cms/api/logout',{})).status(),200)
  }
  await p.setViewportSize({width:1440,height:900})
  await p.goto(origin+'/')
  await p.getByText('后台发布的文案',{exact:true}).waitFor()
  await p.getByRole('table').getByText('实时设备',{exact:true}).waitFor()
  await btn(p,'刷新数据').click()
  assert(!(await p.locator('body').innerText()).includes('内部信息'))
  await p.close()
  console.log('CMS 实站：草稿、发布、冲突、角色范围、退出和访客端刷新通过')
}
async function canvas(p) {
  await p.goto('http://localhost:5182/p1/')
  await p.getByText('山野建筑事务所',{exact:true}).first().click()
  await btn(p,'进入设计器').click()
  const hero = p.locator('.design-sheet .yk-canvas-section').filter({has:p.locator('.yk-canvas-heading')}).first()
  await hero.evaluate(el=>el.click())
  await btn(p,'叠加背景').click()
  const color=p.getByLabel('叠加色十六进制值',{exact:true})
  await color.fill('#123456')
  await color.press('Enter')
  await p.locator('[aria-label="叠加方式"]').first().click()
  await p.getByText('双点自由渐变',{exact:true}).first().click()
  await btn(p,'终色位置').press('ArrowLeft')
  assert.match(await hero.evaluate(el=>el.style.backgroundImage),/84% 80%/)
  await btn(p,'画布设置').click()
  await p.getByLabel('样式手柄',{exact:true}).click()
  await p.keyboard.press('Escape')
  const padding=()=>hero.evaluate(el=>[el.style.paddingLeft,el.style.paddingRight])
  const before=await padding()
  await p.getByLabel('调整左内边距',{exact:true}).press('Alt+ArrowRight')
  const after=await padding()
  assert.notDeepEqual(before,after)
  assert.equal(after[0],after[1])
  await btn(p,'撤销').first().click()
  assert.deepEqual(await padding(),before)
  console.log('双点渐变、联动手柄与撤销通过')
}
async function apiWorkbench(p) {
  const loc = selector => p.locator(selector)
  const click = text => p.getByText(text, {exact:true}).first().click()
  const resize = width => p.setViewportSize({width,height:810})
  const pause = ms => p.waitForTimeout(ms)
  await p.goto("http://localhost:5182/p1/#/resources");
  await btn(p,"创建后台管理案例").click();
  await loc(".design-sheet .yk-canvas-widget").first().click();
  await btn(p,"管理数据集").click();
  await p.getByLabel("公开数据源标识",{exact:true}).fill("devices");
  await btn(p,"应用数据集").click();
  await loc(".dataset-modal").waitFor({state:"hidden"});
  await p.keyboard.press("ControlOrMeta+s");
  await p.getByRole("status").filter({hasText:"已保存至本机"}).waitFor();
  await btn(p,"返回项目").click();
  await btn(p,"交付工程").click();
  await click("外部 API 映射");
  await loc(".api-fields .n-select").click();
  await p.locator(".n-base-select-option").filter({hasText:"devices"}).click();
  const form=loc(".api-fields"); const inputs=form.locator("input[type=text]");
  await inputs.first().fill('https://example.org/items?limit=2');
  await inputs.nth(1).fill("data");
  await inputs.nth(2).fill("name");
  await inputs.nth(3).fill("meta.count");
  await form.locator('textarea').fill('{"data":[{"name":"示例","meta":{"count":3},"private":"内部信息"}]}');
  await form.getByRole("checkbox").click();
  await form.getByText(/1 行 · 首行/).waitFor();
  for(const width of [1440,768,390,320]) {
   await resize(width); await pause(140);
   assert(await form.evaluate(el=>[el,el.closest(".delivery-body")].every(box=>box.scrollWidth<=box.clientWidth+1)),'接口配置溢出 '+width)
  }
  const [f]=await Promise.all([p.waitForEvent("download"),form.getByRole("button").click()]);
  const json=JSON.parse(await readFile(await f.path(),"utf8"));
  assert.deepEqual(json,[{id:'devices',url:'https://example.org/items?limit=2',bearer:true,path:'data',columns:{'编号与名称':'name','状态':'meta.count'}}])
  console.log('API 公开列投影与脱敏导出通过')
}
const b=await chromium.launch()
try {
  const p=await b.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'})
  monitor(p)
  await canvas(p)
  const api=await b.newPage({reducedMotion:'reduce'})
  monitor(api)
  await apiWorkbench(api)
  await api.close()
  await p.goto('http://localhost:5182/p1/#/resources')
  await btn(p,'创建后台管理案例').click()
  await p.locator('.design-sheet .yk-canvas-widget').first().waitFor()
  await btn(p,'返回项目').click()
  await btn(p,'交付工程').waitFor()
  await p.evaluate(()=>{
    const store='yk-p1-design-v1'
    const saved=JSON.parse(localStorage.getItem(store))
    const design=saved.demo[0].design
    const fields=['title','state','private'].map(key=>({key,kind:'text',label:key,required:true}))
    design.collections=[{key:'devices',name:'设备',fields,publish:{label:'title',value:'state'}},{key:'hidden',name:'内部',fields}]
    design.collections.push({key:'page-copy',name:'页面文案',fields:['variable','copy'].map(key=>({key,kind:'text',label:key,required:true})),publish:{label:'variable',value:'copy'}})
    design.variables=[...(design.variables??[]),{key:'banner',value:'初始文案'}]
    design.pages[0].nodes.push({id:'banner',kind:'text',text:'{{banner}}',style:{},children:[]})
    function find(nodes) {
      for(const n of nodes){
        const w=n.widget||find(n.children)
        if(w)return w
      }
    }
    const w=find(design.pages[0].nodes)
    Object.assign(w.dataset,{label:'title',value:'state',feed:'devices'})
    localStorage.setItem(store,JSON.stringify(saved))
  })
  await p.reload()
  await btn(p,'交付工程').click()
  await p.getByText(/设备 · devices 公开列/).waitFor()
  const [file]=await Promise.all([p.waitForEvent('download'),btn(p,'下载源码包').click()])
  const archive=await file.path()
  const read=path=>JSON.parse(execFileSync('tar',['-xOf',archive,'studio-site/'+path],{encoding:'utf8'}))
  assert.equal(read('server/collections.json').length,3)
  assert.equal(read('src/site.json').design.collections,undefined)
  console.log('独立交付包：集合与访客源码隔离通过')
  if(process.argv.includes('--run')) await runSite(b,archive,true,'',{users,verify})
  assert.deepEqual(errors,[])
} finally { await b.close() }
