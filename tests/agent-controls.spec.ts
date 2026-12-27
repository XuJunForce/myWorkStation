import { expect, test } from '@playwright/test'
import { useComputerLayout } from './fixtures/agent-layout'

test.beforeEach(useComputerLayout)

for (const appearance of ['light', 'dark'] as const) {
  test(`pause, correct and recall a task in ${appearance} mode`, async ({ page }) => {
    await page.addInitScript(appearance => {
      localStorage.setItem('mws-preferences', JSON.stringify({ appearance, theme: 'feishu', motion: 'low', uiSize: 'standard' }))
    }, appearance)
    const content = `@hermes 核对交付记录 ${Date.now()}`
    const posted = await page.request.post('/api/agents/messages', { data: { channel: 'general', asTask: true, content } })
    expect(posted.status()).toBe(201)
    const { task } = await posted.json()
    const taskURL = `/api/agents/tasks/${task.id}`
    const status = async () => {
      const { workspace } = await (await page.request.get('/api/agents')).json()
      return workspace.tasks.find((item: { id: string }) => item.id === task.id)?.status
    }
    await expect.poll(status).toBe('done')
    expect((await page.request.post(taskURL, { data: { action: 'status', status: 'waiting' } })).status()).toBe(200)

    await page.goto('/agents')
    const taskChip = page.getByRole('button', { name: new RegExp(`#${task.number} .*等待协作`) })
    await taskChip.click()
    const thread = page.getByRole('complementary', { name: '线程' })
    await thread.getByRole('button', { name: '暂停任务', exact: true }).click()
    await expect(thread.getByText(new RegExp(`#${task.number} · 已暂停`))).toBeVisible()
    await expect(thread.getByRole('combobox', { name: '任务状态' })).toBeDisabled()

    const correction = `需要撤回的更正 ${Date.now()}`
    await thread.getByRole('textbox', { name: '线程回复输入框' }).fill(correction)
    await thread.getByRole('button', { name: '发送', exact: true }).click()
    const reply = thread.getByRole('article').filter({ hasText: correction })
    await reply.hover()
    await reply.getByRole('button', { name: '撤回消息', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '撤回消息' })
    await dialog.getByRole('button', { name: '确认撤回' }).click()
    await expect(thread.getByText('消息已撤回', { exact: true })).toBeVisible()
    await expect(thread.getByText(correction, { exact: true })).toHaveCount(0)
    await expect.poll(status).toBe('paused')

    await thread.getByRole('button', { name: '继续任务', exact: true }).click()
    await expect.poll(status).toBe('done')
  })
}
