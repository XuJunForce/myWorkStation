import { test, expect } from '@playwright/test'

test('composer omits the document reference shortcut when switching from writing', async ({ page }) => {
  await page.goto('/writing')
  await page.getByRole('button', { name: '新建文档', exact: true }).last().click()
  const title = page.getByRole('textbox', { name: '文档标题', exact: true })
  await title.fill('引用回归测试')
  await expect(title).toHaveValue('引用回归测试')

  await page.getByRole('button', { name: '返回工作台', exact: true }).click()
  await page.getByRole('link', { name: '多 Agent', exact: true }).click()
  await expect(page.getByRole('textbox', { name: '多 Agent 群聊输入框', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /引用《/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '添加附件', exact: true })).toBeVisible()
})

test('1:1 Raft composer and @mention autocomplete dropdown match Figure 1', async ({ page }) => {
  // Ensure starting in light mode
  await page.addInitScript(() => {
    localStorage.setItem('mws-preferences', JSON.stringify({ appearance: 'light', theme: 'feishu', motion: 'low', uiSize: 'standard' }))
    localStorage.setItem('mws-dark', 'false')
  })

  // Navigate to app
  await page.goto('/')

  // Switch to Multi-Agent Workspace
  await page.getByRole('link', { name: '多 Agent', exact: true }).click()
  await expect(page.locator('.raft-shell')).toBeVisible()

  // Find the composer input
  const chatInput = page.getByRole('textbox', { name: '多 Agent 群聊输入框', exact: true })
  await expect(chatInput).toBeVisible()

  // Type '@' to open the mention suggestion popover
  await chatInput.fill('@')
  await chatInput.focus()

  // Verify suggestion list is visible
  const suggestions = page.locator('#composer-suggestions')
  await expect(suggestions).toBeVisible()

  // Verify human member TestOwner is the first item with 人类成员 badge
  const firstOption = suggestions.locator('.raft-suggestion-option').first()
  await expect(firstOption).toContainText('TestOwner')
  await expect(firstOption).toContainText('人类成员')
  await expect(firstOption).toContainText('@TestOwner')
  await expect(firstOption).toHaveClass(/active/)

  // Verify other agents from Figure 1 are present: 测试成员甲, 测试成员乙, 测试成员丙, 测试成员丁, 测试成员戊
  await expect(suggestions).toContainText('测试成员甲')
  await expect(suggestions).toContainText('测试成员乙')
  await expect(suggestions).toContainText('测试成员丙')
  await expect(suggestions).toContainText('测试成员丁')
  await expect(suggestions).toContainText('测试成员戊')

  // Verify bottom toolbar buttons: ImagePlus, Paperclip, 作为任务 checkbox, Pink Send button
  await expect(page.getByRole('button', { name: '上传图片', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '添加附件', exact: true })).toBeVisible()
  await expect(page.getByLabel('作为任务', { exact: true })).toBeVisible()
  const sendBtn = page.getByRole('button', { name: '发送', exact: true })
  await expect(sendBtn).toBeVisible()

  // Capture screenshot of composer with open mention popup in light mode
  const composerBox = page.locator('.aw-composer.raft-composer-box')
  await expect(composerBox).toBeVisible()
  await page.screenshot({ path: 'work/raft-composer-light.png' })

  // Verify keyboard navigation: ArrowDown moves to 测试成员甲
  await chatInput.press('ArrowDown')
  const secondOption = suggestions.locator('.raft-suggestion-option').nth(1)
  await expect(secondOption).toHaveClass(/active/)
  await expect(secondOption).toContainText('测试成员甲')

  // Press Enter to select 测试成员甲
  await chatInput.press('Enter')
  await expect(suggestions).toHaveCount(0)
  await expect(chatInput).toHaveValue('@测试成员甲 ')

  // Verify typing text and sending
  await page.keyboard.type('请协助评审系统架构')
  await page.getByLabel('作为任务', { exact: true }).check()
  await expect(page.getByLabel('完成前需人工审批', { exact: true })).toBeVisible()
  await sendBtn.click()

  // Message is sent
  await expect(page.locator('.aw-msg.raft-msg-row').last()).toContainText('@测试成员甲 请协助评审系统架构')

  // Toggle dark mode to capture dark mode screenshot with mention popup
  await page.getByRole('button', { name: '外观设置' }).click()
  await page.getByRole('menuitemradio', { name: '深色' }).click()
  await page.waitForTimeout(400)
  await chatInput.fill('@')
  await chatInput.focus()
  await expect(suggestions).toBeVisible()
  await page.screenshot({ path: 'work/raft-composer-dark.png' })
  // Toggle back to light mode
  await page.getByRole('button', { name: '外观设置' }).click()
  await page.getByRole('menuitemradio', { name: '浅色' }).click()
})
