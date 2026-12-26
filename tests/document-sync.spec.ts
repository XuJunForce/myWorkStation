import {expect,test,type APIRequestContext,type Page} from '@playwright/test'

async function seed(request:APIRequestContext){
 const text='中间正文'
 const content={type:'doc',content:[{type:'paragraph',content:[{type:'text',text}]}]}
 const created=await request.post('/api/items',{data:{kind:'note',title:'实时同步',parent:'',text,content}})
 expect(created.ok()).toBeTruthy()
 const item=await created.json()
 return {api:'/api/items/'+item.id,url:'/writing/articles/'+item.id}
}

const body=(page:Page)=>page.getByRole('textbox',{name:'文档正文',exact:true})
const title=(page:Page)=>page.getByRole('textbox',{name:'文档标题',exact:true})

test('concurrent text inserts and a title edit converge across browser contexts',async({page,browser,baseURL,request})=>{
 const doc=await seed(request)
 const peerContext=await browser.newContext({baseURL})
 try{
  const peer=await peerContext.newPage()
  await Promise.all([page.goto(doc.url),peer.goto(doc.url)])
  await expect(body(peer)).toHaveText('中间正文')
  let release!:()=>void
  const gate=new Promise<void>(resolve=>{release=resolve})
  await page.route('**'+doc.api,async route=>{
   if(route.request().method()==='PUT')await gate
   await route.continue()
  })
  await body(page).press('Home')
  await page.keyboard.insertText('开头·')
  await page.waitForRequest(r=>r.method()==='PUT'&&r.url().endsWith(doc.api))
  await title(peer).fill('另一页标题')
  await body(peer).press('End')
  await peer.keyboard.insertText('·结尾')
  await expect.poll(async()=>(await(await request.get(doc.api)).json()).text).toBe('中间正文·结尾')
  // Type again while the first operation is still waiting for its response.
  await page.keyboard.insertText('续·')
  release()
  await expect(body(page)).toHaveText('开头·续·中间正文·结尾')
  await expect(body(peer)).toHaveText('开头·续·中间正文·结尾')
  await expect(title(page)).toHaveValue('另一页标题')
  await expect(page.locator('.banner')).toHaveCount(0)
  await page.reload()
  await expect(body(page)).toHaveText('开头·续·中间正文·结尾')
 }finally{await peerContext.close()}
})

test('reload recovers a stale draft and overlapping replacements are archived',async({page,context,request})=>{
 const doc=await seed(request)
 const peer=await context.newPage()
 await Promise.all([page.goto(doc.url),peer.goto(doc.url)])
 await page.route('**'+doc.api,route=>route.request().method()==='PUT'
  ?route.fulfill({status:503,json:{error:'模拟离线'}}):route.continue())
 await title(page).fill('离线保存的标题')
 await expect(page.getByRole('alert')).toContainText('模拟离线')
 await body(peer).fill('另一页已提交的正文')
 await expect.poll(async()=>(await(await request.get(doc.api)).json()).text).toBe('另一页已提交的正文')
 await expect(title(peer)).toHaveValue('实时同步')
 await page.unroute('**'+doc.api)
 await page.reload()
 await expect(title(peer)).toHaveValue('离线保存的标题')
 await expect(body(page)).toHaveText('另一页已提交的正文')
 await expect(page.locator('.banner')).toHaveCount(0)

 let release!:()=>void
 const gate=new Promise<void>(resolve=>{release=resolve})
 await page.route('**'+doc.api,async route=>{
  if(route.request().method()==='PUT')await gate
  await route.continue()
 })
 await body(page).fill('要保留备份的重写')
 await page.waitForRequest(r=>r.method()==='PUT'&&r.url().endsWith(doc.api))
 await body(peer).fill('优先提交的重写')
 await expect.poll(async()=>(await(await request.get(doc.api)).json()).text).toBe('优先提交的重写')
 release()
 await expect(page.locator('.banner.notice')).toContainText('未同步的修改已保留为草稿')
 await expect(body(page)).toHaveText('优先提交的重写')
 const archived=await page.evaluate(()=>Object.values(localStorage).map(value=>{try{return JSON.parse(value)}catch{return null}}).find(draft=>draft?.archived))
 expect(archived.patch.text).toBe('要保留备份的重写')
 await page.reload()
 await expect(body(page)).toHaveText('优先提交的重写')
})

test('a legacy draft with an archived base recovers on top of the current version',async({page,request})=>{
 const doc=await seed(request)
 const original=await(await request.get(doc.api)).json()
 const text='已提交的新正文'
 const saved=await request.put(doc.api,{data:{...original,text,content:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text}]}]}}})
 expect(saved.ok()).toBeTruthy()
 await page.addInitScript(({id,revision})=>{
  localStorage.setItem('mws-draft-'+id,JSON.stringify({revision,patch:{title:'旧版浏览器草稿'}}))
 },{id:original.id,revision:original.revision})
 await page.goto(doc.url)
 await expect(body(page)).toHaveText(text)
 await expect(title(page)).toHaveValue('旧版浏览器草稿')
 await expect.poll(async()=>(await(await request.get(doc.api)).json()).title).toBe('旧版浏览器草稿')
 await expect(page.locator('.banner')).toHaveCount(0)
})
