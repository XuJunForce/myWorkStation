import {test,expect} from '@playwright/test'
import {readFileSync} from 'node:fs'

for(const scenario of [
 {name:'saved dark',appearance:'dark',system:'light',theme:'dark'},
 {name:'saved light',appearance:'light',system:'dark',theme:'light'},
 {name:'system dark',appearance:'system',system:'dark',theme:'dark'},
 {name:'legacy dark',appearance:null,system:'light',theme:'dark'},
] as const){
 test(`first canvas uses ${scenario.name} before React loads`,async({page})=>{
  await page.emulateMedia({colorScheme:scenario.system})
  await page.addInitScript(({appearance})=>{
   localStorage.setItem('mws-dark','true')
   if(appearance)localStorage.setItem('mws-preferences',JSON.stringify({appearance}))
   else localStorage.removeItem('mws-preferences')
  },scenario)
  // No application script or stylesheet can correct the initial theme here.
  await page.route('**/theme-bootstrap-fixture',route=>route.fulfill({contentType:'text/html',body:readFileSync('web/index.html','utf8').replace(/<script type="module"[^>]*><\/script>/,'')}))
  await page.goto('/theme-bootstrap-fixture')
  await expect(page.locator('html')).toHaveAttribute('data-theme',scenario.theme)
  expect(await page.locator('html').evaluate(el=>getComputedStyle(el).backgroundColor)).toBe(scenario.theme==='dark'?'rgb(28, 28, 28)':'rgb(243, 242, 239)')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme',scenario.theme)
 })
}

test('knowledge ticket and native page apply their theme before body scripts',async({page})=>{
 const adapter=readFileSync('scripts/openwebui_app.py','utf8')
 const bootstrap=adapter.match(/THEME_BOOTSTRAP = """([\s\S]*?)"""/)![1]
 await page.route('**/theme-bootstrap-fixture',route=>route.fulfill({contentType:'text/html',body:`<html><head>${bootstrap}</head><body><script>window.firstCanvas={scheme:getComputedStyle(document.documentElement).colorScheme,background:getComputedStyle(document.body).backgroundColor}</script></body></html>`}))
 await page.goto('/theme-bootstrap-fixture#theme=dark')
 expect(await page.evaluate(()=>(window as any).firstCanvas)).toEqual({scheme:'dark',background:'rgb(32, 32, 30)'})
 await page.goto('/theme-bootstrap-fixture')
 expect(await page.evaluate(()=>(window as any).firstCanvas)).toEqual({scheme:'dark',background:'rgb(32, 32, 30)'})
})

for(const scheme of ['light','dark'] as const){
 test(`DPSK paints the embedded ${scheme} canvas before its client mounts`,async({page})=>{
  const {apply}=await import('../scripts/dpsk-theme/index.mjs')
  const rows:any[]=[]
  apply({on(_event:string,fn:(rows:any[])=>void){fn(rows)}})
  const head=rows.map(row=>row.kind==='style'?`<style>${row.text}</style>`:
   row.kind==='script'&&row.placement==='head'?`<script>${row.text}</script>`:'').join('')
  const body=rows.filter(row=>row.kind==='script'&&row.placement==='body').map(row=>`<script>${row.text}</script>`).join('')
  const expected=scheme==='dark'?'rgb(21, 21, 23)':'rgb(255, 255, 255)'
  const savedBackground=scheme==='dark'?'#fff':'#151517'
  await page.route('**/theme-bootstrap-fixture',route=>route.fulfill({
   contentType:'text/html',body:`<iframe name="mws-dpsk-${scheme}" src="/theme-bootstrap-child"></iframe>`,
  }))
  await page.route('**/theme-bootstrap-child',route=>route.fulfill({
   contentType:'text/html',body:`<html><head>${head}
   <style>body{background-color:${savedBackground};--dsh-boot-bg:${savedBackground}} #boot{background:var(--dsh-boot-bg)}</style>
   </head><body>${body}<div id="boot"></div><script>
   window.firstCanvas=[
    getComputedStyle(document.documentElement).colorScheme,
    getComputedStyle(document.documentElement).backgroundColor,
    getComputedStyle(document.body).backgroundColor,
    getComputedStyle(document.querySelector('#boot')).backgroundColor
   ];
   </script></body></html>`,
  }))
  await page.goto('/theme-bootstrap-fixture')
  const child=page.frames().find(frame=>frame.name()===`mws-dpsk-${scheme}`)!
  expect(await child.evaluate(()=>(window as any).firstCanvas)).toEqual([scheme,expected,expected,expected])
 })
}

test('writing, monitor and agents refresh with a dark canvas before application scripts load',async({page})=>{
 await page.addInitScript(()=>localStorage.setItem('mws-preferences',JSON.stringify({appearance:'dark'})))
 await page.route('**/assets/*.js',route=>route.abort())
 for(const path of ['/writing','/monitor','/agents']){
  await page.goto(path)
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark')
  expect(await page.locator('html').evaluate(el=>getComputedStyle(el).colorScheme)).toBe('dark')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark')
 }
})
