import {test,expect,type Page} from '@playwright/test'
const src='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="300"><rect width="600" height="300" fill="#739fa0"/></svg>')
async function drag(page:Page,dx:number,finish=true){const handle=page.getByRole('button',{name:'调整图片尺寸 se',exact:true}),r=await handle.boundingBox();await page.mouse.move(r!.x+10,r!.y+10);await page.mouse.down();await page.mouse.move(r!.x+10+dx,r!.y+10,{steps:8});if(finish)await page.mouse.up()}

for(const appearance of ['light','dark']){
 test(`image selection is clipped at the document viewport in ${appearance} mode`,async({page,request})=>{
  await page.addInitScript(appearance=>localStorage.setItem('mws-preferences',JSON.stringify({appearance,theme:'feishu'})),appearance)
  const item=await(await request.post('/api/items',{data:{kind:'note',title:'图片选中滚动',parent:'',content:{type:'doc',content:[{type:'image',attrs:{src,width:600,height:300}},...Array.from({length:40},()=>({type:'paragraph',content:[{type:'text',text:'图片下方的正文'}]}))]}}})).json()
  await page.goto('/writing/articles/'+item.id)
  await expect(page.locator('html')).toHaveAttribute('data-theme',appearance)
  const image=page.locator('.writing-area img'),scroll=page.locator('.document-scroll')
  const topHandle=page.getByRole('button',{name:'调整图片尺寸 ne',exact:true})
  const bottomHandle=page.getByRole('button',{name:'调整图片尺寸 se',exact:true})
  await image.click()
  await expect(topHandle).toBeVisible()
  const imageBox=(await image.boundingBox())!,viewport=(await scroll.boundingBox())!
  const clip={x:Math.floor(imageBox.x+imageBox.width)-12,y:viewport.y-16,width:24,height:16}
  const header=await page.screenshot({clip})

  await scroll.evaluate((el,distance)=>{el.scrollTop+=distance},imageBox.y-viewport.y+6)
  await expect.poll(async()=>Math.round((await image.boundingBox())!.y)).toBe(Math.round(viewport.y-6))
  await expect.poll(async()=>Math.round((await topHandle.boundingBox())!.y+9)).toBe(Math.round(viewport.y-6))
  expect((await page.screenshot({clip})).equals(header),'The image outline must not change the toolbar pixels').toBe(true)
  expect(await topHandle.evaluate(el=>{
   const rect=el.getBoundingClientRect()
   return Boolean(document.elementFromPoint(rect.x+10,rect.y+10)?.closest('.writing-topbar'))
  })).toBe(true)
  await bottomHandle.hover()

  await scroll.evaluate(el=>{el.scrollTop=0})
  await topHandle.hover()
 })
}

test('image corner resize preserves aspect, saves once and undoes as one edit',async({page,request},testInfo)=>{
 const item=await(await request.post('/api/items',{data:{kind:'note',title:'图片缩放',parent:'',content:{type:'doc',content:[{type:'image',attrs:{src,width:300,height:150}},{type:'paragraph'}]}}})).json()
 await page.goto('/writing/articles/'+item.id);const image=page.locator('.writing-area img');await image.hover();await expect(page.getByRole('button',{name:'调整图片尺寸 se',exact:true})).toBeVisible();await drag(page,80)
 await expect(image).toHaveAttribute('width','380');await expect(image).toHaveAttribute('height','190');await expect(page.locator('.writing-area')).toHaveCSS('outline-style','none');await page.screenshot({path:testInfo.outputPath('image-resize.png')})
 await expect.poll(async()=>(await(await request.get('/api/items/'+item.id)).json()).content.content[0].attrs.width).toBe(380)
 await image.click();await page.keyboard.press('ControlOrMeta+z');await expect(image).toHaveAttribute('width','300');await page.keyboard.press('ControlOrMeta+Shift+z');await expect(image).toHaveAttribute('width','380')
 await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机');await page.reload();await expect(image).toHaveAttribute('width','380')
})

