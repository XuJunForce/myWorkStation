import { expect, test, type Page } from '@playwright/test'
import { fulfillAgentSync } from './fixtures/agent-sync'

const chat = (page: Page) => page.getByRole('log', { name: '消息', exact: true })
const input = (page: Page) => page.getByRole('textbox', { name: '多 Agent 群聊输入框' })
const side = (page: Page) => page.getByRole('complementary', { name: 'Agent 工作区导航' })
const dm = (page: Page, who: string) => side(page).getByRole('button', { name: '与 ' + who + ' 私信' })
const thread = (page: Page) => page.getByRole('complementary', { name: '线程', exact: true })
const threadText = (page: Page) => thread(page).getByRole('textbox', { name: '发送消息至消息列' })
const discussion = (page: Page) => page.getByRole('complementary', { name: '任务讨论' })
const dock = (page: Page) => page.getByRole('region', { name: '会话面板' })

async function room(page: Page, names: string[], name = '协作演练') {
  const created = await page.request.post('/api/agents/channels', {
    data: { name: name + Date.now(), visibility: 'private', members: names, topic: '产品、开发与复核协作' }
  })
  expect(created.status()).toBe(201)
  const { channel } = await created.json()
  await page.goto('/agents/channel/' + channel.id)
  await expect(input(page)).toBeVisible()
  return channel.id
}

async function sendToRoom(page: Page, text: string, task = false) {
  await input(page).fill(text)
  if (task) await page.getByTestId('composer-as-task-toggle').check()
  const response = page.waitForResponse(
    (r) => r.request().method() === 'POST' && r.url().endsWith('/api/agents/messages')
  )
  await input(page).press('Enter')
  const result = await response
  expect(result.status()).toBe(201)
  return result.json()
}

