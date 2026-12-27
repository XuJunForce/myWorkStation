import {test,expect} from '@playwright/test'
import {readFileSync} from 'node:fs'

test('DPSK fills the workspace and preserves the frame across workspace switching',async({page})=>{
 let running=false
 await page.route('**/api/dpsk**',async route=>{
  if(route.request().url().endsWith('/start'))running=true
  if(route.request().url().endsWith('/stop'))running=false
  await route.fulfill({json:{state:running?'ready':'stopped',url:running?'http://127.0.0.1:3080/?token=fixture':'',message:'',repo:'/tmp/harness',logPath:'/tmp/dpsk.log'}})
 })
 await page.route('http://127.0.0.1:3080/**',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:'<h1>Harness fixture</h1><input aria-label="会话草稿">'}))
 await page.goto('/dpsk')
 await expect(page.getByRole('region',{name:'DPSK 工作区'})).toBeVisible()
 await page.getByRole('button',{name:'启动本机 Harness'}).click()
 const frame=page.frameLocator('iframe[title="DeepSeek Harness 原版工作区"]')
 await frame.getByRole('textbox',{name:'会话草稿'}).fill('keep this session')
 await page.getByRole('button', { name: '返回工作台', exact: true }).click()
 await page.getByRole('link', { name: '写作空间', exact: true }).click()
 await page.getByRole('button', { name: '返回工作台', exact: true }).click()
 await page.getByRole('link', { name: 'DPSK', exact: true }).click()
 await expect(frame.getByRole('textbox',{name:'会话草稿'})).toHaveValue('keep this session')
 await page.reload()
 await expect(page.getByRole('region',{name:'DPSK 工作区'})).toBeVisible()
 await expect(page.getByRole('button',{name:'停止服务'})).toHaveCount(0)
 await expect(page.locator('.dpsk-header')).toHaveCount(0)
 const bounds=await page.locator('iframe[title="DeepSeek Harness 原版工作区"]').boundingBox()
 expect(bounds?.y).toBe(0)
 expect(bounds?.height).toBe(page.viewportSize()!.height)
})

test('DPSK shows a one-click update beside the account avatar without a details panel',async({page})=>{
 let installs=0
 await page.route('**/api/dpsk**',async route=>{
  if(route.request().url().endsWith('/updates/install'))installs++
  await route.fulfill({json:{state:'ready',url:'http://127.0.0.1:3080/?token=fixture',message:'',repo:'/tmp/harness',logPath:'/tmp/dpsk.log',update:{current:'0.2.2-rc.1',latest:'0.2.2-rc.3',available:true,installing:installs>0,checking:false,schedule:'每天 10:00 · Asia/Singapore'}}})
 })
 const bridge=readFileSync('scripts/dpsk-theme/client.js','utf8')
 await page.route('http://127.0.0.1:3080/**',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:`<body>
  <div id="account-row" style="display:flex;align-items:center;position:fixed;bottom:10px;width:280px">
   <div data-inset="true" style="flex:1;min-width:0"><div><button data-signed-out="false" data-collapsed="false" aria-label="账号菜单">头像</button></div></div>
  </div>
  <script>window.__ModuleLoader__={load({factory}){let preference='light';factory().apply({theme:{getTheme:()=>({preference}),setTheme(v){preference=v}},on(){},effect(fn){fn()}})}};</script>
  <script>${bridge}</script></body>`}))
 await page.goto('/dpsk')
 const frame=page.frameLocator('iframe[title="DeepSeek Harness 原版工作区"]')
 const badge=frame.getByRole('button',{name:'新版本',exact:true})
 await expect(badge).toBeVisible()
 expect(installs).toBe(0)
 await expect(frame.locator('#account-row')).toContainText('新版本')
 const avatar=await frame.getByRole('button',{name:'账号菜单'}).boundingBox()
 const bounds=await badge.boundingBox()
 expect(bounds!.x).toBeGreaterThan(avatar!.x+avatar!.width)
 expect(Math.abs((bounds!.y+bounds!.height/2)-(avatar!.y+avatar!.height/2))).toBeLessThan(2)
 await badge.click()
 await expect(frame.getByRole('button',{name:'更新中…',exact:true})).toBeDisabled()
 await expect.poll(()=>installs).toBe(1)
 await expect(page.getByRole('dialog')).toHaveCount(0)
 await expect(frame.getByRole('dialog')).toHaveCount(0)
 await expect(page.locator('.dpsk-update-anchor')).toHaveCount(0)
})


