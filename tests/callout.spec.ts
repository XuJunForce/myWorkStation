import {test,expect} from '@playwright/test'

test('callout palette edits independent colours, preserves content and survives reload and undo',async({page,request})=>{
 const p=(text:string)=>({type:'paragraph',content:[{type:'text',text}]})
 const item=await(await request.post('/api/items',{data:{kind:'note',title:'Callout design regression',parent:'',content:{type:'doc',content:[{type:'callout',content:[p('First line'),p('Second line')]},p('Outside')]}}})).json()
 await page.goto('/writing');await page.locator(`[data-tree-id="${item.id}"] .tree-row`).click()
 const body=page.getByRole('textbox',{name:'文档正文',exact:true}),callout=body.locator('.callout-block')
 await expect(callout).toHaveAttribute('data-callout-fill','light-orange');await expect(callout).toHaveCSS('border-top-style','none')
 await callout.locator('p').first().hover();await page.getByRole('button',{name:'高亮块配色',exact:true}).hover()
 const panel=page.getByRole('dialog',{name:'高亮块配色',exact:true})
 await panel.getByRole('button',{name:'填充颜色 红色',exact:true}).click();await expect(callout).not.toHaveCSS('background-color','rgba(0, 0, 0, 0)')
 await panel.getByRole('button',{name:'填充颜色 浅蓝色',exact:true}).click()
 await panel.getByRole('button',{name:'字体颜色 紫色',exact:true}).click()
 await expect(callout).toHaveAttribute('data-callout-fill','light-blue');await expect(callout).toHaveAttribute('data-callout-text','purple');await expect(callout.locator('p')).toHaveCount(2)
 await page.keyboard.press('Escape');await expect(panel).toHaveCount(0)
 await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机');await page.reload();await page.locator(`[data-tree-id="${item.id}"] .tree-row`).click();await expect(callout).toHaveAttribute('data-callout-fill','light-blue');await expect(callout).toHaveAttribute('data-callout-text','purple')
 await callout.hover();await page.getByRole('button',{name:'高亮块配色',exact:true}).hover();await panel.getByRole('button',{name:'恢复默认',exact:true}).click();await expect(callout).toHaveAttribute('data-callout-fill','light-orange');await expect(callout).toHaveAttribute('data-callout-text','none');await page.keyboard.press('Escape');await format(page,'撤销');await expect(callout).toHaveAttribute('data-callout-fill','light-blue')
 await page.getByRole('button',{name:'文档库更多',exact:true}).click();const downloading=page.waitForEvent('download');await page.getByRole('button',{name:'下载为',exact:true}).hover();await page.getByRole('button',{name:'导出 Markdown',exact:true}).click();const file=await downloading,fs=await import('node:fs/promises'),markdown=await fs.readFile((await file.path())!,'utf8');expect(markdown).toContain('data-callout-fill="light-blue"');expect(markdown).toContain('data-callout-text="purple"')
 await page.locator('input[accept=".md,.markdown,.xml"]').setInputFiles({name:'配色往返.md',mimeType:'text/markdown',buffer:Buffer.from(markdown)});await expect(callout).toHaveAttribute('data-callout-fill','light-blue');await expect(callout).toHaveAttribute('data-callout-text','purple')
 await callout.hover();await page.getByRole('button',{name:'高亮块配色',exact:true}).hover();await page.screenshot({path:'work/callout-design.png'});await page.keyboard.press('Escape')
 await request.delete('/api/items/'+item.id)
})

test('Quiet.md XML callout imports emoji, colours and multiple child blocks',async({page})=>{
 await page.goto('/writing');await page.locator('input[accept=".md,.markdown,.xml"]').setInputFiles({name:'高亮块设计.xml',mimeType:'application/xml',buffer:Buffer.from('<title>XML callout regression</title><callout emoji="🎯" background-color="rgb(217,245,214)" border-color="#8ee085" text-color="#334477"><h2>标题</h2><p>内容</p></callout>')})
 const body=page.getByRole('textbox',{name:'文档正文',exact:true}),callout=body.locator('.callout-block')
 await expect(callout.locator('.callout-icon')).toHaveText('🎯');await expect(callout).toHaveAttribute('data-callout-fill','green');await expect(callout).toHaveAttribute('data-callout-border','green');await expect(callout).toHaveCSS('color','rgb(51, 68, 119)');await expect(callout.locator('h2')).toHaveText('标题');await expect(callout.locator('p')).toHaveText('内容')
})

