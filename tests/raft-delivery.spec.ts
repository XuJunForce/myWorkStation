import {expect, test, type Locator, type Page} from '@playwright/test'

const chat = (page:Page)=>page.getByRole('log',{name:'消息',exact:true})
const input = (page:Page)=>page.getByRole('textbox',{name:'多 Agent 群聊输入框'})
const invite = (page:Page)=>page.getByRole('dialog',{name:'邀请成员加入频道'})
const discussion = (page:Page)=>page.getByRole('complementary',{name:'任务讨论'})

async function start(page:Page,visibility:'private'|'public',members=['test-agent-0']){
  const response=await page.request.post('/api/agents/channels',{data:{
    name:'投递核验'+Date.now(),visibility,members
  }})
  expect(response.status()).toBe(201)
  const {channel}=await response.json()
  await page.goto('/agents/channel/'+channel.id)
  await expect(input(page)).toBeVisible()
  return channel.id as string
}

async function send(page:Page){
  const response=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/api/agents/messages'))
  await input(page).press('Enter')
  const result=await response
  expect(result.status()).toBe(201)
  const {message}=await result.json()
  return message
}

async function channelView(page:Page,channel:string){
  const sync=await page.request.get('/api/agents/sync?channel='+channel)
  expect(sync.ok()).toBeTruthy()
  const sections=await sync.json()
  return sections.workspace.data.channels.find((c:{id:string})=>c.id===channel)
}

test('公开频道单次通知随草稿保留，发送后不会加入或继续投递',async({page},info)=>{
  const id=await start(page,'public')
  const prompt='@测试成员乙 仅需就这一条给出意见'
  await input(page).fill(prompt)
  await input(page).press('Enter')
  await invite(page).getByRole('button',{name:'只通知这一次'}).click()
  await expect(input(page)).toHaveValue(prompt)
  await page.reload()
  await expect(input(page)).toHaveValue(prompt)
  await expect(page.locator('.rc-once-note')).toContainText('@测试成员乙')
  const first=await send(page)
  expect(first.notifyOnce).toEqual(['test-agent-1'])
  await expect(page.locator('.rc-once-note')).toHaveCount(0)
  const message=chat(page).locator('[data-msg-id="'+first.id+'"]')
  await message.hover()
  await message.getByRole('button',{name:'更多消息操作'}).click()
  await page.getByRole('menuitem',{name:'投递与回复'}).click()
  const receipt=page.getByRole('dialog',{name:'投递与回复'})
  await expect(receipt).toContainText('测试成员乙')
  await expect(receipt).toContainText('单次通知')
  await expect(receipt).toContainText('已回复')
  await page.screenshot({path:info.outputPath('单次通知.png')})
  await receipt.getByRole('button',{name:'关闭投递详情'}).click()
  expect((await channelView(page,id)).members).toEqual(['test-agent-0'])
  await input(page).fill('下一条只作记录')
  const next=await send(page)
  const states=await (await page.request.get('/api/agents/messages/'+next.id+'/delivery')).json()
  expect(states.map((row:{id:string})=>row.id)).not.toContain('test-agent-1')
  await input(page).fill(prompt)
  await input(page).press('Enter')
  await expect(invite(page)).toBeVisible()
})

test('私密频道不能单次邀请，响应方式切换后跨刷新保留',async({page})=>{
  const id=await start(page,'private')
  await input(page).fill('@测试成员乙')
  await page.getByRole('option').filter({hasText:'@测试成员乙'}).click()
  await expect(invite(page)).toBeVisible()
  await expect(invite(page).getByRole('button',{name:'只通知这一次'})).toHaveCount(0)
  await invite(page).getByRole('button',{name:'取消'}).click()
  await page.getByTestId('channel-overflow-trigger').click()
  const field=page.getByRole('combobox',{name:'Agent 响应'})
  await expect(field.getByRole('option')).toHaveText(['按提及和职责','仅点名','全员自主判断'])
  await field.selectOption('mentions')
  await expect.poll(async()=>(await channelView(page,id)).wakeMode).toBe('mentions')
  await page.reload()
  await page.getByTestId('channel-overflow-trigger').click()
  await expect(field).toHaveValue('mentions')
  await field.selectOption('all')
  await expect.poll(async()=>(await channelView(page,id)).wakeMode).toBe('all')
})