test('DPSK follows page and system themes without reloading its session',async({page})=>{
 await page.addInitScript(()=>localStorage.setItem('mws-preferences',JSON.stringify({appearance:'system'})))
 await page.emulateMedia({colorScheme:'light'})
 await page.route('**/api/dpsk',route=>route.fulfill({json:{state:'ready',url:'http://127.0.0.1:3080/?token=theme-fixture',repo:'/tmp/harness',logPath:'/tmp/dpsk.log'}}))
 const bridge=readFileSync('scripts/dpsk-theme/client.js','utf8')
 const styles=readFileSync('web/src/dpskEmbed.css','utf8')
 await page.route('http://127.0.0.1:3080/**',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:`<head><style>${styles}</style></head><body data-ds-dark-theme><input aria-label="会话草稿"><script>
  window.__ModuleLoader__={load({factory}){
   const listeners=[];let preference='dark';
   const publish=value=>{preference=value;listeners.forEach(fn=>fn(value))};
   const present=value=>{document.body.toggleAttribute('data-ds-dark-theme',value==='dark');document.documentElement.style.colorScheme=value};
   factory().apply({theme:{getTheme:()=>({preference}),setTheme:publish},on(event,fn){listeners.push(fn)},effect(fn){fn()}})
   listeners.push(present);
   present(preference);
   window.addEventListener('test-harness-theme',event=>publish(event.detail));
  }};
  </script><script>${bridge}</script></body>`}))
 await page.goto('/dpsk')
 const frame=page.frameLocator('iframe[title="DeepSeek Harness 原版工作区"]')
 await expect(frame.locator('body')).not.toHaveAttribute('data-ds-dark-theme','')
 await expect(frame.locator('body')).toHaveCSS('background-color','rgb(255, 255, 255)')
 await frame.getByRole('textbox',{name:'会话草稿'}).fill('主题切换保留草稿')
 await page.emulateMedia({colorScheme:'dark'})
 await expect(frame.locator('body')).toHaveAttribute('data-ds-dark-theme','')
 await expect(frame.locator('body')).toHaveCSS('background-color','rgb(21, 21, 23)')
 await page.getByRole('button', { name: '返回工作台', exact: true }).click()
 await page.getByRole('button',{name:'切换深色模式',exact:true}).click()
 await page.getByRole('link', { name: 'DPSK', exact: true }).click()
 await expect(frame.locator('body')).not.toHaveAttribute('data-ds-dark-theme','')
 await expect(frame.locator('body')).toHaveCSS('background-color','rgb(255, 255, 255)')
 await page.getByRole('button', { name: '返回工作台', exact: true }).click()
 await page.getByRole('button',{name:'切换深色模式',exact:true}).click()
 await page.getByRole('link', { name: 'DPSK', exact: true }).click()
 await expect(frame.locator('body')).toHaveAttribute('data-ds-dark-theme','')
 await frame.locator('body').evaluate(()=>{
  window.dispatchEvent(new CustomEvent('test-harness-theme',{detail:'light'}))
 })
 await expect(frame.locator('body')).toHaveAttribute('data-ds-dark-theme','')
 await expect(frame.locator('body')).toHaveCSS('background-color','rgb(21, 21, 23)')
 await expect(frame.getByRole('textbox',{name:'会话草稿'})).toHaveValue('主题切换保留草稿')
})

test('DPSK 左侧栏使用工作台的宽度范围并保留原生折叠与右列', async ({page}) => {
  await page.route('**/api/dpsk', route => route.fulfill({json: {state:'ready', url:'http://127.0.0.1:3080/?token=fixture'}}))
  const bridge = readFileSync('scripts/dpsk-theme/client.js', 'utf8')
  const styles = readFileSync('web/src/dpskEmbed.css', 'utf8')
  await page.route('http://127.0.0.1:3080/**', route => route.fulfill({contentType:'text/html; charset=utf-8',body:`
    <style>${styles}body{margin:0}#frame{position:relative;display:grid;height:100vh}
    [data-side=sidebar]{position:absolute;top:0;bottom:0}</style>
    <div id="frame" style="grid-template-columns:280px minmax(400px,1fr) minmax(0px,320px)">
      <div id="sidebar"><div data-slot="sidebar"><div style="width:280px"></div></div></div>
      <main><input aria-label="会话草稿"></main><aside id="right"></aside>
      <div data-side="sidebar" style="left:280px"></div>
    </div>
    <script>
      window.__ModuleLoader__={load({factory}){factory().apply({theme:{getTheme:()=>({preference:'light'}),setTheme(){}},on(){},effect(fn){fn()}})}}
    </script><script>${bridge}</script>`}))
  await page.goto('/dpsk')
  const frame = page.frameLocator('iframe[title="DeepSeek Harness 原版工作区"]')
  const edge = frame.getByRole('separator',{name:'调整 DPSK 侧栏宽度'})
  const sidebar = frame.locator('#sidebar')
  const field = frame.getByRole('textbox')
  await expect(edge).toHaveAttribute('aria-valuenow','245')
  await expect(sidebar).toHaveCSS('width','245px')
  await field.fill('保留会话')
  await page.mouse.move(245,280)
  await page.mouse.down()
  await page.mouse.move(115,280)
  await expect(sidebar).toHaveCSS('width','220px')
  await page.mouse.move(610,280)
  await page.mouse.up()
  await expect(sidebar).toHaveCSS('width','480px')
  await expect(frame.locator('#right')).toHaveCSS('width','320px')
  await edge.press('ArrowLeft')
  await expect(sidebar).toHaveCSS('width','470px')
  await frame.locator('#frame').evaluate(el=>{
    el.querySelector('[data-side=sidebar]')!.remove()
    el.style.gridTemplateColumns='56px minmax(400px,1fr) minmax(0px,360px)'
  })
  await expect(sidebar).toHaveCSS('width','56px')
  await frame.locator('#frame').evaluate(el=>{
    el.style.gridTemplateColumns='280px minmax(400px,1fr) minmax(0px,360px)'
    const handle=document.createElement('div')
    handle.dataset.side='sidebar'
    el.append(handle)
  })
  await expect(sidebar).toHaveCSS('width','470px')
  await expect(frame.locator('#right')).toHaveCSS('width','360px')
  await expect(field).toHaveValue('保留会话')
  await page.reload()
  await expect(sidebar).toHaveCSS('width','470px')
  await edge.dblclick()
  await expect(sidebar).toHaveCSS('width','245px')
})