test('private channel creation, invitation, independent mentions and timeline replies', async ({ page }, info) => {
  await page.goto('/agents')
  await page.getByTestId('sidebar-create-channel-button').click()
  const create = page.getByRole('dialog', { name: '创建频道' })
  await create.getByLabel('频道名称').fill('产品协作')
  await create.getByPlaceholder('描述该频道的讨论主题与分工范围…').fill('收藏功能的验收与反例')
  await create.getByRole('button', { name: '私密' }).click()
  await create.getByRole('button', { name: '下一步' }).click()
  const invite = page.getByRole('dialog', { name: /向 #产品协作 添加成员/ })
  await expect(invite.getByRole('checkbox', { checked: true })).toHaveCount(0)
  await invite.getByLabel('测试成员甲').check()
  await invite.getByRole('button', { name: '创建' }).click()
  await expect(page.getByTestId('channel-header-title-button')).toHaveText('产品协作')
  await expect(page).toHaveURL(/\/agents\/channel\/[a-z0-9-]+$/)
  await input(page).fill('@测试成员乙')
  await page.getByRole('option').filter({ hasText: '@测试成员乙' }).click()
  const confirm = page.getByRole('dialog', { name: '邀请成员加入频道' })
  await expect(confirm).toContainText('历史消息')
  await confirm.getByRole('button', { name: '取消' }).click()
  await expect(input(page)).toHaveValue('@测试成员乙')
  await input(page).click()
  await input(page).press('Tab')
  await confirm.getByRole('button', { name: '邀请并提及' }).click()
  await expect(input(page)).toHaveValue('@测试成员乙 ')
  const { message } = await sendToRoom(page, '@测试成员甲 @测试成员乙 各提出一个收藏功能的并发测试场景。')
  expect(message.mentions).toEqual(['test-agent-0', 'test-agent-1'])
  const root = chat(page).locator('[data-msg-id="' + message.id + '"]')
  await expect(root.locator('.raft-mention-pill small')).toHaveCount(2)
  await expect(chat(page).getByRole('article').filter({ hasText: '【模拟 测试成员' })).toHaveCount(2)
  await expect(chat(page).getByRole('article').filter({ hasText: '【模拟 测试成员丙' })).toHaveCount(0)
  await expect(root.locator('.rc-preview')).toHaveCount(0)
  await expect(page.getByText('消息的开头')).toBeVisible()
  const geometry = await page.evaluate(() => {
    const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect()
    return [
      rect('.raft-topbar').height,
      rect('.raft-icon-rail').width,
      rect('.rc-sidebar').width,
      rect('.aw-channel-head').height,
      rect('.rc-nav-item.current').height,
      rect('.raft-stream-origin').top - rect('.raft-message-stream').top
    ]
  })
  expect(geometry.slice(0, 5)).toEqual([44, 49, 240, 44, 34])
  expect(geometry[5]).toBeGreaterThan(120)
  await page.mouse.move(1, 1)
  await page.screenshot({ path: info.outputPath('compact-light.png') })
  await root.getByRole('button', { name: /@测试成员甲/ }).click()
  await expect(page.getByRole('dialog')).toContainText('测试成员甲')
})

test('DM answers stay in the timeline, explicit threads keep separate history and deep links', async ({
  page
}, info) => {
  await page.addInitScript(() =>
    localStorage.setItem('mws-preferences', JSON.stringify({ appearance: 'dark', theme: 'feishu' }))
  )
  const created = await page.request.post('/api/agents/members', {
    data: { name: '提测搭档', handle: 'qa-chat', runtime: 'codex' }
  })
  expect(created.status()).toBe(201)
  const { agent } = await created.json()
  await page.goto('/agents/dm/' + agent.id)
  await expect(dm(page, '提测搭档').getByText('Codex CLI', { exact: true })).toBeVisible()
  const box = page.getByRole('textbox', { name: '发送消息至 @提测搭档' })
  await box.fill('请检查提交清单。')
  await box.press('Enter')
  const receipt = chat(page).getByLabel('已读', { exact: true })
  await expect(receipt).toBeAttached()
  await receipt.locator('..').hover()
  await expect(receipt).toHaveCSS('opacity', '1')
  const answer = chat(page).getByRole('article').filter({ hasText: '【模拟 提测搭档】' }).first()
  await expect(answer).toBeVisible()
  await answer.hover()
  await answer.getByRole('button', { name: '在消息列回复' }).click()
  await expect(page).toHaveURL(/\?thread=dm%3Aqa-chat%3A/)
  await threadText(page).fill('补充一条边界情况')
  await threadText(page).press('Enter')
  await expect(thread(page).getByRole('article').filter({ hasText: '【模拟 提测搭档】' })).toHaveCount(2)
  await expect(answer.getByRole('button', { name: '2 条回复' })).toBeVisible()
  await expect(chat(page).getByRole('article')).toHaveCount(2)
  await box.fill('私信草稿')
  await threadText(page).fill('消息列草稿')
  const url = page.url()
  await page.reload()
  await expect(box).toHaveValue('私信草稿')
  await expect(threadText(page)).toHaveValue('消息列草稿')
  await thread(page).getByRole('button', { name: '展开消息列' }).click()
  await expect(thread(page).getByRole('button', { name: '还原消息列' })).toBeVisible()
  await thread(page).getByRole('button', { name: '还原消息列' }).click()
  await page.mouse.move(1, 1)
  await page.screenshot({ path: info.outputPath('compact-dm-dark.png') })
  await thread(page).getByRole('button', { name: '关闭线程' }).click()
  await expect(page).toHaveURL(/\/agents\/dm\/qa-chat$/)
  await page.goBack()
  await expect(page).toHaveURL(url)
  await expect(threadText(page)).toHaveValue('消息列草稿')
  await dm(page, '测试成员乙').click()
  await expect(thread(page)).toHaveCount(0)
  await side(page).getByRole('button', { name: /草稿/ }).first().click()
  await page.getByRole('button', { name: /消息列草稿/ }).click()
  await expect(threadText(page)).toHaveValue('消息列草稿')
})

test('channel task, source thread and task discussion coexist without losing drafts', async ({ page }, info) => {
  await page.setViewportSize({ width: 1780, height: 1040 })
  await room(page, ['codex', 'hermes'])
  await page.getByRole('button', { name: '频道任务看板' }).click()
  await dock(page).getByRole('button', { name: '新建任务' }).click()
  await expect(input(page)).toBeFocused()
  await expect(input(page)).toHaveAttribute('placeholder', /^作为任务发送至/)
  const { task, message } = await sendToRoom(page, '@codex 复核不同用户同时收藏的条件。')
  expect(task.separate).toBe(true)
  const source = chat(page).locator('[data-msg-id="' + message.id + '"]')
  await expect(source.getByRole('button', { name: /打开任务 .*已完成/ })).toBeVisible()
  await expect(source.getByLabel('任务里有 1 条讨论')).toBeVisible()
  await source.getByRole('button', { name: '1 条回复' }).click()
  await expect(thread(page)).toContainText('从这条消息创建了任务')
  await expect(thread(page)).not.toContainText('【模拟')
  await source.getByRole('button', { name: /打开任务 / }).click()
  await expect(discussion(page)).toContainText('【模拟')
  await expect(discussion(page)).not.toContainText('从这条消息创建了任务')
  const taskInput = discussion(page).getByRole('textbox', { name: '在任务里发消息' })
  await input(page).fill('频道里的下一条消息')
  await threadText(page).fill('来源草稿')
  await taskInput.fill('讨论草稿')
  await page.mouse.move(1, 1)
  // A long channel name never adds a third row to the thread header.
  const head=thread(page).locator('.aw-thread-head')
  expect(await head.evaluate(el=>el.scrollHeight<=el.clientHeight+1)).toBeTruthy()
  expect(await source.getByRole('button',{name:'1 条回复'}).evaluate(el=>el.clientHeight)).toBeLessThan(36)
  await page.screenshot({ path: info.outputPath('compact-task.png') })
  const link = new URL(page.url())
  expect(link.searchParams.get('task')).toBe(task.id)
  expect(link.searchParams.get('thread')).toBe(message.channel + ':' + message.id)
  await page.reload()
  await expect(taskInput).toHaveValue('讨论草稿')
  await expect(threadText(page)).toHaveValue('来源草稿')
  await expect(input(page)).toHaveValue('频道里的下一条消息')
  await taskInput.press('Enter')
  await expect(discussion(page).getByText('讨论草稿', { exact: true })).toBeVisible()
  await expect(thread(page)).not.toContainText('讨论草稿')
  await expect(source.getByRole('button', { name: '1 条回复' })).toBeVisible()
  await page.getByRole('button', { name: '频道文件与 Artifacts' }).click()
  await expect(dock(page).getByRole('tab', { name: '文件' })).toHaveAttribute('aria-selected', 'true')
  await dock(page).getByRole('button', { name: '最大化面板' }).click()
  await dock(page).getByRole('button', { name: '还原面板' }).click()
  await dock(page).getByRole('button', { name: '关闭文件' }).click()
  await expect(discussion(page)).toBeVisible()
})

test('conversation menus pin, reorder, flag and recover DMs across both layouts', async ({ page }) => {
  await page.goto('/agents/dm/test-agent-0')
  const target = dm(page, '测试成员乙')
  const pinGroup = side(page).getByRole('region', { name: '已置顶', exact: true })
  await target.dragTo(pinGroup.locator('header'))
  await expect(pinGroup.getByRole('button', { name: '与 测试成员乙 私信' })).toBeVisible()
  await page.reload()
  await expect(pinGroup.getByRole('button', { name: '与 测试成员乙 私信' })).toBeVisible()
  await target.click({ button: 'right' })
  await page.getByRole('menuitem', { name: '移动到分区' }).click()
  const field = page.getByRole('textbox', { name: '新分区名称' })
  await field.fill('验收小组')
  await field.press('Enter')
  await expect(side(page).getByRole('region', { name: '验收小组' })).toContainText('测试成员乙')
  await target.click({ button: 'right' })
  await page.getByRole('menuitem', { name: '标为未读' }).click()
  await expect(side(page).getByRole('region', { name: '验收小组' }).getByLabel('1 条未读')).toBeVisible()
  await target.click()
  await expect(side(page).getByRole('region', { name: '验收小组' }).getByLabel('1 条未读')).toHaveCount(0)
  await target.click({ button: 'right' })
  await page.getByRole('menuitem', { name: '关闭私信' }).click()
  await expect(target).toHaveCount(0)
  await expect(page).toHaveURL(/\/agents\/channel\/general$/)
  await side(page).getByRole('button', { name: '发起私信', exact: true }).click()
  await page.getByRole('option', { name: /测试成员乙/ }).click()
  await expect(target).toHaveAttribute('aria-current', 'page')
  await page.getByRole('button', { name: '工作区菜单' }).click()
  await page.getByRole('menuitem', { name: '切换为按电脑分组' }).click()
  await expect(page.locator('.dm-sidebar .dm-group')).not.toHaveCount(0)
  await page.reload()
  await expect(page.locator('.raft-classic')).toBeVisible()
  await page.getByRole('button', { name: '工作区菜单' }).click()
  await page.getByRole('menuitem', { name: '切换为紧凑布局' }).click()
  await expect(target).toHaveAttribute('aria-current', 'page')
  const sep = side(page).getByRole('separator')
  await sep.press('ArrowRight')
  await expect(sep).toHaveAttribute('aria-valuenow', '252')
  await sep.press('Home')
  await expect(sep).toHaveAttribute('aria-valuenow', '240')
})

test('message menus at the bottom support deep-link copy, multiple selection and forwarding with files', async ({
  page,
  context
}) => {
  await context.grantPermissions(['clipboard-write', 'clipboard-read'])
  const id = await room(page, [])
  const { message } = await sendToRoom(page, '第一条待转发的文字')
  await page.getByTestId('composer-media-input').setInputFiles(
    Array.from({ length: 36 }, (_, i) => ({
      name: '演示-' + i + '.png',
      mimeType: 'image/png',
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        'base64'
      )
    }))
  )
  const sent = await sendToRoom(page, '第二条待转发的说明')
  const second = chat(page).locator('[data-msg-id="' + sent.message.id + '"]')
  await expect(second.getByRole('button', { name: /查看图片/ })).toHaveCount(36)
  const first = chat(page).locator('[data-msg-id="' + message.id + '"]')
  await first.hover()
  await first.getByRole('button', { name: '更多消息操作' }).click()
  const menu = page.getByRole('menu')
  await expect(menu).toBeInViewport({ ratio: 0.99 })
  await menu.getByRole('menuitem', { name: '复制消息链接' }).click()
  const link = await page.evaluate(() => navigator.clipboard.readText())
  expect(link).toContain('/agents/channel/' + id + '?msg=' + message.id)
  await first.press('Enter')
  await menu.getByRole('menuitem', { name: '多选消息' }).click()
  await second.getByRole('checkbox', { name: '选择消息' }).check()
  const selection = page.locator('.rc-selection')
  await expect(selection).toContainText('已选 2 条消息')
  await selection.getByRole('button', { name: '转发' }).click()
  const dialog = page.getByRole('dialog', { name: '转发消息' })
  await dialog.getByRole('checkbox', { name: /测试成员戊/ }).check()
  await dialog.getByLabel('转发附言').fill('仅供归档')
  await dialog.getByRole('button', { name: /转发 \(1\)/ }).click()
  await expect(dialog).toHaveCount(0)
  await dm(page, '测试成员戊').click()
  await expect(chat(page).locator('.rc-forward-source')).toHaveCount(2)
  await expect(chat(page).getByText('仅供归档')).toBeVisible()
  await expect(chat(page).getByRole('button', { name: /查看图片/ })).toHaveCount(36)
  await page.getByRole('button', { name: '打开文件', exact: true }).click()
  await dock(page).getByLabel('搜索附件').fill('演示-27')
  await expect(dock(page).getByRole('button', { name: /查看图片/ })).toHaveCount(1)
  await dock(page).getByRole('button', { name: '查看原消息' }).click()
  await expect(chat(page).locator('.raft-msg-highlight')).toContainText('第二条待转发的说明')
  await page.goto(link)
  await expect(chat(page).locator('.raft-msg-highlight')).toContainText('第一条待转发的文字')
})

test('thread audience, reactions and scoped search remain inside the selected thread', async ({ page }) => {
  await room(page, ['codex', 'hermes'])
  const { message } = await sendToRoom(page, '@codex 对照消息列边界')
  const row = chat(page).locator('[data-msg-id="' + message.id + '"]')
  await row.hover()
  await row.getByRole('button', { name: '点赞' }).click()
  await expect(row.locator('.raft-reaction-pill')).toHaveCount(1)
  await row.getByRole('button', { name: '在消息列回复' }).click()
  await thread(page).getByRole('button', { name: '0 个 Agent 正在关注' }).click()
  await page.getByRole('menuitem', { name: /添加 .*Codex.* 为关注者/ }).click()
  await expect(thread(page).getByRole('button', { name: '1 个 Agent 正在关注' })).toBeVisible()
  await threadText(page).fill('只在消息列中出现的词')
  await threadText(page).press('Enter')
  await expect(row.getByRole('button', { name: '2 条回复' })).toBeVisible()
  await thread(page).getByRole('button', { name: '消息列操作' }).click()
  await page.getByRole('menuitem', { name: '搜索消息列' }).click()
  const search = page.getByPlaceholder('搜索消息列')
  await search.fill('只在消息列中出现的词')
  const hits = page.getByRole('listbox', { name: '搜索结果' }).getByRole('option')
  await expect(hits).toHaveCount(2)
  await hits.first().click()
  await expect(thread(page).locator('.raft-msg-highlight')).toContainText('只在消息列中出现的词')
  await thread(page).getByRole('button', { name: '1 个 Agent 正在关注' }).click()
  await page.getByRole('menuitem', { name: /将 .*Codex.* 移出关注者/ }).click()
  await expect(thread(page).getByRole('button', { name: '0 个 Agent 正在关注' })).toBeVisible()
  await threadText(page).fill('仅存档')
  await threadText(page).press('Enter')
  await expect(row.getByRole('button', { name: '3 条回复' })).toBeVisible()
})

test('reopening a closed DM persists even when its message page is still in transit', async ({ page }) => {
  const channel = 'dm:test-agent-2'
  const endpoint = '/api/agents/channels/' + encodeURIComponent(channel)
  expect((await page.request.put(endpoint, { data: { dmHidden: true } })).ok()).toBeTruthy()
  await page.goto('/agents/dm/test-agent-0')
  await expect(dm(page, '测试成员甲')).toBeVisible()
  await expect(dm(page, '测试成员丙')).toHaveCount(0)
  let release!: () => void
  const inTransit = new Promise<void>(resolve => { release = resolve })
  await page.route(url => url.pathname === '/api/agents/sync' && url.searchParams.get('channel') === channel, async route => {
    await inTransit
    await route.continue()
  })
  try {
    await side(page).getByRole('button', { name: '发起私信', exact: true }).click()
    const restored = page.waitForResponse(response => new URL(response.url()).pathname === endpoint &&
      response.request().method() === 'PUT' && response.request().postDataJSON().dmHidden === false)
    await page.getByRole('option', { name: /测试成员丙/ }).click()
    const response = await restored
    expect(response.ok()).toBeTruthy()
    expect(response.request().postDataJSON()).toEqual({ dmHidden: false })
    await dm(page, '测试成员甲').click()
    await expect(page).toHaveURL(/\/agents\/dm\/test-agent-0$/)
  } finally {
    release()
  }
  await page.reload()
  await expect(dm(page, '测试成员丙')).toBeVisible()
})

test('a narrow view can reach the conversation list, toolbar, audio fallback and drawer', async ({ page }, info) => {
  await page.setViewportSize({ width: 420, height: 840 })
  await page.addInitScript(() => {
    Object.defineProperty(window, 'SpeechRecognition', { value: undefined, configurable: true })
    Object.defineProperty(window, 'webkitSpeechRecognition', { value: undefined, configurable: true })
  })
  await page.goto('/agents/dm/test-agent-0')
  await expect(side(page)).toBeHidden()
  await page.getByRole('button', { name: '展开会话侧栏' }).click()
  await dm(page, '测试成员丙').click()
  await expect(side(page)).toBeHidden()
  const box = page.getByRole('textbox', { name: '发送消息至 @测试成员丙' })
  await box.fill('小屏幕的测试')
  await box.press('Enter')
  await expect(
    chat(page).getByRole('article').filter({ hasText: '小屏幕的测试' }).getByLabel('已读', { exact: true })
  ).toBeVisible()
  await page.getByRole('button', { name: '语音输入' }).click()
  await expect(page.getByRole('status').filter({ hasText: '本机中文听写' })).toBeVisible()
  await page.getByRole('button', { name: '关闭语音提示' }).click()
  await expect(page.getByRole('button', { name: '发送', exact: true })).toBeInViewport({ ratio: 0.98 })
  await page.screenshot({ path: info.outputPath('compact-mobile.png') })
  await page.getByRole('button', { name: '打开任务面板' }).click()
  await expect(dock(page)).toBeInViewport({ ratio: 0.98 })
  await dock(page).getByRole('button', { name: '新建任务' }).click()
  await expect(dock(page)).toHaveCount(0)
  await expect(box).toBeFocused()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})

test('on-device dictation appends the final transcript only in its original conversation', async ({ page }) => {
  await page.addInitScript(() => {
    class LocalRecognizer {
      processLocally = false
      lang = ''
      static async available(options: { processLocally: boolean; langs: string[] }) {
        return options.processLocally && options.langs.join() === 'zh-CN' ? 'available' : 'unavailable'
      }
      onresult?: (r: unknown) => void
      onend?: () => void
      start() {
        if (!this.processLocally || this.lang !== 'zh-CN') throw new Error('dictation must stay local')
        this.onresult?.({
          resultIndex: 0,
          results: [
            { isFinal: false, 0: { transcript: '临时内容' } },
            { isFinal: true, 0: { transcript: '本地语音输入' } }
          ]
        })
      }
      stop() {
        this.onend?.()
      }
      abort() {
        this.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: '不应进入其他会话' } }] })
        this.onend?.()
      }
    }
    Object.defineProperty(window, 'SpeechRecognition', { value: LocalRecognizer, configurable: true })
  })
  await room(page, [])
  await input(page).fill('已有草稿。')
  await page.getByRole('button', { name: '语音输入' }).click()
  await expect(input(page)).toHaveValue('已有草稿。本地语音输入')
  await dm(page, '测试成员丙').click()
  await expect(page.getByRole('textbox', { name: '发送消息至 @测试成员丙' })).toBeEmpty()
  await page.goBack()
  await expect(input(page)).toHaveValue('已有草稿。本地语音输入')
})

