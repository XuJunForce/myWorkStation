import { test, expect } from '@playwright/test'
import { fulfillAgentSync } from './fixtures/agent-sync'

const labels = ['暂缓', '待办', '进行中', '完成', '已关闭']

for (const appearance of ['light', 'dark'] as const) {
  test('task status is a five-choice keyboard menu in ' + appearance, async ({ page }) => {
    await page.addInitScript(appearance => {
      localStorage.setItem('mws-agent-focus', '1')
      localStorage.setItem('mws-preferences', JSON.stringify({ appearance, theme: 'feishu' }))
    }, appearance)
    const response = await page.request.post('/api/agents/tasks', { data: {
      channel: 'general', title: '界面检查 ' + appearance + ' ' + Date.now(), timeline: true,
      description: '核对状态菜单显示和变更历史。', assignee: 'user'
    } })
    expect(response.status()).toBe(201)
    const {task} = await response.json()
    await page.goto('/agents/channel/general?task=' + task.id)
    const panel = page.getByRole('complementary', {name:'任务讨论'})
    const trigger = panel.getByRole('combobox', {name:'任务状态'})
    const menu = panel.getByRole('listbox', {name:'任务状态'})
    await trigger.click()
    await expect(menu).toBeInViewport({ratio:1})
    await expect(menu.getByRole('option')).toHaveText(labels)
    await expect(menu.getByRole('option', {selected:true})).toHaveText('待办')
    await expect(menu.locator('svg')).toHaveCount(1)
    await expect(menu).toHaveCSS('background-color', appearance === 'light' ? 'rgb(255, 255, 255)' : 'rgb(42, 42, 39)')
    await expect(menu).toHaveCSS('border-radius', '10px')
    const rect = await menu.boundingBox()
    const anchor = await trigger.boundingBox()
    expect(rect!.width).toBe(120)
    expect(rect!.height).toBe(178)
    expect(rect!.x).toBeCloseTo(anchor!.x, 0)
    expect(rect!.y - anchor!.y - anchor!.height).toBeCloseTo(4, 0)
    await expect(menu.getByRole('option').first()).toHaveCSS('height', '34px')
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
    await expect(trigger).toBeFocused()
    await page.keyboard.press('Space')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(trigger).toHaveAttribute('data-state','in_progress')
    await expect(trigger).toBeFocused()
    await page.keyboard.press('End')
    await expect(menu.locator('[data-active]')).toHaveText('已关闭')
    await page.keyboard.press('Home')
    await expect(menu.locator('[data-active]')).toHaveText('暂缓')
    await page.keyboard.press('Escape')
    await page.keyboard.press('ArrowUp')
    await expect(menu.locator('[data-active]')).toHaveText('待办')
    await page.keyboard.press('Escape')
    await expect(trigger).toHaveText('进行中')
    for (const [label, state] of [['完成','done'],['暂缓','paused'],['待办','todo'],['已关闭','closed']]) {
      await trigger.click()
      await menu.getByRole('option',{ name:label, exact:true }).click()
      await expect(trigger).toHaveAttribute('data-state',state)
      await expect(menu).toHaveCount(0)
    }
    await page.reload()
    await expect(trigger).toHaveText('已关闭')
    await panel.getByRole('button',{name:/任务历史/}).click()
    const changes = panel.getByRole('list',{name:'任务变更记录'})
    await expect(changes.getByRole('listitem')).toHaveCount(6)
    await expect(changes.getByRole('listitem').first()).toContainText('状态：待办')
    await expect(changes.getByRole('listitem').last()).toContainText('待办 → 已关闭')
    await expect(changes.locator('.rc-transition')).toHaveCount(5)
    await page.setViewportSize({width:390,height:560})
    await trigger.click()
    await expect(menu).toBeInViewport({ratio:1})
    await panel.getByRole('button',{name:/查看任务信息/}).click()
    await expect(menu).toHaveCount(0)
    await expect(trigger).toHaveText('已关闭')
  })
}

