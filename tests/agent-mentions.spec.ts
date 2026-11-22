import { test, expect } from '@playwright/test'

test('Chinese Agent can be selected, rendered and routed from a mention', async ({ page }) => {
  const response = await page.request.post('/api/agents/members', {
    data: { name: '星云', handle: '-', runtime: 'codex' }
  })
  expect(response.status()).toBe(201)
  const { workspace } = await response.json()
  const agent = workspace.agents.find((a: { name: string }) => a.name === '星云')
  expect(agent.handle).toBe('星云')

  await page.goto('/agents')
  const input = page.getByRole('textbox', { name: '多 Agent 群聊输入框', exact: true })
  await input.fill('@星')
  const option = page.getByRole('option').filter({ hasText: '@星云' })
  await expect(option).toContainText('星云')
  await option.click()
  await expect(input).toHaveValue('@星云 ')

  // A trigger after a newline must preserve the text and replace only the mention.
  await input.fill('第一行\n@星')
  await option.hover()
  await input.press('Tab')
  await expect(input).toHaveValue('第一行\n@星云 ')

  await input.fill('@星云 请检查中文提及')
  await page.getByLabel('作为任务', { exact: true }).check()
  const sent = page.waitForResponse(r => r.url().endsWith('/api/agents/messages') && r.request().method() === 'POST')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  const result = await (await sent).json()
  expect(result.message.mentions).toEqual([agent.id])
  expect(result.task.assignee).toBe(agent.id)
  await expect(page.locator('.aw-msg-text .raft-mention-pill').filter({ hasText: /^@星云$/ }).first()).toBeVisible()
})
