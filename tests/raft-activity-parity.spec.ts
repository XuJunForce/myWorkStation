import { test, expect } from '@playwright/test'
import { fulfillAgentSync } from './fixtures/agent-sync'

test('1:1 Raft Activity View Parity', async ({ page }) => {
  // 1. Visit /agents and click Activity icon in left rail
  await page.goto('/agents')
  await expect(page.locator('.raft-shell')).toBeVisible()

  const activityRailBtn = page.getByTestId('left-rail-tab-activity')
  await expect(activityRailBtn).toBeVisible()
  await activityRailBtn.click()

  // Verify URL updated to /agents/activity
  await expect(page).toHaveURL(/\/agents\/activity/)
  await expect(activityRailBtn).toHaveClass(/active/)

  // 2. Activity Sidebar (Column 2) exists and matches 1:1 structure
  const sidebar = page.getByTestId('activity-sidebar')
  await expect(sidebar).toBeVisible()

  // Header titles
  await expect(sidebar.locator('.raft-activity-header-titles h2')).toHaveText('动态')
  await expect(sidebar.getByRole('button',{name:/跳转到下一条未读动态/})).toContainText('条未读')
  await expect(sidebar.getByRole('button',{name:'全部已读',exact:true})).toBeVisible()

  // Filter button & dropdown menu
  const filterBtn = page.getByTestId('activity-filter-trigger')
  await expect(filterBtn).toBeVisible()
  await expect(filterBtn).toContainText('筛选')

  await filterBtn.click()
  const filterMenu = page.getByTestId('activity-filter-menu')
  await expect(filterMenu).toBeVisible()
  await expect(filterMenu).toContainText('全部')
  await expect(filterMenu).toContainText('未读')
  await expect(filterMenu).toContainText('提及')
  await expect(filterMenu).toContainText('已置顶')
  await expect(filterMenu).toContainText('已保存')
  await expect(filterMenu).toContainText('Artifacts')

  // Close filter menu by clicking '全部'
  await filterMenu.getByText('全部').click()
  await expect(filterMenu).not.toBeVisible()

  // 3. Date-grouped conversation list
  await expect(sidebar.locator('.raft-activity-date-heading').first()).toBeVisible()
  const inboxItems = sidebar.locator('[data-slot="inbox-item"]')
  await expect(inboxItems.first()).toBeVisible()
  await expect(inboxItems.first().locator('[data-slot="inbox-item-title"]')).toBeVisible()
  await expect(inboxItems.first().locator('[data-slot="inbox-item-timestamp"]')).toBeVisible()
  await expect(inboxItems.first().locator('[data-slot="inbox-item-body"]')).toBeVisible()

  // Done button
  const doneBtn = inboxItems.first().locator('.raft-inbox-done-btn')
  await expect(doneBtn).toBeAttached()

  // Opening the hub does not mark the first conversation read.
  await expect(page.getByText('没有打开的对话')).toBeVisible()
  const general = sidebar.getByTestId('activity-item-general')
  await general.locator('.rc-activity-open').click()
  await expect(page).toHaveURL(/\/agents\/activity\?open=channel%3Ageneral/)
  await expect(general).toHaveAttribute('data-active', 'true')
  const mainPaper = page.locator('.aw-main.raft-paper')
  await expect(mainPaper).toBeVisible()
  await expect(mainPaper.locator('.aw-channel-head')).toBeVisible()
  await expect(mainPaper.getByRole('button', { name: '频道任务看板' })).toBeVisible()
  await expect(mainPaper.getByRole('button', { name: '频道文件与 Artifacts' })).toBeVisible()
  await expect(mainPaper.locator('[data-testid="composer-textarea"]')).toBeVisible()

  // 5. Deep link with open and msg params
  const first = await mainPaper.locator('[data-msg-id]').first().getAttribute('data-msg-id')
  await page.goto('/agents/activity?open=channel%3Ageneral&msg=' + first)
  await expect(mainPaper.locator('[data-msg-id="'+first+'"]')).toBeVisible()
  await expect(page.locator('.raft-shell')).toBeVisible()
  await expect(sidebar).toBeVisible()
  await expect(mainPaper).toBeVisible()
})

