import { expect, test, devices } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'

// Serve the actual installable app on a separate loopback origin so its worker
// can register. Never send a pairing request or ask for real OS permissions.
const types: Record<string, string> = {
  'index.html': 'text/html; charset=UTF-8', 'app.js': 'text/javascript',
  'sw.js': 'text/javascript', 'app.css': 'text/css',
  'manifest.webmanifest': 'application/manifest+json',
  'icon-192.png': 'image/png', 'icon-512.png': 'image/png',
}
const scope = '/mws-push/'
const offers: string[] = []
const server = createServer((req, res) => {
  if (req.method === 'POST' && req.url === scope + 'api/offer') {
    let body = ''
    req.setEncoding('utf8')
    req.on('data', chunk => { body += chunk })
    req.on('end', () => {
      const code = JSON.parse(body).code
      offers.push(code)
      res.writeHead(code === 'ABCD2345EFGH' ? 410 : 200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ state: 'waiting' }))
    })
    return
  }
  const asset = req.url?.startsWith(scope) ? req.url.slice(scope.length) || 'index.html' : ''
  if (req.method !== 'GET' || !Object.hasOwn(types, asset)) {
    res.writeHead(404).end()
    return
  }
  res.writeHead(200, { 'Content-Type': types[asset], 'Cache-Control': 'no-store' })
  res.end(readFileSync('cmd/mws-push/public/' + asset))
})
let entry: string

test.beforeAll(async () => {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('missing app port')
  entry = 'http://127.0.0.1:' + address.port + scope
})
test.afterAll(async () => {
  const closed = once(server, 'close')
  server.close()
  server.closeAllConnections()
  await closed
})

test('接收页清除地址中的配对码，重复扫码只用最新配对且不自动授权', async ({ page }) => {
  await page.setViewportSize({width:320,height:640})
  await page.emulateMedia({colorScheme:'dark'})
  await page.addInitScript(() => {
    if ('Notification' in window) Notification.requestPermission = async () => {
      sessionStorage.setItem('prompt', 'true')
      return 'denied' as NotificationPermission
    }
  })
  offers.length = 0
  const leaked: string[] = []
  page.on('request', r => {
    if (r.method() === 'POST' && r.url() !== entry+'api/offer') leaked.push(r.url())
    if (/ABCD2345EFGH|ZXCV2345QWER/.test(r.url()) || !r.url().startsWith(entry)) leaked.push(r.url())
  })
  await page.goto(entry)
  await expect(page.locator('#prepare')).toBeVisible()
  await page.locator('#code').fill('123')
  await page.locator('#prepare').click()
  await expect(page.locator('#feedback')).toContainText('12 位配对码')
  expect(offers).toEqual([])
  await page.goto(entry+'#ABCD2345EFGH')
  await expect(page.locator('#feedback')).toContainText('已过期')
  await expect(page).toHaveURL(entry)
  await page.goto(entry+'#ZXCV2345QWER')
  await expect(page.locator('#allow')).toBeVisible()
  await expect(page).toHaveURL(entry)
  expect(offers).toEqual(['ABCD2345EFGH','ZXCV2345QWER'])
  expect(leaked).toEqual([])
  expect(await page.evaluate(() => sessionStorage.getItem('prompt'))).toBeNull()
  expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBeTruthy()
  expect(await page.evaluate(async () => (await navigator.serviceWorker.ready).scope)).toEqual(entry)
  await page.locator('#allow').click()
  await expect(page.locator('#feedback')).toContainText('通知')
  expect(await page.evaluate(() => sessionStorage.getItem('prompt'))).toBe('true')
  expect(offers).toHaveLength(2)
  await page.locator('#reset').click()
  await expect(page.locator('#code')).toHaveValue('')
})

test('iPhone 尚未从主屏幕打开时只指引安装，并清理网址', async ({ browser }) => {
  const page=await browser.newPage({userAgent:devices['iPhone 14'].userAgent,viewport:{width:375,height:812}})
  try {
    const calls: string[]=[]
    page.on('request', r=>{if(r.method()!=='GET')calls.push(r.url())})
    await page.goto(entry+'#ABCD2345EFGH')
    await expect(page.locator('#install')).toBeVisible()
    await expect(page).toHaveURL(entry)
    await expect(page.locator('#allow')).not.toBeVisible()
    await expect(page.locator('#code')).not.toBeVisible()
    expect(await page.evaluate(() => document.body.scrollWidth<=innerWidth)).toBeTruthy()
    expect(calls).toEqual([])
  } finally { await page.close() }
})
