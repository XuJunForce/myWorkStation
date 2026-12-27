import { test, expect } from '@playwright/test'
import { useComputerLayout } from './fixtures/agent-layout'

test.beforeEach(useComputerLayout)

test('1:1 Raft Channel Header, Subtabs, Details Panel & Composer Parity', async ({ page }) => {
  await page.goto('/agents')
  await expect(page.locator('.raft-shell')).toBeVisible()

  // 1. Channel Header
  const titleBtn = page.getByTestId('channel-header-title-button')
  await expect(titleBtn).toBeVisible()
  await expect(page.getByTestId('channel-topbar-search')).toBeVisible()
  const overflowBtn = page.getByTestId('channel-overflow-trigger')
  await expect(overflowBtn).toBeVisible()
  await expect(page.locator('.aw-channel-head').getByRole('button', { name: '展开', exact: true })).toHaveCount(0)

  // 2. Channel Subtabs (聊天 | 任务 | 文件)
  const chatTab = page.getByTestId('panel-tab-chat')
  const tasksTab = page.getByTestId('panel-tab-tasks')
  const filesTab = page.getByTestId('panel-tab-files')
  await expect(chatTab).toContainText('聊天')
  await expect(tasksTab).toContainText('任务')
  await expect(filesTab).toContainText('文件')

  // 3. Messages 1:1 Raft structure
  await expect(page.locator('[data-slot="message-item"]').first()).toBeVisible()
  await expect(page.locator('[data-slot="message-item-gutter"]').first()).toBeVisible()
  await expect(page.locator('[data-slot="avatar"]').first()).toBeVisible()
  await expect(page.locator('[data-slot="message-item-content"]').first()).toBeVisible()
  await expect(page.locator('[data-slot="message-item-header"]').first()).toBeVisible()
  await expect(page.locator('[data-slot="message-item-body"]').first()).toBeVisible()

  // 4. Tasks tab 1:1 Raft structure
  await tasksTab.click()
  await expect(page.getByTestId('channel-task-panel')).toBeVisible()
  await expect(page.locator('[data-slot="tasks-panel-toolbar"]')).toBeVisible()
  await expect(page.getByTestId('channel-task-view-board')).toBeVisible()
  await expect(page.getByTestId('channel-task-view-list')).toBeVisible()
  await expect(page.locator('[data-slot="task-section"]').first()).toBeVisible()

  // 5. Files tab 1:1 Raft structure (no 30-day Pro retention restriction on local deployment)
  await filesTab.click()
  await expect(page.locator('[data-slot="files-panel"]')).toBeVisible()
  await expect(page.getByTestId('channel-files-history-hidden')).toHaveCount(0)
  await expect(page.getByTestId('channel-files-history-hidden-upgrade')).toHaveCount(0)

  // Switch back to Chat tab
  await chatTab.click()

  // 6. Right Drawer: Channel Details & Settings Panel
  await overflowBtn.click()
  const settingsPanel = page.getByTestId('channel-settings-panel')
  await expect(settingsPanel).toBeVisible()
  await expect(page.getByTestId('channel-details-identity')).toBeVisible()
  await expect(page.getByTestId('channel-overflow-title-text')).toBeVisible()
  await expect(page.getByTestId('channel-overflow-visibility-badge')).toBeVisible()
  await expect(page.getByTestId('channel-details-edit')).toBeVisible()

  // Members Card
  await expect(page.getByTestId('channel-overflow-members-card')).toBeVisible()
  await expect(page.getByTestId('channel-overflow-members-entry')).toBeVisible()
  await expect(page.getByTestId('channel-overflow-members-heading')).toContainText('成员')
  await expect(page.getByTestId('channel-overflow-members-grid')).toBeVisible()
  await expect(page.getByTestId('channel-overflow-members-add-tile')).toBeVisible()

  // Visibility & Preferences
  await expect(page.getByTestId('channel-settings-visibility')).toBeVisible()
  await expect(page.getByTestId('channel-settings-visibility-action')).toBeVisible()
  await expect(page.getByTestId('channel-settings-preferences')).toBeVisible()
  await expect(page.getByTestId('channel-settings-notification-level-select')).toBeVisible()
  await expect(page.getByTestId('channel-settings-section-select')).toBeVisible()
  await expect(page.getByTestId('channel-settings-collapse-switch')).toBeVisible()

  // Manage & Lifecycle actions
  await expect(page.getByTestId('channel-settings-manage-group')).toBeVisible()
  await expect(page.getByTestId('channel-settings-archive-action')).toBeVisible()
  await expect(page.getByTestId('channel-settings-lifecycle-group')).toBeVisible()
  await expect(page.getByTestId('channel-overflow-leave')).toBeVisible()
  await expect(page.getByTestId('channel-overflow-stop-agents')).toBeVisible()

  // Close Settings
  await page.keyboard.press('Escape')
  await expect(settingsPanel).toHaveCount(0)

  // 4. Composer & Placeholder
  const textarea = page.getByTestId('composer-textarea')
  await expect(textarea).toBeVisible()
  const placeholder = await textarea.getAttribute('placeholder')
  expect(placeholder).toMatch(/^发送消息至 #[^]+$/)

  await expect(page.getByTestId('composer-as-task-toggle')).toBeVisible()
  await expect(page.getByTestId('composer-submit-button')).toBeVisible()
  await expect(page.getByRole('button', { name: '发送', exact: true })).toBeVisible()

  // 5. Mention popover structure
  await textarea.fill('@')
  const popover = page.getByTestId('mention-autocomplete-popover')
  await expect(popover).toBeVisible()
  await expect(popover.locator('[data-slot="composer-suggestion-group-label"]').first()).toContainText('在此频道中')
  await expect(popover.getByTestId('mention-candidate-name').first()).toContainText('TestOwner')
})
