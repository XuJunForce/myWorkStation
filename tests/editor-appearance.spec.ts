import {test,expect} from '@playwright/test'
import type {JSONContent} from '@tiptap/core'
const long='Java中9种常见的CMS GC问题分析与解决方案，结合实际案例深入理解垃圾回收机制与性能诊断。'.repeat(3)
for(const appearance of ['light','dark'])test(`page title wraps and stays borderless when focused in ${appearance}`,async({page,request},testInfo)=>{
 await page.addInitScript(appearance=>localStorage.setItem('mws-preferences',JSON.stringify({appearance,theme:'feishu',motion:'low',uiSize:'standard'})),appearance)
 const item=await(await request.post('/api/items',{data:{kind:'note',title:long,parent:'',icon:'👨',content:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'正文不会与长标题重叠。'}]}]}}})).json()
 await page.goto('/writing/articles/'+item.id)
 const title=page.getByRole('textbox',{name:'文档标题',exact:true})
 for(const theme of ['feishu','craft','notion','obsidian']){
  await page.evaluate(theme=>document.documentElement.dataset.documentTheme=theme,theme)
  await title.focus();await title.selectText()
  await expect(title).toHaveCSS('outline-style','none');await expect(title).toHaveCSS('border-top-width','0px');await expect(title).toHaveCSS('box-shadow','none');await expect(title).toHaveCSS('background-color','rgba(0, 0, 0, 0)')
  await expect.poll(()=>title.evaluate(el=>el.scrollHeight-el.clientHeight)).toBeLessThanOrEqual(1)
  const size=await title.evaluate(el=>({height:el.clientHeight,scrollHeight:el.scrollHeight,width:el.clientWidth,scrollWidth:el.scrollWidth,line:parseFloat(getComputedStyle(el).lineHeight)}))
  expect(size.height).toBeGreaterThan(size.line*2);expect(size.scrollHeight).toBeLessThanOrEqual(size.height+1);expect(size.scrollWidth).toBeLessThanOrEqual(size.width+1)
 }
 await page.evaluate(()=>document.documentElement.dataset.documentTheme='feishu')
 await page.screenshot({path:testInfo.outputPath(`title-${appearance}.png`)})
 await page.setViewportSize({width:800,height:1000});await expect.poll(async()=>{const a=await title.boundingBox(),b=await page.locator('.writing-area').boundingBox();return b!.y-(a!.y+a!.height)}).toBeGreaterThanOrEqual(0)
 await title.fill('短标题');await expect.poll(()=>title.evaluate(el=>el.clientHeight<parseFloat(getComputedStyle(el).lineHeight)*2)).toBe(true)
 await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机');await page.reload();await expect(title).toHaveValue('短标题');await title.focus();await expect(title).toHaveCSS('outline-style','none')
})

test('embedded fields avoid double focus rings and keyboard controls retain focus feedback',async({page,request})=>{
 const item=await(await request.post('/api/items',{data:{kind:'note',title:'嵌入字段',parent:'',content:{type:'doc',content:[{type:'codeBlock',attrs:{caption:'代码名称'},content:[{type:'text',text:'const answer = 42'}]},{type:'paragraph',content:[{type:'text',text:'查找目标'}]}]}}})).json()
 await page.goto('/writing/articles/'+item.id)
 const caption=page.locator('.code-caption');await caption.focus();await expect(caption).toHaveCSS('outline-style','none');await expect(caption).toHaveCSS('box-shadow','none')
 await page.keyboard.press('ControlOrMeta+f');const find=page.getByRole('textbox',{name:'文内查找',exact:true});await find.focus();await expect(find).toHaveCSS('outline-style','none');await expect(page.locator('.find-input').first()).not.toHaveCSS('box-shadow','none');await page.keyboard.press('Escape')
  await page.evaluate(()=>document.documentElement.dataset.theme='dark')
  await page.keyboard.press('ControlOrMeta+f')
  const darkPanel=page.locator('.find-panel')
  const darkInput=page.locator('.find-input').first()
  await expect(darkPanel).toHaveCSS('background-color','rgb(36, 36, 34)')
  await expect(darkInput).toHaveCSS('background-color','rgb(44, 44, 42)')
  await expect(find).toHaveCSS('border-radius','0px')
  await expect(darkInput).toHaveCSS('border-radius','10px')
  await expect(darkInput).toHaveCSS('box-shadow',/1px inset$/)
  await find.blur()
  await expect(darkInput).toHaveCSS('box-shadow','none')
  await page.keyboard.press('Escape')
  await page.evaluate(()=>delete document.documentElement.dataset.theme)
 const more=page.getByRole('button',{name:'文档更多',exact:true});await more.focus();await expect(more).toHaveCSS('outline-style','solid')
 await page.keyboard.press('Enter');await expect(page.getByRole('dialog',{name:'更多操作',exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'页宽设置',exact:true})).toBeFocused()
})

