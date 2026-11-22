import {test,expect} from '@playwright/test'

const nativePage=`<!doctype html><html><head><meta charset="utf-8"></head><body><h1>Open WebUI</h1><textarea aria-label="原版消息输入"></textarea><script>window.addEventListener('message',event=>{if(event.data?.type==='mws-openwebui-theme')document.documentElement.dataset.theme=event.data.theme});parent.postMessage({type:'mws-openwebui-ready'},'*')</script></body></html>`
test('original Open WebUI fills the workspace without a sync sidebar',async({page})=>{
 let sessions=0
 await page.route('**/api/knowledge/session',route=>{sessions++;return route.fulfill({json:{url:'http://127.0.0.1:47831/workstation/session#ticket=test'}})})
 await page.route('http://127.0.0.1:47831/workstation/session',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:nativePage}))
 await page.goto('/writing')
 await page.getByRole('tab',{name:'知识问答',exact:true}).click()
 await expect(page).toHaveURL(/\/knowledge$/)
 const native=page.frameLocator('iframe[title="Open WebUI"]')
 await expect(native.getByRole('heading',{name:'Open WebUI'})).toBeVisible()
 await expect(page.locator('.knowledge-sidebar')).toHaveCount(0)
 await expect(page.getByText('本地检索服务',{exact:true})).toHaveCount(0)
 await expect(page.getByText('正在更新知识索引，请稍候。')).toHaveCount(0)
 await native.getByRole('textbox',{name:'原版消息输入'}).fill('保留原版输入状态')
 await page.getByRole('tab',{name:'写作空间',exact:true}).click()
 await page.getByRole('tab',{name:'知识问答',exact:true}).click()
 await expect(native.getByRole('textbox',{name:'原版消息输入'})).toHaveValue('保留原版输入状态')
 expect(sessions).toBe(1)
 const shell=await page.locator('.knowledge-workspace').boundingBox()
 const frame=await page.locator('iframe[title="Open WebUI"]').boundingBox()
 expect(frame?.width).toBe(shell?.width)
 expect(frame?.height).toBe(shell?.height)
 await page.getByRole('button',{name:'切换深色模式',exact:true}).click()
 await expect(native.locator('html')).toHaveAttribute('data-theme',/light|dark/)
})
test('service startup retries quietly without reintroducing the control panel',async({page})=>{
 await page.route('**/api/knowledge/session',route=>route.fulfill({status:503,json:{error:'Open WebUI 正在启动，请稍候'}}))
 await page.goto('/knowledge')
 await expect(page.getByRole('status')).toHaveText('Open WebUI 正在启动，请稍候')
 await expect(page.getByRole('button',{name:'重试',exact:true})).toBeVisible()
 await expect(page.locator('.knowledge-sidebar')).toHaveCount(0)
})

test('embedded citations resolve current article titles through the workstation',async({page,request})=>{
 const article=await(await request.post('/api/items',{data:{kind:'note',title:'Agent 评测漫谈',parent:'',text:'评测方法'}})).json()
 const sourcePage=`<!doctype html><meta charset="utf-8"><button onclick="parent.postMessage({type:'mws-openwebui-source-request',articleId:'${article.id}'},'*')">查看来源</button><p id="source"></p><script>addEventListener('message',event=>{if(event.data.type==='mws-openwebui-source')document.getElementById('source').textContent=event.data.title});parent.postMessage({type:'mws-openwebui-ready'},'*')</script>`
 await page.route('**/api/knowledge/session',route=>route.fulfill({json:{url:'http://127.0.0.1:47831/workstation/session#ticket=test'}}))
 await page.route('http://127.0.0.1:47831/workstation/session',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:sourcePage}))
 await page.goto('/knowledge')
 const native=page.frameLocator('iframe[title="Open WebUI"]')
 await native.getByRole('button',{name:'查看来源'}).click()
 await expect(native.locator('#source')).toHaveText('Agent 评测漫谈')
})
