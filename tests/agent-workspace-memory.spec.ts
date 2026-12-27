import { test, expect } from '@playwright/test'
import { useComputerLayout } from './fixtures/agent-layout'

test.beforeEach(useComputerLayout)

test('Agent Workspace remembers last active channel when switching views and reloading', async ({ page }) => {
  await page.goto('/agents')
  await expect(page.locator('.raft-shell')).toBeVisible()

  // 1. Initial default channel is 'all'
  const titleBtn = page.getByTestId('channel-header-title-button')
  await expect(titleBtn).toBeVisible()
  await expect(titleBtn).toContainText('all')

  // 2. Click sidebar to create a new channel or switch to another channel
  const createChannelBtn = page.getByTestId('sidebar-create-channel-button')
  await createChannelBtn.click()

  const nameInput = page.getByRole('dialog', { name: '创建频道' }).getByLabel('频道名称')
  await expect(nameInput).toBeVisible()
  await nameInput.fill('示例项目')
  await page.getByRole('button', { name: 'Create Channel' }).click()

  // Verify the new channel is active and header displays it
  await expect(titleBtn).toContainText('示例项目')
  const projectChannelNav = page.locator('.aw-nav.active')
  await expect(projectChannelNav).toContainText('示例项目')

  // 3. Switch to another workspace mode (e.g. 写作空间) via the workbench
  await page.getByRole('button', { name: '返回工作台', exact: true }).click()
  await page.getByRole('link', { name: '写作空间', exact: true }).click()

  // Verify we are out of agents workspace
  await expect(page.locator('.raft-shell')).toHaveCount(0)
  await expect(page.locator('.app-mode-writing')).toBeVisible()

  // 4. Switch back to 多 Agent workspace via the workbench
  await page.getByRole('button', { name: '返回工作台', exact: true }).click()
  await page.getByRole('link', { name: '多 Agent', exact: true }).click()

  // Verify it restored to '示例项目' instead of defaulting back to '# all'
  await expect(page.locator('.raft-shell')).toBeVisible()
  await expect(titleBtn).toContainText('示例项目')
  await expect(page.locator('.aw-nav.active')).toContainText('示例项目')

  // 5. Test browser reload memory
  await page.reload()
  await expect(page.locator('.raft-shell')).toBeVisible()
  await expect(titleBtn).toContainText('示例项目')
  await expect(page.locator('.aw-nav.active')).toContainText('示例项目')

  // 6. Switch to Tasks rail then click Chat rail icon, verify it still restores '示例项目'
  const tasksRailIcon = page.getByTestId('left-rail-tab-tasks')
  await tasksRailIcon.click()
  await expect(page.getByTestId('channel-task-panel')).toBeVisible()

  const chatRailIcon = page.getByTestId('left-rail-tab-chat')
  await chatRailIcon.click()
  await expect(titleBtn).toContainText('示例项目')
  await expect(page.locator('.aw-nav.active')).toContainText('示例项目')
})
