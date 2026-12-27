import {expect,test,type APIRequestContext,type Page} from '@playwright/test'

const paragraph=(text:string)=>({type:'paragraph',content:[{type:'text',text}]})
const table=(text:string,columns=2)=>({type:'table',content:Array.from({length:2},(_,row)=>({type:'tableRow',content:Array.from({length:columns},(_,col)=>({type:row===0?'tableHeader':'tableCell',attrs:{colwidth:[100]},content:[paragraph(`${text} ${row+1}-${col+1}`)]}))}))})

async function openDocument(page:Page,request:APIRequestContext,title:string,blocks:unknown[],reading=false){
 const item=await(await request.post('/api/items',{data:{kind:'note',parent:'',title,text:title,reading,content:{type:'doc',content:blocks}}})).json()
 await page.goto('/writing')
 await page.getByRole('button',{name:title,exact:true}).first().click()
 const body=page.getByRole('textbox',{name:'文档正文',exact:true})
 await expect(body).toBeVisible()
 return {body,item}
}

test('gutter marquee highlights whole mixed blocks, copies them and deletes in one undo step',async({page,request,context},testInfo)=>{
 await context.grantPermissions(['clipboard-read','clipboard-write'])
 const {body,item}=await openDocument(page,request,'鼠标框选混合内容',[
  paragraph('框前保留'),paragraph('选中正文'),
  {type:'bulletList',content:[{type:'listItem',content:[paragraph('选中列表项')]}]},
  {type:'callout',content:[paragraph('高亮块的第一段'),paragraph('高亮块的第二段')]},
  table('选中表格'),paragraph('框后保留'),
 ])
 const first=await body.getByText('选中正文',{exact:true}).boundingBox(),grid=await body.locator('table').boundingBox()
 const pane=await page.locator('.document-scroll').boundingBox()
 await page.mouse.move(Math.min(first!.x+first!.width+20,pane!.x+pane!.width-8),first!.y+8)
 await page.mouse.down()
 await page.mouse.move(grid!.x+25,grid!.y+grid!.height-12,{steps:10})
 const marquee=page.locator('.source-block-marquee')
 const selected=body.locator('.source-block-selected')
 await expect(marquee).toBeVisible()
 await expect(selected).toHaveCount(4)
 await expect(body.locator('.source-block-selected.callout-block')).toContainText('高亮块的第二段')
 await expect(body.locator('.source-block-selected.tableWrapper')).toContainText('选中表格 2-2')
 await page.screenshot({path:testInfo.outputPath('block-marquee.png')})
 await page.mouse.up()
 await expect(marquee).toBeHidden()
 await expect(selected).toHaveCount(4)
 expect((await(await request.get('/api/items/'+item.id)).json()).revision).toBe(item.revision)
 await page.keyboard.press('ControlOrMeta+C')
 await expect.poll(()=>page.evaluate(()=>navigator.clipboard.readText())).toContain('选中表格 2-2')
 const clipboard=await page.evaluate(async()=>{const [item]=await navigator.clipboard.read();return (await item.getType('text/html')).text()})
 expect(clipboard).toContain('<table');expect(clipboard).toContain('data-type="callout"');expect(clipboard).not.toContain('框后保留')
 await page.keyboard.press('Backspace')
 await expect(body).toHaveText('框前保留框后保留')
 await page.keyboard.press('ControlOrMeta+Z')
 await expect(selected).toHaveCount(4)
 await expect(body.locator('table')).toBeVisible()
})

test('Alt marquee skips a narrow table outside the horizontal range and restores the exact selection on undo',async({page,request})=>{
 const {body}=await openDocument(page,request,'矩形框范围验证',[
  paragraph('First paragraph extends well beyond the narrow table to start the box on visible text.'),
  table('Keep this table',1),
  paragraph('Third paragraph extends as far as the first paragraph.'),paragraph('Keep this paragraph'),
 ])
 const first=await body.locator(':scope > p').first().boundingBox(),third=await body.locator(':scope > p').nth(1).boundingBox()
 await page.keyboard.down('Alt')
 await page.mouse.move(first!.x+160,first!.y+first!.height/2)
 await page.mouse.down()
 await page.mouse.move(third!.x+190,third!.y+third!.height/2,{steps:8})
 await page.mouse.up()
 await page.keyboard.up('Alt')
 const selection=body.locator('.source-block-selected')
 await expect(selection).toHaveCount(2)
 await expect(body.locator('.source-block-selected.tableWrapper')).toHaveCount(0)
 await page.keyboard.press('Delete')
 await expect(body.locator('table')).toContainText('Keep this table')
 await expect(body).not.toContainText('Third paragraph')
 await page.keyboard.press('ControlOrMeta+Z')
 await expect(selection).toHaveCount(2)
 await expect(body.locator('.source-block-selected.tableWrapper')).toHaveCount(0)
})

