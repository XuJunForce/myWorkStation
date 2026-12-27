import {expect,test,type APIRequestContext,type Page} from '@playwright/test'

const p=(text:string)=>({type:'paragraph',content:[{type:'text',text}]})
const image={type:'image',attrs:{src:'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="820" height="160"><rect width="820" height="160" fill="#e5edf9"/></svg>'),width:820,height:160}}
const rows=['项目计划与进度','业务介绍和产品迭代','验收结果']
const list={type:'bulletList',content:rows.map(text=>({type:'listItem',content:[p(text)]}))}
async function open(page:Page,request:APIRequestContext,reading=false){
 await page.addInitScript(()=>localStorage.setItem('mws-preferences',JSON.stringify({appearance:'dark',theme:'feishu',motion:'normal',uiSize:'standard'})))
 const response=await request.post('/api/items',{data:{kind:'note',title:'正文选区',parent:'',text:'',reading,content:{type:'doc',content:[p('不应选中这段'),list,image,p('保留末段')]}}})
 const item=await response.json()
 await page.goto('/writing/articles/'+item.id)
 const body=page.getByRole('textbox',{name:'文档正文',exact:true})
 await expect(body).toHaveAttribute('contenteditable',String(!reading))
 await expect(body.locator('li')).toHaveCount(3)
 await body.locator('img').evaluate(el=>(el as HTMLImageElement).decode())
 return {body,item}
}

for(const reading of [false,true]){
 test('mouse selection exposes actions before release and copies only the selected text in '+(reading?'reading':'editing')+' mode',async({page,request,context})=>{
  await context.grantPermissions(['clipboard-read','clipboard-write'])
  const {body,item}=await open(page,request,reading)
  const line=body.locator('li p').nth(1)
  const bar=page.getByRole('toolbar',{name:reading?'阅读工具栏':'格式工具栏'})
  const rect=await line.evaluate(el=>{
   const range=document.createRange()
   range.selectNodeContents(el)
   return range.getBoundingClientRect().toJSON()
  })
  await page.mouse.move(rect.left+1,rect.y+rect.height/2)
  await page.mouse.down()
  await page.mouse.move(rect.right-1,rect.y+rect.height/2)
  // One frame after a nonempty selection, with the pointer still down. No waitForTimeout.
  const visible=await page.evaluate(()=>new Promise<boolean>(resolve=>requestAnimationFrame(()=>{
   const el=document.querySelector<HTMLElement>('.writing-selection-toolbar')!
   resolve(!el.hidden&&!!el.offsetWidth&&getComputedStyle(el).pointerEvents==='none')
  })))
  expect(visible).toBe(true)
  await page.mouse.up()
  await expect(bar).toBeVisible()
  await expect(bar).toHaveCSS('height','42px')
  await expect(bar).toHaveCSS('pointer-events','auto')
  const labels=await bar.locator(':scope > button').evaluateAll(els=>els.map(el=>el.getAttribute('aria-label')))
  if(reading)expect(labels).toEqual(['复制','评论'])
  else{
   expect(labels).toEqual(['列表样式','段落对齐','加粗','删除线','斜体','下划线','链接','行内代码','文字颜色和背景','更多格式','引用','复制','评论'])
   await expect(bar).toHaveCSS('width','574px')
   await expect(bar).toHaveCSS('background-color','rgb(28, 28, 28)')
   await expect(bar.locator('.selection-divider')).toHaveCount(5)
   const bounds=(await bar.boundingBox())!
   expect(Math.abs(bounds.x+bounds.width/2-rect.right)).toBeLessThan(2)
   expect(bounds.y+bounds.height).toBeLessThan(rect.top)
   await bar.getByRole('button',{name:'列表样式'}).click()
   await expect(bar.getByRole('button',{name:'无序列表'})).toHaveAttribute('aria-pressed','true')
   await bar.getByRole('button',{name:'更多格式'}).click()
   await expect(bar.getByRole('button',{name:'一级标题'})).toBeVisible()
   await bar.getByRole('button',{name:'更多格式'}).click()
  }
  await bar.getByRole('button',{name:'复制',exact:true}).click()
  await expect.poll(()=>page.evaluate(()=>navigator.clipboard.readText())).toBe(rows[1])
  await bar.getByRole('button',{name:'评论',exact:true}).click()
  await expect(page.locator('.discussion-composer .discussion-quote')).toHaveText(rows[1])
  expect((await(await request.get('/api/items/'+item.id)).json()).revision).toBe(item.revision)
 })
}

