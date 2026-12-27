import { expect, test, type APIRequestContext } from '@playwright/test'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

async function startHistoryFixture(request: APIRequestContext) {
  const workspace = (await (await request.get('/api/agents')).json()).workspace
  const artifacts = process.env.MWS_TEST_ARTIFACTS
  if (!artifacts) throw new Error('请通过 npm run test:e2e 启动测试')
  const socket = createServer()
  const listening = once(socket, 'listening')
  socket.listen(0, '127.0.0.1')
  await listening
  const address = socket.address()
  if (!address || typeof address === 'string') throw new Error('测试端口不可用')
  const { port } = address
  await new Promise<void>((resolve, reject) => socket.close(error => error ? reject(error) : resolve()))

  const data = await mkdtemp(join(tmpdir(), 'mws-agent-history-'))
  const path = join(data, 'agents.json')
  const channel = { id: 'fixture-history', name: '长历史验收', members: [], visibility: 'public', created: '2025-01-01T00:00:00Z' }
  const contents = Array.from({ length: 50150 }, (_, i) => ({
    id: `fixture-${i}`, channel: channel.id, kind: 'message', author: 'user', created: channel.created,
    content: i === 0 ? '归档中的唯一原始要求' : `验收消息 ${i} ${'频道历史用于测试。'.repeat(4)}`
  }))
  contents.splice(1, 0, { ...contents[1], id: 'fixture-archived-reply', thread: 'fixture-0', content: '原始要求下的归档回复' } as typeof contents[number])
  const url = `http://127.0.0.1:${port}`
  try {
    await writeFile(path, JSON.stringify({
      ...workspace,
      channels: [...workspace.channels, channel],
      messages: contents, pendingJobs: [], reminders: [], traces: [], inbox: []
    }))
  } catch (error) {
    await rm(data, { recursive: true, force: true })
    throw error
  }

  const child = spawn(join(artifacts, 'myworkstation-test'), [
    '-addr', `127.0.0.1:${port}`, '-data', data,
    '-dist', join(artifacts, 'dist'), '-agents', 'mock', '-isolated-test'
  ], { stdio: 'ignore' })
  const exited = once(child, 'exit').catch(() => [])
  const close = async () => {
    child.kill('SIGTERM')
    await exited
    await rm(data, { recursive: true, force: true })
  }
  try {
    await expect.poll(async () => {
      const response = await request.get(url + '/api/health', { timeout: 2000 }).catch(() => null)
      return response?.ok()
    }, { timeout: 10000 }).toBe(true)
  } catch (error) {
    await close()
    throw error
  }
  return { channel, url, path, close }
}

test('long channel uses bounded pages and keeps the draft while searching archived discussions', async ({ page, request }) => {
  const fixture = await startHistoryFixture(request)
  try {
    await page.goto(fixture.url + '/agents')
    const sync = page.waitForResponse(response => response.url().includes('sync?channel=' + fixture.channel.id) && response.status() === 200)
    await page.getByRole('button', { name: /长历史验收/ }).first().click()
    const initial = await sync
    expect((await initial.body()).length).toBeLessThan(32 * 1024)
    const stream = page.locator('.raft-message-stream')
    const rows = stream.locator('[data-slot="message-item-body"]')
    await expect(rows).toHaveCount(50)
    await expect(rows.last()).toContainText('验收消息 50149')
    const input = page.getByTestId('composer-textarea')
    await input.fill('翻页和同步过程中继续编辑')
    const unchanged = page.waitForResponse(response => response.url().includes('sync?channel=' + fixture.channel.id) && response.status() === 304)
    await input.press('End')
    await input.pressSequentially('，保留草稿')
    await unchanged
    await expect(input).toBeFocused()
    await expect(input).toHaveValue('翻页和同步过程中继续编辑，保留草稿')
    await stream.getByRole('button', { name: '更早消息' }).click()
    await expect(rows.last()).toContainText('验收消息 50099')
    await expect(input).toHaveValue('翻页和同步过程中继续编辑，保留草稿')

    await page.getByTestId('sidebar-search-button').click()
    const dialog = page.getByRole('dialog', { name: '全局搜索' })
    await dialog.getByRole('textbox').fill('归档中的唯一原始要求')
    const match = dialog.getByRole('option', { name: /已归档.*归档中的唯一原始要求/ })
    await expect(match).toBeVisible()
    await match.click()
    const thread = page.getByRole('complementary', { name: '线程' })
    await expect(thread.getByText('原始要求下的归档回复', { exact: true })).toBeVisible()
    const reply = thread.getByRole('textbox', { name: '发送消息至消息列' })
    await reply.fill('归档后的跟进')
    await reply.press('Enter')
    await expect(thread.getByText('归档后的跟进', { exact: true })).toBeVisible()
  } finally {
    await fixture.close()
  }
})

test('a failed save keeps the message draft and retry commits it exactly once', async ({ page, request }) => {
  const fixture = await startHistoryFixture(request)
  try {
    await page.goto(fixture.url + '/agents')
    await page.getByRole('button', { name: /长历史验收/ }).first().click()
    await expect(page.locator('.raft-message-stream')).toContainText('验收消息 50149')
    const backup = fixture.path + '.test-backup'
    await rename(fixture.path, backup)
    await mkdir(fixture.path)
    const input = page.getByTestId('composer-textarea')
    const draft = '需要重试的消息'
    await input.fill(draft)
    await input.press('Enter')
    const alert = page.getByRole('alert').filter({ hasText: 'Agent 保存失败' })
    await expect(alert).toBeVisible()
    await expect(input).toHaveValue(draft)
    await expect(page.locator('.raft-message-stream')).not.toContainText(draft)
    await rm(fixture.path, { recursive: true })
    await rename(backup, fixture.path)
    await alert.getByRole('button', { name: '重试操作' }).click()
    await expect(input).toHaveValue('')
    await expect(page.locator('.raft-message-stream').getByText(draft, { exact: true })).toHaveCount(1)
    await expect(alert).toHaveCount(0)
    const persisted = await (await request.get(fixture.url + '/api/agents/search?q=' + encodeURIComponent(draft))).json()
    expect(persisted.total).toBe(1)
  } finally {
    await fixture.close()
  }
})
