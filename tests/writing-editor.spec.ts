import {test,expect} from '@playwright/test'

const p=(text:string)=>({type:'paragraph',content:text?[{type:'text',text}]:undefined})

for(const [field,label] of [['title','文档标题'],['text','文档正文']] as const){
 test(`${label} supports keyboard undo and redo, and autosaves the undone value`,async({page,request})=>{
  const item=await(await request.post('/api/items',{data:{kind:'note',title:'原始标题',parent:'',text:'原始正文',content:{type:'doc',content:[p('原始正文')]}}})).json()
  await page.goto('/writing/articles/'+item.id)
  const target=page.getByRole('textbox',{name:label,exact:true})
  const original=field==='title'?item.title:item.text
  const edited='修改后的'+label
  const check=(value:string)=>field==='title'?expect(target).toHaveValue(value):expect(target).toHaveText(value)
  const saved=()=>expect.poll(async()=> (await(await request.get('/api/items/'+item.id)).json())[field])
  await check(original)
  await target.fill(edited)

  for(const modifier of ['Meta','Control']){
   await target.press(modifier+'+z')
   await check(original)
   await target.press(modifier+'+Shift+z')
   await check(edited)
  }

  await saved().toBe(edited)
  await target.press('Control+z')
  await saved().toBe(original)
  await page.reload()
  await check(original)
 })
}

test('title undo follows shortcut settings and stays within the open editable title',async({page,request})=>{
 const create=async(title:string)=>(await request.post('/api/items',{data:{kind:'note',title,parent:'',text:'正文',content:{type:'doc',content:[p('正文')]}}})).json()
 const first=await create('标题撤销甲'),second=await create('标题撤销乙')
 await page.addInitScript(()=>localStorage.setItem('mws-shortcuts',JSON.stringify({Undo:'ctrl+shift+u'})))
 await page.goto('/writing/articles/'+first.id)
 const title=page.getByRole('textbox',{name:'文档标题',exact:true})
 const body=page.getByRole('textbox',{name:'文档正文',exact:true})
 await expect(title).toHaveValue(first.title)
 await body.fill('修改后的正文')
 await title.selectText()
 await title.pressSequentially('edited')
 await title.press('Meta+z')
 await expect(title).toHaveValue('edited')
 await title.press('Control+Shift+u')
 await expect(title).toHaveValue(first.title)
 await expect(title).toBeFocused()
 await expect(title).toHaveJSProperty('selectionStart',0)
 await expect(title).toHaveJSProperty('selectionEnd',first.title.length)
 await expect(body).toHaveText('修改后的正文')

 await title.fill('阅读模式下的标题')
 await title.press('Control+Alt+v')
 await expect(title).toHaveAttribute('readonly','')
 await title.press('Control+Shift+u')
 await expect(title).toHaveValue('阅读模式下的标题')
 await title.press('Control+Alt+e')
 await expect(title).toBeEditable()

 await page.getByRole('button',{name:second.title,exact:true}).first().click()
 await expect(title).toHaveValue(second.title)
 await title.press('Control+Shift+u')
 await expect(title).toHaveValue(second.title)
})

test('source header menu, left submenus, keyboard and persistent width',async({page,request},testInfo)=>{
 const item=await(await request.post('/api/items',{data:{kind:'note',title:'',parent:'',text:'',content:{type:'doc',content:[p('')]}}})).json()
 await page.addInitScript(()=>localStorage.setItem('mws-preferences',JSON.stringify({appearance:'dark',theme:'feishu',motion:'low',uiSize:'standard'})))
 await page.setViewportSize({width:2089,height:1405});await page.goto('/writing/articles/'+item.id)
 await expect(page.getByLabel('文档标题',{exact:true})).toHaveAttribute('placeholder','请输入标题')
 await expect(page.getByRole('toolbar',{name:'格式工具栏'})).toBeHidden()
 await page.getByRole('button',{name:'切换侧栏',exact:true}).click();await expect(page.getByRole('button',{name:'返回工作台'})).toBeVisible();await expect.poll(()=>page.locator('.sidebar').evaluate(el=>Math.round(el.getBoundingClientRect().right))).toBe(0)
 await page.getByRole('button',{name:'文档更多',exact:true}).click()
 const menu=page.getByRole('dialog',{name:'更多操作',exact:true})
 await expect(menu.locator(':scope>button')).toHaveText(['页宽设置','查找和替换','移动到','添加到“置顶”','添加到收藏','创建副本','下载为','打印','文档信息','历史记录','更多','删除','快捷键'])
 await expect(menu).toHaveCSS('width','200px');await expect(menu.locator('.more-divider')).toHaveCount(7)
 await menu.getByRole('button',{name:'页宽设置',exact:true}).hover()
 const width=page.getByRole('dialog',{name:'页宽设置',exact:true})
 const mb=await menu.boundingBox(),wb=await width.boundingBox();expect(mb!.x-wb!.x-wb!.width).toBeCloseTo(4,0);expect(wb!.y).toBeCloseTo(mb!.y,0)
 await width.getByRole('radio',{name:'较宽',exact:true}).click();await expect(page.locator('.document-frame')).toHaveAttribute('data-page-width','wide');await expect(width).toBeVisible();await expect(width.getByRole('radio',{name:'较宽',exact:true})).toHaveAttribute('aria-checked','true')
 await width.getByRole('radio',{name:'默认',exact:true}).click()
 await page.screenshot({path:testInfo.outputPath('writing-editor-dark.png')})
 await width.getByRole('radio',{name:'默认',exact:true}).focus();await page.keyboard.press('ArrowRight');await expect(width.getByRole('radio',{name:'较宽',exact:true})).toBeFocused();await page.keyboard.press('Escape');await expect(width).toBeHidden();await expect(menu).toBeVisible()
 await page.keyboard.press('End');await expect(menu.getByRole('button',{name:'快捷键',exact:true})).toBeFocused();await page.keyboard.press('Escape');await expect(page.getByRole('button',{name:'文档更多',exact:true})).toBeFocused()
 await page.reload();await expect(page.locator('.document-frame')).toHaveAttribute('data-page-width','standard')
})