test('quoted paragraph handle keeps its target across the gutter and accepts a slightly moving click',async({page,request})=>{
 const p=(text:string):JSONContent=>({type:'paragraph',content:[{type:'text',text}]})
 const item=await(await request.post('/api/items',{data:{kind:'note',title:'引用手柄回归',parent:'',content:{type:'doc',content:[
  {type:'blockquote',content:[p('第一段引用'),p('第二段引用')]},p('引用外正文'),
 ]}}})).json()
 await page.goto('/writing/articles/'+item.id)
 const body=page.getByRole('textbox',{name:'文档正文',exact:true})
 const quote=body.locator('blockquote'),first=quote.locator('p').first()
 const handle=page.getByRole('button',{name:'块更多操作',exact:true})
 const menu=page.getByRole('menu',{name:'块更多操作',exact:true})
 await first.hover()
 const button=(await handle.boundingBox())!,container=(await quote.boundingBox())!
 const y=button.y+button.height/2
 await page.mouse.move(container.x+5,y,{steps:12})
 expect(await handle.boundingBox()).toEqual(button)
 await page.mouse.move(button.x+button.width/2,y,{steps:12})
 await page.mouse.down()
 await page.mouse.move(button.x+button.width/2+3,y+2)
 await page.mouse.up()
 await expect(menu).toBeVisible()
 await expect(first).toHaveClass(/source-block-selected/)
 await expect(quote.locator('.source-block-selected')).toHaveCount(1)
 expect(button.x+button.width).toBeLessThan(container.x)
 await page.keyboard.press('Escape')
 await first.hover()
 await handle.press('Enter')
 await expect(menu).toBeVisible()
 await expect(first).toHaveClass(/source-block-selected/)
})

for(const appearance of ['light','dark'])test(`list handles stay beside numbering and fold controls in ${appearance}`,async({page,request},testInfo)=>{
 const p=(text:string):JSONContent=>({type:'paragraph',content:[{type:'text',text}]})
 const row=(text:string,children:JSONContent[]=[]):JSONContent=>({type:'listItem',content:[p(text),...children]})
 const item=await(await request.post('/api/items',{data:{kind:'note',title:'列表块手柄',parent:'',content:{type:'doc',content:[
  p('正文基准'),
  {type:'orderedList',attrs:{start:9},content:[row('第一项'),row('两位数编号'),row('可折叠父项',[{type:'bulletList',content:[row('嵌套列表项')]}])]},
  {type:'taskList',content:[{type:'taskItem',attrs:{checked:false},content:[p('任务项')]}]},
  {type:'orderedList',attrs:{start:100},content:[row('三位数编号')]},
 ]}}})).json()
 await page.addInitScript(appearance=>localStorage.setItem('mws-preferences',JSON.stringify({appearance,theme:'feishu',motion:'low',uiSize:'standard'})),appearance)
 await page.goto('/writing/articles/'+item.id)
 const body=page.getByRole('textbox',{name:'文档正文',exact:true})
 const handle=page.getByRole('button',{name:'块更多操作',exact:true})
 const list=body.locator(':scope > ol').first()
 await body.getByText('正文基准',{exact:true}).hover()
 const paragraphX=(await handle.boundingBox())!.x
 for(const text of ['两位数编号','嵌套列表项','任务项']){
  await body.getByText(text,{exact:true}).hover();await expect(handle).toBeVisible()
  const rowBox=(await handle.boundingBox())!
  expect(rowBox.x).toBeCloseTo(paragraphX)
  expect(rowBox.x+rowBox.width).toBeLessThan((await list.boundingBox())!.x)
 }
 await body.getByText('三位数编号',{exact:true}).hover()
 await expect(handle).toBeVisible()
 expect((await handle.boundingBox())!.x).toBeLessThan(paragraphX)
 await body.getByText('可折叠父项',{exact:true}).hover()
 const fold=page.getByRole('button',{name:/^收起 可折叠父项/})
 await expect(fold).toBeVisible()
 const firstLine=(await handle.boundingBox())!, arrow=(await fold.boundingBox())!
 expect(firstLine.x+firstLine.width).toBeLessThan(arrow.x)
 expect(arrow.x+arrow.width).toBeLessThan((await list.boundingBox())!.x)
 await page.screenshot({path:testInfo.outputPath(`list-gutter-${appearance}.png`)})
 await handle.click();await expect(page.getByRole('menu',{name:'块更多操作',exact:true})).toBeVisible();await page.keyboard.press('Escape')
 await page.setViewportSize({width:500,height:900})
 const sidebarButton=page.getByRole('button',{name:'切换侧栏',exact:true})
 await expect(sidebarButton).toHaveAttribute('aria-expanded','false')
 await body.getByText('可折叠父项',{exact:true}).hover();await expect(handle).toBeVisible();await expect(fold).toBeVisible()
 const compact=(await handle.boundingBox())!,compactFold=(await fold.boundingBox())!,pane=(await page.locator('.document-scroll').boundingBox())!
 expect(compact.x).toBeGreaterThanOrEqual(pane.x)
 expect(compact.x+compact.width).toBeLessThan(compactFold.x)
 await fold.click();await expect(body.getByText('嵌套列表项',{exact:true})).toBeHidden()
})