for (const appearance of ['light', 'dark'] as const) {
  test(`Activity keeps the conversation within its column in ${appearance} mode`, async ({ page }) => {
    await page.addInitScript(appearance => {
      localStorage.setItem('mws-preferences', JSON.stringify({ appearance, theme: 'feishu' }))
    }, appearance)

    const snapshot = await (await page.request.get('/api/agents')).json()
    const channel = snapshot.workspace.channels.find((channel: { id: string }) => channel.id === 'general')
    channel.name = '用于检查窄窗口的超长频道标题'.repeat(5)
    const messageFields = { channel: 'general', kind: 'message', created: new Date().toISOString() }
    snapshot.workspace.messages = [
      { ...messageFields, id: 'activity-resize-message', author: 'user', content: '分栏宽度回归' },
      {
        ...messageFields, id: 'activity-resize-reply', author: snapshot.workspace.agents[0].id,
        thread: 'activity-resize-message',
        content: `${'一段用于检查重新换行的消息。'.repeat(15)}\n\n| 测试 | 结果 |\n| --- | --- |\n| 分栏 | 独立显示 |`,
      },
    ]
    await page.route('**/api/agents/sync?**', route => fulfillAgentSync(route, snapshot))
    // This test supplies synthetic message IDs to sync. Persist the corresponding
    // activity mutations on that same fixture instead of the unrelated server.
    await page.route('**/api/agents/activity', async route=>{
      const {action,id,message,created}=route.request().postDataJSON()
      expect(id).toBe('general')
      expect(message).toBe('activity-resize-message')
      expect(['done','restore']).toContain(action)
      snapshot.workspace.activityDone=action==='done'?{[id]:message+'/'+created}:{}
      await route.fulfill({json:{ok:true}})
    })
    await page.goto('/agents/activity?open=channel%3Ageneral')

    const sidebar = page.getByTestId('activity-sidebar')
    const handle = sidebar.getByRole('separator', { name: '调整列表宽度' })
    const conversation = page.locator('.aw-main.raft-paper')
    const message = conversation.locator('.raft-msg-row').filter({ hasText: '分栏宽度回归' })
    const reply = message.getByRole('button', { name: '1 条回复' })
    const composer = conversation.getByTestId('composer-textarea')
    const checkColumns = async () => {
      const list = (await sidebar.boundingBox())!
      const pane = (await conversation.boundingBox())!
      expect(pane.x).toBeCloseTo(list.x + list.width, 1)
      expect(pane.x + pane.width).toBeLessThanOrEqual(page.viewportSize()!.width)
      for (const item of [message, reply, composer, conversation.getByTestId('channel-overflow-trigger')]) {
        const box = (await item.boundingBox())!
        expect(box.x).toBeGreaterThanOrEqual(pane.x)
        expect(box.x + box.width).toBeLessThanOrEqual(pane.x + pane.width)
      }
      return { list, pane }
    }

    await expect(reply).toContainText('独立显示')
    await reply.click()
    const discussion = page.getByRole('complementary', { name: '线程', exact: true })
    await expect(discussion.getByRole('cell', { name: '独立显示' })).toBeVisible()
    await discussion.getByRole('button', { name: '关闭线程' }).click()
    const initial = await checkColumns()
    const divider = (await handle.boundingBox())!
    const x = divider.x + divider.width / 2
    const y = divider.y + divider.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 120, y, { steps: 5 })
    await expect(handle).toHaveAttribute('aria-valuenow', '500')
    const widened = await checkColumns()
    expect(widened.list.width).toBe(initial.list.width + 120)
    expect(widened.pane.width).toBe(initial.pane.width - 120)
    await page.mouse.up()

    await page.reload()
    await expect(handle).toHaveAttribute('aria-valuenow', '500')
    await expect(message).toBeVisible()
    await page.setViewportSize({ width: 820, height: 860 })
    await expect.poll(async () => Number(await handle.getAttribute('aria-valuenow'))).toBeLessThan(380)
    const narrow = await checkColumns()
    await page.setViewportSize({ width: 1440, height: 1000 })
    await expect(handle).toHaveAttribute('aria-valuenow', '500')

    await page.setViewportSize({ width: 820, height: 860 })
    await expect(handle).toHaveAttribute('aria-valuenow', String(narrow.list.width))
    await handle.press('ArrowLeft')
    await expect(handle).toHaveAttribute('aria-valuenow', String(narrow.list.width - 20))
    expect((await checkColumns()).pane.width).toBe(narrow.pane.width + 20)

    await page.setViewportSize({ width: 420, height: 860 })
    await expect(sidebar).toBeHidden()
    await expect(conversation).toBeVisible()
    await conversation.getByRole('button', { name: '返回动态' }).click()
    await expect(sidebar).toBeVisible()
    await expect(conversation).toBeHidden()
    await sidebar.getByTestId('activity-filter-trigger').click()
    const menu = sidebar.getByTestId('activity-filter-menu')
    await expect(menu).toBeVisible()
    const menuBox = (await menu.boundingBox())!
    expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(page.viewportSize()!.width)

    await menu.getByText('全部', { exact: true }).click()
    await page.mouse.move(0, 0)
    const activity = sidebar.getByTestId('activity-item-general')
    const timestamp = activity.locator('[data-slot="inbox-item-timestamp"]')
    const done = activity.getByRole('button', { name: /标记为完成/ })
    await expect(timestamp).toBeVisible()
    await expect(done).toHaveCSS('opacity', '0')

    await activity.hover()
    await expect(timestamp).toBeHidden()
    await expect(done).toHaveCSS('opacity', '1')
    await expect(done).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    const itemBox = (await activity.boundingBox())!
    const doneBox = (await done.boundingBox())!
    const line = (await activity.locator('.rc-activity-line').boundingBox())!
    expect(doneBox.x + doneBox.width).toBeLessThanOrEqual(itemBox.x + itemBox.width)
    expect(Math.abs(doneBox.y + doneBox.height / 2 - line.y - line.height / 2)).toBeLessThan(6)

    await page.mouse.move(0, 0)
    await expect(timestamp).toBeVisible()
    await sidebar.getByTestId('activity-filter-trigger').focus()
    await page.keyboard.press('Tab')
    await expect(activity.locator('.rc-activity-open')).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(done).toBeFocused()
    await expect(timestamp).toBeHidden()
    await expect(done).toHaveCSS('opacity', '1')
    await expect(done).toHaveCSS('outline-style', 'solid')
    await done.press('Enter')
    await expect(activity).toHaveCount(0)
    await sidebar.getByTestId('activity-filter-trigger').click()
    await sidebar.getByRole('menuitemradio', { name: '已完成' }).click()
    await activity.hover()
    await activity.getByRole('button', { name: /恢复/ }).click()
    await expect(activity).toHaveCount(0)
    await sidebar.getByTestId('activity-filter-trigger').click()
    await sidebar.getByRole('menuitemradio', { name: '全部' }).click()
    await expect(activity).toBeVisible()
  })
}

