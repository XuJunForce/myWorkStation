import {test,expect} from '@playwright/test'

test('callout palette edits independent colours, preserves content and survives reload and undo',async({page,request})=>{
 const p=(text:string)=>({type:'paragraph',content:[{type:'text',text}]})
 const item=await(await request.post('/api/items',{data:{kind:'note',title:'Callout design regression',parent:'',content:{type:'doc',content:[{type:'callout',content:[p('First line'),p('Second line')]},p('Outside')]}}})).json()
 await page.goto('/');await page.locator(`[data-tree-id="${item.id}"] .tree-row`).click()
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
 await page.goto('/');await page.locator('input[accept=".md,.markdown,.xml"]').setInputFiles({name:'高亮块设计.xml',mimeType:'application/xml',buffer:Buffer.from('<title>XML callout regression</title><callout emoji="🎯" background-color="light-green" border-color="green" text-color="purple"><h2>标题</h2><p>内容</p></callout>')})
 const body=page.getByRole('textbox',{name:'文档正文',exact:true}),callout=body.locator('.callout-block')
 await expect(callout.locator('.callout-icon')).toHaveText('🎯');await expect(callout).toHaveAttribute('data-callout-fill','light-green');await expect(callout.locator('h2')).toHaveText('标题');await expect(callout.locator('p')).toHaveText('内容')
})

test('callout hover bar and block handle persist when pointer moves into margins or gap and new callouts inherit last settings',async({page,request})=>{
 const p=(text:string)=>({type:'paragraph',content:[{type:'text',text}]})
 const item=await(await request.post('/api/items',{data:{kind:'note',title:'Callout focus & persistence parity',parent:'',content:{type:'doc',content:[{type:'callout',content:[p('Inside callout')]},p('Paragraph below')]}}})).json()
 await page.goto('/');await page.locator(`[data-tree-id="${item.id}"] .tree-row`).click()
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

// Alt+F10 is the keyboard entry to the contextual formatting toolbar.
async function format(page:import('@playwright/test').Page,label:string){
 const toolbar=page.getByRole('toolbar',{name:'格式工具栏',exact:true})
 if(!await toolbar.isVisible()){await page.getByRole('textbox',{name:'文档正文',exact:true}).focus();await page.keyboard.press('Alt+F10')}
 await toolbar.getByRole('button',{name:label,exact:true}).click()
}
