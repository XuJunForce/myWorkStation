import {test,expect} from '@playwright/test'
const p=(text='')=>({type:'paragraph',...(text?{content:[{type:'text',text}]}:{})})
const fixture={type:'doc',content:[p('问问'),p('喂喂喂 ···'),{type:'codeBlock',attrs:{language:'text'},content:[{type:'text',text:'w\n\n'}]},{type:'callout',attrs:{emoji:'🗑️'},content:[p()]},p('ww'),p(),p()]}
test('source select-all paints separate full-width rows including empty blocks, copies, deletes and undoes once',async({page,request,context},testInfo)=>{
 await context.grantPermissions(['clipboard-read','clipboard-write']);await page.addInitScript(()=>localStorage.setItem('mws-preferences',JSON.stringify({appearance:'dark',theme:'feishu',motion:'low',uiSize:'standard'})))
 const item=await(await request.post('/api/items',{data:{kind:'note',title:'',parent:'',content:fixture,text:'问问\n喂喂喂 ···\nw\nww'}})).json();await page.goto('/writing');await page.locator(`[data-tree-id="${item.id}"] .tree-row`).click();await page.getByRole('button',{name:'切换侧栏',exact:true}).click()
 const body=page.getByRole('textbox',{name:'文档正文',exact:true});await body.locator('p').first().click();await page.keyboard.press('ControlOrMeta+a');await expect(body).toHaveAttribute('data-source-selection','text');expect(await page.evaluate(()=>getSelection()?.toString())).toBe('问问')
 await page.keyboard.press('ControlOrMeta+a');await expect(body).toHaveAttribute('data-source-selection','blocks');await expect(body.locator('.source-block-selected')).toHaveCount(7)
 const geometry=await body.locator('p.source-block-selected').evaluateAll(els=>els.map(el=>({width:el.getBoundingClientRect().width,height:el.getBoundingClientRect().height,radius:getComputedStyle(el,'::before').borderRadius,left:getComputedStyle(el,'::before').left,bg:getComputedStyle(el,'::before').backgroundColor})));expect(geometry).toHaveLength(5);for(const row of geometry){expect(row.width).toBeGreaterThan(700);expect(row.height).toBeGreaterThan(20);expect(row.radius).toBe('6px');expect(row.left).toBe('-2px');expect(row.bg).not.toBe('rgba(0, 0, 0, 0)')}
 await expect(body.locator('[data-code-node]')).toHaveCSS('border-color','rgb(58, 133, 247)');await expect(body.locator('pre.code-content')).toHaveCSS('background-color','rgba(0, 0, 0, 0)');
 await page.screenshot({path:testInfo.outputPath('source-select-all.png')});await page.keyboard.press('ControlOrMeta+c');const copied=await page.evaluate(()=>navigator.clipboard.readText());expect(copied).toContain('问问');expect(copied).toContain('喂喂喂');expect(copied).toContain('ww');expect(copied).not.toContain('myWorkStation')
 await page.keyboard.press('Backspace');await expect(body).toHaveText('');await expect(body.locator('p')).toHaveCount(1);await page.keyboard.press('ControlOrMeta+z');await expect(body).toContainText('问问');await expect(body.locator('[data-code-node]')).toHaveCount(1);await expect(body.locator('.callout-block')).toHaveCount(1);await expect(page.getByRole('textbox',{name:'文档标题',exact:true})).toHaveValue('')
 await page.keyboard.insertText('替换正文');await expect(body).toHaveText('替换正文');await expect(body.locator('[data-code-node],.callout-block')).toHaveCount(0);await page.keyboard.press('ControlOrMeta+z');await expect(body.locator('[data-code-node]')).toHaveCount(1);
 await page.getByRole('textbox',{name:'文档标题',exact:true}).fill('Title scope check');await page.keyboard.press('ControlOrMeta+a');expect(await page.getByRole('textbox',{name:'文档标题',exact:true}).evaluate(el=>(el as HTMLInputElement).selectionEnd)).toBe('Title scope check'.length)
})
test('source select-all escalates callout and table scopes while reading mode retains copy and blocks delete',async({page,request,context})=>{
 await context.grantPermissions(['clipboard-read','clipboard-write']);const table={type:'table',content:[{type:'tableRow',content:[{type:'tableCell',content:[p('Cell A'),p('Cell B')]},{type:'tableCell',content:[p('Cell C')]}]}]};const content={type:'doc',content:[p('Outside'),{type:'callout',content:[p('Inside')]},table]};const item=await(await request.post('/api/items',{data:{kind:'note',title:'Select-all scope parity',parent:'',content}})).json()
 await page.goto('/writing');await page.locator(`[data-tree-id="${item.id}"] .tree-row`).click();const body=page.getByRole('textbox',{name:'文档正文',exact:true});await body.locator('.callout-body p').click();await page.keyboard.press('ControlOrMeta+a');await expect(body.locator('.source-block-selected')).toHaveCount(0);await page.keyboard.press('ControlOrMeta+a');await expect(body.locator('.callout-block.source-block-selected')).toHaveCount(1);await expect(body.locator('p.source-block-selected')).toHaveCount(0);await page.keyboard.press('ControlOrMeta+a');await expect(body.locator('p.source-block-selected').filter({hasText:'Outside'})).toHaveCount(1)
 await body.locator('td p').first().click();await page.keyboard.press('ControlOrMeta+a');await page.keyboard.press('ControlOrMeta+a');await expect(body.locator('td:first-child p.source-block-selected')).toHaveCount(2);await expect(body.locator('.tableWrapper.source-block-selected')).toHaveCount(0);await page.keyboard.press('ControlOrMeta+a');await expect(body.locator('.tableWrapper.source-block-selected')).toHaveCount(1)
 await page.getByRole('button',{name:'文档模式',exact:true}).click();await page.getByRole('dialog',{name:'更多操作',exact:true}).getByRole('button',{name:'阅读',exact:false}).click();await body.locator('p').first().click();await page.keyboard.press('ControlOrMeta+a');await page.keyboard.press('ControlOrMeta+a');await expect(body).toHaveAttribute('data-source-selection','blocks');await page.keyboard.press('ControlOrMeta+c');expect(await page.evaluate(()=>navigator.clipboard.readText())).toContain('Cell C');await page.keyboard.press('Backspace');await expect(body).toContainText('Cell C');await expect(body).toHaveAttribute('contenteditable','false')
})
test('focusing document frame restricts select-all to document without selecting whole page or catalogue',async({page,request})=>{
 const h1={type:'heading',attrs:{level:1},content:[{type:'text',text:'岗位核心工作概览'}]}
 const content={type:'doc',content:[h1,p('正文第一段'),p('正文第二段')]}
 const item=await(await request.post('/api/items',{data:{kind:'note',title:'算法工程师自查手册',parent:'',content,catalogueOpen:true}})).json()
 await page.goto('/writing')
 await page.locator(`[data-tree-id="${item.id}"] .tree-row`).click()
 const body=page.getByRole('textbox',{name:'文档正文',exact:true})
 const catalogue=page.locator('.document-catalogue')
 await expect(catalogue).toBeVisible()
 await expect(catalogue).toHaveCSS('user-select','none')

 if (!(await catalogue.locator('.catalogue-list').isVisible())) {
  await catalogue.locator('.catalogue-toggle').click()
 }

 // 1. 点击大纲中的条目，按全选快捷键，不全选整个页面和大纲，而是先选中标题文本，再按一次全选所有块
 const catItem=catalogue.getByRole('button',{name:'岗位核心工作概览'})
 await catItem.click()
 await page.keyboard.press('ControlOrMeta+a')
 await expect(body).toHaveAttribute('data-source-selection','text')
 const windowSelection=await page.evaluate(()=>window.getSelection()?.toString()||'')
 expect(windowSelection).not.toContain('我的文档')
 await page.keyboard.press('ControlOrMeta+a')
 await expect(body).toHaveAttribute('data-source-selection','blocks')

 // 2. 点击文档空白背景区域（.document-scroll），按全选快捷键，全选文档内容，不选全页
 await page.locator('.document-scroll').click({position:{x:20,y:20}})
 await page.keyboard.press('ControlOrMeta+a')
 await expect(body).toHaveAttribute('data-source-selection','blocks')

 // 3. 标题输入框：第一次全选标题，第二次全选正文
 const titleInput=page.getByRole('textbox',{name:'文档标题',exact:true})
 await titleInput.click()
 await page.keyboard.press('ControlOrMeta+a')
 const titleSelected=await titleInput.evaluate(el=>(el as HTMLTextAreaElement).selectionEnd-(el as HTMLTextAreaElement).selectionStart)
 expect(titleSelected).toBe('算法工程师自查手册'.length)
 await page.keyboard.press('ControlOrMeta+a')
 await expect(body).toHaveAttribute('data-source-selection','blocks')
})