test('marquee scrolls at the viewport edge while held and Escape cancels the preview',async({page,request})=>{
 const {body,item}=await openDocument(page,request,'鼠标框选自动滚动',Array.from({length:90},(_,i)=>paragraph(`页面行 ${i}`)))
 const pane=page.locator('.document-scroll'),viewport=await pane.boundingBox(),first=await body.locator('p').first().boundingBox()
 await page.mouse.move(first!.x+first!.width+15,first!.y+8)
 await page.mouse.down()
 await page.mouse.move(first!.x+40,viewport!.y+viewport!.height-3,{steps:8})
 await expect.poll(()=>pane.evaluate(el=>el.scrollTop)).toBeGreaterThan(190)
 await expect(body.getByText('页面行 22',{exact:true})).toHaveClass(/source-block-selected/)
 await page.keyboard.press('Escape')
 const scrollTop=await pane.evaluate(el=>el.scrollTop)
 await page.mouse.up()
 await expect(page.locator('.source-block-marquee')).toBeHidden()
 await expect(body.locator('.source-block-selected')).toHaveCount(0)
 await pane.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
 expect(await pane.evaluate(el=>el.scrollTop)).toBe(scrollTop)
 expect((await(await request.get('/api/items/'+item.id)).json()).revision).toBe(item.revision)
})

test('scrolling the wheel during a dark-mode marquee keeps the original content anchor',async({page,request})=>{
 await page.emulateMedia({colorScheme:'dark'})
 const {body}=await openDocument(page,request,'框选滚轮锚点',Array.from({length:80},(_,i)=>paragraph(`滚轮范围 ${i}`)))
 const pane=page.locator('.document-scroll'),first=await body.locator('p').first().boundingBox(),tenth=await body.locator('p').nth(9).boundingBox()
 await page.mouse.move(first!.x+first!.width+15,first!.y+8)
 await page.mouse.down()
 await page.mouse.move(first!.x+40,tenth!.y+8,{steps:8})
 const marquee=page.locator('.source-block-marquee')
 await expect(marquee).toHaveCSS('background-color','rgba(60, 114, 233, 0.3)')
 await expect(marquee).toHaveCSS('border-radius','0px')
 await page.mouse.wheel(0,400)
 await expect.poll(()=>pane.evaluate(el=>el.scrollTop)).toBeGreaterThan(300)
 await expect(body.locator('p').nth(18)).toHaveClass(/source-block-selected/)
 await page.mouse.up()
 await expect(body.locator('p').first()).toHaveClass(/source-block-selected/)
 await expect(body.locator('p').nth(18)).toHaveClass(/source-block-selected/)
 await expect(body.locator('p').nth(40)).not.toHaveClass(/source-block-selected/)
})

test('reading mode supports marquee copy without enabling editing',async({page,request,context})=>{
 await context.grantPermissions(['clipboard-read','clipboard-write'])
 const {body,item}=await openDocument(page,request,'只读框选结构',[
  paragraph('只读第一段'),{type:'callout',content:[paragraph('只读高亮块')]},paragraph('不框选最后一段'),
 ],true)
 const first=await body.locator('p').first().boundingBox(),last=await body.locator('.callout-block').boundingBox()
 await page.mouse.move(first!.x+first!.width+15,first!.y+8);await page.mouse.down()
 await page.mouse.move(last!.x+30,last!.y+last!.height/2,{steps:8});await page.mouse.up()
 await expect(body.locator('.source-block-selected')).toHaveCount(2)
 await page.keyboard.press('ControlOrMeta+C')
 await expect.poll(()=>page.evaluate(()=>navigator.clipboard.readText())).toContain('只读高亮块')
 await page.keyboard.press('Delete');await expect(body).toContainText('只读高亮块')
 await page.keyboard.press('Escape');await expect(body.locator('.source-block-selected')).toHaveCount(0)
 expect((await(await request.get('/api/items/'+item.id)).json()).revision).toBe(item.revision)
})