for(const appearance of ['light','dark'])test(`document blocks keep readable default text in ${appearance}`,async({page,request},testInfo)=>{
 const paragraph=(text:string,marks?:JSONContent['marks']):JSONContent=>({type:'paragraph',content:[{type:'text',text,marks}]})
 const item=await(await request.post('/api/items',{data:{kind:'note',title:'文档块配色',parent:'',content:{type:'doc',content:[
  paragraph('正文文字'),
  {type:'blockquote',content:[paragraph('默认引用')]},
  {type:'callout',content:[paragraph('默认高亮')]},
  {type:'table',content:[
   {type:'tableRow',content:[{type:'tableHeader',content:[paragraph('默认表头')]}]},
   {type:'tableRow',content:[{type:'tableCell',content:[
    paragraph('默认单元格'),
    {type:'blockquote',content:[paragraph('量表、报告和阶段性同步安排')]},
    {type:'blockquote',attrs:{blockBg:'blue'},content:[paragraph('自定义引用底色')]},
   ]}]},
  ]},
  {type:'codeBlock',attrs:{language:'Python'},content:[{type:'text',text:'# Sample\ndef limit():\n    return 42 if True else "ready"'}]},
  {type:'blockquote',attrs:{blockColor:'blue'},content:[paragraph('自定义引用')]},
  {type:'callout',attrs:{calloutColor:'purple'},content:[paragraph('自定义高亮')]},
  paragraph('行内代码',[{type:'code'}]),
 ]}}})).json()
 await page.addInitScript(appearance=>localStorage.setItem('mws-preferences',JSON.stringify({appearance,theme:'feishu',motion:'low',uiSize:'standard'})),appearance)
 await page.goto('/writing/articles/'+item.id)
 const body=page.getByRole('textbox',{name:'文档正文',exact:true})
 await expect(body.locator('pre .token.function')).toHaveText('limit')
 const cellQuote=body.locator('td blockquote').first()
 const tintedQuote=body.locator('td blockquote[data-block-bg]')
 for(const theme of ['feishu','craft','notion','obsidian']){
  await page.evaluate(theme=>document.documentElement.dataset.documentTheme=theme,theme)
  await expect(cellQuote).toHaveCSS('background-color','rgba(0, 0, 0, 0)')
  await expect(cellQuote).toHaveCSS('padding-top','0px')
  await expect(cellQuote.locator('p')).toHaveCSS('margin-bottom','0px')
  await expect(tintedQuote).not.toHaveCSS('background-color','rgba(0, 0, 0, 0)')
  const palette=await body.evaluate(root=>{
   const canvas=document.createElement('canvas');canvas.width=canvas.height=1
   const ctx=canvas.getContext('2d',{willReadFrequently:true})!
   const paint=(css:string)=>{ctx.fillStyle=css;ctx.fillRect(0,0,1,1)}
   const rgb=()=>Array.from(ctx.getImageData(0,0,1,1).data).slice(0,3)
   const luminance=()=>rgb().map(channel=>channel/255).map(channel=>channel<=.04045?channel/12.92:((channel+.055)/1.055)**2.4).reduce((sum,channel,index)=>sum+channel*[.2126,.7152,.0722][index],0)
   const selectors=['blockquote p','.callout-body p','th p','td p','td blockquote p','.code-editable','pre .token.comment','pre .token.keyword','pre .token.function','pre .token.number','pre .token.string','p > code','.code-caption']
   if(getComputedStyle(root.querySelector('.code-line-numbers')!).display!=='none')selectors.push('.code-line-numbers')
   const samples=selectors.map(selector=>{
    const sample=root.querySelector(selector)!,foreground=getComputedStyle(sample).color,layers=[]
    for(let surface:Element|null=sample;surface;surface=surface.parentElement)layers.push(getComputedStyle(surface).backgroundColor)
    paint('#fff');layers.reverse().forEach(paint)
    const background=luminance()
    paint(foreground)
    const values=[luminance(),background].sort((a,b)=>b-a)
    return {selector,foreground,ratio:(values[0]+.05)/(values[1]+.05)}
   })
   const color=(selector:string)=>getComputedStyle(root.querySelector(selector)!).color
   paint(color('blockquote p'))
   return {samples,body:color(':scope > p'),quoted:rgb(),blue:color('[data-block-color=blue] p'),purple:color('[data-callout-text=purple] p')}
  })
  for(const sample of palette.samples)expect(sample.ratio,`${theme} ${appearance} ${sample.selector}`).toBeGreaterThanOrEqual(4.5)
  if(theme==='feishu'&&appearance==='light')expect(palette.quoted).toEqual([100,106,115])
  else expect(new Set(palette.quoted).size).toBe(1)
  for(const sample of palette.samples.slice(1,4))expect(sample.foreground).toBe(palette.body)
  expect(palette.blue).not.toBe(palette.samples[0].foreground);expect(palette.purple).not.toBe(palette.body)
 }
 await page.evaluate(()=>document.documentElement.dataset.documentTheme='feishu')
 await page.screenshot({path:testInfo.outputPath(`blocks-${appearance}.png`)})
})

