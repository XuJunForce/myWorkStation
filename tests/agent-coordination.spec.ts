import { test, expect } from '@playwright/test'

for (const appearance of ['light', 'dark'] as const) {
  test(`coordination task states remain visible in ${appearance} mode`, async ({ page }) => {
    await page.addInitScript(appearance => {
      localStorage.setItem('mws-preferences', JSON.stringify({ appearance, theme: 'feishu', motion: 'low', uiSize: 'standard' }))
    }, appearance)

    const ids: string[] = []
    for (const state of ['waiting', 'blocked']) {
      const sent = await page.request.post('/api/agents/messages', {
        data: { channel: 'general', content: `@hermes ${appearance} ${state} coordination check`, asTask: true }
      })
      expect(sent.status()).toBe(201)
      const { task } = await sent.json()
      ids.push(task.id)
      await expect.poll(async () => {
        const { workspace } = await (await page.request.get('/api/agents')).json()
        return workspace.tasks.find((item: { id: string }) => item.id === task.id)?.status
      }).toBe('done')
      const changed = await page.request.post(`/api/agents/tasks/${task.id}`, { data: { action: 'status', status: state } })
      expect(changed.status()).toBe(200)
    }

    try {
      await page.goto('/agents')
      await page.getByTitle('全服任务看板 (Tasks)', { exact: true }).click()
      for (const [state, label] of [['waiting', '等待协作'], ['blocked', '受阻']] as const) {
        const column = page.locator('.raft-board-col').filter({ has: page.locator(`header .aw-badge.${state}`) })
        await expect(column.locator('header')).toContainText(label)
        await expect(column).toContainText(`${appearance} ${state} coordination check`)
        if (appearance === 'dark') {
          await expect(column.locator(`header .aw-badge.${state}`)).toHaveCSS('background-color', 'rgb(56, 56, 53)')
        }
      }
    } finally {
      for (const id of ids) await page.request.post(`/api/agents/tasks/${id}`, { data: { action: 'close' } })
    }
  })
}
