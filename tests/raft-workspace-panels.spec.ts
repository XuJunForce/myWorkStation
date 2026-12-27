import { expect, test, type Page } from '@playwright/test'

const discussion = (page: Page) => page.getByRole('complementary', { name: '任务讨论' })
const profile = (page: Page) => page.getByRole('dialog', { name: 'Codex CLI 档案' })
const channel = (page: Page) => page.getByRole('log', { name: '消息', exact: true })

async function openManualTask(page: Page, lines = 100) {
  await page.setViewportSize({width:1999, height:1182})
  await page.addInitScript(()=>localStorage.setItem('mws-agent-focus','1'))
  const result = await page.request.post('/api/agents/tasks', { data: {
    title:'@codex 讨论栏分栏检查', description:'分栏内的长消息可以单独滚动。\n'.repeat(lines),
    channel:'general', assignee:'user', timeline:true
  }})
  expect(result.status()).toBe(201)
  const {task} = await result.json()
  await page.goto('/agents/channel/general?task='+task.id)
  await expect(discussion(page).locator('.rc-task-details')).toBeVisible()
  const mention=channel(page).locator('[data-msg-id="'+task.thread+'"] [data-mention=codex]').first()
  await expect(mention).toBeVisible()
  return {task, mention}
}

test('a mention opens the member and skills beside the selected task without changing its drafts', async ({page})=>{
  const {task, mention} = await openManualTask(page)
  const drawer = profile(page)
  const dock = page.getByRole('region',{name:'会话面板'})
  const taskDraft = discussion(page).getByRole('textbox',{ name:'在任务里发消息' })
  const mainDraft = page.getByRole('textbox',{ name:'多 Agent 群聊输入框' })
  await taskDraft.fill('未发送的讨论')
  await mainDraft.fill('未发送的频道消息')
  await expect(dock).toHaveCSS('width','435px')
  await mention.press('Enter')
  await expect(drawer).toBeVisible()
  await expect(drawer).toHaveAttribute('aria-modal','false')
  await expect(drawer).toHaveCSS('width','376px')
  await expect(dock).toHaveCSS('width','376px')
  const area = (await channel(page).boundingBox())!
  const middle = (await drawer.boundingBox())!
  expect(middle.x).toBe(area.x + area.width)
  expect((await dock.boundingBox())!.x).toBe(middle.x + middle.width)
  for (const row of [page.locator('.raft-topbar'),drawer.locator('.rc-profile-heading'),drawer.getByRole('tablist'),dock.locator('.rc-dock-head'),discussion(page).locator('.aw-thread-head')]) {
    await expect(row).toHaveCSS('height','44px')
  }
  await expect(drawer.getByRole('tab')).toHaveText(['资料','动态','用量','聊天','提醒','工作区','应用'])
  await expect(drawer.locator('.rc-agent-hero')).toContainText('@codex')
  await expect(drawer.getByRole('region',{name:'技能 Skills'})).toBeAttached()
  await drawer.getByRole('button',{name:'更多操作'}).click()
  await page.getByRole('menu',{name:'Agent 操作'}).press('Escape')
  await expect(drawer).toBeVisible()
  await drawer.getByRole('button',{name:'展开档案'}).click()
  await expect(drawer).toHaveCSS('width','1710px')
  await drawer.getByRole('button',{name:'还原档案'}).click()
  await drawer.getByRole('tab',{name:'聊天'}).click()
  await expect(drawer.getByRole('textbox',{name:'给 Codex CLI 发私信'})).toBeVisible()
  await expect(mainDraft).toHaveValue('未发送的频道消息')
  await expect(taskDraft).toHaveValue('未发送的讨论')
  expect(new URL(page.url()).searchParams.get('task')).toBe(task.id)
  expect(new URL(page.url()).searchParams.get('profile')).toBe('codex')
  await page.reload()
  await expect(drawer).toBeVisible()
  await expect(taskDraft).toHaveValue('未发送的讨论')
  await expect(mainDraft).toHaveValue('未发送的频道消息')
  await drawer.getByRole('button',{name:'关闭档案'}).click()
  await expect(drawer).toBeHidden()
  await expect(dock).toHaveCSS('width','435px')
  await expect(taskDraft).toHaveValue('未发送的讨论')
  await expect(mainDraft).toHaveValue('未发送的频道消息')
})

