import { expect } from '@playwright/test'
import { strict as assert } from 'node:assert'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

// Seed the stopped test profile at step 7. Reopening this run through the owner
// RPC renders a real progress card without creating a cloud project or signing in.
function seedKeyStep(live, botId) {
  assert.equal(live.profile, join(live.lab, 'data/bots/agec'))
  const at = Date.now()
  const done = ['account', 'project', 'apis', 'branding', 'links', 'publish']
  const steps = Object.fromEntries(
    done.map((step) => [step, { status: 'done', by: step === 'account' ? 'user' : 'bot', at }])
  )
  const run = {
    id: 'test-google-client-import', botId, home: 'owner', mode: 'do-it-for-me', state: 'running',
    steps: { ...steps, client: { status: 'active', at } },
    startedAt: at, updatedAt: at, revision: 7, projectId: 'agec-picker-test', kind: 'personal',
    services: ['gmail'], keyMissed: { at }, personStep: 'client',
    answers: {
      path: { values: ['do-it-for-me'], at },
      services: { values: ['gmail'], at },
      step: { values: ['redo', 'client'], at },
    },
  }
  writeFileSync(join(live.profile, 'orca-google-setup-runs.json'), JSON.stringify({ runs: { [botId]: run } }), {
    mode: 0o600, flag: 'wx',
  })
  return run
}

export async function verifyGoogleImport({ live, botId, page, ui, rpc, snapshot, selectMainChat }) {
  await page.goto('about:blank')
  await live.stop()
  const run = seedKeyStep(live, botId)
  await live.start()
  await page.goto(live.base + '/bots/' + encodeURIComponent('泡泡'))
  await selectMainChat()
  await expect(ui().getByText('工作了 6 秒', { exact: true }).first()).toBeVisible()
  const read = () => rpc('bots.googleSetup.read', { botId })
  const initial = await read()
  assert.equal(initial.run.id, run.id)
  assert.equal(initial.blocker.kind, 'no-key')
  await rpc('bots.googleSetup.start', { botId, from: 'chat' })
  const pick = ui().getByRole('button', { name: '导入密钥文件', exact: true }).last()
  const alert = ui().getByRole('alert').last()
  await expect(pick).toBeEnabled({ timeout: 12000 })
  await snapshot('google-import')
  async function choose(text) {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 5000 }), pick.click()])
    assert.equal(chooser.isMultiple(), false)
    assert.match(await chooser.element().getAttribute('accept'), /\.json/)
    if (text === null) await chooser.element().dispatchEvent('cancel')
    else await chooser.setFiles({ name: 'client_secret_test.json', mimeType: 'application/json', buffer: Buffer.from(text) })
  }
  await choose(null)
  await expect(pick).toBeEnabled()
  await choose('')
  await expect(alert).toContainText('所选文件为空')
  await choose('x'.repeat(65537))
  await expect(alert).toContainText('过大')
  await choose('{bad')
  await expect(alert).toContainText('JSON')
  await choose(JSON.stringify({ type: 'service_account' }))
  await expect(alert).toContainText('服务账户')
  await choose(JSON.stringify({ web: {} }))
  await expect(alert).toContainText('Web 应用')
  assert.equal((await read()).blocker.kind, 'no-key')
  assert.deepEqual((await read()).run.answers.step, run.answers.step)
  const installed = {
    client_id: '1234-test.apps.googleusercontent.com', client_secret: 'fixture-only-no-real-secret',
    project_id: run.projectId,
  }
  // This valid ASCII file is exactly at the allowed size limit.
  await choose(JSON.stringify({ installed }).padEnd(65536))
  await expect.poll(async () => (await read()).run.answers.step?.values, { timeout: 12000 }).toEqual(['done', 'client'])
  const saved = (await read()).run
  assert.equal(saved.id, run.id)
  assert.equal(saved.steps.client.status, 'done')
  assert.equal(saved.steps.client.by, 'user')
  assert.equal(saved.keyMissed, undefined)
  assert.equal((await rpc('google.status', {})).client.clientId, installed.client_id)
  await expect(ui().locator('input[type=file][accept=".json,application/json"]')).toHaveCount(0)
  await expect(ui().locator('body')).not.toContainText(installed.client_secret)
  assert.ok(!live.read(live.log).includes(installed.client_secret))
  console.log('Verified Google setup file chooser, cancel, refusals, owner import and step answer')
}