for(const appearance of ['light','dark'])test(`cover and icon popovers use the ${appearance} palette without clipping`,async({page,request},testInfo)=>{
 await page.addInitScript(appearance=>localStorage.setItem('mws-preferences',JSON.stringify({appearance,theme:'feishu',motion:'low',uiSize:'standard'})),appearance)
 const heading={type:'heading',attrs:{level:1},content:[{type:'text',text:'正文标题'}]}
 const paragraphs=Array.from({length:40},()=>({type:'paragraph',content:[{type:'text',text:'封面布局测试'}]}))
 const item=await(await request.post('/api/items',{data:{kind:'note',title:'封面外观',parent:'',icon:'👨',catalogueOpen:true,cover:{src:'/covers/gradient-1.jpg',x:0,y:0},content:{type:'doc',content:[heading,...paragraphs]}}})).json()
 await page.goto('/writing/articles/'+item.id)
 const icon=page.getByRole('button',{name:'文档图标',exact:true});await expect(icon).toHaveCSS('margin-top','7.625px')
 await icon.click();const emoji=page.locator('.qm-emoji-picker');await expect(emoji).toBeVisible();await expect(emoji).toHaveCSS('background-color',appearance==='dark'?'rgb(38, 38, 40)':'rgb(255, 255, 255)');await page.keyboard.press('Escape')
 const cover=page.locator('#doc-cover'), edit=page.locator('#edit-cover'), scroll=page.locator('.document-scroll'), catalogue=page.locator('.document-catalogue')
 const frameBox=(await scroll.boundingBox())!, coverBox=(await cover.boundingBox())!, titleBox=(await page.locator('.doc-title').boundingBox())!, editBox=(await edit.boundingBox())!
 expect(coverBox.x).toBeCloseTo(frameBox.x);expect(coverBox.y).toBeCloseTo(frameBox.y)
 expect(coverBox.width).toBe(await scroll.evaluate(el=>el.clientWidth))
 expect(titleBox.y).toBeGreaterThan(coverBox.y+coverBox.height)
 expect(editBox.x+editBox.width).toBeCloseTo(titleBox.x+titleBox.width)
 expect(coverBox.y+coverBox.height-editBox.y-editBox.height).toBeCloseTo(12)
 expect((await catalogue.boundingBox())!.y).toBeGreaterThanOrEqual(coverBox.y+coverBox.height)
 await scroll.evaluate((el,height)=>{el.scrollTop=height},coverBox.height)
 await expect.poll(async()=>(await catalogue.boundingBox())!.y).toBeCloseTo(frameBox.y+54)
 await scroll.evaluate(el=>{el.scrollTop=0})
 await edit.focus();await expect(edit).toHaveCSS('opacity','1')
 await page.keyboard.press('Enter');await expect(page.locator('#cm-choose')).toBeFocused()
 await page.keyboard.press('Enter')
 const panel=page.locator('.qm-cover-panel');await expect(panel).toBeVisible()
 const visible=await panel.evaluate(el=>{const r=el.getBoundingClientRect(),x=r.left+20,y=Math.min(innerHeight-10,r.bottom-20);return el.contains(document.elementFromPoint(x,y))});expect(visible).toBe(true)
 await expect(panel).toHaveCSS('background-color',appearance==='dark'?'rgb(32, 32, 30)':'rgb(255, 255, 255)')
 await expect(page.locator('#cp-preset-0-0')).toHaveAttribute('aria-pressed','true')
 await expect.poll(()=>panel.locator('.qm-cp-grid').first().locator('img').evaluateAll(images=>images.every(img=>img instanceof HTMLImageElement&&img.naturalWidth>0))).toBe(true)
 await page.screenshot({path:testInfo.outputPath(`cover-${appearance}.png`)})
 await page.keyboard.press('Escape');await expect(edit).toBeFocused()
 await page.getByRole('button',{name:'文档更多',exact:true}).click()
 await page.getByRole('button',{name:'页宽设置',exact:true}).hover()
 await page.getByRole('radio',{name:'较宽',exact:true}).click()
 await expect(page.locator('.document-frame')).toHaveAttribute('data-page-width','wide')
 expect((await cover.boundingBox())!.width).toBe(coverBox.width)
 await page.keyboard.press('Escape');await page.keyboard.press('Escape')
 await page.setViewportSize({width:500,height:520})
 await edit.focus()
 await page.keyboard.press('Enter');await page.keyboard.press('Enter')
 const panelBox=(await panel.boundingBox())!
 expect(panelBox.x).toBeGreaterThanOrEqual(12)
 expect(panelBox.y+panelBox.height).toBeLessThanOrEqual(508)
 await expect(page.locator('#cp-preset-0-0')).toBeInViewport()
})

