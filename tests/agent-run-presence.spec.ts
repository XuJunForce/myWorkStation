import { expect, test } from '@playwright/test'
import { fulfillAgentSync } from './fixtures/agent-sync'
import { useComputerLayout } from './fixtures/agent-layout'

test.beforeEach(useComputerLayout)

for (const appearance of ['light', 'dark'] as const) {
  test(`shows live Agent runs in tasks and chat in ${appearance} mode`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: appearance === 'dark' ? 'reduce' : 'no-preference' })
    await page.addInitScript(appearance => {
      localStorage.setItem('mws-preferences', JSON.stringify({ appearance, theme: 'feishu', motion: 'high', uiSize: 'standard' }))
    }, appearance)
    const created = new Date(Date.now() - 3000).toISOString()
    const request = { id: 'request', channel: 'general', author: 'user', kind: 'message', content: '检查示例项目', created }
    const response = { id: 'reply', channel: 'general', thread: request.id, author: 'agent', kind: 'message', content: '已完成检查。', created }
    const agent = { id: 'agent', name: '星云', handle: 'bubble', color: '#2688ac', runtime: 'codex', specialty: '', enabled: true, memory: [] }
    const channel = { id: 'general', name: '示例项目', topic: '', members: [agent.id], created }
    const job = { id: 'run', agent: agent.id, channel: channel.id, thread: request.id, trigger: request.id, queuedAt: created }
    let phase: 'queued' | 'running' | 'offline' | 'done' = 'queued'
    await page.route('**/api/agents/sync?**', route => {
      if (phase === 'offline') return route.fulfill({ status: 503, json: { error: '暂时不可用' } })
      return fulfillAgentSync(route, {
        busy: phase !== 'done',
        workspace: {
          agents: [{ ...agent, status: phase === 'running' ? 'working' : 'idle' }],
          channels: [channel],
          messages: phase === 'done' ? [request, response] : [request],
          pendingJobs: phase === 'done' ? [] : [{ ...job, started: phase === 'running', startedAt: phase === 'running' ? created : undefined }],
          tasks: [], traces: [], inbox: [], humans: [], invitations: []
        }
      })
    })

    await page.goto('/agents')
    const inline = page.locator('.raft-message-stream .raft-agent-answering-card')
    await expect(inline).toContainText('排队中')
    await page.getByTestId('left-rail-tab-tasks').click()
    const runs = page.getByRole('region', { name: 'Agent 执行' })
    await expect(runs).toContainText('#示例项目 · 星云')
    await expect(runs).toContainText('排队中')
    await expect(page.getByTestId('channel-task-panel').getByRole('heading', { name: '任务 0', exact:true })).toBeVisible()
    await page.getByTestId('channel-task-view-list').click()
    await expect(runs).toBeVisible()
    const search = page.getByRole('searchbox', {name:'搜索任务'})
    await search.fill('不匹配')
    await expect(runs).toHaveCount(0)
    await search.fill(request.content)

    phase = 'running'
    await expect(runs).toContainText('执行中')
    await runs.getByRole('button', { name: /检查示例项目/ }).click()
    const thread = page.getByRole('complementary', { name: '线程' })
    const card = thread.locator('.raft-agent-answering-card')
    await expect(card).toContainText('正在回答…')
    await expect(card).toHaveCSS('border-top-width', '0px')
    await expect(card).toHaveCSS('background-color', appearance === 'dark' ? 'rgb(40, 40, 38)' : 'rgb(255, 253, 250)')
    await expect(card.locator('.raft-run-spinner')).toHaveCSS('animation-name', appearance === 'dark' ? 'none' : 'raftRunSpin')
    const elapsed = card.locator('.raft-run-elapsed')
    const initial = await elapsed.textContent()
    await expect(elapsed).not.toHaveText(initial!)

    phase = 'offline'
    await expect(card).toContainText('状态待确认')
    await expect(elapsed).toHaveCount(0)
    phase = 'done'
    await expect(thread.getByText(response.content, { exact: true })).toBeVisible()
    await expect(card).toHaveCount(0)
    await page.getByTestId('panel-tab-tasks').click()
    await expect(runs).toHaveCount(0)
  })
}
