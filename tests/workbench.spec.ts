import {expect, test, type Page} from '@playwright/test'

const modules = [
  ['写作空间', 'writing', '.native-home'],
  ['数据监控', 'monitor', '[data-testid="monitor-view"]'],
  ['多 Agent', 'agents', '.raft-shell'],
  ['Bots', 'bots', '.bots-shell'],
  ['知识问答', 'knowledge', '.knowledge-workspace'],
  ['DPSK', 'dpsk', '.dpsk-workspace'],
] as const

const home = (page: Page) => page.getByRole('button', {name: '返回工作台', exact: true})
const cards = (page: Page) => page.getByRole('navigation', {name: '工作台主导航'})

test('首页提供六个入口，进入模块后释放整列空间，返回时恢复卡片焦点', async ({page}) => {
  await page.route('**/api/knowledge/session', route => route.fulfill({status: 503, json: {state: 'failed', error: '服务未连接'}}))
  await page.route('**/api/dpsk', route => route.fulfill({json: {state: 'stopped'}}))
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('/')
  await expect(cards(page).getByRole('link')).toHaveCount(6)
  await expect(page.locator('.sidebar,.native-home,.activity-bar')).toHaveCount(0)
  for (const [name, mode, selector] of modules) {
    const card = cards(page).getByRole('link', {name, exact: true})
    await expect(card).toHaveAttribute('href', '/' + mode)
    await card.click()
    await expect(page.locator(selector)).toBeVisible()
    await expect(page.locator('.app-mode-' + mode)).toBeVisible()
    await expect(cards(page)).toHaveCount(0)
    await expect(page.locator('.activity-bar')).toHaveCount(0)
    const left = await page.locator('.app > :is(.sidebar,main)').first().boundingBox()
    expect(left?.x).toBe(0)
    await home(page).click()
    await expect(page).toHaveURL('/')
    await expect(card).toBeFocused()
  }
  expect(errors).toEqual([])
})

test('写作草稿随返回保存，原文链接和浏览器导航保持有效', async ({page, request}) => {
  await page.goto('/')
  const writing = cards(page).getByRole('link', {name: '写作空间'})
  await writing.press('Enter')
  await page.getByRole('button', {name: '新建文档', exact: true}).last().click()
  const body = page.getByRole('textbox', {name: '文档正文'})
  await body.fill('工作台切换时保存')
  const url = page.url()
  await page.keyboard.press('Control+Alt+Home')
  await expect(writing).toBeFocused()
  expect((await (await request.get('/api/items/' + url.split('/').pop())).json()).text).toContain('工作台切换时保存')
  await page.goBack()
  await expect(page).toHaveURL(url)
  await expect(body).toHaveText('工作台切换时保存')
  await page.goForward()
  await expect(writing).toBeVisible()
  await writing.click()
  await expect(page).toHaveURL(url)
  await expect(body).toHaveText('工作台切换时保存')
  await page.getByRole('button', {name: '切换侧栏'}).click()
  await home(page).click()
  await expect(cards(page)).toBeVisible()
})

test('工作台支持明暗模式、设置往返和窄屏文档抽屉', async ({page}) => {
  await page.setViewportSize({width: 390, height: 700})
  await page.emulateMedia({colorScheme: 'light', reducedMotion: 'reduce'})
  await page.goto('/')
  await page.getByRole('button', {name: '切换深色模式'}).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.getByRole('button', {name: '设置', exact: true}).click()
  await expect(page.locator('.settings-workspace')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(cards(page)).toBeVisible()
  await expect(page).toHaveURL('/')
  expect(await cards(page).evaluate(nav => nav.scrollWidth <= nav.clientWidth)).toBeTruthy()
  await cards(page).getByRole('link', {name: '写作空间'}).click()
  await page.getByRole('button', {name: '切换侧栏'}).click()
  await expect.poll(async () => (await page.locator('.sidebar').boundingBox())?.x).toBe(0)
  await page.keyboard.press('Escape')
  await home(page).click()
  await expect(cards(page)).toBeVisible()
})

test('窄屏监控工具栏不遮挡返回入口，收起侧栏后可直接回到工作台', async ({page}) => {
  await page.setViewportSize({width: 360, height: 740})
  await page.goto('/monitor')
  await expect(page.getByTestId('monitor-view')).toBeVisible()
  await expect(page.locator('.monitor-sidebar-wrap')).toBeHidden()
  await expect(page.getByRole('button', {name: '新增监控项'})).toBeInViewport({ratio: 1})
  await page.getByRole('button', {name: '切换侧栏'}).click()
  await expect(page.locator('.monitor-sidebar-wrap')).toBeVisible()
  await page.getByRole('button', {name: '关闭监控侧栏'}).click({position: {x: 330, y: 400}})
  await page.getByRole('button', {name: '指标分析', exact: true}).click()
  await expect(page.getByTestId('metric-explorer')).toBeVisible()
  await home(page).click()
  await expect(cards(page)).toBeVisible()
})