test('a task that fit keeps its heading after a resize until the reader chooses the latest reply', async ({page})=>{
  await openManualTask(page, 10)
  const pane = discussion(page)
  const log = pane.getByRole('log')
  const jump = pane.getByRole('button',{name:'回到底部'})
  const gap = () => log.evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop)
  await expect.poll(gap).toBe(0)
  await page.setViewportSize({width:1340, height:510})
  await expect(jump).toBeVisible()
  await expect(pane.locator('.rc-task-heading')).toBeInViewport({ratio:1})
  expect(await log.evaluate(el=>el.scrollTop)).toBe(0)
  await jump.click()
  await expect.poll(gap).toBeLessThan(2)
  await page.setViewportSize({width:1290, height:430})
  await expect.poll(gap).toBeLessThan(2)
  await expect(jump).toBeHidden()
  await pane.locator('.rc-task-nav').click()
  await expect.poll(()=>log.evaluate(el=>el.scrollTop)).toBe(0)
  await expect(jump).toBeVisible()
})

test('task scroll thumb only appears while scrolling and leaves no frame or gap', async ({page,browserName})=>{
  await openManualTask(page)
  const log = discussion(page).getByRole('log')
  await expect.poll(()=>log.evaluate(el=>el.scrollTop)).toBe(0)
  // Only Chromium exposes computed style for the scrollbar pseudo-element.
  const thumb = () => log.evaluate((el,engine)=>engine==='chromium'
    ? getComputedStyle(el,'::-webkit-scrollbar-thumb').backgroundColor
    : getComputedStyle(el).getPropertyValue('--rc-thumb').trim(),browserName)
  await expect.poll(thumb).toBe('rgba(0, 0, 0, 0)')
  const width = await log.evaluate(el=>el.clientWidth)
  const chatY = await channel(page).evaluate(el=>el.scrollTop)
  await log.hover()
  await page.mouse.wheel(0,204)
  await expect.poll(thumb).not.toBe('rgba(0, 0, 0, 0)')
  expect(await log.evaluate(el=>el.scrollTop)).toBeGreaterThan(0)
  expect(await log.evaluate(el=>el.clientWidth)).toBe(width)
  expect(await channel(page).evaluate(el=>el.scrollTop)).toBe(chatY)
  if (browserName==='chromium') {
    const edges = await log.evaluate(el=>['::-webkit-scrollbar','::-webkit-scrollbar-thumb','::-webkit-scrollbar-track'].map(part=>{
      const css=getComputedStyle(el,part)
      return [css.borderWidth,css.boxShadow]
    }))
    expect(edges).toEqual(Array(3).fill(['0px','none']))
  } else if (browserName==='firefox') {
    // Firefox headless hides native scrollbars, including a control requesting
    // "thin". Compare in the same environment and check thumb and track colors.
    const thin = await page.evaluate(()=>{
      const sample=document.createElement('div')
      sample.style.cssText='position:fixed;overflow:scroll;scrollbar-width:thin;visibility:hidden'
      document.body.append(sample)
      const width=getComputedStyle(sample).scrollbarWidth
      sample.remove()
      return width
    })
    await expect(log).toHaveCSS('scrollbar-width',thin)
    await expect(log).toHaveCSS('scrollbar-color', /rgba\(0, 0, 0, 0\)$/)
  } else {
    await expect(log).toHaveCSS('border-width','0px')
    await expect(log).toHaveCSS('box-shadow','none')
  }
  await expect.poll(thumb).toBe('rgba(0, 0, 0, 0)')
  await discussion(page).getByRole('button',{name:'回到底部'}).click()
  await expect.poll(()=>log.evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop)).toBeLessThan(2)
  await page.setViewportSize({width:780,height:820})
  await expect(discussion(page)).toBeInViewport({ratio:.95})
  await page.setViewportSize({width:390,height:820})
  await expect(discussion(page)).toBeInViewport({ratio:.95})
})

test('an offline workspace labels local run totals without inventing account percentages', async ({page})=>{
  const {mention} = await openManualTask(page, 2)
  await mention.click()
  const drawer = profile(page)
  await drawer.getByRole('tab', {name:'用量'}).click()
  await expect(drawer.getByRole('heading', {name:'本机运行统计'})).toBeVisible()
  await expect(drawer.getByText(/近 5 小时/)).toBeVisible()
  await expect(drawer.getByText(/近 7 天/)).toBeVisible()
  await expect(drawer.getByRole('meter')).toHaveCount(0)
  await expect(drawer.getByText('账号用量')).toHaveCount(0)
})

