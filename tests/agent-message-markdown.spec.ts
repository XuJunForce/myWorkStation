import { expect, test } from '@playwright/test'
import { fulfillAgentSync } from './fixtures/agent-sync'
import { useComputerLayout } from './fixtures/agent-layout'

test.beforeEach(useComputerLayout)

for (const appearance of ['light', 'dark'] as const) {
  test(`Agent Markdown renders in the channel and thread in ${appearance} mode`, async ({ page }) => {
    await page.addInitScript(appearance => {
      localStorage.setItem('mws-preferences', JSON.stringify({ appearance, theme: 'feishu' }))
    }, appearance)

    const response = await page.request.get('/api/agents')
    const snapshot = await response.json()
    const agent = snapshot.workspace.agents[0]
    const path = '/Users/example/' + 'workspace/'.repeat(12)
    const message = { channel: 'general', kind: 'message', created: new Date().toISOString() }
    snapshot.workspace.messages = [
      { ...message, id: 'markdown-root', author: 'user', content: '请 @星云 查看 #all\n这是第二行' },
      {
        ...message,
        id: 'markdown-reply',
        thread: 'markdown-root',
        author: agent.id,
        content: [
          '### 工作目录',
          '',
          '- 执行 **命令** `pwd #all`',
          '- 已回复 @星云',
          '',
          '```text',
          path,
          '  @literal #literal',
          '```',
          '',
          '| 项目 | 结果 |',
          '| --- | --- |',
          '| 目录 | 已找到 |',
          '',
          '[详情](#markdown-example) · [无效链接](javascript:invalid)',
          '',
          '<span class="unexpected">原始标签</span>',
        ].join('\n'),
      },
    ]
    await page.route('**/api/agents/sync?**', route => fulfillAgentSync(route, snapshot))

    await page.goto('/agents')
    const root = page.locator('[data-slot="message-item-body"]').filter({ hasText: '这是第二行' })
    await expect(root.locator('.raft-mention-pill')).toHaveText('@星云')
    await expect(root.locator('.raft-channel-pill')).toHaveText('#all')
    await expect(root.locator('br')).toHaveCount(1)

    const preview = page.locator('.raft-inline-text')
    const thread = page.locator('.raft-thread-pane')
    await preview.getByRole('link', { name: '详情' }).click()
    await expect(page).toHaveURL(/#markdown-example$/)
    await expect(thread).toHaveCount(0)

    const settingsButton = page.getByTestId('channel-overflow-trigger')
    const settings = page.getByTestId('channel-settings-panel')
    await settingsButton.click()
    await expect(settings).toBeVisible()
    await page.getByRole('button', { name: /继续追问/ }).click()
    await expect(settings).toHaveCount(0)
    await expect(settingsButton).toHaveAttribute('aria-pressed', 'false')
    await expect(thread).toBeVisible()

    const reply = thread.locator('[data-slot="message-item-body"]').filter({ hasText: '工作目录' })
    for (const body of [preview, reply]) {
      await expect(body.getByRole('heading', { name: '工作目录' })).toBeVisible()
      await expect(body.locator('li strong')).toHaveText('命令')
      await expect(body.locator('li code')).toHaveText('pwd #all')
      await expect(body.locator('.raft-mention-pill')).toHaveText('@星云')
      await expect(body.locator('.raft-channel-pill')).toHaveCount(0)
      await expect(body.locator('pre code')).toHaveJSProperty('textContent', `${path}\n  @literal #literal\n`)
      await expect(body.locator('pre')).toHaveCSS('background-color', appearance === 'dark' ? 'rgb(48, 48, 48)' : 'rgb(239, 237, 233)')
      await expect(body.getByRole('cell', { name: '已找到' })).toBeVisible()
      await expect(body.getByRole('link', { name: '无效链接' })).toHaveCount(0)
      await expect(body.locator('.unexpected')).toHaveCount(0)
      await expect(body).toContainText('<span class="unexpected">原始标签</span>')
    }

    const codeBlock = reply.locator('pre')
    await expect(codeBlock).toHaveCSS('overflow-x', 'auto')
    expect(await codeBlock.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true)
  })
}