test('recorded audio uses a local media track and remains playable from its own message', async ({ page }) => {
  await page.addInitScript(() => {
    for (const key of ['SpeechRecognition', 'webkitSpeechRecognition'])
      Object.defineProperty(window, key, { value: undefined, configurable: true })
    // Internal stream only. This never opens the machine's microphone or speakers.
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: async () => {
        const context = new AudioContext()
        const target = context.createMediaStreamDestination()
        const source = context.createOscillator()
        source.connect(target)
        source.start()
        await context.resume()
        return target.stream
      }
    })
  })
  await room(page, [])
  await page.getByRole('button', { name: '语音输入' }).click()
  await page.getByRole('button', { name: '录制附件' }).click()
  const stop = page.getByRole('button', { name: '结束录音并附加到草稿' })
  await expect(stop).toBeVisible()
  await page.waitForTimeout(420)
  await stop.click()
  await expect(page.getByRole('button', { name: /移除 语音-/ })).toBeVisible()
  await expect(chat(page).locator('audio')).toHaveCount(0)
  await page.getByRole('button', { name: '发送', exact: true }).click()
  const audio = chat(page).locator('audio')
  await expect(audio).toBeVisible()
  await page.reload()
  await expect(audio).toBeVisible()
  const clipURL = await audio.getAttribute('src')
  const stream = await page.request.get(clipURL!, { headers: { Range: 'bytes=0-' } })
  expect(stream.status()).toBe(206)
  expect(stream.headers()['content-type']).toMatch(/^audio\//)
  expect((await stream.body()).length).toBeGreaterThan(200)
  await audio.evaluate(async (element) => {
    const clip = element as HTMLAudioElement
    clip.muted = true
    try {
      await clip.play()
    } catch (error) {
      throw Error(clip.error?.message || String(error))
    }
  })
  await expect.poll(() => audio.evaluate((el) => (el as HTMLAudioElement).currentTime)).toBeGreaterThan(0)
})

