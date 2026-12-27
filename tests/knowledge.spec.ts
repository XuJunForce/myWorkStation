import {test,expect} from '@playwright/test'
import {readFileSync} from 'node:fs'
import type {Editor} from '@tiptap/core'

const nativePage=`<!doctype html><html><head><meta charset="utf-8"></head><body><h1>Open WebUI</h1><textarea aria-label="原版消息输入"></textarea><script>window.addEventListener('message',event=>{if(event.data?.type==='mws-openwebui-theme')document.documentElement.dataset.theme=event.data.theme});parent.postMessage({type:'mws-openwebui-ready'},'*')</script></body></html>`
test('original Open WebUI fills the workspace without a sync sidebar',async({page})=>{
 let sessions=0
 await page.route('**/api/knowledge/session',route=>{sessions++;return route.fulfill({json:{url:'http://127.0.0.1:47831/workstation/session#ticket=test'}})})
 await page.route('http://127.0.0.1:47831/workstation/session',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:nativePage}))
 await page.goto('/writing')
 await page.getByRole('button', { name: '返回工作台', exact: true }).click()
 await page.getByRole('link', { name: '知识问答', exact: true }).click()
 await expect(page).toHaveURL(/\/knowledge$/)
 const native=page.frameLocator('iframe[title="Open WebUI"]')
 await expect(native.getByRole('heading',{name:'Open WebUI'})).toBeVisible()
 await expect(page.locator('.knowledge-sidebar')).toHaveCount(0)
 await expect(page.getByText('本地检索服务',{exact:true})).toHaveCount(0)
 await expect(page.getByText('正在更新知识索引，请稍候。')).toHaveCount(0)
 await native.getByRole('textbox',{name:'原版消息输入'}).fill('保留原版输入状态')
 await page.getByRole('button', { name: '返回工作台', exact: true }).click()
 await page.getByRole('link', { name: '写作空间', exact: true }).click()
 await page.getByRole('button', { name: '返回工作台', exact: true }).click()
 await page.getByRole('link', { name: '知识问答', exact: true }).click()
 await expect(native.getByRole('textbox',{name:'原版消息输入'})).toHaveValue('保留原版输入状态')
 expect(sessions).toBe(1)
 const shell=await page.locator('.knowledge-workspace').boundingBox()
 const frame=await page.locator('iframe[title="Open WebUI"]').boundingBox()
 expect(frame?.width).toBe(shell?.width)
 expect(frame?.height).toBe(shell?.height)
 await page.getByRole('button', { name: '返回工作台', exact: true }).click()
 await page.getByRole('button',{name:'设置',exact:true}).click()
 await expect(page.locator('.settings-workspace')).toBeVisible()
 await page.keyboard.press('Escape')
 await page.getByRole('button',{name:'切换深色模式',exact:true}).click()
 await page.getByRole('link', { name: '知识问答', exact: true }).click()
 await expect(native.locator('html')).toHaveAttribute('data-theme',/light|dark/)
 await expect(native.getByRole('textbox',{name:'原版消息输入'})).toHaveValue('保留原版输入状态')
 expect(sessions).toBe(1)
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

