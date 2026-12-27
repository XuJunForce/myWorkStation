import { test, expect } from '@playwright/test'

test('monitor keeps custom rows and scales card geometry with the available width', async ({ page }) => {
  // The first row needs 1412 logical pixels including its two gaps.
  const widths = [460, 420, 500, 470, 500, 370, 414, 490, 420]
  await page.route('**/api/monitor', async route => {
    const response = await route.fetch()
    const board = await response.json()
    board.widgets = board.widgets.slice(0, widths.length)
    board.widgets.forEach((widget: { meta: object }, i: number) => {
      widget.meta = { ...widget.meta, width: String(widths[i]), height: i === 3 ? '260' : '250' }
    })
    await route.fulfill({ response, json: board })
  })
  await page.goto('/monitor')
  const grid = page.locator('.monitor-widgets-grid')
  await expect(grid.locator('article')).toHaveCount(widths.length)

  const measure = () => grid.evaluate(el => {
    const box = el.getBoundingClientRect()
    const scroll = el.closest('.monitor-canvas-scroll')!
    const cards = Array.from(el.children, card => {
      const r = card.getBoundingClientRect()
      return [r.left - box.left, r.top - box.top, r.width, r.height].map(v => Math.round(v / box.width * 10000))
    })
    return { cards, width: box.width, overflow: scroll.scrollWidth - scroll.clientWidth }
  })

  await page.setViewportSize({ width: 2048, height: 1200 })
  await expect.poll(async () => (await measure()).width).toBeGreaterThan(1440)
  const wide = await measure()
  expect(new Set(wide.cards.map(card => card[1])).size).toBe(3)
  expect(wide.cards.filter(card => card[0] === 0)).toEqual([wide.cards[0], wide.cards[3], wide.cards[6]])
  let previousWidth = wide.width
  for (const width of [1650, 1050, 710]) {
    await page.setViewportSize({ width, height: 900 })
    await expect.poll(async () => (await measure()).width).toBeLessThan(previousWidth)
    const current = await measure()
    previousWidth = current.width
    expect(current.overflow).toBe(0)
    expect(current.cards).toEqual(wide.cards)
  }
  await page.getByRole('button', { name: '多维表视图' }).click()
  await page.getByRole('button', { name: '画板视图' }).click()
  expect((await measure()).cards).toEqual(wide.cards)
})

test('scaled default cards resize in board pixels and keep the untouched dimension', async ({ page, request }) => {
  const board = await (await request.get('/api/monitor')).json()
  await page.route('**/api/monitor/widgets/*', route => route.fulfill({ json: board }))
  await page.setViewportSize({ width: 1280, height: 960 })
  await page.goto('/monitor')
  const grid = page.locator('.monitor-widgets-grid')
  const first = grid.locator('article').first()
  await expect(first).toBeVisible()
  const initial = (await grid.boundingBox())!
  await page.getByRole('button', { name: '切换侧栏', exact: true }).click()
  await page.locator('#workspace-sidebar').evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)).then(() => {}))
  await expect.poll(async () => (await grid.boundingBox())!.width).toBeGreaterThan(initial.width + 100)
  const before = (await first.boundingBox())!
  const handle = (await first.locator('[data-resize-handle="s"]').boundingBox())!
  const saved = page.waitForRequest(req => req.method() === 'PUT' && req.url().includes('/api/monitor/widgets/'))
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
  await page.mouse.down()
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2 + 80, { steps: 5 })
  await page.mouse.up()
  const meta = (await saved).postDataJSON().meta
  expect(meta.width).toBeUndefined()
  const after = (await first.boundingBox())!
  expect(Math.abs(after.height - before.height - 80)).toBeLessThan(6)
  expect(after.width).toBeCloseTo(before.width, 1)
  expect((await grid.locator('article').nth(2).boundingBox())!.y).toBeCloseTo(before.y, 1)
})