test('global task board preserves a separate draft and focus mode keeps the full conversation accessible', async ({
  page
}) => {
  await page.setViewportSize({ width: 1550, height: 1000 })
  await room(page, ['codex'])
  await page.getByRole('button', { name: '工作区菜单' }).click()
  await page.getByRole('menuitem', { name: '专注模式' }).click()
  await expect(page.locator('.raft-shell')).toHaveClass(/raft-focus/)
  const title = '@codex 任务讨论草稿保留校验'
  const { message } = await sendToRoom(page, title, true)
  const source = chat(page).locator('[data-msg-id="' + message.id + '"]')
  await source.getByRole('button', { name: /打开任务 .*已完成/ }).click()
  const reply = page.getByRole('textbox', { name: '在任务里发消息' })
  await reply.fill('留在任务内的评审意见')
  await page.getByTestId('left-rail-tab-tasks').click()
  await page.getByRole('button', { name: title, exact: true }).click()
  await expect(reply).toHaveValue('留在任务内的评审意见')
  await expect(page.getByText(/【模拟 Codex CLI】/).last()).toBeVisible()
  await reply.fill('修改后的评审意见')
  await expect(page).toHaveURL(/\/agents\/tasks\?channel=.+&task=.+/)
  await page.goBack()
  await expect(page).toHaveURL(/\/agents\/tasks$/)
  await expect(reply).toBeHidden()
  await page.goBack()
  await expect(page).toHaveURL(/\/agents\/channel\/.+\?task=.+/)
  await expect(reply).toHaveValue('修改后的评审意见')
  await source.getByRole('button', { name: '1 条回复' }).click()
  await expect(threadText(page)).toHaveValue('')
  await page.getByRole('button', { name: '工作区菜单' }).click()
  await page.getByRole('menuitem', { name: '退出专注模式' }).click()
  await expect(page.locator('.raft-shell')).not.toHaveClass(/raft-focus/)
})

