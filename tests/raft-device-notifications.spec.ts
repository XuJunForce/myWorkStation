import { expect, test, type Page } from '@playwright/test'

const api = '/api/agents/notifications/devices'
const entry = '/agents?notifications=settings'

// These browser tests exercise local settings only. Browser subscriptions,
// CVM credentials and real provider contacts are intentionally out of scope.
async function open(page: Page) {
  await page.goto(entry)
  const settings = page.getByRole('dialog', { name: '通知设置' })
  await expect(settings).toBeVisible()
  return settings
}

test('未配置公网入口时，直达通知设置不会请求设备权限', async ({ page }) => {
  await page.addInitScript(() => {
    if ('Notification' in window) Notification.requestPermission = async () => {
      sessionStorage.setItem('unexpected-prompt', 'true')
      return 'denied' as NotificationPermission
    }
  })
  const req = page.waitForResponse(r => r.url().endsWith(api))
  const settings = await open(page)
  expect((await (await req).json()).url).toBe('')
  await expect(settings.getByText('此浏览器', { exact: true })).toBeVisible()
  await expect(settings.getByText('添加设备', { exact: true })).toHaveCount(0)
  expect(await page.evaluate(() => sessionStorage.getItem('unexpected-prompt'))).toBeNull()
})

test('扫码、确认、测试回执与移除均由本机通知设置控制', async ({ page }) => {
  let confirmed = false, removed = false, checked = 0, submitted = false
  const actions:string[] = []
  const device = {id:'paired-1', name:'测试设备', created:'2026-12-26T08:00:00Z', preview:false}
  await page.route('**'+api, async route => {
    const {action, pin, preview} = route.request().postDataJSON()
    actions.push(action)
    let json:unknown = {ok:true}, status=200
    if(action==='list')json={url:'https://push.example/mws-push/',devices:confirmed&&!removed?[device]:[]}
    if(action==='begin')json={id:'pair-1',code:'ABCD2345EFGH',link:'https://push.example/mws-push/#ABCD2345EFGH',
      qr:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',until:new Date(Date.now()+60000).toISOString()}
    if(action==='poll')json=submitted?{state:'confirm',name:device.name}:{state:'waiting'}
    if(action==='verify'){
      if(pin!=='071502'){status=400;json={error:'确认码不正确'}}
      else{confirmed=true;json={confirmed:true}}
    }
    if(action==='test')json={id:'receipt-1',state:'sent'}
    if(action==='receipt')json={state:checked++>0?'displayed':'sent'}
    if(action==='preview'){
      if(preview)device.preview=true
      else{status=500;json={error:'设置保存失败'}}
    }
    if(action==='remove')removed=true
    await route.fulfill({status,json})
  })
  const settings=await open(page)
  const panel=settings.getByRole('region',{name:'其他设备'})
  await panel.getByText('添加设备',{exact:true}).click()
  await expect(panel.getByAltText('本次配对二维码')).toBeVisible()
  await expect(panel.getByText('ABCD 2345 EFGH')).toBeVisible()
  expect(actions).not.toContain('verify')
  submitted=true
  const input=panel.getByRole('textbox',{name:/6 位确认码/})
  await input.fill('000000')
  await input.press('Enter')
  await expect(panel.getByRole('status')).toContainText('确认码不正确')
  await input.fill('071502')
  await panel.getByRole('button',{name:'确认配对'}).click()
  await expect(panel.getByText('测试设备',{exact:true})).toBeVisible()
  const preview=panel.getByLabel('允许内容预览')
  await expect(preview).not.toBeChecked()
  await preview.check()
  await expect(preview).toBeEnabled()
  await expect(preview).toBeChecked()
  await preview.click()
  await expect(panel.getByRole('status')).toContainText('设置保存失败')
  await expect(preview).toBeChecked()
  await panel.getByRole('button',{name:'发送测试通知'}).click()
  await expect(panel.getByRole('status')).toContainText('等待浏览器回执')
  await expect(panel.getByRole('status')).toContainText('浏览器已确认显示测试通知')
  await panel.getByRole('button',{name:/移除设备/}).click()
  expect(actions).not.toContain('remove')
  await panel.getByRole('button',{name:'确认移除'}).click()
  await expect(panel.getByText('测试设备',{exact:true})).toHaveCount(0)
  expect(removed).toBeTruthy()
  await panel.getByText('添加设备',{exact:true}).click()
  await expect(panel.getByRole('button',{name:'取消配对'})).toBeVisible()
  await page.keyboard.press('Escape')
  await expect.poll(()=>actions.at(-1)).toBe('cancel')
})

test('其他设备的过期订阅不会取消当前的手机配对', async ({ page }) => {
  let expired=false
  await page.route('**'+api, async route => {
    const {action}=route.request().postDataJSON()
    const device={id:'old',name:'旧设备',preview:false,created:'2026-12-26T08:00:00Z'}
    if(action==='list')return route.fulfill({json:{url:'https://push.example/mws-push/',devices:expired?[]:[device]}})
    if(action==='begin')return route.fulfill({json:{id:'new',code:'ABCD2345QWER',until:new Date(Date.now()+60000).toISOString()}})
    if(action==='test'){
      expired=true
      return route.fulfill({status:410,json:{error:'订阅已失效'}})
    }
    return route.fulfill({json:{state:'waiting'}})
  })
  const panel=(await open(page)).getByRole('region',{name:'其他设备'})
  await panel.getByRole('button',{name:'添加设备'}).click()
  await expect(panel.getByText('ABCD 2345 QWER')).toBeVisible()
  await panel.getByRole('button',{name:'发送测试通知'}).click()
  await expect(panel.getByRole('status')).toContainText('订阅已失效')
  await expect(panel.getByText('旧设备')).toHaveCount(0)
  await expect(panel.getByText('ABCD 2345 QWER')).toBeVisible()
  await panel.getByRole('button',{name:'取消配对'}).click()
  await expect(panel.getByText('ABCD 2345 QWER')).toHaveCount(0)
})
