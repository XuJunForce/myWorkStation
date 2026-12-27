import {test,expect,type Page} from '@playwright/test'

// Intercept only the browser permission boundary. The suite must never ask a
// tester for permission or register a real push endpoint.
async function setup(page:Page,mode:'denied'|'granted',entry='/agents/channel/general'){
  await page.addInitScript(({allow,entry})=>{
    localStorage.setItem('mws-preferences',JSON.stringify({appearance:allow==='denied'?'dark':'light'}))
    Object.defineProperty(window,'Notification',{configurable:true,value:class {
      static permission='default'
      static async requestPermission(){
        sessionStorage.setItem('asked','1')
        return this.permission=allow
      }
      constructor(title:string,options:{body:string}){
        sessionStorage.setItem('lastAlert',[title,options.body].join(' '))
      }
    }})
    if('PushManager' in window){
      Object.defineProperty(PushManager.prototype,'getSubscription',{configurable:true,value:async()=>{
        sessionStorage.setItem('subscriptionChecks',String(Number(sessionStorage.getItem('subscriptionChecks'))+1))
        if(entry==='/agents')return null
        throw new Error('Error retrieving push subscription.')
      }})
      Object.defineProperty(PushManager.prototype,'subscribe',{configurable:true,value:async()=>{
        sessionStorage.setItem('attempted','1')
        throw new Error('isolated browser')
      }})
    }
  },{allow:mode,entry})
  await page.goto(entry)
  const banner=page.getByTestId('notification-activation-banner-desktop')
  await expect(banner).toBeVisible()
  expect(await page.evaluate(()=>sessionStorage.getItem('asked'))).toBeNull()
  await banner.getByText('开启通知').click()
  const modal=page.getByRole('dialog',{name:'通知设置'})
  await expect(modal).toBeVisible()
  expect(await page.evaluate(()=>sessionStorage.getItem('asked'))).toBeNull()
  await modal.getByRole('button',{name:'开启通知',exact:true}).click()
  return modal
}
test('拒绝浏览器权限不会发起订阅或反复弹窗',async({page})=>{
  const dialog=await setup(page,'denied')
  await expect(dialog.getByRole('button',{name:'开启通知',exact:true})).toBeDisabled()
  await expect(dialog.getByRole('status')).toContainText('已拒绝')
  await page.reload()
  await expect(page.locator('.raft-bell-btn')).toBeVisible()
  await expect(page.getByTestId('notification-activation-banner-desktop')).toHaveCount(0)
  expect((await (await page.request.get('/api/agents/notifications')).json()).devices).toBe(0)
})
test('允许权限、推送不可用时回落到页面通知，静音优先',async({page},info)=>{
  const dialog=await setup(page,'granted')
  await expect(dialog.getByText('仅在页面打开时提醒',{exact:true})).toBeVisible({timeout:18000})
  await dialog.getByLabel('暂停通知').check()
  await dialog.getByRole('button',{name:'发送测试通知'}).click()
  await expect(dialog.getByRole('status')).toContainText('通知已暂停')
  expect(await page.evaluate(()=>sessionStorage.getItem('lastAlert'))).toBeNull()
  await dialog.getByLabel('暂停通知').uncheck()
  await dialog.getByRole('button',{name:'发送测试通知'}).click()
  await expect(dialog.getByRole('status')).toContainText('显示测试通知')
  expect(await page.evaluate(()=>sessionStorage.getItem('lastAlert'))).toContain('测试通知')
  await dialog.getByLabel('安静时段').check()
  await page.screenshot({path:info.outputPath('通知设置.png')})
  await dialog.getByLabel('安静时段').uncheck()
  const checks=()=>page.evaluate(()=>sessionStorage.getItem('subscriptionChecks'))
  const beforeClose=await checks()
  await dialog.getByRole('button',{name:'关闭本机通知'}).click()
  await expect(dialog.getByRole('status')).toContainText('已关闭')
  expect(await checks()).toBe(beforeClose)
  expect(await page.evaluate(()=>localStorage.getItem('mws-notification-page'))).toBeNull()
  await dialog.getByRole('button',{name:'保存设置'}).click()
  await expect(page.getByRole('dialog',{name:'通知中心'})).toBeVisible()
  expect((await (await page.request.get('/api/agents/notifications')).json()).devices).toBe(0)
  const sw=await page.evaluate(async()=> (await navigator.serviceWorker.getRegistration('/agents/'))?.scope)
  expect(sw).toContain('/agents/')
})

test('工作区根入口也能启动通知服务，订阅失败仍有页面提醒',async({page})=>{
  const dialog=await setup(page,'granted','/agents')
  await expect(dialog.getByText('仅在页面打开时提醒',{exact:true})).toBeVisible({timeout:15000})
  const result=await page.evaluate(async()=>{
    const scope=(await navigator.serviceWorker.getRegistration('/agents/'))?.scope
    return {scope,attempted:sessionStorage.getItem('attempted'),active:sessionStorage.getItem('asked')}
  })
  expect(result.active).toBe('1')
  expect(result.scope).toBe(new URL('/agents/',page.url()).href)
  expect(result.attempted).toBe('1')
  expect((await (await page.request.get('/api/agents/notifications')).json()).devices).toBe(0)
})
