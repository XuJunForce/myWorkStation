import { chromium, expect } from '@playwright/test'
import { strict as assert } from 'node:assert'
import { existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { makeHost, until } from './host.mjs'
import { verifyGoogleImport } from './google-import.mjs'

const live = await makeHost()
const shots = process.env.MWS_BOTS_SHOTS ? resolve(process.env.MWS_BOTS_SHOTS) : undefined
const errors = []
const paired = []
let browser, context, page
const file = (key) => join(live.bot, key)
const ui = () => page.frameLocator('iframe.agec-bots-client')
const button = (name, scope = ui()) => scope.getByRole('button', { name, exact: typeof name === 'string' }).first()
const text = (name, scope = ui()) => scope.getByText(name, { exact: typeof name === 'string' }).first()
const click = (name, scope) => button(name, scope).click()
const composer = () => ui().locator('[contenteditable=true][aria-label*="有问题尽管问"]').first()
const rpc = (method, params) =>
  ui()
    .locator('html')
    .evaluate(
      async (_, input) => {
        const reply = await window.api.runtime.call(input)
        if (!reply.ok) throw new Error(reply.error?.message || input.method)
        return reply.result
      },
      { method, params }
    )
const snapshot = async (name) => {
  if (!shots) return
  mkdirSync(shots, { recursive: true })
  await page.mouse.move(920, 765)
  await page.waitForTimeout(270)
  await page.screenshot({ path: join(shots, 'bots-' + name + '.png'), animations: 'disabled' })
}
async function selectMainChat() {
  // A persisted editor can regain focus after a reload or restart. Choose
  // the open workspace's tab instead of a chat from another bot in the sidebar.
  await button('主页').waitFor({ timeout: 35000 })
  await ui().getByText('主聊天', { exact: true }).last().click()
}
async function waitForChat() {
  await button('主页').waitFor({ timeout: 35000 })
  await composer().waitFor()
  await expect(page).toHaveURL((url) => url.pathname === '/bots/' + encodeURIComponent('泡泡'))
  await expect(ui().locator('html')).toHaveClass(/dark/)
  await expect(ui().locator('body')).not.toContainText('外部事件不应出现在私人聊天中')
  await expect(text('工作了 6 秒')).toBeVisible()
}
async function send(message) {
  await composer().click()
  await composer().fill(message)
  await composer().press('Enter')
  await button('停止智能体').waitFor()
  await expect(text('正在回复')).toBeVisible()
  await expect(text(/正在等待 Codex/)).toBeVisible()
}
async function openHome() {
  await page.goto(live.base)
  const cards = page.getByRole('navigation', { name: '工作台主导航' })
  await cards.getByRole('link', { name: 'Bots' }).waitFor()
  const entries = await cards.locator('a').evaluateAll((all) => all.map((el) => el.getAttribute('href')))
  assert.equal(entries.indexOf('/bots'), entries.indexOf('/agents') + 1)
  await cards.getByRole('link', { name: 'Bots' }).click()
  await waitForChat()
}
async function verifyBrand() {
  await expect(button('返回工作台')).toHaveText('agec')
  await expect(text('agec Mobile')).toBeVisible()
  await expect(ui().locator('body')).not.toContainText(/\bOrca\b/i, { useInnerText: true })
  await expect(ui().locator('.titlebar-logo, img[src*="orca-blue-preview"], .mp-orca-logo, link[rel="icon"]')).toHaveCount(0)
  await expect(ui().locator('head title')).not.toHaveText(/orca/i)
}
async function verifyHome() {
  await verifyBrand()
  const bots = (await rpc('bots.list')).bots
  assert.equal(bots.length, 1)
  const botId = bots[0].id
  assert.deepEqual(live.cliBots(), [{ id: botId, name: '泡泡' }])
  assert.equal(bots[0].avatar, 'mascot:H2')
  const { activity } = await rpc('bots.activity', { botId })
  const next = activity.upNext.state.nextAt
  assert.ok(next > Date.now())
  const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(
    new Date(next)
  )
  await expect(button(/^巡视.*下次/)).toBeVisible()
  const row = button(/^巡视.*下次/)
  await expect(row).toHaveAccessibleName(new RegExp(clock.replace(/^0/, '') + '$'))
  const stamp = row.locator('..').locator('span.tabular-nums[aria-hidden=true]')
  await expect(stamp).toBeVisible()
  const date = new Date(next)
  const today = new Date()
  const days = Math.round((new Date(next).setHours(0, 0, 0, 0) - today.setHours(0, 0, 0, 0)) / 86400000)
  // agec shortens a run to a relative minute, weekday, or day and time as appropriate.
  if (next - Date.now() < 3600000) {
    await expect(stamp).toHaveText(/\d+分钟后/)
  } else {
    const clockFormat = date.getMinutes() ? { hour: 'numeric', minute: '2-digit' } : { hour: 'numeric' }
    const options = { ...(days ? { weekday: 'short' } : {}), ...(days < 2 ? clockFormat : {}) }
    await expect(stamp).toHaveText(new Intl.DateTimeFormat('zh-CN', options).format(date))
  }
  await expect(text('整理记忆')).toBeVisible()
  await expect(text('还没有事项')).toBeVisible()
  await expect(text('到点啦，记得点外卖 🍱')).toBeVisible()
  await expect(text('工作区文件')).toHaveCount(0)
  assert.equal(live.calls().includes('turn/start'), false)
  await snapshot('home')
  console.log('Verified owner import, timed turns and look-around', clock)
  return botId
}
async function lookAround() {
  const bot = async () => (await rpc('bots.list')).bots[0]
  await click(/^巡视.*下次/)
  const setting = ui().getByRole('switch', { name: '巡视', exact: true })
  await expect(setting).toHaveAttribute('aria-checked', 'true')
  await expect(ui().getByRole('combobox', { name: '频率' })).toBeVisible()
  await setting.click()
  await expect.poll(async () => (await bot()).lookAround?.on).toBe(false)
  await click('泡泡')
  const paused = button('巡视, 已暂停')
  await expect(paused).toBeVisible()
  await expect(paused.locator('..').locator('span.tabular-nums[aria-hidden=true]')).toHaveCount(0)
  await paused.hover()
  await click('恢复：巡视')
  await page.mouse.move(920, 740)
  await expect.poll(async () => (await bot()).lookAround?.on).toBe(true)
  await expect(button(/^巡视.*下次/)).toBeVisible()
  console.log('Verified look-around settings, pause and resume against the host')
}
async function signpost() {
  await click('聊天')
  await expect(text(/新聊天、自动化运行/)).toBeVisible()
  await click('成员')
  await expect(text(/每位队友都有自己的/)).toBeVisible()
  await click('显示浮动工作区')
  await expect(text('新终端')).toBeVisible()
  await click('最小化浮动工作区')
  await expect(button('显示浮动工作区')).toBeVisible()
  await click('主页')
}
async function files() {
  await click(/^文件 \(/)
  for (const name of [
    '搜索文件',
    '全部折叠',
    '刷新文件管理器',
    '更多文件管理器操作',
    '.agents',
    '.claude',
    'memory',
    'skills',
    'AGENTS.md',
    'bot.json',
    'CLAUDE.md',
    'MEMORY.md',
    'SOUL.md',
  ]) {
    await expect(button(name)).toBeVisible()
  }
  await snapshot('files')
  await button('SOUL.md').dblclick()
  const editor = ui().locator('.rich-markdown-editor[contenteditable=true]').first()
  await expect(editor).toContainText('测试角色')
  await editor.fill('已从文件树修改角色。')
  await editor.press(process.platform === 'darwin' ? 'Meta+s' : 'Control+s')
  await until(() => live.read(file('SOUL.md')).includes('已从文件树修改角色。'), 'native editor save')
  // Reload a formerly paired browser without creating a second device.
  await page.evaluate(() => {
    const key = 'orca.web.runtimeEnvironment.v1'
    const stored = JSON.parse(localStorage.getItem(key))
    stored.endpoints[0].endpoint = 'ws://' + location.host + '/api/bots/orca/socket'
    localStorage.setItem(key, JSON.stringify(stored))
  })
  await page.reload()
  await selectMainChat()
  await waitForChat()
  console.log('Verified file tree, native editor save and reload')
}
async function catalog() {
  await click('连接器')
  const note = text(/在 Slack、GitHub 和 Linear 中联系 泡泡/)
  await expect(note).toBeVisible()
  const marks = note.locator('..').locator(':scope > div:first-child > *')
  await expect(marks).toHaveCount(7)
  await expect
    .poll(() =>
      marks.evaluateAll((logos) =>
        logos.every((logo) => {
          const image = logo.querySelector('img')
          return image ? image.complete && image.naturalWidth > 0 : Boolean(logo.querySelector('svg'))
        })
      )
    )
    .toBe(true)
  await expect(text('连接外部服务')).toHaveCount(0)
  await snapshot('connectors')
  await click('添加连接器')
  const dlg = ui().getByRole('dialog').first()
  await expect(text('向 泡泡 添加应用', dlg)).toBeVisible()
  const search = dlg.getByPlaceholder('搜索应用')
  await expect(search).toBeVisible()
  const category = (name) => dlg.getByRole('radio', { name, exact: true })
  for (const name of ['全部', '编程', '聊天', '监控', '文档与项目', '邮件与会议', '销售与支持', 'Composio', '自定义']) {
    await expect(category(name)).toBeVisible()
  }
  for (const name of ['通过 URL 添加', '添加 GitHub', '添加 Vercel']) {
    await expect(button(name, dlg)).toBeVisible()
  }
  await expect(text('26', dlg)).toBeVisible()
  await expect(dlg.getByRole('radio')).toHaveCount(9)
  await expect
    .poll(async () => {
      const { width, height } = await dlg.boundingBox()
      return [width, height]
    })
    .toEqual([920, 700])
  await snapshot('apps')
  await category('监控').click()
  await expect(button('添加 Sentry', dlg)).toBeVisible()
  await expect(button('添加 GitHub', dlg)).toHaveCount(0)
  await category('全部').click()
  await search.fill('GitHub')
  await expect(button('添加 GitHub', dlg)).toBeVisible()
  await expect(button('添加 Vercel', dlg)).toHaveCount(0)
  await click('添加 GitHub', dlg)
  await expect(text(/GitHub 通过 agec Cloud 连接/)).toBeVisible()
  await expect(button('登录')).toBeVisible()
  await click('取消')
  await dlg.waitFor({ state: 'hidden' })
  await click('添加连接器')
  await click('通过 URL 添加', dlg)
  await dlg.locator('input:visible').fill('node ' + live.mcp)
  await click('添加', dlg)
  await expect(dlg).toContainText('请只添加你信任的软件')
  await click('添加', dlg)
  await expect(dlg).toContainText('已添加到', { timeout: 18000 })
  await click('完成', dlg)
  console.log('Verified agec connector catalog, search, filters and local tool consent')
}
async function checkTool(botId) {
  const { own } = await rpc('bots.tools.list', { botId })
  assert.equal(own.length, 1)
  assert.ok(own[0].detail.includes('mcp.cjs'))
  assert.deepEqual((await rpc('bots.tools.problems', { botId })).problems, {})
  assert.ok(live.lines('mcp-calls.log').includes('tools/list'))
}
async function messaging() {
  await click('主页')
  await send('hello')
  await expect(text(/已工作 [1-9][0-9]* 秒/)).toBeVisible()
  await snapshot('pending')
  await expect(text('收到测试消息。')).toBeVisible({ timeout: 15000 })
  assert.ok(live.calls().includes('agec/instructions'), 'expected the agec bot developer instructions')
  if (process.env.WORK_CLI_BINARY) {
    assert.ok(live.calls().includes('agec/commands'), 'expected working bot commands in the agent environment')
    console.log('Verified work-cli agec from the bot thread, including caller-scoped connectors')
  }
  await button('发送').waitFor()
  await send('这条将被中断')
  await click('停止智能体')
  await expect(text(/后中断|已中断/)).toBeVisible({ timeout: 12000 })
  await until(() => live.calls().includes('turn/interrupt'), 'provider cancellation')
  console.log('Verified streaming, progress, stop and provider cancellation')
}
async function anotherBot() {
  // Use the unmodified create flow, including the Codex picker and first turn.
  await ui().locator('[data-bot-new-menu]').first().click()
  await ui()
    .getByRole('menuitem', { name: /新建 bot/i })
    .first()
    .click()
  const dialog = ui().getByRole('dialog', { name: '新建 bot' })
  const name = '测试二号'
  await dialog.getByRole('textbox', { name: '名称' }).fill(name)
  await dialog.getByRole('textbox', { name: '身份' }).fill('只在本机测试')
  await click(/^选择智能体/, dialog)
  await ui().getByRole('option', { name: 'GPT-6.2-Sol' }).click()
  await page.keyboard.press('Escape')
  await expect(button(/^选择智能体, Codex/, dialog)).toBeVisible()
  await click(/^创建/, dialog)
  await dialog.waitFor({ state: 'hidden' })
  await expect(page).toHaveURL((url) => url.pathname === '/bots/' + encodeURIComponent(name))
  await expect(ui().locator('body')).toContainText('当 测试二号 为你接手任务', { useInnerText: true })
  await expect.poll(() => live.calls().filter((m) => m === 'turn/start').length, { timeout: 20000 }).toBe(3)
  await expect(button('发送')).toBeVisible({ timeout: 15000 })
  const bots = (await rpc('bots.list')).bots
  const added = bots.find((b) => b.name === name)
  assert.equal(added.agent, 'codex')
  assert.equal(added.launch.model, 'gpt-6.2-sol')
  assert.equal(live.cliBots().find((b) => b.name === name).id, added.id)
  assert.deepEqual((await rpc('bots.tools.list', { botId: added.id })).own, [])
  await page.goBack()
  await expect(ui().locator('body')).toContainText('当 泡泡 为你接手任务', { useInnerText: true })
  await expect(text('工作了 6 秒')).toBeVisible()
  await page.goForward()
  await expect(ui().locator('body')).toContainText('当 测试二号 为你接手任务', { useInnerText: true })
  await expect(text('工作了 6 秒')).not.toBeVisible()
  console.log('Verified creation, model, first turn, data isolation and navigation')
  return added.id
}
async function groupChat(first, second) {
  await ui().locator('[data-bot-new-menu]').first().click()
  await ui().getByRole('menuitem', { name: '新建群聊' }).click()
  const dialog = ui().getByRole('dialog', { name: '新建群组' })
  await dialog.getByRole('textbox', { name: '名称' }).fill('本机协作')
  await dialog.getByRole('checkbox', { name: /泡泡/ }).click()
  await expect(button('创建', dialog)).toBeDisabled()
  await dialog.getByRole('checkbox', { name: /测试二号/ }).click()
  await click('创建', dialog)
  const landing = () => expect(text(/开始与此群组对话/)).toBeVisible({ timeout: 20000 })
  await landing()
  const [group] = (await rpc('bots.groups.list', {})).groups
  assert.equal(group.name, '本机协作')
  assert.deepEqual(group.members.map((m) => m.botId).sort(), [first, second].sort())
  await expect(page).toHaveURL((url) => url.searchParams.get('room') === group.id)
  await page.reload()
  await landing()
  await expect(text('此群组还没有事项')).toBeVisible()
  await page.goBack()
  await expect(ui().locator('body')).toContainText('当 测试二号 为你接手任务', { useInnerText: true })
  await page.goForward()
  await landing()
  console.log('Verified group roster, room reload and history')
}
async function exercise() {
  console.log('Building workstation and agec')
  live.build()
  await live.start()
  live.duplicate()
  browser = await chromium.launch({ args: ['--disable-background-networking'] })
  context = await browser.newContext({ locale: 'zh-CN', colorScheme: 'dark', viewport: { width: 1856, height: 1076 } })
  // The browser does not need an external account, API or CDN for this test.
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    return url.origin === live.base || ['blob:', 'data:'].includes(url.protocol) ? route.continue() : route.abort()
  })
  page = await context.newPage()
  page.setDefaultTimeout(12000)
  page.on('pageerror', (e) => errors.push(e.message.slice(0, 135)))
  page.on('response', async (response) => {
    if (response.url() === live.base + '/api/bots/agec/session') {
      const result = await response.json().catch(() => ({}))
      paired.push(result.reuse === true ? 'reuse' : result.offer ? 'offer' : 'failed')
    }
  })
  await openHome()
  const id = await verifyHome()
  await lookAround()
  await signpost()
  await files()
  await catalog()
  await checkTool(id)
  await messaging()
  await click('返回工作台')
  await expect(page.getByRole('link', { name: 'Bots' })).toBeVisible()
  const before = live.runtimeId()
  await live.stop()
  await live.start()
  assert.notEqual(before, live.runtimeId())
  await page.goto(live.base + '/bots/' + encodeURIComponent('泡泡') + '?tab=files')
  await selectMainChat()
  await waitForChat()
  await expect(button('SOUL.md')).toBeVisible()
  await expect(text('收到测试消息。')).toBeVisible()
  assert.equal((await rpc('bots.list')).bots[0].id, id)
  assert.ok(live.read(file('SOUL.md')).includes('已从文件树修改角色。'))
  await checkTool(id)
  assert.equal(live.calls().filter((c) => c === 'turn/start').length, 2)
  assert.deepEqual(paired, ['offer', 'reuse', 'reuse'])
  await click('返回工作台')
  await page.getByTitle('切换到浅色模式').click()
  await page.getByRole('link', { name: 'Bots' }).click()
  await selectMainChat()
  await expect(ui().locator('html')).not.toHaveClass(/dark/)
  await verifyBrand()
  await expect(composer()).toBeVisible()
  await expect(text('收到测试消息。')).toBeVisible()
  await snapshot('light')
  const second = await anotherBot()
  await groupChat(id, second)
  await live.crashAndRecover()
  await until(
    async () => {
      try {
        const ids = (await rpc('bots.list')).bots.map((b) => b.id)
        return ids.includes(id) && ids.includes(second)
      } catch {
        return false
      }
    },
    'browser reconnection',
    45000
  )
  await expect(button('主页')).toBeVisible()
  await verifyGoogleImport({ live, botId: id, page, ui, rpc, snapshot, selectMainChat })
  assert.deepEqual(errors, [])
  await context.close()
  await live.stop('SIGKILL')
  live.verifyLog()
  console.log('Verified runtime restart, browser pairing, saved tools and files, themes, and forced exit cleanup')
}
try {
  await exercise()
} catch (error) {
  if (page && !page.isClosed()) {
    await snapshot('failed').catch(() => {})
    console.error(
      (
        await ui()
          .locator('body')
          .innerText({ timeout: 1000 })
          .catch(() => '')
      ).slice(-560)
    )
  }
  if (existsSync(live.log))
    console.error(
      live
        .read(live.log)
        .split('\n')
        .filter((v) => /error|无法|failed/i.test(v))
        .slice(-6)
        .map((line) => line.slice(0, 190))
    )
  throw error
} finally {
  await browser?.close()
  await live.stop()
  live.clean()
}
