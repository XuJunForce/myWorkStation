import {expect,test} from '@playwright/test'

test('column gaps snap live, cancel without saving, then commit and undo the adjacent widths',async({page,request},testInfo)=>{
 await page.goto('/writing')
 const imported='<title>三栏拖宽</title><grid><column width-ratio="0.3"><p>第一栏</p></column><column width-ratio="0.3"><p>第二栏</p></column><column width-ratio="0.4"><p>第三栏</p></column></grid>'
 await page.locator('input[accept=".md,.markdown,.xml"]').setInputFiles({name:'三栏.xml',mimeType:'application/xml',buffer:Buffer.from(imported)})
 const shell=page.locator('.writing-area .columns-shell'),separator=shell.getByRole('separator',{name:'调整第 1 和 2 栏宽度'}),cols=shell.locator('.column-block')
 await expect(shell).toHaveAttribute('data-layout','horizontal')
 const width=(await shell.boundingBox())!.width
 const state=async()=>{
  const items=await(await request.get('/api/items')).json()
  return items.find((item:{title:string})=>item.title==='三栏拖宽')
 }
 const original=await state(),drag=async()=>{
  const handle=(await separator.boundingBox())!
  await page.mouse.move(handle.x+6,handle.y+12);await page.mouse.down()
  await page.mouse.move(handle.x+6+.1*width,handle.y+12,{steps:8})
  await expect(shell.locator('.column-share')).toHaveText(['40%','20%','40%'])
 }
 await drag();await page.screenshot({path:testInfo.outputPath('column-resize.png')})
 await page.keyboard.press('Escape');await page.mouse.up()
 await expect(shell.locator('.column-share')).toHaveCount(0)
 expect((await state()).revision).toBe(original.revision)
 await expect(cols.first()).toHaveAttribute('data-column-ratio','0.3')

 await drag();await page.mouse.up()
 await expect(cols.first()).toHaveAttribute('data-column-ratio','0.4')
 await expect(cols.last()).toHaveAttribute('data-column-ratio','0.4')
 const body=page.getByRole('textbox',{name:'文档正文',exact:true})
 await body.press('ControlOrMeta+Z');await expect(cols.first()).toHaveAttribute('data-column-ratio','0.3')
 await body.press('ControlOrMeta+Shift+Z');await expect(cols.first()).toHaveAttribute('data-column-ratio','0.4')
 await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机')
 await page.reload();await expect(cols.first()).toHaveAttribute('data-column-ratio','0.4')
 await page.setViewportSize({width:760,height:900})
 await expect(shell).toHaveAttribute('data-layout','stacked')
 await expect(separator).toHaveCount(0)
 expect((await cols.nth(1).boundingBox())!.y).toBeGreaterThan((await cols.first().boundingBox())!.y)
})

test('a column can be inserted after a gap and deleting the empty last block unwraps a one-column grid',async({page})=>{
 await page.goto('/writing')
 const imported='<title>增删分栏</title><grid><column width-ratio="0.5"><p>原左栏</p></column><column width-ratio="0.5"><p>原右栏</p></column></grid>'
 await page.locator('input[accept=".md,.markdown,.xml"]').setInputFiles({name:'两栏.xml',mimeType:'application/xml',buffer:Buffer.from(imported)})
 const body=page.getByRole('textbox',{name:'文档正文',exact:true}),shell=body.locator('.columns-shell'),cols=shell.locator('.column-block')
 await shell.getByRole('button',{name:'在第 1 栏后新增分栏'}).click()
 await expect(cols).toHaveCount(3)
 await page.keyboard.insertText('新中栏')
 await expect(cols.nth(1)).toHaveText('新中栏')
 await cols.nth(1).locator('p').fill('')
 await page.keyboard.press('Backspace')
 await expect(cols).toHaveCount(2)
 await cols.nth(1).locator('p').fill('')
 await page.keyboard.press('Backspace')
 await expect(shell).toHaveCount(0)
 await expect(body).toHaveText('原左栏')
 await body.press('ControlOrMeta+Z')
 await expect(cols).toHaveCount(2)
})