test('image preview cancels without persistence and clamps inside the content column',async({page,request})=>{
 const item=await(await request.post('/api/items',{data:{kind:'note',title:'图片取消',parent:'',content:{type:'doc',content:[{type:'image',attrs:{src,width:300,height:150}},{type:'paragraph'}]}}})).json()
 await page.goto('/writing/articles/'+item.id);const image=page.locator('.writing-area img');await image.hover();await drag(page,-100,false);await expect(image).toHaveCSS('width','200px');await page.keyboard.press('Escape');await page.mouse.up();await expect(image).toHaveCSS('width','300px')
 expect((await(await request.get('/api/items/'+item.id)).json()).revision).toBe(1)
 await image.hover();await drag(page,-1000);await expect(image).toHaveAttribute('width','32');await expect(image).toHaveAttribute('height','16')
 await image.hover();await drag(page,2000);const width=Number(await image.getAttribute('width')),column=await page.locator('.writing-area').boundingBox();expect(width).toBeLessThanOrEqual(column!.width);expect(width).toBeGreaterThan(300)
})

test('image dimensions survive Markdown export/import and reading has no resize controls',async({page,request})=>{
 const item=await(await request.post('/api/items',{data:{kind:'note',title:'图片尺寸往返',parent:'',content:{type:'doc',content:[{type:'image',attrs:{src,width:240,height:120}},{type:'paragraph'}]}}})).json()
 await page.goto('/writing/articles/'+item.id);await page.getByRole('button',{name:'文档更多',exact:true}).click();await page.getByRole('button',{name:'下载为',exact:true}).hover();const downloading=page.waitForEvent('download');await page.getByRole('button',{name:'导出 Markdown',exact:true}).click();const download=await downloading,fs=await import('node:fs/promises'),markdown=await fs.readFile((await download.path())!,'utf8');expect(markdown).toContain('width="240"');expect(markdown).toContain('height="120"')
 await page.locator('input[accept=".md,.markdown,.xml"]').setInputFiles({name:'图片往返.md',mimeType:'text/markdown',buffer:Buffer.from(markdown)});await expect(page.locator('.writing-area img')).toHaveAttribute('width','240')
 await page.getByRole('button',{name:'文档模式',exact:true}).click();await page.getByRole('dialog',{name:'更多操作',exact:true}).getByRole('button',{name:'阅读',exact:false}).click();await page.locator('.writing-area img').hover();await expect(page.getByRole('button',{name:'调整图片尺寸 se',exact:true})).toHaveCount(0)
})


test('image corner keyboard resize supports small and accelerated steps',async({page,request})=>{
 const item=await(await request.post('/api/items',{data:{kind:'note',title:'图片键盘',parent:'',content:{type:'doc',content:[{type:'image',attrs:{src,width:300,height:150}},{type:'paragraph'}]}}})).json()
 await page.goto('/writing/articles/'+item.id);const image=page.locator('.writing-area img');await image.click()
 const handle=page.getByRole('button',{name:'调整图片尺寸 se',exact:true});await handle.focus();await handle.press('ArrowRight');await expect(image).toHaveAttribute('width','301');await handle.press('Shift+ArrowLeft');await expect(image).toHaveAttribute('width','291')
})


test('left corners invert resize delta and navigation cancels a pending preview',async({page,request})=>{
 const create=async(title:string)=>(await(await request.post('/api/items',{data:{kind:'note',title,parent:'',content:{type:'doc',content:[{type:'image',attrs:{src,width:300,height:150}},{type:'paragraph'}]}}})).json())
 const first=await create('左侧缩放'),second=await create('切换目标')
 await page.goto('/writing/articles/'+first.id);const image=page.locator('.writing-area img');await image.hover()
 const handle=page.getByRole('button',{name:'调整图片尺寸 nw',exact:true}),r=await handle.boundingBox();await page.mouse.move(r!.x+10,r!.y+10);await page.mouse.down();await page.mouse.move(r!.x-30,r!.y+10,{steps:5});await page.mouse.up();await expect(image).toHaveAttribute('width','340')
 await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机');const before=(await(await request.get('/api/items/'+first.id)).json()).revision
 await image.hover();await drag(page,60,false);await page.goto('/writing/articles/'+second.id);await page.mouse.up();await expect(image).toHaveAttribute('width','300')
 expect((await(await request.get('/api/items/'+first.id)).json()).revision).toBe(before)
})