test('the header uses one avatar per Agent and preserves per-job controls', async ({ page }) => {
  await page.setViewportSize({width:1999, height:1182})
  await page.addInitScript(()=>localStorage.setItem('mws-agent-focus','1'))
  const at = new Date().toISOString()
  const agents = ['小组联络员', 'River', 'Iris'].map((name, i) => ({
    id:'member' + i, handle:'m' + i, name, color:'#ffffff', runtime:'codex', enabled:true,
    status:'working', queue:0, memory:[], specialty:'校验任务进度'
  }))
  const room = {id:'general',name:'测试组',members:agents.map(a=>a.id),created:at}
  const dm = {id:'dm:member0', name:agents[0].name, dmAgent:'member0', isDm:true, members:['member0'], created:at}
  const jobs = [0,1,2,0].map((i,n) => ({
    id: 'r'+n, agent:agents[i].id, channel:n === 0 ? dm.id : room.id, thread:'t'+n, trigger:'t'+n,
    started:n<3, queuedAt:at, startedAt:n<3?at:undefined
  }))
  let count = jobs.length
  await page.route('**/api/agents/sync?**', route => fulfillAgentSync(route, {
    busy:count > 0, workspace:{
      agents:agents.map((a,i)=>({...a,status:i<count?'working':'idle'})), channels:[dm,room],
      tasks:[], messages:[], traces:[], pendingJobs:jobs.slice(0,count), inbox:[]
    }
  }))
  await page.goto('/agents/dm/member0')
  const badge = page.getByTitle('查看正在工作的 Agent')
  const status = page.locator('.raft-channel-title-group .raft-dm-tag')
  const label = page.locator('[data-conversation="dm:member0"] .rc-dm-runtime')
  await expect(badge).toHaveText('3')
  await expect(badge.locator('[data-slot=avatar]')).toHaveCount(3)
  await expect(status).toHaveText('Message received')
  await expect(label).toHaveText('Message received')
  await page.evaluate(() => document.fonts.ready)
  expect(await label.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
  await expect(page.locator('[data-conversation="dm:member1"] .rc-dm-runtime')).toHaveText('工作中…')
  await expect(page.locator('.rc-working, .raft-conversation-panel-footer .rc-running')).toHaveCount(0)
  await expect(page.getByText(/个 Agent 正在这里工作/)).toHaveCount(0)
  await badge.click()
  const popup = page.getByRole('dialog',{name:'工作中'})
  const people = popup.locator('.rc-working-person')
  await expect(people).toHaveCount(3)
  await expect(people.locator('strong')).toHaveText(['小组联络员', 'River', 'Iris'])
  await expect(people.locator('small')).toHaveText(['Message received', '工作中…', '工作中…'])
  await expect(popup.getByRole('button',{name:'停止本轮回复'})).toHaveCount(0)
  await expect(popup).toHaveCSS('width','300px')
  await expect(popup).toHaveCSS('height','224px')
  await expect(people.first()).toHaveCSS('height','56px')
  await expect(popup.locator('header')).toHaveText('工作中')
  for (const person of await people.all()) await person.click()
  await expect(popup.getByRole('button',{name:'查看消息'})).toHaveCount(4)
  await expect(popup.getByRole('button',{name:'停止本轮回复'})).toHaveCount(4)
  await expect(popup).toContainText('排队中')
  count = 2
  await expect(badge).toHaveText('2')
  await expect(people).toHaveCount(2)
  for (const person of await people.all()) await person.click()
  await expect(popup).toHaveCSS('height','168px')
  const rect = await popup.boundingBox()
  const button = await badge.boundingBox()
  expect([button!.x,button!.y,button!.width,button!.height].map(Math.round)).toEqual([1890,5,58,34])
  expect([rect!.x,rect!.y,rect!.width,rect!.height].map(Math.round)).toEqual([1648,43,300,168])
  await expect(badge).toHaveCSS('font-size','12px')
  expect(rect!.x + rect!.width).toBeCloseTo(button!.x + button!.width, 0)
  expect(rect!.y).toBeCloseTo(button!.y + button!.height + 4, 0)
  await people.first().click()
  count = 1
  await expect(badge).toHaveText('1')
  await expect(popup.getByRole('button',{name:'查看消息'})).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(badge).toBeFocused()
  await page.setViewportSize({width:320,height:650})
  await expect(status).toHaveText('Message received')
  expect(await status.locator('span').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
  await badge.click()
  await expect(popup).toBeInViewport({ratio:1})
  await expect(popup).toHaveCSS('height','112px')
  await people.first().click()
  await expect(popup.getByRole('button',{name:'查看消息'})).toBeInViewport({ratio:1})
  expect(await popup.evaluate(el=>el.scrollWidth-el.clientWidth)).toBe(0)
  count = 0
  await expect(badge).toHaveCount(0)
  await expect(popup).toHaveCount(0)
  await expect(status).toHaveText('在线')
  await expect(label).toHaveText('Codex CLI')
})

test('focused workspace remembers appearance and keeps the selected conversation open', async ({page}) => {
  await page.addInitScript(()=>localStorage.setItem('mws-agent-focus','1'))
  await page.emulateMedia({colorScheme:'dark'})
  await page.goto('/agents/channel/general')
  const rail = page.getByRole('navigation', { name: 'Raft 主模式栏' })
  const settings = rail.getByRole('button', { name: '外观设置' })
  const theme = page.getByRole('menu', { name: '外观设置' })
  const draft = page.getByRole('textbox', { name: '多 Agent 群聊输入框' })
  await draft.fill('外观切换不丢草稿')
  for (const [label, expected] of [['深色','dark'],['浅色','light'],['跟随系统','dark']]) {
    await settings.click()
    await theme.getByRole('menuitemradio', { name:label }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme',expected)
    await expect(draft).toHaveValue('外观切换不丢草稿')
    await expect(settings).toBeFocused()
    await settings.click()
    await expect(theme.getByRole('menuitemradio', { checked:true })).toHaveText(label)
    await page.keyboard.press('Escape')
    await expect(theme).toBeHidden()
  }
  await page.emulateMedia({colorScheme:'light'})
  await expect(page.locator('html')).toHaveAttribute('data-theme','light')
  await settings.click()
  await theme.getByRole('menuitemradio',{name:'深色'}).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark')
  await expect(draft).toHaveValue('外观切换不丢草稿')
  await rail.getByRole('button',{name:'帮助'}).click()
  const help = page.getByRole('dialog',{ name:'多 Agent 帮助' })
  await expect(help).toContainText('查看运行状态')
  await page.keyboard.press('Escape')
  await expect(help).toBeHidden()
  await rail.getByRole('button',{name:'应用'}).click()
  await page.getByRole('menu',{name:'应用'}).getByRole('menuitem',{name:'Codex CLI'}).click()
  const profile=page.getByRole('dialog',{name:'Codex CLI 档案'})
  await expect(profile.getByRole('tab',{name:'应用'})).toHaveAttribute('aria-selected','true')
  await expect(profile.getByRole('region',{name:'技能 Skills'})).toBeVisible()
  await profile.getByRole('button',{name:'关闭档案'}).click()
  await rail.getByRole('button',{name:'Artifacts'}).click()
  await expect(page.getByRole('region',{name:'会话面板'})).toContainText('交互式报告与版本化文件')
  await expect(draft).toHaveValue('外观切换不丢草稿')
})

test('narrow task toolbar keeps both views, search and create within the panel', async ({ page }) => {
  await page.setViewportSize({width:320,height:670})
  await page.goto('/agents/tasks')
  const panel = page.getByTestId('channel-task-panel')
  const create = panel.getByRole('button', {name:'新建任务'})
  const search = panel.getByRole('searchbox', {name:'搜索任务'})
  const toolbar = panel.locator('[data-slot="tasks-panel-toolbar"]')
  await expect(panel).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  for (const width of [300, 320, 360, 390]) {
    await page.setViewportSize({width,height:670})
    await expect(create).toBeInViewport({ratio:1})
    await expect(search).toBeInViewport({ratio:1})
    for (const mode of ['list','board']) {
      const toggle = panel.getByTestId('channel-task-view-' + mode)
      await expect(toggle).toBeInViewport({ratio:1})
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-pressed','true')
      expect(await toolbar.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    }
  }
})

test.describe('task status on touch devices', () => {
  test.use({hasTouch:true})
  test('a tap changes state and the menu can open above the field in landscape', async ({page}) => {
    const response = await page.request.post('/api/agents/tasks', { data: {
      channel:'general', title:'横屏触摸检查 ' + Date.now(), timeline:true, assignee:'user'
    } })
    expect(response.status()).toBe(201)
    const {task} = await response.json()
    await page.setViewportSize({width:320,height:640})
    await page.goto('/agents/channel/general?task=' + task.id)
    const panel = page.getByRole('complementary',{name:'任务讨论'})
    const control = panel.getByRole('combobox',{name:'任务状态'})
    const menu = panel.getByRole('listbox',{name:'任务状态'})
    await control.tap()
    await expect(menu).toBeInViewport({ratio:1})
    await menu.getByRole('option',{name:'进行中'}).tap()
    await expect(control).toHaveText('进行中')
    await expect(menu).toHaveCount(0)
    await page.setViewportSize({width:720,height:324})
    await control.tap()
    await expect(menu).toBeInViewport({ratio:1})
    const trigger = (await control.boundingBox())!
    const bounds = (await menu.boundingBox())!
    expect(bounds.y).toBeLessThan(trigger.y)
    await menu.getByRole('option',{name:'完成'}).tap()
    await expect(control).toHaveText('完成')
    await page.reload()
    await expect(control).toHaveText('完成')
  })
})


test('外部 Agent 断联、运行错误和配对设备离线的状态互不混用', async () => {
  const {agentPresence,displayPresence}=await import('../web/src/agentPresence')
  const now=Date.now()
  const agent={runtime:'external',status:'idle',enabled:true,queue:0,lastActive:new Date(now-310000).toISOString()} as import('../web/src/agentWorkspaceApi').Agent
  expect(agentPresence(agent).state).toBe('offline')
  expect(displayPresence({...agent,lastActive:new Date(now-298000).toISOString()},now).status).toBe('idle')
  expect(agentPresence({...agent,status:'stopped'}).text).toBe('已停止')
  expect(agentPresence({...agent,status:'error',lastError:'需要检查登录'}).text).toBe('需要检查登录')
  const paired={...agent,runtime:'codex',workerId:'remote',workerState:'offline',queue:1}
  expect(displayPresence(paired).status).toBe('disconnected')
  expect(agentPresence(paired).state).toBe('disconnected')
  expect(agentPresence(paired).text).toBe('配对设备离线 · 已排队')
  expect(agentPresence({...paired,workerState:'unavailable'}).text).toContain('设备缺少 Codex CLI')
  expect(agentPresence({...paired,workerState:'online'}).state).toBe('working')
})

for (const appearance of ['light', 'dark'] as const) {
  test('设备离线为灰色并保留队列，外部 Agent 超时独立显示青色 · ' + appearance, async ({page})=>{
    await page.addInitScript(appearance=>{
      localStorage.setItem('mws-agent-focus','1')
      localStorage.setItem('mws-preferences',JSON.stringify({appearance,theme:'feishu'}))
    },appearance)
    const at=new Date().toISOString()
    const agents=[
      {id:'remote', name:'配对成员', runtime:'codex',workerId:'mac',workerState:'offline',queue:1},
      {id:'stale', name:'外部成员', runtime:'external',lastActive:new Date(Date.now()-600000).toISOString(),queue:0}
    ].map(a=>({...a,handle:a.id,color:'#ffd440',enabled:true,status:'idle',memory:[],specialty:'状态测试'}))
    const channels=agents.map(a=>({id:'dm:'+a.id,dmAgent:a.id,isDm:true,name:a.name,members:[a.id],created:at}))
    const job={id:'waiting',agent:'remote',channel:'dm:remote',thread:'queued',trigger:'queued',started:false,queuedAt:at}
    await page.route('**/api/agents/sync?**',route=>fulfillAgentSync(route,{
      busy:true,workspace:{agents,channels,messages:[],pendingJobs:[job],tasks:[],traces:[],inbox:[]}
    }))
    await page.goto('/agents/dm/remote')
    await expect(page.locator('html')).toHaveAttribute('data-theme',appearance)
    const header=page.locator('.raft-dm-tag')
    const summary=page.getByTestId('working-now-summary')
    const grey='rgb(188, 183, 174)'
    const cyan='rgb(68, 200, 223)'
    await expect(summary).toHaveAccessibleName('1 个 Agent 等待设备')
    await summary.click()
    const menu=page.getByRole('dialog',{name:'等待设备'})
    await expect(menu.locator('.rc-working-person small')).toHaveText('配对设备离线 · 已排队')
    await menu.locator('.rc-working-person').click()
    await expect(menu.getByRole('status')).toHaveText('等待设备')
    await expect(menu.locator('.raft-run-spinner, .raft-run-elapsed')).toHaveCount(0)
    await page.keyboard.press('Escape')
    for (const [agent,color,message] of [[agents[0],grey,'配对设备离线'],[agents[1],cyan,'久未联系']] as const) {
      const side=page.locator('[data-conversation="dm:'+agent.id+'"]')
      await side.locator('.aw-member').click()
      await expect(header).toContainText(message)
      await expect(header.locator('.rc-presence-square')).toHaveCSS('background-color',color)
      await expect(side.locator('.raft-status-dot')).toHaveCSS('background-color',color)
      await side.getByRole('button',{name:'查看 '+agent.name+' 档案'}).click()
      const profile=page.getByRole('dialog',{name:agent.name+' 档案'})
      await expect(profile.locator('.rc-profile-presence .rc-task-state i')).toHaveCSS('background-color',color)
      await expect(profile.locator('.rc-presence-detail')).toContainText(message)
      await profile.getByRole('button',{name:'关闭档案'}).click()
    }
  })
}