test('Feishu dark mode adapts imported highlights and borders without changing light mode', async ({page, request}) => {
 const mark = {type:'sourceTextColor', attrs:{color:'green', highlight:'light-green'}}
 const label = {type:'paragraph', content:[{type:'text', text:'现有问题', marks:[mark]}]}
 const item = await (await request.post('/api/items', {data:{kind:'note', title:'深色排版', parent:'', content:{type:'doc', content:[
  label,
  {type:'blockquote', content:[{type:'paragraph', content:[{type:'text', text:'引用内容'}]}]},
  {type:'callout', attrs:{calloutBg:'light-blue', calloutBorder:'#82a7fc'}, content:[label]},
 ]}}})).json()
 await page.addInitScript(() => localStorage.setItem('mws-preferences', JSON.stringify({appearance:'dark', theme:'feishu', motion:'low'})))
 await page.goto('/writing/articles/'+item.id)
 const body = page.getByRole('textbox', {name:'文档正文', exact:true})
 const green = body.locator('[data-text-color=green]').first()
 const callout = body.locator('.callout-block')
 await expect(green).toHaveCSS('color', 'rgb(111, 208, 100)')
 await expect(green).toHaveCSS('background-color', 'rgba(99, 207, 78, 0.24)')
 await expect(body.locator('blockquote')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
 await expect(callout).toHaveCSS('background-color', 'rgb(47, 61, 90)')
 await expect(callout).toHaveCSS('border-left-color', 'rgb(45, 83, 164)')
 await page.evaluate(() => document.documentElement.dataset.theme = 'light')
 await expect(green).toHaveCSS('color', 'rgb(46, 161, 33)')
 await expect(green).toHaveCSS('background-color', 'rgba(183, 237, 177, 0.8)')
 await expect(callout).toHaveCSS('border-left-color', 'rgb(130, 167, 252)')
 await expect(callout).toHaveAttribute('data-callout-border', '#82a7fc')
})
