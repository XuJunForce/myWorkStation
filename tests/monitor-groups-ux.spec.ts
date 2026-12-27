import { test, expect } from '@playwright/test'

test.describe('Monitor Groups UX & Drag-to-Switch-Group', () => {
  test('inline add group: blur with empty cancels; blur with value creates group directly', async ({ page }) => {
    await page.goto('/')

    // Navigate to Data Monitoring via the workbench
    await page.getByRole('link', { name: '数据监控', exact: true }).click()
    await expect(page.getByTestId('monitor-view')).toBeVisible()

    // 1. Verify inline add tab is embedded in the tabs bar
    const addTabBtn = page.getByRole('button', { name: '新建分组', exact: true }).first()
    await expect(addTabBtn).toBeVisible()
    await addTabBtn.click()

    // Input appears embedded without any separate "Confirm" / "Create" button
    const inlineInput = page.getByRole('textbox', { name: '新分组名称', exact: true })
    await expect(inlineInput).toBeVisible()
    await expect(page.getByRole('button', { name: '确定', exact: true })).toHaveCount(0)

    // Blur without text -> cancels and returns to button
    await inlineInput.focus()
    await inlineInput.blur()
    await expect(addTabBtn).toBeVisible()
    await expect(inlineInput).toHaveCount(0)

    // Click again, enter name and blur -> creates group directly without confirm button
    await addTabBtn.click()
    const activeInput = page.getByRole('textbox', { name: '新分组名称', exact: true })
    await activeInput.fill('网络存储')
    await activeInput.blur()

    // New group tab is created directly
    const tablist = page.getByRole('tablist', { name: '监控分组标签栏', exact: true })
    await expect(tablist.getByRole('tab', { name: /网络存储/ })).toBeVisible()
  })

  test('group tabs and sidebar provide ... more button with delete option and integrated pill style', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('link', { name: '数据监控', exact: true }).click()
    await expect(page.getByTestId('monitor-view')).toBeVisible()

    // 1. Verify sidebar group nav row is an integrated pill (host info row is active)
    const hostNavRow = page.locator('.monitor-group-nav-row', { hasText: '主机信息' })
    await hostNavRow.click()
    await expect(hostNavRow).toHaveClass(/active/)
    // More button is inside the unified row
    const sideMoreBtn = hostNavRow.locator('.monitor-group-more-trigger')
    await expect(sideMoreBtn).toBeAttached()

    // 2. Click more button -> menu renders via Portal without being clipped
    await sideMoreBtn.click()
    const popover = page.locator('.monitor-group-menu-popover')
    await expect(popover).toBeVisible()
    await expect(popover).toHaveCSS('position', 'fixed')
    await expect(popover.getByRole('button', { name: '重命名分组' })).toBeVisible()
    await expect(popover.getByRole('button', { name: '删除分组', exact: true })).toBeVisible()

    // Click outside to dismiss
    await page.mouse.click(10, 10)
    await expect(popover).toHaveCount(0)

    // 3. Create a temporary group to test deletion
    const addTabBtn = page.getByRole('button', { name: '新建分组', exact: true }).first()
    await addTabBtn.click()
    const input = page.getByRole('textbox', { name: '新分组名称', exact: true })
    await input.fill('待删除分组')
    await input.press('Enter')

    const tablist = page.getByRole('tablist', { name: '监控分组标签栏', exact: true })
    await expect(tablist.getByRole('tab', { name: /待删除分组/ })).toBeVisible()

    // Verify ... more button on the group tab
    const moreBtn = page.getByRole('button', { name: '待删除分组 更多选项' }).first()
    await expect(moreBtn).toBeAttached()
    await moreBtn.click()

    // Popover menu appears with delete option
    const deleteBtn = page.getByRole('button', { name: '删除分组', exact: true })
    await expect(deleteBtn).toBeVisible()

    // Accept dialog confirm
    page.on('dialog', dialog => dialog.accept())
    await deleteBtn.click()

    // Group is deleted
    await expect(tablist.getByRole('tab', { name: /待删除分组/ })).toHaveCount(0)
  })

  test('sidebar metric quick list collapses by group and supports drag to switch group', async ({ page, request }) => {
    await page.goto('/')
    await page.getByRole('link', { name: '数据监控', exact: true }).click()
    await expect(page.getByTestId('monitor-sidebar')).toBeVisible()

    // Verify metric quick list sections by group exist
    const hostHeader = page.locator('.monitor-collapsible-header', { hasText: '主机信息' })
    await expect(hostHeader).toBeVisible()

    const aiHeader = page.locator('.monitor-collapsible-header', { hasText: 'AI 订阅' })
    await expect(aiHeader).toBeVisible()

    // Verify collapsible toggle
    await hostHeader.click()
    // Body under hostHeader is collapsed
    await expect(page.locator('.monitor-collapsible-group.is-collapsed')).toBeVisible()
    // Click again to expand
    await hostHeader.click()
    await expect(page.locator('.monitor-collapsible-group.is-collapsed')).toHaveCount(0)

    // Verify metric items in quick list have draggable attribute
    const fanItem = page.locator('.monitor-metric-quick-item', { hasText: 'Mac mini 风扇转速' })
    await expect(fanItem).toBeVisible()
    await expect(fanItem).toHaveAttribute('draggable', 'true')

    // Drag metric item to another group section to switch group
    const aiGroupDropZone = page.locator('.monitor-collapsible-group', { has: aiHeader })
    try {
      await fanItem.dragTo(aiGroupDropZone)
      await expect(aiGroupDropZone.locator('.monitor-metric-quick-item', { hasText: 'Mac mini 风扇转速' })).toBeVisible()
    } finally {
      const restore = await request.put('/api/monitor/widgets/mac-mini-fan', { data: { group: 'host' } })
      expect(restore.ok()).toBe(true)
    }
  })
})