test('a cold Agent link can switch to writing, save, and come back without a detached editor', async ({page})=>{
  const errors:string[]=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',message=>{
    if (message.type()==='error' && /RootErrorBoundary|tiptap error|data:font/i.test(message.text())) errors.push(message.text().slice(0,120))
  })
  const agentInput=page.getByRole('textbox',{name:'多 Agent 群聊输入框',exact:true})
  await page.goto('/agents/channel/general')
  await expect(agentInput).toBeVisible()
  await page.reload()
  await expect(agentInput).toBeVisible()
  await page.getByRole('button', { name: '返回工作台', exact: true }).click()
  await page.getByRole('link', { name: '写作空间', exact: true }).click()
  await page.getByRole('button',{name:'新建文档',exact:true}).last().click()
  const body=page.getByRole('textbox',{name:'文档正文'})
  await body.fill('从工作区直达后编辑正文')
  await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机')
  await page.getByRole('button', { name: '返回工作台', exact: true }).click()
  await page.getByRole('link', { name: '多 Agent', exact: true }).click()
  await expect(agentInput).toBeVisible()
  expect(errors).toEqual([])
})

test('an Agent tab can hand off the live document stream and recover a cancelled navigation', async ({page,context,request})=>{
  const errors:string[]=[]
  const waitForStream = (target:Page)=>target.waitForResponse(res=>
    new URL(res.url()).pathname==='/api/items/events' && res.ok() && res.headers()['content-type']?.includes('text/event-stream'))
  const dispatch = (target:Page, name:string)=>target.evaluate(type=>window.dispatchEvent(new Event(type)),name)
  page.on('pageerror',e=>errors.push(e.message))
  const subscription=waitForStream(page)
  await page.goto('/agents/channel/general')
  await subscription
  await expect(page.getByRole('log',{name:'消息',exact:true})).toBeVisible()
  const recover=waitForStream(page)
  await dispatch(page,'beforeunload')
  // No pagehide follows if a navigation is cancelled.
  await recover
  const other=await context.newPage()
  other.on('pageerror',e=>errors.push(e.message))
  const takeOver=waitForStream(other)
  await other.goto('/agents/tasks')
  await dispatch(page,'beforeunload')
  await dispatch(page,'pagehide')
  await takeOver
  const title='会话恢复同步 '+Date.now()
  const created=await request.post('/api/items',{data:{kind:'note',parent:'',title}})
  expect(created.ok()).toBeTruthy()
  const {id}=await created.json()
  const catchUp=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/items/'+id && r.ok())
  await dispatch(page,'pageshow')
  await catchUp
  const again=waitForStream(page)
  await other.close()
  await again
  await page.getByRole('button', { name: '返回工作台', exact: true }).click()
  await page.getByRole('link', { name: '写作空间', exact: true }).click()
  await expect(page.getByText(title,{exact:true}).first()).toBeVisible()
  expect(errors).toEqual([])
})

test('成员目录、资料编辑和计算机共用工作区外观，来回切换保留未提交的值',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('mws-preferences',JSON.stringify({appearance:'system',theme:'feishu'})))
  await page.emulateMedia({colorScheme:'light'})
  await page.goto('/agents/members')
  const rail=page.locator('.raft-icon-rail')
  const bar=page.locator('.raft-topbar')
  const members=page.getByTestId('members-view')
  await members.getByRole('button',{name:'打开 Codex CLI 的资料',exact:true}).click()
  await page.locator('.members-profile').getByRole('button',{name:'编辑显示名称'}).click()
  const edit=page.getByRole('dialog',{name:'编辑显示名称'})
  const draft=edit.getByRole('textbox',{name:'显示名称'})
  await draft.fill('保留未提交的名字')
  const palettes={light:['rgb(255, 212, 64)','rgb(255, 255, 255)'],dark:['rgb(13, 13, 11)','rgb(26, 26, 25)']}
  for(const colorScheme of ['light','dark','light'] as const){
    await page.emulateMedia({colorScheme})
    await expect(page.locator('html')).toHaveAttribute('data-theme',colorScheme)
    const [nav,paper]=palettes[colorScheme]
    await expect(bar).toHaveCSS('background-color',nav)
    await expect(rail).toHaveCSS('background-color',nav)
    await expect(members).toHaveCSS('background-color',paper)
    await expect(edit).toHaveCSS('background-color',paper)
    await expect(draft).toHaveValue('保留未提交的名字')
  }
  await edit.getByRole('button',{name:'取消'}).click()
  await expect(members).not.toContainText('保留未提交的名字')
  await page.getByTestId('left-rail-tab-computers').click()
  await expect(page).toHaveURL(/\/agents\/computers$/)
  for(const colorScheme of ['light','dark'] as const){
    await page.emulateMedia({colorScheme})
    await expect(bar).toHaveCSS('background-color',palettes[colorScheme][0])
    await expect(rail).toHaveCSS('background-color',palettes[colorScheme][0])
  }
})