test('an existing knowledge citation opens the same article after a folder move',async({page,request,baseURL})=>{
 const title='移动后的知识来源'
 const body='这段原文在目录移动后仍然可见。'
 const article=await (await request.post('/api/items',{data:{kind:'note',title,parent:'',text:body,
  content:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:body}]}]}}})).json()
 const destination=await (await request.post('/api/items',{data:{kind:'folder',title:'来源的新目录',parent:''}})).json()
 const origin=new URL(baseURL!).origin
 const articleURL=`${origin}/writing/articles/${article.id}`
 const bridge=readFileSync('scripts/openwebui_citations.js','utf8').replace('__MWS_WORKSTATION_ORIGIN__',JSON.stringify(origin))
 await page.route('**/api/knowledge/session',route=>route.fulfill({json:{url:'http://127.0.0.1:47831/workstation/session#ticket=test'}}))
 await page.route('http://127.0.0.1:47831/workstation/session',route=>route.fulfill({contentType:'text/html; charset=utf-8',
  body:`<!doctype html><meta charset="utf-8"><p class="chat-assistant">参考资料 <a href="${articleURL}">[1]</a></p><script>${bridge}</script>`}))
 await page.goto('/knowledge')
 const citation=page.frameLocator('iframe[title="Open WebUI"]').locator('.mws-kb-reference')
 await expect(citation).toHaveAttribute('href',articleURL)
 const move=await request.post('/api/move',{data:{id:article.id,parent:destination.id,revision:article.revision}})
 expect(move.ok()).toBe(true)
 const moved=await (await request.get(`/api/items/${article.id}`)).json()
 expect(moved.parent).toBe(destination.id)
 await citation.hover()
 await expect(citation).toHaveAccessibleName(`知识库：${title}`)
 const opened=page.waitForEvent('popup')
 await citation.click()
 const original=await opened
 await expect(original).toHaveURL(articleURL)
 await expect(original.locator('.writing-area')).toContainText(body)
 await original.close()
})

test('pasted article links display their title in the composer and open the article',async({page,request,baseURL})=>{
 const title='知识问答链接测试'
 const article=await (await request.post('/api/items',{data:{kind:'note',title,parent:'',text:'文章正文'}})).json()
 const draft=await (await request.post('/api/items',{data:{kind:'note',title:'输入框测试',parent:'',text:''}})).json()
 const origin=new URL(baseURL!).origin
 const articleUrl=`${origin}/writing/articles/${article.id}`
 // Use the writing editor as a fixture for the separate TipTap instance in Open WebUI.
 const fixtureUrl=`${origin}/writing/articles/${draft.id}?composer-fixture`
 await page.route('**/api/knowledge/session',route=>route.fulfill({json:{url:fixtureUrl}}))
 await page.route(fixtureUrl,async route=>{
  const response=await route.fetch()
  const headers=response.headers()
  delete headers['content-security-policy']
  await route.fulfill({response,headers})
 })
 await page.goto('/knowledge')
 const native=page.frameLocator('iframe[title="Open WebUI"]')
 const input=native.locator('.tiptap.ProseMirror').first()
 const bridge=readFileSync('scripts/openwebui_citations.js','utf8').replace('__MWS_WORKSTATION_ORIGIN__',JSON.stringify(origin))
 await input.evaluate((editor,script)=>{
  editor.id='chat-input'
  const bridge=document.createElement('script')
  bridge.textContent=script
  document.head.append(bridge)
  parent.postMessage({type:'mws-openwebui-ready'},location.origin)
 },bridge)
 const paste=async(text:string)=>{
  await input.focus()
  await input.evaluate((editor,text)=>{
   const nativeEditor=(editor as HTMLElement & {editor:Editor}).editor
   nativeEditor.commands.clearContent()
   const data=new DataTransfer()
   data.setData('text/plain',text)
   editor.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:data}))
  },text)
 }
 const outside='https://example.com/writing/articles/'+article.id
 await paste(`请阅读 [原链接](${articleUrl})，也看看 ${outside}`)
 const link=native.getByRole('link',{name:title,exact:true})
 await expect(link).toHaveAttribute('href',articleUrl)
 await expect(input).toContainText(articleUrl)
 await expect(input).toContainText(outside)
 const opened=page.context().waitForEvent('page')
 await link.click()
 const documentPage=await opened
 await expect(documentPage).toHaveURL(articleUrl)
 await expect(documentPage.locator('.crumb-current')).toHaveText(title)
 await expect(link).toBeVisible()
 await documentPage.close()
 const keyboardOpened=page.context().waitForEvent('page')
 await link.press('Enter')
 const keyboardDocument=await keyboardOpened
 await expect(keyboardDocument).toHaveURL(articleUrl)
 await keyboardDocument.close()
 await paste(`${origin}/writing/articles/missing-test-article`)
 await expect(link).toHaveCount(0)
 await expect(input).toContainText('missing-test-article')
})
