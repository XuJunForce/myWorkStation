import { test, expect } from '@playwright/test'

test('metric explorer supports multi-step AND/OR filtering, multi-metric compare, and saved views', async ({ page, request }) => {
  await page.goto('/')
  await page.getByRole('link', { name: '数据监控', exact: true }).click()

  // Trigger a refresh so at least one sample exists in monitor-history
  await request.get('/api/monitor?force=1')

  // Clicking the first card value row navigates directly into the standalone explorer (no modal)
  const firstValueRow = page.locator('.widget-value-row.clickable').first()
  await expect(firstValueRow).toBeVisible()
  await firstValueRow.click()

  const explorer = page.getByTestId('metric-explorer')
  await expect(explorer).toBeVisible()
  expect(page.url()).toContain('/monitor/explore?')

  // Switch time range to 1 year (verify 1-year retention option is wired)
  await explorer.getByRole('group', { name: '时间范围' }).getByRole('button', { name: '1 年', exact: true }).click()
  expect(page.url()).toContain('range=1y')
  await explorer.getByRole('group', { name: '时间范围' }).getByRole('button', { name: '24 小时', exact: true }).click()

  // Multi-metric comparison: select a second metric in the left picker
  const checkboxes = explorer.locator('.mx-picker-list [role="checkbox"]')
  await expect(checkboxes.first()).toHaveAttribute('aria-checked', 'true')
  await checkboxes.nth(1).click()
  await expect(checkboxes.nth(1)).toHaveAttribute('aria-checked', 'true')
  await expect(explorer.getByLabel('多指标统计')).toBeVisible()

  // Add Step 1 via quick filter or menu, then add an OR condition inside Step 1
  await explorer.getByRole('button', { name: '添加筛选步骤' }).click()
  await explorer.getByRole('menuitem', { name: '数值', exact: true }).click()
  await expect(explorer.locator('.mx-step')).toHaveCount(1)
  await explorer.getByRole('button', { name: '完成', exact: true }).click()

  // Add an OR condition to Step 1
  await explorer.locator('.mx-step').first().getByRole('button', { name: '或', exact: true }).click()
  await explorer.getByRole('menuitem', { name: '状态', exact: true }).click()
  await expect(explorer.locator('.mx-step').first().locator('.mx-or')).toHaveText('或')
  await explorer.getByRole('button', { name: '完成', exact: true }).click()

  // Add Step 2 (AND funnel)
  await explorer.getByRole('button', { name: '添加下一步筛选' }).click()
  await explorer.getByRole('menuitem', { name: '时段', exact: true }).click()
  await expect(explorer.locator('.mx-step')).toHaveCount(2)
  await explorer.getByRole('button', { name: '完成', exact: true }).click()

  // Save current filter view and clean it up
  await explorer.getByRole('button', { name: /^视图/ }).click()
  const viewsDialog = explorer.getByRole('dialog', { name: '保存的视图' })
  await viewsDialog.getByLabel('视图名称').fill('多步双指标测试视图')
  await viewsDialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(viewsDialog.getByText('多步双指标测试视图')).toBeVisible()
  await viewsDialog.getByRole('button', { name: '删除视图 多步双指标测试视图' }).click()
  await expect(viewsDialog.getByText('还没有保存的视图')).toBeVisible()

  // Return to monitor board
  await explorer.getByRole('button', { name: '监控画板' }).click()
  await expect(page.getByTestId('monitor-view')).toBeVisible()
})
