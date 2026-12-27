import { expect, test, type Locator } from '@playwright/test'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { useComputerLayout } from './fixtures/agent-layout'

test.beforeEach(useComputerLayout)

async function expectAligned(input: Locator, button: Locator) {
  await expect.poll(async () => {
    const [field, browse] = await Promise.all([input.boundingBox(), button.boundingBox()])
    return field && browse ? { top: browse.y - field.y, height: browse.height - field.height } : null
  }).toEqual({ top: 0, height: 0 })
}

for (const appearance of ['light', 'dark'] as const) {
  test(`bind and edit a channel workspace in ${appearance} mode`, async ({ page }) => {
    const folder = await realpath(await mkdtemp(join(tmpdir(), 'mws-channel-')))
    const file = join(folder, 'project notes.md')
    const channelName = `workspace-${appearance}-${Date.now()}`
    let channelId: string | undefined
    try {
      await writeFile(file, 'Workspace fixture')
      await page.addInitScript(appearance => {
        localStorage.setItem('mws-preferences', JSON.stringify({ appearance, theme: 'feishu', motion: 'low', uiSize: 'standard' }))
      }, appearance)
      await page.route('**/api/libraries/browse?*', route => {
        const url = new URL(route.request().url())
        if (!url.searchParams.has('path')) url.searchParams.set('path', folder)
        return route.continue({ url: url.toString() })
      })
      await page.goto('/agents')
      await page.getByTestId('sidebar-create-channel-button').click()
      const create = page.getByRole('dialog', { name: '创建频道', exact: true })
      await create.getByRole('textbox', { name: '频道名称' }).fill(channelName)
      const workspacePath = create.getByRole('textbox', { name: '本机工作区' })
      await workspacePath.fill('relative/path')
      await create.getByRole('button', { name: 'Create Channel' }).click()
      await expect(create.getByRole('alert')).toContainText('绝对路径')
      const browse = create.getByRole('button', { name: '浏览' })
      await expectAligned(workspacePath, browse)
      await browse.click()
      const picker = page.getByRole('dialog', { name: '选择本机工作区' })
      await expect(picker.getByRole('textbox', { name: '本机路径' })).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(picker).toHaveCount(0)
      await expect(browse).toBeFocused()
      await browse.click()
      const fileChoice = picker.getByRole('button', { name: 'project notes.md' })
      await fileChoice.focus()
      await page.keyboard.press('Enter')
      await expect(fileChoice).toHaveAttribute('aria-pressed', 'true')
      if (appearance === 'dark') await expect(fileChoice).toHaveCSS('background-color', 'rgb(56, 56, 53)')
      await picker.getByRole('button', { name: '选择', exact: true }).click()
      await expect(workspacePath).toHaveValue(file)
      const created = page.waitForResponse(response => response.url().endsWith('/api/agents/channels') && response.status() === 201)
      await create.getByRole('button', { name: 'Create Channel' }).click()
      channelId = (await (await created).json()).channel.id
      await expect(page.getByTestId('channel-header-title-button')).toHaveText(channelName)
      await page.getByTestId('channel-overflow-trigger').click()
      const details = page.getByTestId('channel-settings-panel')
      await expect(details.getByText(file, { exact: true })).toBeVisible()
      await details.getByTestId('channel-details-edit').click()
      const updatedPath = details.getByRole('textbox', { name: '本机工作区' })
      await expectAligned(updatedPath, details.getByRole('button', { name: '浏览' }))
      await updatedPath.fill(folder)
      await details.getByRole('button', { name: '保存', exact: true }).click()
      await expect(details.getByText(folder, { exact: true })).toBeVisible()
    } finally {
      if (channelId) await page.request.delete(`/api/agents/channels/${channelId}`)
      await rm(folder, { recursive: true, force: true })
    }
  })
}