test('working Agent menu follows runs and a new message does not move readers away from older messages', async ({
  page
}) => {
  const created = new Date().toISOString()
  const agent = {
    id: 'cloud',
    handle: 'cloud',
    name: '小云',
    runtime: 'codex',
    color: '#4455ff',
    enabled: true,
    status: 'working',
    specialty: '验证',
    memory: []
  }
  const channel = { id: 'general', name: '滚动验证', topic: '', members: [agent.id], created }
  const messages = Array.from({ length: 40 }, (_, i) => ({
    id: 'm' + i,
    channel: 'general',
    author: 'user',
    kind: 'message',
    content: '测试记录 ' + i,
    created
  }))
  const job = {
    id: 'run',
    agent: agent.id,
    channel: channel.id,
    thread: 'm39',
    trigger: 'm39',
    started: true,
    startedAt: created
  }
  let arrived = false
  let ack = ''
  await page.route('**/api/agents/channels/general', async (route) => {
    ack = route.request().postDataJSON().readThrough
    await route.fulfill({ json: {} })
  })
  await page.route('**/api/agents/sync?**', (route) => {
    const count = arrived && !ack ? 1 : 0
    return fulfillAgentSync(route, {
      busy: true,
      workspace: {
        agents: [agent],
        channels: [{ ...channel, latestId: arrived ? 'm40' : 'm39', unread: count, alertUnread: count }],
        tasks: [],
        traces: [],
        inbox: [],
        pendingJobs: [job],
        messages: arrived
          ? [...messages, { ...messages[0], id: 'm40', author: agent.id, content: '已完成本次验证' }]
          : messages
      }
    })
  })
  await page.goto('/agents/channel/general')
  await page.getByTitle('查看正在工作的 Agent').click()
  const runs = page.getByRole('dialog', { name: '工作中' })
  await runs.getByRole('button', { name: /小云/ }).click()
  await expect(runs.getByRole('button', { name: '查看消息' })).toBeInViewport()
  await page.keyboard.press('Escape')
  await expect(runs).toBeHidden()
  await chat(page).evaluate((el) => {
    el.scrollTop = 0
  })
  await expect(chat(page).getByText('测试记录 0', { exact: true })).toBeInViewport()
  arrived = true
  const latest = page.getByRole('button', { name: /回到最新消息/ })
  await expect(latest).toBeInViewport()
  expect(ack).toBe('')
  await expect(page.getByTitle('查看动态与通知')).toContainText('1')
  await latest.click()
  await expect(chat(page).getByText('已完成本次验证')).toBeInViewport()
  await expect.poll(() => ack).toBe('m40')
  await expect(page.getByTitle('查看动态与通知')).not.toContainText('1')
})