test('reverse marquee covers markers, leaves rows apart and frames the intersecting image during and after dragging',async({page,request},testInfo)=>{
 const {body}=await open(page,request)
 const row=body.locator('li').first(),picture=body.locator('img')
 const img=(await picture.boundingBox())!,first=(await row.boundingBox())!,listBox=(await body.locator('ul').boundingBox())!
 const frame=page.locator('.selection-media-frame'),marquee=page.locator('.source-block-marquee')
 await page.mouse.move(listBox.x+listBox.width+36,img.y+14)
 await page.mouse.down()
 await page.mouse.move(first.x+45,first.y+12,{steps:5})
 await expect(marquee).toBeVisible()
 await expect(marquee).toHaveCSS('box-shadow','rgb(54, 115, 234) 0px 0px 0px 1px inset')
 await expect(body.locator('li.source-block-selected')).toHaveCount(3)
 await expect(body.locator('p.source-block-selected')).toHaveCount(0)
 const highlights=await body.locator('li').evaluateAll(els=>els.map(el=>{
  const rect=el.getBoundingClientRect(),style=getComputedStyle(el,'::before')
  return {left:rect.left+parseFloat(style.left),right:rect.right-parseFloat(style.right),top:rect.top,bottom:rect.bottom,radius:style.borderRadius,fill:style.backgroundColor}
 }))
 for(const [i,row] of highlights.entries()){
  expect(row.left).toBeCloseTo(listBox.x-2)
  expect(row.right).toBeCloseTo(listBox.x+listBox.width+2)
  expect(row.radius).toBe('6px')
  expect(row.fill).toBe('rgba(60, 114, 233, 0.3)')
  if(i)expect(row.top-highlights[i-1].bottom).toBeCloseTo(8)
 }
 await expect(frame).toBeVisible()
 await expect(frame.locator('.image-size-handle')).toHaveCount(8)
 await expect(page.locator('.writing-selection-toolbar')).toBeHidden()
 const bounds=(await frame.boundingBox())!
 for(const key of ['x','y','width','height'] as const)expect(bounds[key]).toBeCloseTo(img[key])
 await page.screenshot({path:testInfo.outputPath('selection-media.png')})
 await page.mouse.up()
 await expect(marquee).toBeHidden()
 await expect(frame).toBeVisible()
 await expect(frame.locator('button.image-size-handle')).toHaveCount(8)
 await page.keyboard.press('Escape')
 await expect(frame).toHaveCount(0)
 // Drag over the marker gutter only.
 await page.mouse.move(listBox.x+1,first.y-3)
 await page.mouse.down()
 await page.mouse.move(first.x-6,first.y+10,{steps:3})
 await expect(body.locator('li.source-block-selected')).toHaveCount(1)
 await page.mouse.up()
 await expect(row).toHaveClass(/source-block-selected/)
})

test('dragging out from the blank margin under document metadata includes the first paragraph and the image',async({page,request})=>{
 const {body}=await open(page,request)
 const first=(await body.locator('p').first().boundingBox())!
 const picture=(await body.locator('img').boundingBox())!
 const meta=(await page.locator('.writing-doc-meta').boundingBox())!
 const y=(meta.y+meta.height+first.y)/2
 expect(y).toBeLessThan(first.y)
 await page.mouse.move(first.x+first.width*.4,y)
 await page.mouse.down()
 await page.mouse.move(first.x+first.width+30,picture.y+45,{steps:6})
 await expect(page.locator('.source-block-marquee')).toBeVisible()
 await expect(body.locator(':scope > p.source-block-selected')).toHaveCount(1)
 await expect(body.locator('li.source-block-selected')).toHaveCount(3)
 await expect(page.locator('.selection-media-frame .image-size-handle')).toHaveCount(8)
 await page.mouse.up()
 await expect(body.locator(':scope > p.source-block-selected')).toHaveText('不应选中这段')
 await page.keyboard.press('Escape')
 await expect(body.locator('.source-block-selected')).toHaveCount(0)
})

test('the middle vertical grip preserves aspect ratio and the entire resize undoes at once',async({page,request})=>{
 const {body}=await open(page,request)
 const img=body.locator('img')
 await img.click()
 const grip=page.getByRole('button',{name:'调整图片尺寸 s',exact:true})
 const rect=(await grip.boundingBox())!
 await page.mouse.move(rect.x+10,rect.y+10)
 await page.mouse.down()
 await page.mouse.move(rect.x+10,rect.y-30,{steps:5})
 await page.mouse.up()
 await expect(img).toHaveAttribute('width','615')
 await expect(img).toHaveAttribute('height','120')
 await page.keyboard.press('ControlOrMeta+z')
 await expect(img).toHaveAttribute('width','820')
})
