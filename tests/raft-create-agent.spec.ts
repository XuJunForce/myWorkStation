import { test, expect } from '@playwright/test'

test('Create Agent exposes shared runtime configuration in dark mode', async ({ page }) => {
  // Start with dark mode to directly compare with the user's uploaded dark screenshot
  await page.addInitScript(() => {
    localStorage.setItem('mws-preferences', JSON.stringify({ appearance: 'dark', theme: 'feishu', motion: 'low', uiSize: 'standard' }))
    localStorage.setItem('mws-dark', 'true')
  })

  await page.goto('/')

  // Switch to Multi-Agent Workspace
  await page.getByRole('link', { name: '多 Agent', exact: true }).click()
  await expect(page.locator('.raft-shell')).toBeVisible()

  // Open Create Agent Modal via the rail bottom button
  const createAgentBtn = page.getByRole('button', { name: '新建 Agent 队友', exact: true })
  await expect(createAgentBtn).toBeVisible()
  await createAgentBtn.click()

  // Modal dialog should appear
  const modal = page.locator('.raft-create-agent-modal')
  await expect(modal).toBeVisible()
  await expect(modal.getByRole('heading', { name: '创建 Agent' })).toBeVisible()

  // 1. Computer field
  const computerTrigger = modal.locator('.raft-ca-field').filter({ hasText: '计算机' }).locator('.raft-ca-select-trigger')
  const { computer } = await (await page.request.get('/api/agents')).json()
  await expect(computerTrigger).toContainText(computer.name)

  // 2. Name field with randomize dice button
  const nameInput = modal.locator('#ca-agent-name')
  await expect(nameInput).toHaveValue('ReviewBot')
  const diceBtn = modal.locator('.raft-ca-dice-btn')
  await expect(diceBtn).toBeVisible()
  await diceBtn.click()
  const changedName = await nameInput.inputValue()
  expect(changedName).not.toBe('')

  // Reset back to ReviewBot for visual 1:1 screenshot parity
  await nameInput.fill('ReviewBot')

  // 3. Description field with 0/3000 counter and placeholder
  const descTextarea = modal.locator('#ca-agent-desc')
  await expect(descTextarea).toHaveAttribute('placeholder', '留空作为通用 Agent，或描述一个角色...')
  await expect(modal.locator('.raft-ca-char-count')).toContainText('0/3000')

  // 4. Runtime field and custom popover dropdown
  const runtimeTrigger = modal.getByRole('button', { name: '运行时', exact: true })
  await expect(runtimeTrigger).toContainText('Claude Code')

  // Open runtime dropdown
  await runtimeTrigger.click()
  const runtimePopover = modal.locator('#runtime-dropdown-popover')
  await expect(runtimePopover).toBeVisible()

  // Verify group title and items in the computer runtime list
  await expect(runtimePopover.locator('.raft-ca-dropdown-group-title')).toHaveText('这台 Computer 上可用')
  const claudeCodeOption = runtimePopover.locator('.raft-ca-dropdown-option').filter({ hasText: 'Claude Code' })
  await expect(claudeCodeOption).toBeVisible()
  await expect(claudeCodeOption).toHaveClass(/active/)
  await expect(claudeCodeOption.locator('.raft-ca-check-icon')).toBeVisible()

  await expect(runtimePopover.locator('.raft-ca-dropdown-option').filter({ hasText: 'Codex CLI' })).toBeVisible()
  const harness = computer.detectedRuntimes.find((r: {id:string}) => r.id === 'deepseek')
  expect(harness.name).toBe('DeepSeek Harness')
  await expect(runtimePopover.getByRole('option', { name: 'DeepSeek Harness', exact: true })).toHaveCount(harness.installed ? 1 : 0)
  await expect(runtimePopover.getByRole('option', { name: 'DeepSeek API', exact: true })).toHaveCount(0)

  // Verify divider and action button
  await expect(runtimePopover.locator('.raft-ca-dropdown-divider')).toBeVisible()
  const showAllBtn = runtimePopover.locator('.raft-ca-dropdown-action-btn')
  await expect(showAllBtn).toHaveText('显示所有支持的运行时')

  // 5. Model field hint
  await expect(modal.getByRole('combobox', { name: '推理强度', exact: true })).toBeVisible()

  // 6. Fast mode card with description
  const fastModeCard = modal.locator('.raft-ca-fast-mode-card')
  await expect(fastModeCard).toBeVisible()
  await expect(fastModeCard.locator('.raft-ca-fast-mode-title')).toHaveText('快速模式')
  await expect(fastModeCard.locator('.raft-ca-fast-mode-desc')).toHaveText('以更高的单 token 成本换取更快的速度启动此运行时。')
  await expect(modal.locator('.raft-ca-fast-mode-note')).toHaveText('以更高的单 token 成本换取更快的速度启动此运行时。')

  // 7. Advanced collapsible drawer
  const advToggle = modal.locator('.raft-ca-advanced-toggle')
  await expect(advToggle).toBeVisible()
  await expect(advToggle).toContainText('高级')

  // 8. Footer action buttons
  const cancelBtn = modal.locator('.raft-ca-cancel-btn')
  await expect(cancelBtn).toHaveText('取消')
  const createBtn = modal.locator('.raft-ca-create-btn')
  await expect(createBtn).toHaveText('创建')

  // Take screenshot with dropdown open in dark mode to verify 1:1 match with user screenshot
  await modal.screenshot({ path: 'work/raft-create-agent-dropdown-dark.png' })

  // Verify clicking "显示所有支持的运行时" expands to full list
  await showAllBtn.click()
  await expect(runtimePopover.getByRole('option', { name: 'Doubao CLI', exact: true })).toBeVisible()
  await expect(runtimePopover.getByRole('option', { name: 'Hermes Agent', exact: true })).toBeVisible()
  await expect(showAllBtn).toHaveText('仅显示这台 Computer 可用')

  // Select "Codex CLI" and verify selection updates
  const codexOption = runtimePopover.locator('.raft-ca-dropdown-option').filter({ hasText: 'Codex CLI' })
  await codexOption.click()
  await expect(runtimeTrigger).toContainText('Codex CLI')
  await expect(runtimePopover).not.toBeVisible()

  // Test Advanced expandable
  await advToggle.click()
  await expect(modal.locator('.raft-ca-advanced-body')).toBeVisible()
  await modal.getByRole('button', { name: '添加变量', exact: true }).click()
  await expect(modal.getByRole('textbox', { name: '变量名 1', exact: true })).toBeVisible()

  // Close modal with cancel
  await cancelBtn.click()
  await expect(modal).not.toBeVisible()
})

test('1:1 Raft Create Agent Dialog renders in Light mode', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('mws-preferences', JSON.stringify({ appearance: 'light', theme: 'feishu', motion: 'low', uiSize: 'standard' }))
    localStorage.setItem('mws-dark', 'false')
  })

  await page.goto('/')
  await page.getByRole('link', { name: '多 Agent', exact: true }).click()
  await expect(page.locator('.raft-shell')).toBeVisible()

  const createAgentBtn = page.getByRole('button', { name: '新建 Agent 队友', exact: true })
  await createAgentBtn.click()

  const modal = page.locator('.raft-create-agent-modal')
  await expect(modal).toBeVisible()

  const runtimeTrigger = modal.getByRole('button', { name: '运行时', exact: true })
  await runtimeTrigger.click()

  const runtimePopover = modal.locator('#runtime-dropdown-popover')
  await expect(runtimePopover).toBeVisible()

  await modal.screenshot({ path: 'work/raft-create-agent-dropdown-light.png' })
})