for(const hoverTarget of ['paragraph','callout'] as const){
 test(`clearing a document saves with the pointer over a ${hoverTarget}`,async({page,request})=>{
  const heading={type:'heading',attrs:{level:1},content:[{type:'text',text:'正文目录'}]}
  const content={type:'doc',content:[heading,p('需要删除的正文'),{type:'callout',content:[p('需要删除的高亮块')]}]}
  const item=await(await request.post('/api/items',{data:{kind:'note',title:'清空正文',parent:'',content,text:'正文目录\n需要删除的正文\n需要删除的高亮块',catalogueOpen:true}})).json()
  await page.goto('/writing/articles/'+item.id)
  const body=page.getByRole('textbox',{name:'文档正文',exact:true})
  const catalogue=page.getByRole('complementary',{name:'文档目录',exact:true})
  await expect(catalogue.getByRole('button',{name:'正文目录',exact:true})).toBeVisible()
  await body.locator('h1').click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('ControlOrMeta+a')
  await expect(body).toHaveAttribute('data-source-selection','blocks')
  await (hoverTarget==='callout'?body.locator('.callout-body p'):body.getByText('需要删除的正文')).hover()
  const errors:string[]=[]
  page.on('pageerror',error=>errors.push(error.message))
  await page.keyboard.press('Backspace')
  await expect(body).toBeEmpty()
  expect(errors).toEqual([])
  await expect(catalogue).toHaveCount(0)
  await expect.poll(async()=>{
   const saved=await(await request.get('/api/items/'+item.id)).json()
   return {title:saved.title,text:saved.text,blocks:saved.content.content.map((block:{type:string})=>block.type)}
  }).toEqual({title:'清空正文',text:'',blocks:['paragraph']})
  await page.reload()
  await expect(body).toBeEmpty()
  await expect(catalogue).toHaveCount(0)
 })
}