test('header actions flush drafts, star in place and create fresh source copies',async({page,request})=>{
 const folder=await(await request.post('/api/items',{data:{kind:'folder',title:'菜单目标',parent:'',text:''}})).json()
 const item=await(await request.post('/api/items',{data:{kind:'note',title:'原文',parent:folder.id,text:'原段落',content:{type:'doc',content:[p('原段落')]},width:'wide',topPinned:true}})).json()
 await page.goto('/writing/articles/'+item.id);await page.getByLabel('文档标题',{exact:true}).fill('副本前的最新标题');await page.getByRole('textbox',{name:'文档正文',exact:true}).fill('副本前的最新正文')
 await page.getByRole('button',{name:'文档更多',exact:true}).click();await page.getByRole('button',{name:'添加到收藏',exact:true}).click();await expect(page).toHaveURL(new RegExp(item.id+'$'))
 await page.getByRole('button',{name:'文档更多',exact:true}).click();await page.getByRole('button',{name:'创建副本',exact:true}).click();await expect(page.getByLabel('文档标题',{exact:true})).toHaveValue('副本前的最新标题 副本')
 const copy=await(await request.get('/api/items')).json().then((xs:any[])=>xs.find(x=>x.title==='副本前的最新标题 副本'))
 expect(copy.text).toBe('副本前的最新正文');expect(copy.parent).toBe(folder.id);expect(copy.width).toBe('wide');expect(copy.pinned).toBe(false);expect(copy.topPinned||false).toBe(false)
 await page.reload();await expect(page.getByRole('textbox',{name:'文档正文',exact:true})).toHaveText('副本前的最新正文')
})

test('selection toolbar formats and persists content without occupying the empty canvas',async({page,request})=>{
 const item=await(await request.post('/api/items',{data:{kind:'note',title:'选区工具栏',parent:'',text:'格式内容',content:{type:'doc',content:[p('格式内容')]}}})).json()
 await page.goto('/writing/articles/'+item.id)
 const body=page.getByRole('textbox',{name:'文档正文',exact:true}),toolbar=page.getByRole('toolbar',{name:'格式工具栏',exact:true})
 await expect(toolbar).toBeHidden();await body.click();await page.keyboard.press('Home');await page.keyboard.press('Shift+End');await expect(toolbar).toBeVisible();await toolbar.getByRole('button',{name:'加粗',exact:true}).click();await expect(body.locator('strong')).toHaveText('格式内容')
 await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机');await page.reload();await expect(body.locator('strong')).toHaveText('格式内容')
})

test('metadata saves preserve typing that arrives while the response is delayed',async({page,request})=>{
 const item=await(await request.post('/api/items',{data:{kind:'note',title:'并发元数据',parent:'',text:'原正文',content:{type:'doc',content:[p('原正文')]}}})).json()
 await page.goto('/writing/articles/'+item.id)
 let release!:()=>void;const gate=new Promise<void>(resolve=>release=resolve)
 await page.route('**/api/items/'+item.id,async route=>{if(route.request().method()==='PUT'&&route.request().postDataJSON().width==='wide'){const response=await route.fetch();await gate;await route.fulfill({response})}else await route.continue()})
 await page.getByRole('button',{name:'文档更多',exact:true}).click();await page.getByRole('button',{name:'页宽设置',exact:true}).hover()
 const sent=page.waitForRequest(r=>r.method()==='PUT'&&r.postDataJSON()?.width==='wide');await page.getByRole('radio',{name:'较宽',exact:true}).click();await sent
 await page.getByRole('textbox',{name:'文档正文',exact:true}).fill('元数据请求期间的新正文');release()
 await expect(page.locator('.document-frame')).toHaveAttribute('data-page-width','wide');await expect.poll(async()=> (await(await request.get('/api/items/'+item.id)).json()).text).toBe('元数据请求期间的新正文')
 await page.reload();await expect(page.getByRole('textbox',{name:'文档正文',exact:true})).toHaveText('元数据请求期间的新正文')
})