test('approvals include the actual task reply and private channels reject non-member assignments', async ({ page }) => {
  await room(page, ['codex'])
  const title = '@codex 需审批的收藏一致性验证'
  const { task, message } = await sendToRoom(page, title, true)
  const source = chat(page).locator('[data-msg-id="' + message.id + '"]')
  await expect(source.getByRole('button', { name: /打开任务 .*待审核/ })).toBeVisible()
  const invalid = await page.request.post('/api/agents/tasks/' + task.id, {
    data: { action: 'assign', agent: 'hermes', noRun: true }
  })
  expect(invalid.status()).toBe(409)
  await page.getByRole('button', { name: '工作区菜单' }).click()
  await page.getByRole('menuitem', { name: '待审批' }).click()
  const review = page.locator('.aw-card').filter({ hasText: title })
  await expect(review.locator('.aw-result')).toContainText('【模拟 Codex CLI】')
  await review.getByRole('button', { name: '打开任务讨论' }).click()
  await expect(discussion(page).getByLabel('指派 Agent').locator('option[value="hermes"]')).toHaveCount(0)
  await expect(discussion(page).getByLabel('指派 Agent')).toHaveValue('user')
  await expect(discussion(page).getByLabel('指派 Agent')).toBeDisabled()
  await expect(discussion(page)).toContainText('等你确认')
  await expect(discussion(page)).toContainText('Codex CLI 提交了结果')
  await discussion(page).getByRole('button', { name: '通过', exact: true }).click()
  await expect(discussion(page).getByRole('combobox', { name: '任务状态', exact: true })).toHaveAttribute('data-state','done')
})

