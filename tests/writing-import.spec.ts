import {expect,test,type Locator} from '@playwright/test'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'

async function dropDocument(target:Locator,name:string,where:'middle'|'top'='middle'){
 await target.evaluate((element,{name,where})=>{
  const rect=element.getBoundingClientRect(),dataTransfer=new DataTransfer()
  dataTransfer.items.add(new File(['拖入的文档正文'],name,{type:'text/markdown'}))
  const options={bubbles:true,cancelable:true,dataTransfer,clientX:rect.left+12,clientY:rect.top+(where==='top'?3:rect.height/2)}
  element.dispatchEvent(new DragEvent('dragover',options))
  element.dispatchEvent(new DragEvent('drop',options))
 },{name,where})
}

test('import menu copies folders, nested notes and their relative images',async({page,request},testInfo)=>{
 const directory=testInfo.outputPath('迁入目录'),child=join(directory,'子目录')
 await mkdir(child,{recursive:true});await mkdir(join(directory,'assets'))
 await mkdir(join(directory,'.obsidian'))
 await writeFile(join(directory,'.obsidian','app.json'),JSON.stringify({attachmentFolderPath:'assets'}))
 await writeFile(join(directory,'首页.md'),'第一层内容')
 await writeFile(join(child,'项目.md'),'项目正文\n\n![示例](../assets/pixel.png)\n\n![[pixel.png|300x200]]\n\n![[找不到.png]]')
 await writeFile(join(directory,'assets','pixel.png'),Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ioAAAAASUVORK5CYII=','base64'))
 await writeFile(join(directory,'子目录','.ignored.md'),'跳过隐藏文件')
 await page.goto('/writing')
 // Start Playwright's native file-picker interception before the keyboard
 // interaction, including on large libraries with work pending at page load.
 const chooser=page.waitForEvent('filechooser')
 await page.locator('.native-home-header').getByRole('button',{name:'导入文档'}).click()
 const menu=page.getByRole('menu',{name:'导入文档',exact:true})
 await expect(menu).toHaveCSS('width','210px')
 await expect(menu.getByRole('menuitem',{name:'导入 Markdown 文件…'})).toBeFocused()
 await page.keyboard.press('ArrowDown')
 await expect(menu.getByRole('menuitem',{name:'导入文件夹…'})).toBeFocused()
 await page.keyboard.press('Enter');await (await chooser).setFiles(directory)
 await expect(page.locator('.native-breadcrumbs')).toContainText('迁入目录')
 const items=await(await request.get('/api/items')).json()
 const root=items.find((item:{title:string})=>item.title==='迁入目录')
 const folder=items.find((item:{title:string})=>item.title==='子目录')
 const imported=items.find((item:{title:string})=>item.title==='项目')
 expect(folder.parent).toBe(root.id);expect(imported.parent).toBe(folder.id)
 expect(items.some((item:{title:string})=>['.ignored','assets'].includes(item.title))).toBe(false)
 const image=JSON.stringify(imported.content).match(/\/api\/assets\/[a-f0-9]+\.png/)?.[0]
 expect(image).toBeTruthy();expect((await request.get(image!)).ok()).toBe(true)
 const pictures=imported.content.content.filter((node:{type:string})=>node.type==='image')
 expect(pictures).toHaveLength(2)
 expect(pictures[1].attrs.src).toBe(image)
 expect(Number(pictures[1].attrs.width)).toBe(300)
 expect(imported.text).toContain('![[找不到.png]]')
})

test('desktop file drops target home folders and wait for confirmation in the sidebar',async({page,request})=>{
 const parent=await(await request.post('/api/items',{data:{kind:'folder',parent:'',title:'导入落点'}})).json()
 const existing=await(await request.post('/api/items',{data:{kind:'note',parent:parent.id,title:'已有文档'}})).json()
 await page.goto('/writing')
 await dropDocument(page.locator('[data-folder-id="'+parent.id+'"]'),'首页拖入.md')
 await expect(page.getByRole('status')).toContainText('已导入 1 篇文档')
 await expect(page.getByRole('heading',{name:'主页',exact:true})).toBeVisible()
 const folderRow=page.locator('.sidebar-drag-row[data-tree-id="'+parent.id+'"]')
 await dropDocument(folderRow,'取消导入.md')
 const confirm=page.getByRole('dialog',{name:'是否导入？'})
 await expect(confirm).toContainText('导入落点')
 await confirm.getByRole('button',{name:'取消',exact:true}).click()
 await expect(confirm).toHaveCount(0)
 await dropDocument(page.locator('.sidebar-drag-row[data-tree-id="'+existing.id+'"]'),'插在已有之前.md','top')
 await confirm.getByRole('button',{name:'导入',exact:true}).click()
 await expect(page.getByRole('button',{name:'插在已有之前',exact:true})).toBeVisible()
 const items=await(await request.get('/api/items')).json()
 const inserted=items.find((item:{title:string})=>item.title==='插在已有之前')
 expect(inserted.parent).toBe(parent.id)
 expect(inserted.order).toBeLessThan(items.find((item:{id:string})=>item.id===existing.id).order)
 expect(items.some((item:{title:string})=>item.title==='取消导入')).toBe(false)
})

test('embedded raster images over 10MB are stored once and code examples and typed H1s stay literal',async({page,request})=>{
 const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ioAAAAASUVORK5CYII=','base64')
 const file=Buffer.concat([pixel,Buffer.alloc(4*1024*1024)])
 const data='data:image/png;base64,'+file.toString('base64')
 const sample='![代码](data:image/png;base64,'+pixel.toString('base64')+')'
 const buffer=Buffer.from(['# 内嵌图文','![普通图片]('+data+')','<img src="'+data+'" width="310">','~~~md\n'+sample+'\n~~~'].join('\n\n'))
 expect(buffer.byteLength).toBeGreaterThan(10*1024*1024)
 let uploads=0
 page.on('request',r=>{if(r.method()==='POST'&&new URL(r.url()).pathname==='/api/upload')uploads++})
 await page.goto('/writing')
 await page.locator('input[accept=".md,.markdown,.xml"]').setInputFiles({name:'内嵌图文.md',mimeType:'text/markdown',buffer})
 const body=page.getByRole('textbox',{name:'文档正文',exact:true})
 await expect(body.locator('h1')).toHaveText('内嵌图文')
 await expect(body.locator('img')).toHaveCount(2)
 const src=await body.locator('img').first().getAttribute('src')
 expect(!!src&&/^\/api\/assets\/[a-f\d]+\.png$/.test(src)).toBe(true)
 expect(uploads).toBe(1)
 expect((await (await request.get(src!)).body()).equals(file)).toBe(true)
 await expect(body.locator('img').last()).toHaveAttribute('src',src!)
 await expect(body.locator('img').last()).toHaveAttribute('width','310')
 await expect(body.locator('pre')).toContainText(sample)
})

test('text and code examples cannot use the embedded image allowance',async({page})=>{
 let writes=0
 await page.goto('/writing')
 page.on('request',r=>{if(r.method()==='POST'&&['/api/upload','/api/items'].includes(new URL(r.url()).pathname))writes++})
 const buffer=Buffer.from('~~~md\n![示例](data:image/png;base64,'+'A'.repeat(10*1024*1024)+')\n~~~')
 await page.locator('input[accept=".md,.markdown,.xml"]').setInputFiles({name:'超长示例.md',mimeType:'text/markdown',buffer})
 await expect(page.getByRole('alert')).toContainText('Markdown 正文不能超过 10MB')
 expect(writes).toBe(0)
})