test('keyboard users can format empty blocks and navigate the floating toolbar',async({page,request})=>{
 const item=await(await request.post('/api/items',{data:{kind:'note',title:'空段落键盘入口',parent:'',text:'',content:{type:'doc',content:[p('')]}}})).json()
 await page.goto('/writing/articles/'+item.id)
 const body=page.getByRole('textbox',{name:'文档正文',exact:true}),toolbar=page.getByRole('toolbar',{name:'格式工具栏',exact:true})
 await body.focus();await page.keyboard.press('Alt+F10');await expect(toolbar).toBeVisible();await expect(toolbar.getByRole('button',{name:'一级标题',exact:true})).toBeFocused();await page.keyboard.press('ArrowRight');await expect(toolbar.getByRole('button',{name:'二级标题',exact:true})).toBeFocused();await page.keyboard.press('Enter');await page.keyboard.type('从空段落设置标题');await expect(body.locator('h2')).toHaveText('从空段落设置标题');await page.keyboard.press('Escape');await expect(toolbar).toBeHidden()
})

test('failed width saves leave a recoverable menu and never claim the new width',async({page,request})=>{
 const item=await(await request.post('/api/items',{data:{kind:'note',title:'页宽失败重试',parent:'',text:'',content:{type:'doc',content:[p('')]}}})).json()
 await page.goto('/writing/articles/'+item.id)
 await page.route('**/api/items/'+item.id,route=>route.request().method()==='PUT'?route.fulfill({status:500,json:{error:'模拟写入失败'}}):route.continue())
 await page.getByRole('button',{name:'文档更多',exact:true}).click();await page.getByRole('button',{name:'页宽设置',exact:true}).hover()
 const panel=page.getByRole('dialog',{name:'页宽设置',exact:true})
 await panel.getByRole('radio',{name:'较宽',exact:true}).click();await expect(panel.getByRole('alert')).toHaveText('模拟写入失败');await expect(page.locator('.document-frame')).toHaveAttribute('data-page-width','standard')
 await page.unroute('**/api/items/'+item.id);await panel.getByRole('radio',{name:'较宽',exact:true}).click();await expect(page.locator('.document-frame')).toHaveAttribute('data-page-width','wide');await expect(panel.getByRole('alert')).toHaveCount(0)
})

test('header info, find, download, shortcuts, move and trash operate on the open document',async({page,request})=>{
 const folder=await(await request.post('/api/items',{data:{kind:'folder',title:'顶栏移动目的地',parent:'',text:''}})).json()
 const item=await(await request.post('/api/items',{data:{kind:'note',title:'顶栏完整流程',parent:'',text:'可查找正文',content:{type:'doc',content:[p('可查找正文')]}}})).json()
 await page.goto('/writing/articles/'+item.id)
 const open=async()=>{await page.getByRole('button',{name:'文档更多',exact:true}).click();return page.getByRole('dialog',{name:'更多操作',exact:true})}
 await(await open()).getByRole('button',{name:'文档信息',exact:true}).click();await expect(page.getByRole('dialog',{name:'文档信息',exact:true})).toContainText('总字符数');await page.getByRole('button',{name:'关闭文档信息',exact:true}).click()
 await(await open()).getByRole('button',{name:'查找和替换',exact:true}).click();const find=page.getByRole('dialog',{name:'查找和替换',exact:true});await find.getByRole('textbox',{name:'文内查找',exact:true}).fill('可查找');await expect(find.getByRole('status')).toHaveText('1 / 1');await find.getByRole('button',{name:'关闭查找',exact:true}).click()
 await(await open()).getByRole('button',{name:'下载为',exact:true}).hover();const downloading=page.waitForEvent('download');await page.getByRole('button',{name:'导出 Markdown',exact:true}).click();expect((await downloading).suggestedFilename()).toBe('顶栏完整流程.md')
 await(await open()).getByRole('button',{name:'快捷键',exact:true}).click();await expect(page.locator('.shortcut-help')).toBeVisible()
 await(await open()).getByRole('button',{name:'移动到',exact:true}).click();const move=page.getByRole('dialog',{name:'移动到',exact:true});await move.getByRole('treeitem',{name:folder.title,exact:true}).click();await move.getByRole('button',{name:'确定',exact:true}).click();await expect.poll(async()=>(await(await request.get('/api/items/'+item.id)).json()).parent).toBe(folder.id)
 await(await open()).getByRole('button',{name:'删除',exact:true}).click();await expect.poll(async()=>(await(await request.get('/api/items/'+item.id)).json()).deleted).toBe(true);await expect(page).toHaveURL(/\/writing$/)
})