test('a task handoff records the receiving Agent and a reason without increasing the source thread count', async ({
  page
}, info) => {
  await page.setViewportSize({ width: 1800, height: 990 })
  await room(page, ['codex', 'hermes'])
  const { message } = await sendToRoom(page, '@hermes 交接 @codex 检查两次提交的边界条件', true)
  const source = chat(page).locator('[data-msg-id="' + message.id + '"]')
  await source.getByRole('button', { name: /打开任务 .*已完成/ }).click()
  await expect(discussion(page).getByLabel('指派 Agent')).toHaveValue('codex')
  const card = discussion(page).locator('.rc-transfer-card')
  await expect(card).toHaveAccessibleName(/Hermes.*指派给了 Codex/)
  await expect(card.locator('xpath=ancestor::article')).toContainText('Hermes')
  await expect(card).toContainText('Codex')
  await expect(card).toContainText('更适合由对方处理')
  await expect(source.getByRole('button', { name: '1 条回复' })).toBeVisible()
  await source.getByRole('button', { name: '1 条回复' }).click()
  await expect(thread(page)).not.toContainText('更适合由对方处理')
  await expect(thread(page)).toContainText('从这条消息创建了任务')
  await page.mouse.move(2, 1)
  await page.screenshot({ path: info.outputPath('compact-handoff.png') })
})