test('同一来源创建两个任务，任务卡、草稿和讨论相互独立',async({page},info)=>{
  await start(page,'private',[])
  await input(page).fill('新收藏列表开发')
  const m=await send(page)
  const source=chat(page).locator('[data-msg-id="'+m.id+'"]')
  const task=discussion(page)
  const box=task.getByRole('textbox',{name:'在任务里发消息'})
  const card=source.getByRole('button',{name:/打开任务 #/})
  await source.hover()
  await source.getByTitle('转为任务 (Convert to Task)').click()
  await expect(card).toHaveCount(1)
  await expect(task).toContainText('新收藏列表开发')
  const first=new URL(page.url()).searchParams.get('task')
  expect(first).toBeTruthy()
  await box.fill('仅开发任务的草稿')
  await source.hover()
  await source.getByTitle('从这条消息再创建任务').click()
  const create=page.getByRole('dialog',{name:'从同一条消息再创建任务'})
  await create.getByLabel('任务标题').fill('独立复核收藏列表')
  await create.getByRole('button',{name:'创建任务'}).click()
  await expect(card).toHaveCount(2)
  await expect(task).toContainText('独立复核收藏列表')
  await expect(box).toHaveValue('')
  await expect.poll(()=>new URL(page.url()).searchParams.get('task')).not.toBe(first)
  const second=new URL(page.url()).searchParams.get('task')
  await box.fill('复核任务独立记录')
  await box.press('Enter')
  await expect(task).toContainText('复核任务独立记录')
  await page.reload()
  await expect(task).toContainText('复核任务独立记录')
  await expect(card).toHaveCount(2)
  await page.screenshot({path:info.outputPath('同源多任务.png')})
  await card.filter({hasText:'新收藏列表开发'}).click()
  await expect(box).toHaveValue('仅开发任务的草稿')
  await expect(task).not.toContainText('复核任务独立记录')
  await card.filter({hasText:'独立复核收藏列表'}).click()
  await expect(task).toContainText('复核任务独立记录')
  await expect.poll(()=>new URL(page.url()).searchParams.get('task')).toBe(second)
})

test('发送回执迟到时保留新草稿，单次通知不会延续到下一条',async({page})=>{
  await start(page,'public')
  await input(page).fill('@测试成员乙 帮忙看看第一条')
  await input(page).press('Enter')
  await invite(page).getByRole('button',{name:'只通知这一次'}).click()
  let resume!:()=>void,received!:()=>void
  const pending=new Promise<void>(resolve=>{resume=resolve})
  const sent=new Promise<void>(resolve=>{received=resolve})
  await page.route('**/api/agents/messages',async route=>{
    const response=await route.fetch()
    received()
    await pending
    await route.fulfill({response})
  },{times:1})
  const next='@测试成员乙 下一条尚未确认'
  const posted=send(page)
  try{
    await sent
    await input(page).fill(next)
  }finally{resume()}
  const first=await posted
  expect(first.notifyOnce).toEqual(['test-agent-1'])
  await expect(input(page)).toHaveValue(next)
  await expect(page.locator('.rc-once-note')).toHaveCount(0)
  await input(page).press('Enter')
  await expect(invite(page)).toBeVisible()
})

async function modalContrast(dialog:Locator, selector:string){
  const results=await dialog.locator(selector).evaluateAll(nodes=>{
    const ctx=document.createElement('canvas').getContext('2d')!
    const luminance=()=>{
      const rgb=Array.from(ctx.getImageData(0,0,1,1).data.slice(0,3),c=>{
        const v=c/255
        return v<.04045?v/12.92:((v+.055)/1.055)**2.4
      })
      return .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2]+.05
    }
    return nodes.map(node=>{
      const layers=[]
      for(let el:Element|null=node;el;el=el.parentElement)layers.unshift(getComputedStyle(el).backgroundColor)
      ctx.clearRect(0,0,1,1)
      for(const layer of layers){ctx.fillStyle=layer;ctx.fillRect(0,0,1,1)}
      const bg=luminance()
      ctx.fillStyle=getComputedStyle(node).color
      ctx.fillRect(0,0,1,1)
      const fg=luminance()
      const style=getComputedStyle(node)
      const label=[document.documentElement.dataset.theme,node.tagName,node.className,style.color,style.backgroundColor,style.transition].join(' ')
      return {label,contrast:Math.max(bg/fg,fg/bg)}
    })
  })
  expect(results.length).toBeGreaterThan(2)
  for(const item of results)expect(item.contrast,item.label+' 文字和底色对比度').toBeGreaterThanOrEqual(4.5)
}

test('浅色与深色下任务运行记录和同源新任务表单清晰可读', async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('mws-preferences',JSON.stringify({appearance:'system',theme:'feishu'})))
  await start(page,'private')
  await input(page).fill('@测试成员甲 核对状态展示')
  await page.getByTestId('composer-as-task-toggle').check()
  const message=await send(page)
  const source=chat(page).locator('[data-msg-id="'+message.id+'"]')
  const entry=source.getByRole('button',{name:/打开任务/})
  await expect(entry).toContainText('完成')
  await entry.click()
  await discussion(page).getByRole('button',{name:'任务操作'}).click()
  await page.getByRole('menuitem',{name:'模型运行记录'}).click()
  const runs=page.getByRole('dialog',{name:/模型运行记录/})
  await expect(runs.locator('.rc-model-runs b').first()).toHaveText('测试成员甲')
  for(const colorScheme of ['light','dark'] as const){
    await page.emulateMedia({colorScheme})
    await expect(page.locator('html')).toHaveAttribute('data-theme',colorScheme)
    await modalContrast(runs, 'h2, .rc-model-runs :is(b,span,p,time)')
  }
  await page.keyboard.press('Escape')
  await source.hover()
  await source.getByTitle('从这条消息再创建任务').click()
  const create=page.getByRole('dialog',{name:'从同一条消息再创建任务'})
  await create.getByLabel('任务标题').fill('独立的第二项')
  for(const colorScheme of ['dark','light'] as const){
    await page.emulateMedia({colorScheme})
    await expect(page.locator('html')).toHaveAttribute('data-theme',colorScheme)
    // Interpolating two inverted palettes briefly turns both label and surface grey.
    const cancel=create.getByRole('button',{name:'取消',exact:true})
    expect(await cancel.evaluate(node=>getComputedStyle(node).transitionProperty)).not.toMatch(/(?:^|,\s*)(?:all|color|background(?:-color)?)(?:,|$)/)
    await modalContrast(create,'h2, label, blockquote, input, small, select, footer button')
  }
})