test('a callout in a wide table can be recolored and copied with its formatting into another cell',async({page,request,context})=>{
 await context.grantPermissions(['clipboard-read','clipboard-write'])
 await page.emulateMedia({colorScheme:'dark'})
 const p=(text='')=>({type:'paragraph',...(text?{content:[{type:'text',text}]}:{})})
 const cell=(width:number,content:object[])=>({type:'tableCell',attrs:{colwidth:[width]},content})
 const row=(...content:object[])=>({type:'tableRow',content})
 const callout={type:'callout',attrs:{emoji:'🍀',calloutBg:'light-gray'},content:[p('表格内的高亮块'),p('保留第二段')]}
 const table={type:'table',content:[row(cell(200,[p('标签')]),cell(1280,[p('说明'),callout])),row(cell(200,[p()]),cell(1280,[p('下一行')]))]}
 const item=await(await request.post('/api/items',{data:{kind:'note',title:'表格高亮块配色',parent:'',content:{type:'doc',content:[table,p()]}}})).json()
 await page.goto('/writing')
 await page.locator(`[data-tree-id="${item.id}"] .tree-row`).click()
 const body=page.getByRole('textbox',{name:'文档正文',exact:true})
 const wrapper=body.locator('.tableWrapper')
 const original=wrapper.locator('tr').first().locator('aside')
 await wrapper.evaluate(el=>{el.scrollLeft=120})
 await original.locator('.callout-icon').hover()
 await page.getByRole('button',{name:'高亮块配色',exact:true}).hover()
 const panel=page.getByRole('dialog',{name:'高亮块配色',exact:true})
 await panel.getByRole('button',{name:'填充颜色 绿色',exact:true}).click()
 await panel.getByRole('button',{name:'边框颜色 绿色',exact:true}).click()
 await panel.getByRole('button',{name:'字体颜色 紫色',exact:true}).click()
 await expect(original).toHaveCSS('border-top-style','solid')
 await expect(original).toHaveCSS('background-color','rgb(30, 53, 29)')
 await page.keyboard.press('Escape')
 await original.locator('.callout-icon').hover()
 const copy=page.getByRole('button',{name:'复制高亮块',exact:true})
 await copy.click()
 await expect(copy.locator('.lucide-check')).toBeVisible()

 await wrapper.evaluate(el=>{el.scrollLeft=0})
 const destination=wrapper.locator('tr').nth(1).locator('td').first()
 await destination.locator('p').click()
 await page.keyboard.press('ControlOrMeta+V')
 const pasted=destination.locator('aside')
 await expect(pasted).toHaveAttribute('data-callout-fill','green')
 await expect(pasted).toHaveAttribute('data-callout-border','green')
 await expect(pasted).toHaveAttribute('data-callout-text','purple')
 await expect(pasted).toHaveAttribute('data-emoji','🍀')
 await expect(pasted.locator('.callout-body > p')).toHaveText(['表格内的高亮块','保留第二段'])
 await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机')
 await page.reload()
 await expect(pasted).toHaveAttribute('data-callout-border','green')
 await expect(original).toHaveAttribute('data-callout-text','purple')
})