test('Mac Control+A/E move within the title and paragraph, Command+A selects',async({page,request})=>{
 test.skip(process.platform!=='darwin','Requires native macOS text movement')
 const text='OKR-2027-Q1'
 const item=await(await request.post('/api/items',{data:{kind:'note',title:text,parent:'',content:{type:'doc',content:[p(text),p('下一段')]},text:text+'\n下一段'}})).json()
 await page.goto('/writing/articles/'+item.id)
 const title=page.locator('.doc-title')
 await title.focus()
 await title.evaluate((el:HTMLTextAreaElement)=>el.setSelectionRange(4,4))
 const offsets=()=>title.evaluate((el:HTMLTextAreaElement)=>[el.selectionStart,el.selectionEnd])
 await title.press('Control+a')
 expect(await offsets()).toEqual([0,0])
 await title.press('Control+e')
 expect(await offsets()).toEqual([text.length,text.length])
 await title.press('Meta+a')
 expect(await offsets()).toEqual([0,text.length])
 const body=page.getByRole('textbox',{name:'文档正文',exact:true})
 await body.locator('p').first().click()
 const caret=()=>body.locator('p').first().evaluate(el=>{
  const sel=window.getSelection()!
  return [el.contains(sel.focusNode),sel.isCollapsed,sel.focusOffset]
 })
 await page.keyboard.press('Control+a')
 expect(await caret()).toEqual([true,true,0])
 await page.keyboard.press('Control+e')
 expect(await caret()).toEqual([true,true,text.length])
 await page.keyboard.press('Meta+a')
 expect(await page.evaluate(()=>getSelection()?.toString())).toBe(text)
})