test('a filtered activity opens the matching message and can be restored from the URL', async ({page}) => {
  const snapshot = await (await page.request.get('/api/agents')).json()
  const base = { channel: 'general', author: 'user', kind: 'message', created: new Date().toISOString() }
  snapshot.workspace.messages = [
    { ...base, id: 'earlier-saved', content: '已保存的旧消息', saved: true },
    { ...base, id: 'later', content: '最近的消息' },
  ]
  await page.route('**/api/agents/sync?**', route => fulfillAgentSync(route, snapshot))
  await page.goto('/agents/activity')
  const sidebar = page.getByTestId('activity-sidebar')
  const item = sidebar.getByTestId('activity-item-general')
  const trigger = sidebar.getByTestId('activity-filter-trigger')
  await expect(item).toContainText('最近的消息')
  await trigger.press('ArrowDown')
  await expect(sidebar.getByRole('menuitemradio').first()).toBeFocused()
  await sidebar.getByRole('menuitemradio',{name:'已保存'}).click()
  await expect(item).toContainText('已保存的旧消息')
  await item.locator('.rc-activity-open').click()
  await expect(page).toHaveURL(/open=channel%3Ageneral&filter=saved&msg=earlier-saved/)
  const hit = page.locator('[data-msg-id="earlier-saved"]')
  await expect(hit).toHaveClass(/raft-msg-highlight/)
  await page.reload()
  await expect(hit).toHaveClass(/raft-msg-highlight/)
  await expect(trigger).toContainText('已保存')
  await trigger.click()
  await sidebar.getByRole('menuitemradio',{name:'全部'}).click()
  await expect(item).toContainText('最近的消息')
  await page.goBack()
  await expect(item).toContainText('已保存的旧消息')
  await expect(trigger).toContainText('已保存')
})