test('callout hover bar and block handle persist when pointer moves into margins or gap and new callouts inherit last settings',async({page,request})=>{
 const p=(text:string)=>({type:'paragraph',content:[{type:'text',text}]})
 const item=await(await request.post('/api/items',{data:{kind:'note',title:'Callout focus & persistence parity',parent:'',content:{type:'doc',content:[{type:'callout',content:[p('Inside callout')]},p('Paragraph below')]}}})).json()
 await page.goto('/writing');await page.locator(`[data-tree-id="${item.id}"] .tree-row`).click()
 const body=page.getByRole('textbox',{name:'文档正文',exact:true}),callout=body.locator('.callout-block').first(),palette=page.getByRole('button',{name:'高亮块配色',exact:true}),handle=page.getByRole('button',{name:'块更多操作',exact:true})
 await callout.hover();await expect(palette).toBeVisible();await expect(handle).toBeVisible()
 const box=await callout.boundingBox();expect(box).not.toBeNull()
 // Move pointer into the gap above the callout or the right margin (outside the callout DOM):
 // Quiet.md keeps `self.hover` on the callout until another block is hovered.
 await page.mouse.move(box!.x+box!.width/2,box!.y-6)
 await page.waitForTimeout(260)
 await expect(palette).toBeVisible();await expect(handle).toBeVisible()
 await page.mouse.move(box!.x+box!.width+30,box!.y+12)
 await page.waitForTimeout(260)
 await expect(palette).toBeVisible();await expect(handle).toBeVisible()
 // Move into the left 60px gutter of the paragraph below to switch hover target
 const paraBox=await body.locator('p').last().boundingBox();expect(paraBox).not.toBeNull()
 await page.mouse.move(paraBox!.x-30,paraBox!.y+8)
 await expect(palette).toHaveCount(0);await expect(handle).toBeVisible()
 // Re-hover callout, open palette, pick a colour and emoji, and verify new callout inherits them
 await callout.hover();await palette.hover()
 const panel=page.getByRole('dialog',{name:'高亮块配色',exact:true});await expect(panel).toBeVisible()
 // Moving pointer outside while panel is open keeps both panel and palette visible
 await page.mouse.move(paraBox!.x+20,paraBox!.y+8)
 await expect(panel).toBeVisible();await expect(palette).toBeVisible()
 // Clicking palette button toggles the panel closed while keeping the hover bar
 await palette.click();await expect(panel).toHaveCount(0);await expect(palette).toBeVisible()
 await palette.click();await expect(panel).toBeVisible()
 await panel.getByRole('button',{name:'填充颜色 浅绿色',exact:true}).click()
 await expect(callout).toHaveAttribute('data-callout-fill','light-green')
 // Change callout icon via emoji picker
 await callout.locator('.callout-icon').click()
 const picker=page.locator('#emoji-picker');await expect(picker).toBeVisible()
 const pickedEmoji=await picker.locator('.qm-emoji-cell').first().textContent()
 await picker.locator('.qm-emoji-cell').first().click()
 await expect(callout.locator('.callout-icon')).toHaveText(pickedEmoji!)
 // Convert the paragraph below into a callout and verify it inherits light-green and pickedEmoji
 await body.locator('p').last().hover()
 await handle.click()
 await page.getByRole('menuitem',{name:'转换为高亮块',exact:true}).click()
 const secondCallout=body.locator('.callout-block').nth(1)
 await expect(secondCallout).toHaveAttribute('data-callout-fill','light-green')
 await expect(secondCallout.locator('.callout-icon')).toHaveText(pickedEmoji!)
 await request.delete('/api/items/'+item.id)
})

test('callout palette hides automatically when focus or hover moves to another block',async({page,request})=>{
 const p=(text:string)=>({type:'paragraph',content:[{type:'text',text}]})
 const h1=(text:string)=>({type:'heading',attrs:{level:1},content:[{type:'text',text}]})
 const item=await(await request.post('/api/items',{data:{kind:'note',title:'Callout palette dismissal on blur/hover',parent:'',content:{type:'doc',content:[h1('核心工作'),p('业务背景确认'),{type:'callout',content:[p('高亮块内容')]},p('下方正文')]}}})).json()
 await page.goto('/writing');await page.locator(`[data-tree-id="${item.id}"] .tree-row`).click()
 const body=page.getByRole('textbox',{name:'文档正文',exact:true}),callout=body.locator('.callout-block').first(),palette=page.getByRole('button',{name:'高亮块配色',exact:true})
 // Open callout color palette
 await callout.hover();await palette.hover()
 const panel=page.getByRole('dialog',{name:'高亮块配色',exact:true})
 await expect(panel).toBeVisible()
 // Moving pointer to another block (e.g. H1 核心工作) hides the palette and hover bar
 await body.locator('h1').first().hover()
 await expect(panel).toHaveCount(0)
 await expect(palette).toHaveCount(0)
 // Re-hover callout, open palette, then click another block (focus/cursor shifts)
 await callout.hover();await palette.hover()
 await expect(panel).toBeVisible()
 await body.locator('h1').first().click()
 await expect(panel).toHaveCount(0)
 await expect(palette).toHaveCount(0)
 await request.delete('/api/items/'+item.id)
})

// Alt+F10 is the keyboard entry to the contextual formatting toolbar.
async function format(page:import('@playwright/test').Page,label:string){
 const toolbar=page.getByRole('toolbar',{name:'格式工具栏',exact:true})
 if(!await toolbar.isVisible()){await page.getByRole('textbox',{name:'文档正文',exact:true}).focus();await page.keyboard.press('Alt+F10')}
 await toolbar.getByRole('button',{name:label,exact:true}).click()
}
