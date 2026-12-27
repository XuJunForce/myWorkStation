import {test,expect,type Page} from '@playwright/test'

test('writing, navigation, reload, search, export, trash and restore',async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message))
 await page.goto('/writing');await expect(page.getByRole('heading',{name:'主页',exact:true})).toBeVisible()
 await page.getByRole('button',{name:'新建文档',exact:true}).last().click();await expect(page.getByRole('textbox',{name:'文档正文'})).toBeVisible();await page.getByRole('textbox',{name:'文档标题',exact:true}).fill('迁移测试 😀')
 const body=page.getByRole('textbox',{name:'文档正文'})
 await expect(body).toBeVisible();await body.fill('第一段中文与 emoji 😀，验证自动保存。');await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机')
 await format(page,'任务列表');await page.keyboard.type('待办事项');await page.getByLabel('文档标题',{exact:true}).fill('重命名文档 😀')
 await page.getByText('我的文档',{exact:true}).last().click();await page.reload();await page.getByRole('button').filter({has:page.getByText('重命名文档 😀',{exact:true})}).first().click()
 await expect(body).toContainText('中文');await expect(page.getByLabel('文档标题',{exact:true})).toHaveValue('重命名文档 😀')
 await page.getByRole('button',{name:'文档库更多',exact:true}).click();await page.getByRole('button',{name:'添加到收藏',exact:true}).click();await page.locator('.tree-row').filter({hasText:'重命名文档 😀'}).click();await page.getByRole('button',{name:'文档库更多',exact:true}).click()
 const download=page.waitForEvent('download');await page.getByRole('button',{name:'下载为',exact:true}).hover();await page.getByRole('button',{name:'导出 Markdown',exact:true}).click();expect((await download).suggestedFilename()).toBe('重命名文档 😀.md')
 await page.getByLabel('文档库更多',{exact:true}).click();await page.getByRole('button',{name:'移入回收站',exact:true}).click()
 await page.getByRole('button',{name:'回收站',exact:true}).click();await page.getByLabel('恢复 重命名文档 😀',{exact:true}).click();await expect(page.getByLabel('恢复 重命名文档 😀',{exact:true})).toHaveCount(0)
 await page.getByRole('button',{name:'搜索文档',exact:false}).first().click();await page.getByRole('combobox',{name:'搜索文档',exact:true}).fill('第一段中文');await expect(page.getByText('重命名文档 😀',{exact:true}).last()).toBeVisible()
 expect(errors).toEqual([])
})

test('Markdown and XML imports retain originals and warn about unsupported blocks',async({page})=>{
 await page.goto('/writing');await expect(page.getByRole('heading',{name:'主页',exact:true})).toBeVisible()
 const files=page.locator('input[accept=".md,.markdown,.xml"]')
 await files.setInputFiles({name:'导入测试.md',mimeType:'text/markdown',buffer:Buffer.from('# Markdown 标题\n\n- [x] 已完成\n- [ ] 未完成\n\n**粗体正文**\n\n|甲|乙|\n|--|--|\n|一|二|')})
 await expect(page.getByLabel('文档标题',{exact:true})).toHaveValue('导入测试');await expect(page.locator('.writing-area strong')).toContainText('粗体正文');await expect(page.locator('.writing-area table')).toBeVisible();await expect(page.locator('li[data-checked=true]')).toContainText('已完成')
 await files.setInputFiles({name:'旧笔记.xml',mimeType:'application/xml',buffer:Buffer.from('<title>XML 旧笔记</title><h1>标题</h1><p>中文 <b>加粗</b></p><columns><column><p>复杂内容</p></column></columns>')})
 await expect(page.getByLabel('文档标题',{exact:true})).toHaveValue('XML 旧笔记');await expect(page.locator('.import-warning')).toContainText('columns');const link=page.getByRole('link',{name:'下载 XML 原文件'});const url=await link.getAttribute('href');const result=await page.request.get(url!);expect(await result.text()).toContain('<columns>')
 await expect(page.locator('.writing-area')).toContainText('暂不支持的块');await expect(page.locator('.writing-area strong')).toContainText('加粗')
})

test('save failure blocks navigation and the recovered draft saves automatically from home',async({page,request})=>{
 await page.goto('/writing');await expect(page.getByRole('heading',{name:'主页',exact:true})).toBeVisible();await page.getByRole('button',{name:'新建文档',exact:true}).last().click();await expect(page.getByRole('textbox',{name:'文档正文'})).toBeVisible();await page.getByRole('textbox',{name:'文档标题',exact:true}).fill('故障恢复')
 await page.route('**/api/items/*',route=>route.request().method()==='PUT'?route.fulfill({status:500,contentType:'application/json',body:JSON.stringify({error:'模拟磁盘写入失败'})}):route.continue())
 await page.getByRole('textbox',{name:'文档正文'}).fill('需要恢复的中文草稿');await expect(page.getByRole('alert')).toContainText('模拟磁盘写入失败')
 await page.getByRole('button',{name:'回收站',exact:true}).click();await expect(page.getByRole('textbox',{name:'文档正文'})).toBeVisible()
 await page.unroute('**/api/items/*');await page.goto('/writing')
 await expect.poll(async()=>{const items=await(await request.get('/api/items')).json();return items.find((item:{title:string})=>item.title==='故障恢复')?.text}).toBe('需要恢复的中文草稿')
 await expect(page.locator('.banner.notice')).toHaveCount(0)
 await page.getByRole('button').filter({has:page.getByText('故障恢复',{exact:true})}).first().click();await expect(page.getByRole('textbox',{name:'文档正文'})).toContainText('需要恢复的中文草稿')
})

test('folders, image upload, tables, export and live document titles',async({page,context})=>{
 await page.goto('/writing');await expect(page.getByRole('heading',{name:'主页',exact:true})).toBeVisible()
 await page.getByRole('button',{name:'新建文件夹',exact:true}).last().click();await page.getByRole('textbox',{name:'文件夹名称',exact:true}).fill('测试文件夹');await page.getByRole('textbox',{name:'文件夹名称',exact:true}).press('Enter')
 await expect(page.locator('.native-breadcrumbs')).toContainText('测试文件夹');await page.getByRole('button',{name:'新建文档',exact:true}).last().click();await expect(page.getByRole('textbox',{name:'文档正文'})).toBeVisible();await page.getByRole('textbox',{name:'文档标题',exact:true}).fill('图片与表格')
 await expect(page.getByRole('textbox',{name:'文档正文'})).toBeVisible()
 await page.getByLabel('上传图片',{exact:true}).setInputFiles({name:'pixel.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ioAAAAASUVORK5CYII=','base64')})
 await expect(page.locator('.writing-area img')).toBeVisible();await format(page,'插入表格');await expect(page.locator('.writing-area table')).toBeVisible();await page.getByRole('button',{name:'在第 4 行前插入行',exact:true}).click();await expect(page.locator('.writing-area tr')).toHaveCount(4);await expect(page.locator('.writing-area img')).toBeVisible()
 await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机');await page.reload();await page.locator('.tree-row').filter({hasText:'图片与表格'}).click();await expect(page.locator('.writing-area img')).toBeVisible()
 await page.getByRole('button',{name:'文档库更多',exact:true}).click();const downloaded=page.waitForEvent('download');await page.getByRole('button',{name:'下载为',exact:true}).hover();await page.getByRole('button',{name:'导出 Markdown',exact:true}).click();const result=await downloaded;const content=await (await import('node:fs/promises')).readFile((await result.path())!,'utf8');expect(content).toContain('data:image/png;base64,')
 const other=await context.newPage();await other.goto('/writing');await other.locator('.tree-row').filter({hasText:'图片与表格'}).click()
 const title=page.getByRole('textbox',{name:'文档标题',exact:true}),otherTitle=other.getByRole('textbox',{name:'文档标题',exact:true})
 await title.fill('第一个标签页');await expect(otherTitle).toHaveValue('第一个标签页')
 await otherTitle.fill('第二个标签页');await expect(title).toHaveValue('第二个标签页')
 await expect(other.locator('.banner')).toHaveCount(0);await other.close()
})

test('reference XML fixture imports as a limited copy and retains exact original bytes',async({page})=>{
 await page.goto('/writing');await expect(page.getByRole('heading',{name:'主页',exact:true})).toBeVisible()
 await page.locator('input[accept=".md,.markdown,.xml"]').setInputFiles('tests/fixtures/quiet-all-blocks.xml')
 await expect(page.getByRole('textbox',{name:'文档标题',exact:true})).toHaveValue('全部 块 类型')
 await expect(page.locator('.import-warning')).toContainText('完整 XML 原文件已保留')
 const href=await page.getByRole('link',{name:'下载 XML 原文件'}).getAttribute('href');const result=await page.request.get(href!);const fs=await import('node:fs/promises');expect(await result.body()).toEqual(await fs.readFile('tests/fixtures/quiet-all-blocks.xml'))
 const body=page.getByRole('textbox',{name:'文档正文',exact:true})
 await expect(body.getByText('被折叠的段落',{exact:true})).toBeHidden()
 await page.getByRole('button',{name:'展开 折叠的二级标题',exact:true}).click()
 await expect(body.getByText('被折叠的段落',{exact:true})).toBeVisible()
 await expect(body).toContainText('普通');await expect(body.locator('table').first()).toBeVisible()
 await expect(body.locator('h4')).toHaveText('四');await expect(body.locator('h5').first()).toHaveText('五')
 await expect(body.locator('.source-nested-block')).toContainText('缩进的子段落')
 await expect(body.locator('[data-block-bg="light-blue"]')).toHaveCSS('text-align','right')
 const columns=body.locator('.columns-block > .column-block')
 await expect(columns.first()).toHaveAttribute('data-column-ratio','0.3')
 await expect(columns.last()).toHaveAttribute('data-column-ratio','0.7')
 const narrow=(await columns.first().boundingBox())!.width,wide=(await columns.last().boundingBox())!.width
 expect(narrow/(narrow+wide)).toBeCloseTo(0.3,2)
})

test('new documents open immediately with empty titles and sidebar stars lead to favorites',async({page})=>{
 await page.goto('/writing');await page.getByRole('button',{name:'新建文档',exact:true}).last().click()
 const body=page.getByRole('textbox',{name:'文档正文'}),title=page.getByRole('textbox',{name:'文档标题',exact:true})
 await expect(body).toBeVisible();await expect(title).toHaveValue('');await expect(body).toBeFocused();await expect(page.locator('.modal')).toHaveCount(0)
 await body.fill('空标题也能自动保存。');await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机')
 await title.fill('侧栏星标测试');await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机')
 await page.locator('.tree-entry').filter({hasText:'侧栏星标测试'}).getByRole('button',{name:'更多 侧栏星标测试',exact:true}).click();await page.getByRole('button',{name:'添加到收藏',exact:true}).click()
 await expect(page.getByRole('tab',{name:'收藏',exact:true})).toHaveAttribute('aria-selected','true');await expect(page.locator('.native-document-card').filter({hasText:'侧栏星标测试'})).toBeVisible()
 await page.locator('.tree-row').filter({hasText:'侧栏星标测试'}).click();await title.fill('');await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机')
 const id=await page.evaluate(async()=>{const xs=await (await fetch('/api/items')).json();return xs.find((x:{text:string})=>x.text==='空标题也能自动保存。').id})
 const saved=await (await page.request.get('/api/items/'+id)).json();expect(saved.title).toBe('')
 await page.reload();await page.locator('[data-tree-id="'+id+'"] .tree-row').click();await expect(title).toHaveValue('');await expect(body).toContainText('空标题也能自动保存。')
 await page.getByRole('button',{name:'文档库更多',exact:true}).click();const pending=page.waitForEvent('download');await page.getByRole('button',{name:'下载为',exact:true}).hover();await page.getByRole('button',{name:'导出 Markdown',exact:true}).click();expect((await pending).suggestedFilename()).toBe('未命名文档.md')
 await page.getByRole('button',{name:'文档库更多',exact:true}).click();await page.getByRole('button',{name:'查看收藏',exact:true}).click();await expect(page.getByRole('tab',{name:'收藏',exact:true})).toHaveAttribute('aria-selected','true')
})

test('slash menu supports grid, filtering, keyboard selection, dismissal, scrolling and persistence',async({page})=>{
 await page.goto('/writing');await page.getByRole('button',{name:'新建文档',exact:true}).last().click();const body=page.getByRole('textbox',{name:'文档正文'});await expect(body).toBeVisible()
 await page.getByRole('textbox',{name:'文档标题',exact:true}).fill('斜杠菜单测试')
 await body.pressSequentially('/');const popup=page.getByRole('listbox',{name:'插入内容'});await expect(popup).toBeVisible();await expect(popup.getByText('基础',{exact:true})).toBeVisible();await expect(popup.getByText('常用',{exact:true})).toBeVisible();await expect(popup.getByText('小应用',{exact:true})).toBeVisible();await expect(popup.getByRole('option',{name:'公式',exact:true})).toHaveCount(1);await expect(popup.getByRole('option',{name:'倒计时',exact:true})).toHaveCount(1)
 await popup.getByRole('option',{name:'四级标题',exact:true}).click();await expect(popup).toHaveCount(0);await body.pressSequentially('四级标题内容');await expect(body.locator('h4')).toHaveText('四级标题内容');await expect(body).not.toContainText('/')
 await body.press('Enter');await body.pressSequentially('/todo');await expect(popup.getByRole('option')).toHaveCount(1);await body.press('Enter');await body.pressSequentially('一个新任务');await expect(body.locator('li[data-type=taskItem]')).toContainText('一个新任务')
 await body.press('Enter');await body.press('Enter');await body.pressSequentially('/bg');await expect(popup.getByRole('option',{name:'表格',exact:true})).toBeVisible();await body.press('Enter');await expect(body.locator('table')).toBeVisible()
 // Leave the table using the editor's final paragraph.
 await body.press('ControlOrMeta+End');await body.press('ArrowDown');await body.press('Enter');await body.pressSequentially('/');await expect(popup).toBeVisible();await body.press('Escape');await expect(popup).toHaveCount(0);await expect(body).toContainText('/')
 await body.press('Backspace');await body.pressSequentially('/highlight');await popup.getByRole('option',{name:'高亮块',exact:true}).click();await body.pressSequentially('高亮块内容');await expect(body.locator('.callout-block')).toContainText('高亮块内容')
 await body.press('ArrowDown');await body.press('ControlOrMeta+End');await body.press('Enter');await body.pressSequentially('/fenlan');await popup.getByRole('option',{name:'分栏',exact:true}).click();await expect(body.locator('.columns-block .column-block')).toHaveCount(2)
 await body.locator('.column-block p').first().click();await body.pressSequentially('左栏正文');await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机')
 await page.reload();await page.locator('.tree-row').filter({hasText:'斜杠菜单测试'}).click();await expect(body.locator('h4')).toHaveText('四级标题内容');await expect(body.locator('.callout-block')).toContainText('高亮块内容');await expect(body.locator('.columns-block')).toContainText('左栏正文')
 await page.getByRole('button',{name:'文档库更多',exact:true}).click();const pending=page.waitForEvent('download');await page.getByRole('button',{name:'下载为',exact:true}).hover();await page.getByRole('button',{name:'导出 Markdown',exact:true}).click();const file=await pending;const fs=await import('node:fs/promises');const markdown=await fs.readFile((await file.path())!,'utf8');expect(markdown).toContain('data-type="columns"');expect(markdown).toContain('data-type="callout"')
 await page.locator('input[accept=".md,.markdown,.xml"]').setInputFiles({name:'布局往返.md',mimeType:'text/markdown',buffer:Buffer.from(markdown)});await expect(body.locator('.columns-block')).toContainText('左栏正文');await expect(body.locator('.callout-block')).toContainText('高亮块内容')
})

test('slash file insertion uploads and persists a downloadable attachment',async({page})=>{
 await page.goto('/writing');await page.getByRole('button',{name:'新建文档',exact:true}).last().click();const body=page.getByRole('textbox',{name:'文档正文'});await expect(body).toBeVisible();await page.getByRole('textbox',{name:'文档标题',exact:true}).fill('附件测试')
 await body.pressSequentially('/file');const chooser=page.waitForEvent('filechooser');await page.getByRole('option',{name:'视频或文件',exact:true}).click();await chooser
 await page.getByLabel('上传视频或文件',{exact:true}).setInputFiles({name:'说明.txt',mimeType:'text/plain',buffer:Buffer.from('附件原始内容 😀')})
 const link=body.getByRole('link',{name:'↧ 说明.txt',exact:true});await expect(link).toBeVisible();const response=await page.request.get((await link.getAttribute('href'))!);expect(await response.text()).toBe('附件原始内容 😀');expect(response.headers()['content-disposition']).toContain('attachment')
 await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机');await page.reload();await page.locator('.tree-row').filter({hasText:'附件测试'}).click();await expect(link).toBeVisible()
})

test('centered search finds titles and body, opens with keyboard, closes without leaving the editor',async({page})=>{
 await page.goto('/writing');await page.locator('.tree-row').filter({hasText:'重命名文档 😀'}).click()
 const title=page.getByRole('textbox',{name:'文档标题',exact:true}),body=page.getByRole('textbox',{name:'文档正文'})
 await body.press('ControlOrMeta+End');await body.pressSequentially(' 搜索前的草稿保留')
 await page.getByRole('button',{name:/搜索文档/}).first().click();const dialog=page.getByRole('dialog',{name:'搜索文档',exact:true}),input=dialog.getByRole('combobox',{name:'搜索文档',exact:true})
 await expect(dialog).toBeVisible();await expect(input).toBeFocused();await expect(dialog).toContainText('最近浏览');await expect(title).toHaveValue('重命名文档 😀')
 await input.fill('重命名文档');await expect(dialog.getByRole('option')).toHaveCount(1);await expect(dialog.locator('mark')).toContainText('重命名文档')
 await input.fill('第一段中文');await expect(dialog.getByRole('option')).toHaveCount(1);await expect(dialog.getByRole('option')).toContainText('第一段中文')
 await input.press('Escape');await expect(dialog).toHaveCount(0);await expect(body).toContainText('搜索前的草稿保留')
 await page.keyboard.press('ControlOrMeta+j');await expect(dialog).toBeVisible();await input.fill('完全没有这个结果abcdxyz');await expect(dialog).toContainText('没有找到匹配的结果');await input.fill('附件测试');await input.press('Enter');await expect(dialog).toHaveCount(0);await expect(title).toHaveValue('附件测试')
 await page.keyboard.press('ControlOrMeta+j');await expect(dialog).toBeVisible();await dialog.getByRole('button',{name:'关闭搜索'}).click();await expect(dialog).toHaveCount(0)
})

test('sidebar more actions operate on their target without changing the open document',async({page})=>{
 await page.goto('/writing');await page.locator('.tree-row').filter({hasText:'重命名文档 😀'}).click();const title=page.getByRole('textbox',{name:'文档标题',exact:true})
 await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机');await expect(page.getByRole('button',{name:'文档模式',exact:true})).toBeVisible()
 await page.getByRole('button',{name:'更多 附件测试',exact:true}).click();const menu=page.getByRole('dialog',{name:'更多操作',exact:true});await expect(menu).toBeVisible();await expect(menu.getByRole('button',{name:'添加到收藏',exact:true})).toBeVisible()
 const download=page.waitForEvent('download');await menu.getByRole('button',{name:'下载为',exact:true}).hover();await page.getByRole('button',{name:'导出 Markdown',exact:true}).click();expect((await download).suggestedFilename()).toBe('附件测试.md');await expect(title).toHaveValue('重命名文档 😀')
 await page.getByRole('button',{name:'更多 附件测试',exact:true}).click();await menu.getByRole('button',{name:'重命名',exact:true}).click();await page.getByRole('textbox',{name:'重命名文档',exact:true}).fill('附件重命名测试');await page.getByRole('button',{name:'确定',exact:true}).click();await expect(title).toHaveValue('重命名文档 😀');await expect(page.getByRole('button',{name:'更多 附件重命名测试',exact:true})).toBeVisible()
 await page.getByRole('button',{name:'更多 附件重命名测试',exact:true}).click();await menu.getByRole('button',{name:'移动到',exact:true}).click();const picker=page.getByRole('dialog',{name:'移动到',exact:true});await picker.getByRole('treeitem',{name:'测试文件夹',exact:true}).click();await picker.getByRole('button',{name:'确定',exact:true}).click();await expect(picker).toHaveCount(0);await expect(menu).toHaveCount(0)
 await page.getByRole('button',{name:'更多 附件重命名测试',exact:true}).click();await menu.getByRole('button',{name:'移入回收站',exact:true}).click();await expect(page.getByRole('button',{name:'更多 附件重命名测试',exact:true})).toHaveCount(0);await expect(title).toHaveValue('重命名文档 😀')
})

test('moving a different document to the trash leaves the editor open without a success banner',async({page,request})=>{
 const create=async(title:string)=>(await request.post('/api/items',{data:{kind:'note',title,parent:''}})).json()
 const open=await create('正在编辑的文档')
 const removed=await create('要移入回收站的文档')
 await page.goto('/writing/articles/'+open.id)
 const title=page.getByRole('textbox',{name:'文档标题',exact:true})
 await expect(title).toHaveValue(open.title)
 const more=page.getByRole('button',{name:'更多 '+removed.title,exact:true})
 await more.click()
 await page.getByRole('dialog',{name:'更多操作',exact:true}).getByRole('button',{name:'移入回收站',exact:true}).click()
 await expect(more).toHaveCount(0)
 await expect(page.locator('.banner.notice')).toHaveCount(0)
 await expect(title).toHaveValue(open.title)
 expect((await (await request.get('/api/items/'+removed.id)).json()).deleted).toBe(true)
})

test('source homepage proportions, nested folder papers, spring hover, list sorting and batch actions',async({page,request})=>{
 const create=async(kind:string,title:string,parent='',text='')=>{const r=await request.post('/api/items',{data:{kind,title,parent,text,content:kind==='note'?{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:text||'正文预览'}]}]}:undefined}});expect(r.ok()).toBeTruthy();return r.json()}
 const folder=await create('folder','原版文件夹'),nested=await create('folder','内层文件夹',folder.id)
 for(let i=0;i<3;i++)await create('note','层叠文档'+i,i===0?nested.id:folder.id,'预览内容 '+i)
 await create('note','准备拖入的文档','','需要放进文件夹')
 await page.goto('/writing');await expect(page.getByRole('heading',{name:'主页'})).toBeVisible();await expect(page.locator('.page-eyebrow')).toHaveCount(0)
 const folderCard=page.locator('.native-folder').filter({hasText:'原版文件夹'});await expect(folderCard.locator('.folder-paper')).toHaveCount(3);await expect(folderCard.locator('.folder-label')).toContainText('3 项')
 await expect(page.locator('.native-document-card[aria-label="层叠文档0"]')).toHaveCount(0)
 const card=page.locator('.native-document-card[aria-label="准备拖入的文档"]');const box=await card.boundingBox();expect(box!.height/box!.width).toBeCloseTo(1.2,1)
 const paper=folderCard.locator('[data-paper-index="0"]'),rest=await paper.boundingBox();await folderCard.hover();await expect.poll(async()=>Number(await folderCard.getAttribute('data-open'))).toBeGreaterThan(.95);const raised=await paper.boundingBox();expect(raised!.y).toBeLessThan(rest!.y-10)
 await page.getByRole('heading',{name:'主页'}).hover();await expect.poll(async()=>Number(await folderCard.getAttribute('data-open'))).toBeLessThan(.01)
 await page.getByRole('button',{name:'列表视图'}).click();await expect(page.locator('.native-home-list')).toBeVisible();await expect(page.locator('.native-home-list')).toContainText('修改时间');await page.getByRole('button',{name:'排序方式'}).click();await page.getByRole('button',{name:'标题（升序）',exact:true}).click();await page.reload();await expect(page.locator('.native-home-list')).toBeVisible();await expect(page.getByRole('button',{name:'排序方式'})).toContainText('标题（升序）')
 await page.getByRole('button',{name:'批量管理'}).click();await page.getByRole('checkbox',{name:'选择 准备拖入的文档',exact:true}).check();await page.getByRole('button',{name:'创建副本',exact:true}).click();await expect(page.locator('.native-list-title').filter({hasText:'准备拖入的文档 副本'})).toBeVisible()
 await page.getByRole('button',{name:'网格视图'}).click();await folderCard.click();await expect(page.locator('.native-breadcrumbs')).toContainText('原版文件夹');await expect(page.locator('.native-document-card[aria-label="层叠文档1"]')).toBeVisible()
})

test('home drag shrinks the paper, opens the folder and persists the drop',async({page})=>{
 await page.goto('/writing');await page.getByRole('button',{name:'网格视图'}).click();const card=page.locator('.native-document-card[aria-label="准备拖入的文档"]'),folder=page.locator('.native-folder').filter({hasText:'原版文件夹'});await card.scrollIntoViewIfNeeded();const from=await card.boundingBox(),to=await folder.boundingBox();expect(from).toBeTruthy();expect(to).toBeTruthy()
 await page.mouse.move(from!.x+from!.width/2,from!.y+from!.height/2);await page.mouse.down();await page.mouse.move(to!.x+to!.width/2,to!.y+to!.height*.65,{steps:16});await expect(page.locator('.native-drag-paper')).toBeVisible();await expect.poll(async()=>Number(await folder.getAttribute('data-open'))).toBeGreaterThan(.5);await page.mouse.up();await expect(page.locator('.native-drag-paper')).toHaveCount(0);await expect(card).toHaveCount(0);await folder.click();await expect(card).toBeVisible();await page.reload();await expect(page.locator('.native-breadcrumbs')).toContainText('原版文件夹');await expect(card).toBeVisible()
})

test('folder creation immediately opens the folder and selects its sidebar name without a modal',async({page,request})=>{
 await page.goto('/writing');await page.getByRole('button',{name:'新建文件夹',exact:true}).last().click();const name=page.getByRole('textbox',{name:'文件夹名称',exact:true})
 await expect(name).toHaveValue('未命名文件夹');await expect(name).toBeFocused();await expect(page.locator('.modal')).toHaveCount(0);await expect(page.locator('.native-breadcrumbs')).toContainText('未命名文件夹')
 expect(await name.evaluate((el:HTMLInputElement)=>[el.selectionStart,el.selectionEnd])).toEqual([0,'未命名文件夹'.length])
 const before=await (await request.get('/api/items')).json();expect(before.some((x:{kind:string;title:string})=>x.kind==='folder'&&x.title==='未命名文件夹')).toBeTruthy()
 await name.fill('直接命名的文件夹');await name.press('Enter');await expect(name).toHaveCount(0);await expect(page.locator('.native-breadcrumbs')).toContainText('直接命名的文件夹')
 await page.getByRole('button',{name:'新建文件夹',exact:true}).last().click();await expect(name).toHaveValue('未命名文件夹');await name.fill('不保留这个名称');await name.press('Escape');await expect(name).toHaveCount(0);await expect(page.locator('.native-breadcrumbs')).toContainText('未命名文件夹');await expect(page.locator('.native-breadcrumbs')).not.toContainText('不保留这个名称')
 await page.locator('.tree-entry').filter({has:page.locator('.tree-row').filter({hasText:'直接命名的文件夹'})}).getByRole('button',{name:'更多 直接命名的文件夹',exact:true}).click();await page.getByRole('dialog',{name:'更多操作'}).getByRole('button',{name:'重命名',exact:true}).click();await expect(name).toHaveValue('直接命名的文件夹');await name.fill('失焦保存后的名称')
 await page.locator('.nav-row').filter({hasText:'我的文档'}).click();await expect(name).toHaveCount(0);await expect(page.locator('.tree-row').filter({hasText:'失焦保存后的名称'})).toBeVisible();await page.reload();await expect(page.locator('.tree-row').filter({hasText:'失焦保存后的名称'})).toBeVisible()
})

test('sidebar drag reorders, reparents folders with subtrees, outdents, dwells open and cancels safely',async({page,request})=>{
 test.setTimeout(60000)
 const create=async(kind:string,title:string,parent='')=>{const result=await request.post('/api/items',{data:{kind,title,parent,text:'',content:kind==='note'?{type:'doc',content:[{type:'paragraph'}]}:undefined}});expect(result.ok()).toBeTruthy();return result.json()}
 const a=await create('folder','拖动文件夹A'),b=await create('folder','拖动文件夹B'),c=await create('folder','拖动子文件夹',a.id),child=await create('note','随子树保留的文档',c.id),x=await create('note','拖动文档X'),y=await create('note','拖动文档Y'),other=await create('note','拖动参照文档')
 const row=(id:string)=>page.locator(`[data-tree-id="${id}"]`)
 const get=async(id:string)=>(await (await request.get('/api/items/'+id)).json())
 const dragTo=async(id:string,target:string,edge=false,xOffset?:number)=>{
  await row(id).scrollIntoViewIfNeeded();const source=await row(id).boundingBox();await row(target).scrollIntoViewIfNeeded();const dest=await row(target).boundingBox();expect(source).toBeTruthy();expect(dest).toBeTruthy()
  await page.mouse.move(source!.x+source!.width*.55,source!.y+14);await page.mouse.down();await page.mouse.move(xOffset??dest!.x+dest!.width*.55,dest!.y+(edge?1:14),{steps:14});await expect(page.locator('.sidebar-row-ghost')).toBeVisible();await page.mouse.up();await expect(page.locator('.sidebar-row-ghost')).toHaveCount(0)
 }
 await page.goto('/writing');await expect(row(a.id)).toBeVisible()
 await dragTo(x.id,a.id);await expect.poll(async()=>(await get(x.id)).parent).toBe(a.id)
 await dragTo(a.id,b.id);await expect.poll(async()=>(await get(a.id)).parent).toBe(b.id);expect((await get(c.id)).parent).toBe(a.id);expect((await get(child.id)).parent).toBe(c.id)
 await dragTo(y.id,other.id,true);await expect.poll(async()=>{const items=await (await request.get('/api/items')).json();return items.find((x:{id:string})=>x.id===y.id).order<items.find((x:{id:string})=>x.id===other.id).order}).toBe(true)
 const treeBounds=await page.locator('.sidebar-tree').boundingBox();await dragTo(x.id,other.id,true,treeBounds!.x+4);await expect.poll(async()=>(await get(x.id)).parent).toBe('')
 await row(b.id).getByRole('button',{name:'收起 拖动文件夹B',exact:true}).click();await expect(row(a.id)).toHaveCount(0)
 const from=await row(y.id).boundingBox(),to=await row(b.id).boundingBox();await page.mouse.move(from!.x+from!.width/2,from!.y+14);await page.mouse.down();await page.mouse.move(to!.x+to!.width/2,to!.y+14,{steps:12});await expect.poll(async()=>{const target=await row(b.id).boundingBox();await page.mouse.move(target!.x+target!.width/2,target!.y+14);return row(a.id).count()}).toBe(1);await expect(row(b.id).getByRole('button',{name:'收起 拖动文件夹B'})).toHaveAttribute('aria-expanded','true');await page.mouse.up();await expect.poll(async()=>(await get(y.id)).parent).toBe(b.id)
 // The move can already be persisted while the sidebar is still animating.
 await expect(row(y.id)).toHaveAttribute('data-tree-parent',b.id)
 await row(other.id).locator('button.tree-row').hover({trial:true})
 const before=await get(other.id);const otherRect=await row(other.id).boundingBox(),bRect=await row(b.id).boundingBox();await page.mouse.move(otherRect!.x+otherRect!.width/2,otherRect!.y+14);await page.mouse.down();await page.mouse.move(bRect!.x+bRect!.width/2,bRect!.y+14,{steps:12});await expect(page.locator('.sidebar-row-ghost')).toBeVisible();await page.keyboard.press('Escape');await page.mouse.up();await expect(page.locator('.sidebar-row-ghost')).toHaveCount(0);expect((await get(other.id)).parent).toBe(before.parent);expect((await get(other.id)).order).toBe(before.order)
 await page.reload();await expect(row(a.id)).toHaveAttribute('data-tree-parent',b.id);await expect(row(child.id)).toHaveAttribute('data-tree-parent',c.id);await expect(row(x.id)).toHaveAttribute('data-tree-parent','')
 await page.route('**/api/move',route=>route.fulfill({status:500,contentType:'application/json',body:JSON.stringify({error:'模拟移动保存失败'})}));await dragTo(other.id,b.id);await expect(page.getByRole('alert')).toContainText('模拟移动保存失败');await expect(row(other.id)).toHaveAttribute('data-tree-parent',before.parent);expect((await get(other.id)).parent).toBe(before.parent)
})

test('dragging the open document flushes current edits and updates its parent breadcrumb',async({page,request})=>{
 const folder=await (await request.post('/api/items',{data:{kind:'folder',title:'编辑中拖动的目标',parent:''}})).json(),note=await (await request.post('/api/items',{data:{kind:'note',title:'编辑中的文档',parent:'',text:'',content:{type:'doc',content:[{type:'paragraph'}]}}})).json()
 await page.goto('/writing');await page.locator(`[data-tree-id="${note.id}"] .tree-row`).click();await page.getByRole('textbox',{name:'文档正文'}).fill('正在编辑的中文和 emoji 😀 不应丢失')
 const source=await page.locator(`[data-tree-id="${note.id}"]`).boundingBox(),target=page.locator(`[data-tree-id="${folder.id}"]`),dest=await target.boundingBox();await page.mouse.move(source!.x+100,source!.y+14);await page.mouse.down();await page.mouse.move(dest!.x+100,dest!.y+14,{steps:10});await expect(page.locator('.sidebar-row-ghost')).toBeVisible()
 await expect.poll(async()=>{const rect=await target.boundingBox();await page.mouse.move(rect!.x+100,rect!.y+14);return page.locator('.sidebar-drop-slot').getAttribute('data-drop-parent')}).toBe(folder.id);await page.mouse.up()
 await expect(page.locator('.writing-breadcrumbs')).toContainText('编辑中拖动的目标');await expect(page.getByRole('textbox',{name:'文档正文'})).toContainText('正在编辑的中文和 emoji 😀 不应丢失')
 const saved=await (await request.get('/api/items/'+note.id)).json();expect(saved.parent).toBe(folder.id);expect(saved.text).toContain('emoji 😀 不应丢失')
})

test('source move dialog browses folders, excludes own subtree, waits for confirmation and moves to root',async({page,request})=>{
 const create=async(title:string,parent='')=>(await (await request.post('/api/items',{data:{kind:'folder',title,parent}})).json())
 const source=await create('移动弹窗的源文件夹'),ownChild=await create('不允许选择的子文件夹',source.id),destination=await create('移动弹窗的目标位置'),nested=await create('深层目标文件夹',destination.id)
 const read=async(id:string)=>(await (await request.get('/api/items/'+id)).json())
 await page.goto('/writing');await page.locator(`[data-tree-id="${source.id}"] .tree-more`).click();await page.getByRole('dialog',{name:'更多操作'}).getByRole('button',{name:'移动到',exact:true}).click()
 const picker=page.getByRole('dialog',{name:'移动到',exact:true}),search=picker.getByRole('textbox',{name:'搜索目标位置',exact:true}),ok=picker.getByRole('button',{name:'确定',exact:true})
 await expect(picker).toBeVisible();await expect(search).toBeFocused();await expect(ok).toBeDisabled();expect((await picker.boundingBox())!.width).toBeCloseTo(828,0);expect((await picker.locator('.move-locations').boundingBox())!.width).toBeCloseTo(240,0);expect((await picker.locator('.move-browser').boundingBox())!.height).toBeCloseTo(512,0)
 await expect(picker.getByRole('treeitem',{name:'移动弹窗的源文件夹',exact:true})).toHaveCount(0);await search.fill('不允许选择的子文件夹');await expect(picker).toContainText('无搜索结果');await search.fill('');await picker.getByRole('button',{name:'展开 移动弹窗的目标位置',exact:true}).click();await picker.getByRole('treeitem',{name:'深层目标文件夹',exact:true}).click();await expect(ok).toBeEnabled();expect((await read(source.id)).parent).toBe('');await picker.getByRole('button',{name:'取消',exact:true}).click();expect((await read(source.id)).parent).toBe('')
 await page.locator(`[data-tree-id="${source.id}"] .tree-more`).click();await page.getByRole('dialog',{name:'更多操作'}).getByRole('button',{name:'移动到',exact:true}).click();await search.fill('深层目标');await picker.getByRole('treeitem',{name:'深层目标文件夹',exact:true}).click();await ok.click();await expect(picker).toHaveCount(0);expect((await read(source.id)).parent).toBe(nested.id);expect((await read(ownChild.id)).parent).toBe(source.id)
 await expect(page.locator(`[data-tree-id="${source.id}"]`)).toHaveAttribute('data-tree-parent',nested.id);await page.locator(`[data-tree-id="${source.id}"] .tree-more`).click();await page.getByRole('dialog',{name:'更多操作'}).getByRole('button',{name:'移动到',exact:true}).click();await picker.getByRole('treeitem',{name:'我的文档',exact:true}).click();await ok.click();await expect(picker).toHaveCount(0);expect((await read(source.id)).parent).toBe('');await page.reload();await expect(page.locator(`[data-tree-id="${source.id}"]`)).toHaveAttribute('data-tree-parent','')
})

test('batch move uses the same picker, cancel keeps selection and failed saves allow retry',async({page,request})=>{
 const dest=await (await request.post('/api/items',{data:{kind:'folder',title:'批量移动目标',parent:''}})).json()
 const ids=[] as string[];for(const title of ['批量移动一','批量移动二']){const x=await (await request.post('/api/items',{data:{kind:'note',title,parent:'',text:'',content:{type:'doc',content:[{type:'paragraph'}]}}})).json();ids.push(x.id)}
 await page.goto('/writing');await page.getByRole('button',{name:'批量管理',exact:true}).click();for(const title of ['批量移动一','批量移动二'])await page.getByRole('checkbox',{name:'选择 '+title,exact:true}).check();await page.getByRole('button',{name:'移动到',exact:true}).click()
 const picker=page.getByRole('dialog',{name:'移动到',exact:true});await expect(picker).toBeVisible();await picker.getByRole('textbox',{name:'搜索目标位置'}).press('Escape');await expect(picker).toHaveCount(0);await expect(page.locator('.native-batch-all')).toContainText('已选 2 项')
 await page.getByRole('button',{name:'移动到',exact:true}).click();await picker.getByRole('textbox',{name:'搜索目标位置'}).fill('批量移动目标');await picker.getByRole('treeitem',{name:'批量移动目标',exact:true}).click();await page.route('**/api/move',route=>route.fulfill({status:500,contentType:'application/json',body:JSON.stringify({error:'模拟移动失败'})}));await picker.getByRole('button',{name:'确定',exact:true}).click();await expect(picker.getByRole('alert')).toContainText('模拟移动失败');await expect(picker).toBeVisible()
 await page.unroute('**/api/move');await picker.getByRole('button',{name:'确定',exact:true}).click();await expect(picker).toHaveCount(0);await expect(page.getByRole('button',{name:'批量管理',exact:true})).toBeVisible();for(const id of ids)expect((await (await request.get('/api/items/'+id)).json()).parent).toBe(dest.id)
})

test('source find panel searches across marks and title, replaces, undoes and persists',async({page})=>{
 await page.goto('/writing');await page.getByRole('button',{name:'新建文档',exact:true}).last().click()
 await page.getByLabel('文档标题',{exact:true}).fill('Needle 标题')
 const body=page.getByRole('textbox',{name:'文档正文'})
 await body.fill('Needle needle 中文😀 needle')
 await page.keyboard.press('Control+f')
 const panel=page.getByRole('dialog',{name:'查找和替换',exact:true})
 await expect(panel).toBeVisible();await expect(panel).toHaveCSS('width','404px')
 await panel.getByLabel('文内查找',{exact:true}).fill('NEEDLE')
 await expect(panel.getByRole('status')).toHaveText('1 / 4')
 await expect(body.locator('.find-hit')).toHaveCount(3)
 await panel.getByRole('button',{name:'下一处',exact:true}).click();await expect(panel.getByRole('status')).toHaveText('2 / 4')
 await panel.getByLabel('文内查找',{exact:true}).press('Shift+Enter');await expect(panel.getByRole('status')).toHaveText('1 / 4')
 await panel.getByRole('tab',{name:'替换',exact:true}).click();await panel.getByLabel('替换为',{exact:true}).fill('替换😀')
 await panel.getByRole('button',{name:'全部替换',exact:true}).click()
 await expect(page.getByLabel('文档标题',{exact:true})).toHaveValue('替换😀 标题');await expect(body).toHaveText('替换😀 替换😀 中文😀 替换😀')
 await expect(panel.getByRole('status')).toHaveText('0 / 0')
 await panel.getByLabel('文内查找',{exact:true}).press('Escape');await expect(panel).not.toBeVisible();await expect(body.locator('.find-hit')).toHaveCount(0)
 await format(page,'撤销');await expect(body).toHaveText('Needle needle 中文😀 needle')
 await page.getByRole('button',{name:'文档库更多',exact:true}).click();await page.getByRole('button',{name:'查找和替换',exact:true}).click()
 await panel.getByLabel('文内查找',{exact:true}).fill('😀');await expect(panel.getByRole('status')).toHaveText('1 / 2')
 await panel.getByLabel('文内查找',{exact:true}).press('Escape')
 await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机')
 await page.reload();await page.getByRole('button',{name:'替换😀 标题',exact:true}).first().click();await expect(body).toHaveText('Needle needle 中文😀 needle')
})

test('document information follows source dimensions and Unicode counting rules',async({page})=>{
 await page.goto('/writing');await page.getByRole('button',{name:'新建文档',exact:true}).last().click();await page.getByLabel('文档标题',{exact:true}).fill('飞书 docs, v1.5')
 await page.getByRole('textbox',{name:'文档正文'}).fill('你好，世界！ hello world 2025 😀')
 await page.getByRole('button',{name:'文档库更多',exact:true}).click();await page.getByRole('button',{name:'文档信息',exact:true}).click()
 const info=page.getByRole('dialog',{name:'文档信息',exact:true});await expect(info).toBeVisible();await expect(info).toHaveCSS('width','840px');await expect(info).toHaveCSS('height','562px')
 await expect(info.locator('.info-tile').filter({hasText:'总字数'}).locator('strong')).toHaveText('14')
 await expect(info.locator('.info-tile').filter({hasText:'总字符数'}).locator('strong')).toHaveText('32')
 await expect(info.locator('.info-tile').filter({hasText:'创建时间'}).locator('strong')).not.toHaveText('—')
 await page.keyboard.press('Escape');await expect(info).not.toBeVisible()
})

test('find matches styled text runs without losing marks on replacement',async({page})=>{
 await page.goto('/writing');await page.locator('input[accept=".md,.markdown,.xml"]').setInputFiles({name:'查找跨样式.md',mimeType:'text/markdown',buffer:Buffer.from('nee**dle** and **needle**')})
 await expect(page.getByRole('textbox',{name:'文档正文'})).toContainText('needle and needle')
 await page.getByRole('button',{name:'文档库更多',exact:true}).click();await page.getByRole('button',{name:'查找和替换',exact:true}).click()
 const panel=page.getByRole('dialog',{name:'查找和替换',exact:true});await panel.getByLabel('文内查找',{exact:true}).fill('needle');await expect(panel.getByRole('status')).toHaveText('1 / 2')
 await panel.getByRole('button',{name:'下一处',exact:true}).click();await panel.getByRole('tab',{name:'替换',exact:true}).click();await panel.getByLabel('替换为',{exact:true}).fill('保持粗体')
 await panel.getByRole('button',{name:'替换',exact:true}).click();await expect(page.getByRole('textbox',{name:'文档正文'}).locator('strong').last()).toHaveText('保持粗体')
})

test('source page width cards persist per document and update real text column margins',async({page})=>{
 await page.setViewportSize({width:1600,height:1000});await page.goto('/writing');await page.getByRole('button',{name:'新建文档',exact:true}).last().click();await page.getByLabel('文档标题',{exact:true}).fill('页宽测试')
 await expect(page.locator('.source-document')).toHaveCSS('width','820px')
 await page.getByRole('button',{name:'文档库更多',exact:true}).click();await page.getByRole('button',{name:'页宽设置',exact:true}).hover()
 const panel=page.getByRole('dialog',{name:'页宽设置',exact:true});await expect(panel).toHaveCSS('width','238px');await expect(panel).toHaveCSS('height','136px')
 await panel.getByRole('radio',{name:'较宽',exact:true}).click();await expect(page.locator('.source-document')).toHaveCSS('width','1020px')
 await page.getByRole('button',{name:'页宽设置',exact:true}).hover();await panel.getByRole('radio',{name:'全宽',exact:true}).click()
 await expect(page.locator('.document-frame')).toHaveAttribute('data-page-width','full');const margins=await page.locator('.source-document').evaluate(el=>({left:getComputedStyle(el).marginLeft,right:getComputedStyle(el).marginRight}));expect(margins).toEqual({left:'66px',right:'66px'})
 await page.keyboard.press('Escape');await page.reload();await page.getByRole('button',{name:'页宽测试',exact:true}).first().click();await expect(page.locator('.document-frame')).toHaveAttribute('data-page-width','full')
 await page.getByRole('button',{name:'新建文档',exact:true}).last().click();await expect(page.locator('.document-frame')).toHaveAttribute('data-page-width','standard')
})

test('reading mode persists, protects every edit path and E returns to editing',async({page})=>{
 await page.goto('/writing');await page.getByRole('button',{name:'新建文档',exact:true}).last().click();await page.getByLabel('文档标题',{exact:true}).fill('只读测试')
 const body=page.getByRole('textbox',{name:'文档正文'});await body.fill('原始内容')
 const trigger=page.locator('.writing-topbar .top-actions').getByRole('button',{name:'文档模式',exact:true})
 const modes=page.getByRole('dialog',{name:'更多操作',exact:true})
 await expect(trigger).toHaveText('编辑');await expect(page.locator('.editor-footer .mode-trigger')).toHaveCount(0)
 const footer=page.locator('.editor-footer')
 await expect(footer.locator('.save-status')).toHaveText('已保存到本机')
 await expect(footer.getByRole('button',{name:'已保存到本机',exact:true})).toHaveCount(0)
 await expect(footer).not.toContainText(/(?:⌘|Ctrl).*S.*保存/)
 await trigger.click();await expect(modes).toHaveCSS('width','180px');await expect(modes.getByRole('button',{name:/^编辑/})).toHaveAttribute('aria-pressed','true')
 const buttonBox=(await trigger.boundingBox())!,menuBox=(await modes.boundingBox())!
 expect(menuBox.y).toBeGreaterThan(buttonBox.y+buttonBox.height)
 expect(menuBox.x+menuBox.width).toBeCloseTo(buttonBox.x+buttonBox.width)
 await trigger.click();await expect(modes).toBeHidden()
 await trigger.press('Enter');await page.keyboard.press('Escape');await expect(trigger).toBeFocused()
 await trigger.press('Enter');await page.keyboard.press('ArrowDown')
 await expect(modes.getByRole('button',{name:/^修订/})).toBeFocused()
 await page.keyboard.press('ArrowDown')
 await expect(modes.getByRole('button',{name:/^阅读/})).toBeFocused()
 await page.keyboard.press('Enter')
 await expect(body).toHaveAttribute('contenteditable','false');await expect(page.getByLabel('文档标题',{exact:true})).toHaveAttribute('readonly','');await expect(page.getByRole('toolbar',{name:'格式工具栏'})).not.toBeVisible()
 await expect(trigger).toHaveText('阅读');await expect(modes).toBeHidden();await expect(page.locator('.banner.notice')).toHaveCount(0)
 await body.click();await page.keyboard.type('不应写入');await expect(body).toHaveText('原始内容')
 await page.keyboard.press('Control+f');const find=page.getByRole('dialog',{name:'查找和替换',exact:true});await expect(find.getByRole('tab',{name:'替换',exact:true})).toBeDisabled();await find.getByLabel('文内查找',{exact:true}).fill('原始');await expect(find.getByRole('status')).toHaveText('1 / 1');await page.keyboard.press('Escape')
 await page.reload();await page.getByRole('button',{name:'只读测试',exact:true}).first().click();await expect(body).toHaveAttribute('contenteditable','false');await expect(trigger).toHaveText('阅读')
 await body.click();await page.keyboard.press('e');await expect(body).toHaveAttribute('contenteditable','true');await expect(page.getByRole('toolbar',{name:'格式工具栏'})).toBeHidden();await expect(body).toHaveText('原始内容')
 await expect(trigger).toHaveText('编辑');await expect(page.locator('.banner.notice')).toHaveCount(0)
})

test('catalogue follows heading ranks, excludes tables and callouts, folds locally and overlays narrow pages',async({page},testInfo)=>{
 await page.setViewportSize({width:1600,height:1000});await page.goto('/writing');await page.locator('input[accept=".md,.markdown,.xml"]').setInputFiles({name:'目录测试.md',mimeType:'text/markdown',buffer:Buffer.from('## 第一节\n\n段落\n\n#### 子章节\n\n正文\n\n## 第二节\n\n<aside data-type="callout"><div class="callout-body"><h2>高亮块内标题</h2></div></aside>\n\n<table><tbody><tr><td><h2>表格内标题</h2></td></tr></tbody></table>')})
 const catalogue=page.getByRole('complementary',{name:'文档目录',exact:true});await expect(catalogue).toBeVisible();await expect(catalogue.getByRole('button',{name:'展开目录',exact:true})).toBeVisible()
 await catalogue.getByRole('button',{name:'展开目录',exact:true}).click();await expect(page.locator('.document-frame')).toHaveAttribute('data-catalogue-mode','pinned')
 await expect(page.getByRole('heading',{name:'高亮块内标题',exact:true})).toBeVisible();await expect(page.getByRole('heading',{name:'表格内标题',exact:true})).toBeVisible();await expect(catalogue.getByRole('button',{name:'高亮块内标题',exact:true})).toHaveCount(0);await expect(catalogue.getByRole('button',{name:'表格内标题',exact:true})).toHaveCount(0);await expect(catalogue.getByRole('button',{name:'子章节',exact:true})).toBeVisible();await expect(catalogue.locator('.catalogue-row').filter({has:page.getByRole('button',{name:'子章节',exact:true})})).toHaveCSS('padding-left','14px')
 await catalogue.getByRole('button',{name:'折叠 第一节',exact:true}).click();await expect(catalogue.getByRole('button',{name:'子章节',exact:true})).not.toBeVisible();await expect(page.getByRole('heading',{name:'子章节',exact:true})).toBeVisible()
 await catalogue.getByRole('button',{name:'展开 第一节',exact:true}).click();await catalogue.getByRole('button',{name:'第二节',exact:true}).click();await expect(catalogue.getByRole('button',{name:'第二节',exact:true})).toHaveAttribute('aria-current','location')
 await page.screenshot({path:testInfo.outputPath('catalogue.png')});await page.setViewportSize({width:900,height:800})
 await expect(page.locator('.document-frame')).toHaveAttribute('data-catalogue-mode','closed')
 await catalogue.getByRole('button',{name:'展开目录',exact:true}).click()
 await expect(page.locator('.document-frame')).toHaveAttribute('data-catalogue-mode','overlay')
 await page.reload();await page.getByRole('button',{name:'目录测试',exact:true}).first().click()
 await expect(catalogue.getByRole('button',{name:'展开目录',exact:true})).toBeVisible()
 await page.setViewportSize({width:1600,height:1000})
 await expect(catalogue.getByRole('button',{name:'收起目录',exact:true})).toBeVisible()
 await page.getByRole('button',{name:'新建文档',exact:true}).last().click();await expect(catalogue).not.toBeVisible()
})

test('failed save blocks reading mode until the recovery draft is saved',async({page})=>{
 await page.goto('/writing');await page.getByRole('button',{name:'新建文档',exact:true}).last().click();const body=page.getByRole('textbox',{name:'文档正文'});await page.route('**/api/items/*',route=>route.request().method()==='PUT'?route.fulfill({status:500,contentType:'application/json',body:'{"error":"模式切换前保存失败"}'}):route.continue())
 await body.fill('不能丢失的阅读切换草稿');await page.getByRole('button',{name:'文档模式',exact:true}).click();await page.getByRole('dialog',{name:'更多操作',exact:true}).getByRole('button',{name:'阅读',exact:false}).click()
 await expect(page.getByRole('alert')).toContainText('模式切换前保存失败');await expect(body).toHaveAttribute('contenteditable','true');await expect(body).toHaveText('不能丢失的阅读切换草稿')
 await page.unroute('**/api/items/*');await page.getByRole('dialog',{name:'更多操作',exact:true}).getByRole('button',{name:'阅读',exact:false}).click();await expect(body).toHaveAttribute('contenteditable','false');await expect(body).toHaveText('不能丢失的阅读切换草稿')
})

test('pin is independent of favorites, persists and never moves the document out of its folder',async({page,request})=>{
 await page.goto('/writing');await page.getByRole('button',{name:'新建文档',exact:true}).last().click();await page.getByLabel('文档标题',{exact:true}).fill('置顶收藏独立测试');await page.getByRole('textbox',{name:'文档正文'}).fill('保留正文')
 await page.getByRole('button',{name:'文档库更多',exact:true}).click();const menu=page.getByRole('dialog',{name:'更多操作',exact:true});await expect(menu).toHaveCSS('width','200px');await menu.getByRole('button',{name:'添加到“置顶”',exact:true}).click()
 await expect(page.getByRole('region',{name:'置顶',exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'打开置顶 置顶收藏独立测试',exact:true})).toBeVisible()
 let item=(await (await request.get('/api/items')).json()).find((x:any)=>x.title==='置顶收藏独立测试');expect(item.topPinned).toBe(true);expect(item.pinned).toBe(false);const modified=item.updated
 await page.getByRole('button',{name:'文档库更多',exact:true}).click();await menu.getByRole('button',{name:'添加到收藏',exact:true}).click();await expect(page.getByRole('tab',{name:'收藏',exact:true})).toHaveAttribute('aria-selected','true')
 await page.getByRole('button',{name:'打开置顶 置顶收藏独立测试',exact:true}).click();await page.getByRole('button',{name:'文档库更多',exact:true}).click();await menu.getByRole('button',{name:'从“置顶”移除',exact:true}).click()
 await expect(page.getByRole('button',{name:'打开置顶 置顶收藏独立测试',exact:true})).toHaveCount(0);item=(await (await request.get('/api/items')).json()).find((x:any)=>x.id===item.id);expect(item.pinned).toBe(true);expect(item.topPinned||false).toBe(false);expect(item.updated).toBe(modified)
 await page.reload();await page.getByRole('button',{name:'收藏',exact:true}).first().click();await expect(page.locator('.native-document-card[aria-label="置顶收藏独立测试"]')).toBeVisible()
})

test('single document and folder copies use source titles, inherit width, reset shortcuts and open immediately',async({page,request})=>{
 const folder=await (await request.post('/api/items',{data:{kind:'folder',title:'整组复制测试',parent:'',text:''}})).json();const child=await (await request.post('/api/items',{data:{kind:'note',title:'文件夹内原文',parent:folder.id,text:'结构原样',width:'wide',pinned:true,topPinned:true,content:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'结构原样',marks:[{type:'bold'}]}]}]}}})).json()
 await page.goto('/writing');await page.getByRole('button',{name:'更多 整组复制测试',exact:true}).first().click();await page.getByRole('dialog',{name:'更多操作',exact:true}).getByRole('button',{name:'创建副本',exact:true}).click();await expect(page.locator('.native-breadcrumbs')).toContainText('整组复制测试 副本')
 const items=await (await request.get('/api/items')).json();const newFolder=items.find((x:any)=>x.title==='整组复制测试 副本');const newNote=items.find((x:any)=>x.parent===newFolder.id);expect(newNote.title).toBe(child.title);expect(newNote.content).toEqual(child.content);expect(newNote.width).toBe('wide');expect(newNote.pinned).toBe(false);expect(newNote.topPinned||false).toBe(false)
 await page.locator('.tree-row').filter({hasText:'文件夹内原文'}).last().click();await page.getByRole('button',{name:'文档库更多',exact:true}).click();await page.getByRole('dialog',{name:'更多操作',exact:true}).getByRole('button',{name:'创建副本',exact:true}).click()
 await expect(page.getByLabel('文档标题',{exact:true})).toHaveValue('文件夹内原文 副本');await expect(page.locator('.document-frame')).toHaveAttribute('data-page-width','wide');await expect(page.getByRole('textbox',{name:'文档正文'}).locator('strong')).toHaveText('结构原样')
})

test('download submenu supports keyboard and printing isolates light document content',async({page})=>{
 await page.addInitScript(()=>{window.print=function(){const root=window.parent.document;root.documentElement.setAttribute('data-print-title',document.title);root.documentElement.setAttribute('data-print-text',document.body.textContent||'');root.documentElement.setAttribute('data-print-color',getComputedStyle(document.body).color)}})
 await page.goto('/writing');await page.getByRole('button',{name:'新建文档',exact:true}).last().click();await page.getByLabel('文档标题',{exact:true}).fill('打印导出测试');await page.getByRole('textbox',{name:'文档正文'}).fill('打印正文与中文 😀')
 await page.getByRole('button',{name:'切换深色模式',exact:true}).click();await page.getByRole('button',{name:'文档库更多',exact:true}).click();await page.getByRole('button',{name:'下载为',exact:true}).focus();await page.keyboard.press('ArrowRight')
 const sub=page.getByRole('dialog',{name:'下载为',exact:true});await expect(sub).toHaveCSS('width','130px');await expect(sub.getByRole('button',{name:'PDF',exact:true})).toBeFocused();await page.keyboard.press('ArrowDown');await expect(sub.getByRole('button',{name:'导出 Markdown',exact:true})).toBeFocused();await page.keyboard.press('Escape');await expect(sub).toHaveCount(0)
 await page.getByRole('button',{name:'打印',exact:true}).click();await expect(page.locator('html')).toHaveAttribute('data-print-title','打印导出测试');await expect(page.locator('html')).toHaveAttribute('data-print-text','打印导出测试打印正文与中文 😀');await expect(page.locator('html')).toHaveAttribute('data-print-color','rgb(34, 34, 34)');await expect(page.locator('iframe[title="文档打印"]')).toHaveAttribute('sandbox','allow-same-origin allow-modals')
})

test('copy as Markdown copies the whole document or current selection like source',async({page,context})=>{
 await context.grantPermissions(['clipboard-read','clipboard-write'])
 await page.goto('/writing');await page.locator('input[accept=".md,.markdown,.xml"]').setInputFiles({name:'剪贴板范围测试.md',mimeType:'text/markdown',buffer:Buffer.from('**粗体内容** 与普通正文')})
 const body=page.getByRole('textbox',{name:'文档正文'});await body.click();await page.keyboard.press('ArrowRight')
 const copy=async()=>{await page.getByRole('button',{name:'文档库更多',exact:true}).click();await page.getByRole('dialog',{name:'更多操作',exact:true}).getByRole('button',{name:'更多',exact:true}).hover();await page.getByRole('dialog',{name:'更多',exact:true}).getByRole('button',{name:'复制为 Markdown',exact:true}).click();await expect(page.getByRole('status')).toContainText('已复制为 Markdown')}
 await copy();let text=await page.evaluate(()=>navigator.clipboard.readText());expect(text).toContain('# 剪贴板范围测试');expect(text).toContain('**粗体内容**')
 await body.click();await page.keyboard.press('Meta+a');await copy();text=await page.evaluate(()=>navigator.clipboard.readText());expect(text).not.toContain('# 剪贴板范围测试');expect(text).toContain('**粗体内容**');expect(text).toContain('与普通正文')
})

test('source settings appearance uses scoped themes, real preview and theme-specific standard widths',async({page},testInfo)=>{
 await page.setViewportSize({width:1600,height:1000});await page.goto('/writing');await page.getByRole('button',{name:'新建文档',exact:true}).last().click();await page.getByLabel('文档标题',{exact:true}).fill('主题设置测试');await page.getByRole('textbox',{name:'文档正文'}).fill('主题保留正文')
 await page.getByRole('button',{name:'设置',exact:true}).click();await expect(page.getByRole('heading',{name:'外观',exact:true})).toBeVisible();await expect(page.locator('.settings-column')).toHaveCSS('max-width','640px')
 const preview=page.getByLabel('文档主题预览',{exact:true});await expect(preview.locator('h1')).toHaveCSS('font-size','20.28px');const sidebarColor=await page.locator('.settings-sidebar').evaluate(el=>getComputedStyle(el).backgroundColor)
 await page.getByRole('button',{name:'文档主题',exact:true}).click();await expect(page.getByRole('option')).toHaveText(['飞书','Craft','Notion','Obsidian']);await page.getByRole('option',{name:'Notion',exact:true}).click();await expect(preview.locator('h1')).toHaveCSS('font-size','23.4px');await expect(preview.locator('.sample-title')).toHaveCSS('font-size','31.2px');await expect(page.locator('.settings-sidebar')).toHaveCSS('background-color',sidebarColor)
 await page.screenshot({path:testInfo.outputPath('settings-themes.png')});await page.getByRole('button',{name:'返回',exact:false}).last().click();await expect(page.getByLabel('文档标题',{exact:true})).toHaveValue('主题设置测试');await expect(page.locator('.source-document')).toHaveCSS('width','708px');await expect(page.getByRole('textbox',{name:'文档正文'})).toHaveText('主题保留正文')
 await page.keyboard.press('Control+,');await page.getByRole('button',{name:'文档主题',exact:true}).click();await page.getByRole('option',{name:'Obsidian',exact:true}).click();await page.keyboard.press('Escape');await expect(page.locator('.source-document')).toHaveCSS('width','700px')
 await page.reload();await page.getByRole('button',{name:'主题设置测试',exact:true}).first().click();await expect(page.locator('.source-document')).toHaveCSS('width','700px')
 // Wide mode stays 1020px regardless of document theme.
 await page.getByRole('button',{name:'文档库更多',exact:true}).click();await page.getByRole('button',{name:'页宽设置',exact:true}).hover();await page.getByRole('radio',{name:'较宽',exact:true}).click();await expect(page.locator('.source-document')).toHaveCSS('width','1020px')
})

test('system appearance tracks OS changes and interface size and animation preferences persist',async({page})=>{
 await page.emulateMedia({colorScheme:'light'});await page.goto('/writing');await page.getByRole('button',{name:'设置',exact:true}).click()
 await page.getByRole('radiogroup',{name:'外观',exact:true}).getByRole('radio',{name:'跟随系统',exact:true}).click();await expect(page.locator('html')).toHaveAttribute('data-theme','light');await page.emulateMedia({colorScheme:'dark'});await expect(page.locator('html')).toHaveAttribute('data-theme','dark')
 await page.getByRole('radiogroup',{name:'外观',exact:true}).getByRole('radio',{name:'浅色',exact:true}).click();await expect(page.locator('html')).toHaveAttribute('data-theme','light')
 await page.getByRole('radiogroup',{name:'界面字号',exact:true}).getByRole('radio',{name:'大',exact:true}).click();await expect(page.locator('.settings-workspace')).toHaveCSS('font-size','15px')
 await page.getByRole('radiogroup',{name:'动画',exact:true}).getByRole('radio',{name:'克制',exact:true}).click();await page.keyboard.press('Escape');await expect(page.locator('.sidebar')).toHaveCSS('transition-duration','0s');await expect(page.locator('.nav-row').first()).toHaveCSS('font-size','15px')
 await page.reload();await expect(page.locator('html')).toHaveAttribute('data-ui-size','large');await expect(page.locator('html')).toHaveAttribute('data-motion','low');await expect(page.locator('html')).toHaveAttribute('data-theme','light')
})

test('settings save failure keeps editor open and keyboard new creates a fresh untitled document',async({page})=>{
 await page.goto('/writing');await page.getByRole('button',{name:'新建文档',exact:true}).last().click();const body=page.getByRole('textbox',{name:'文档正文'});await page.route('**/api/items/*',route=>route.request().method()==='PUT'?route.fulfill({status:500,contentType:'application/json',body:'{"error":"设置前保存失败"}'}):route.continue());await body.fill('设置前未保存内容');await page.getByRole('button',{name:'设置',exact:true}).click();await expect(page.getByRole('alert')).toContainText('设置前保存失败');await expect(body).toHaveText('设置前未保存内容');await expect(page.locator('.settings-workspace')).toHaveCount(0)
 await page.unroute('**/api/items/*');await page.getByRole('button',{name:'设置',exact:true}).click();await page.getByRole('navigation',{name:'设置分类',exact:true}).getByRole('button',{name:'文档库',exact:true}).click();await expect(page.locator('.library-location[data-active=true] .library-path')).toContainText('myworkstation-e2e.');await page.getByRole('navigation',{name:'设置分类',exact:true}).getByRole('button',{name:'快捷键',exact:true}).click();await expect(page.getByRole('heading',{name:'快捷键',exact:true})).toBeVisible()
 await page.keyboard.press('Control+n');await expect(page.getByLabel('文档标题',{exact:true})).toHaveValue('');await expect(body).toHaveText('')
})

test('theme changes synchronize tabs, preserve thumbnail scale and adapt source dark colors',async({page,context})=>{
 await page.goto('/writing');await page.getByRole('button',{name:'新建文档',exact:true}).last().click();await page.getByLabel('文档标题',{exact:true}).fill('跨窗口主题');await page.getByRole('textbox',{name:'文档正文'}).fill('预览正文')
 await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机');const other=await context.newPage();await other.goto('/writing');await other.getByRole('button',{name:'跨窗口主题',exact:true}).first().click()
 await page.getByRole('button',{name:'设置',exact:true}).click();await page.getByRole('button',{name:'文档主题',exact:true}).click();await page.getByRole('option',{name:'Craft',exact:true}).click();await expect(other.locator('html')).toHaveAttribute('data-document-theme','craft');await expect(other.getByRole('textbox',{name:'文档正文'})).toHaveCSS('font-size','15px')
 await page.getByRole('radiogroup',{name:'外观',exact:true}).getByRole('radio',{name:'深色',exact:true}).click();await expect(other.locator('html')).toHaveAttribute('data-theme','dark');await expect(other.locator('.source-document')).toHaveCSS('background-color','rgb(29, 29, 29)')
 const titleColor=await other.locator('.doc-title').evaluate(el=>getComputedStyle(el).color);expect(titleColor).not.toBe('rgb(0, 0, 0)')
 await other.locator('.nav-row').filter({hasText:'我的文档'}).click();const card=other.locator('.native-document-card[aria-label="跨窗口主题"]');await expect(card.locator('.native-preview-title')).toHaveCSS('font-size','14px');await expect(card.locator('.native-preview-body')).toHaveCSS('font-size','4.2px');await expect(card.locator('.native-preview-body')).toHaveCSS('counter-reset','katexEqnNo 0');await other.close()
})

test('source shortcut recorder rebinds editor commands, removes old defaults, persists and resets',async({page})=>{
 await page.goto('/writing');await page.getByRole('button',{name:'新建文档',exact:true}).last().click();await page.getByLabel('文档标题',{exact:true}).fill('快捷键修改测试');const body=page.getByRole('textbox',{name:'文档正文'});await body.fill('初始文字')
 await page.getByRole('button',{name:'设置',exact:true}).click();await page.getByRole('navigation',{name:'设置分类',exact:true}).getByRole('button',{name:'快捷键',exact:true}).click();await expect(page.locator('.settings-column')).toHaveCSS('max-width','760px')
 await page.getByLabel('搜索快捷键',{exact:true}).fill('Bold');await expect(page.locator('.shortcut-row')).toHaveCount(1);await page.getByRole('button',{name:'更改 加粗',exact:true}).click();await page.keyboard.press('a');await expect(page.getByRole('alert')).toContainText('第一组请包含');await page.keyboard.press('Control+Shift+l');await page.keyboard.press('Enter');await expect(page.locator('[data-shortcut-id="Bold"]')).toContainText('⌃ ⇧ L')
 await page.keyboard.press('Escape');await body.click();await page.keyboard.press('Control+Shift+l');await page.keyboard.type('新键粗体');await expect(body.locator('strong')).toHaveText('新键粗体');await page.keyboard.press('Control+Shift+l');await page.keyboard.press('Control+b');await page.keyboard.type('旧键不能加粗');await expect(body.locator('strong')).not.toContainText('旧键不能加粗')
 await page.getByRole('button',{name:'设置',exact:true}).click();await page.getByRole('navigation',{name:'设置分类',exact:true}).getByRole('button',{name:'快捷键',exact:true}).click();await page.locator('[data-shortcut-id="Bold"]').getByRole('button',{name:'恢复默认',exact:true}).click();await page.keyboard.press('Escape');await body.click();await page.keyboard.press('Control+b');await page.keyboard.type('恢复默认粗体');await expect(body.locator('strong').last()).toHaveText('恢复默认粗体')
})

test('source shortcut sequences report prefix conflicts, cancel cleanly and trigger once across reload',async({page},testInfo)=>{
 await page.goto('/writing');await page.getByRole('button',{name:'设置',exact:true}).click();await page.getByRole('navigation',{name:'设置分类',exact:true}).getByRole('button',{name:'快捷键',exact:true}).click();await page.getByRole('button',{name:'更改 搜索文档',exact:true}).click();await page.keyboard.press('Control+b');await page.keyboard.press('g');await expect(page.locator('.shortcut-recorder')).toContainText('保存后将取消以下快捷键绑定：加粗');await page.screenshot({path:testInfo.outputPath('shortcut-recorder.png')})
 await page.keyboard.press('Backspace');await page.keyboard.press('f');await page.keyboard.press('Enter');await expect(page.locator('[data-shortcut-id="Bold"]')).toContainText('未设置');await page.getByRole('button',{name:'更改 保存文档',exact:true}).click();await page.keyboard.press('Control+Shift+s');await page.keyboard.press('Escape');await expect(page.getByRole('heading',{name:'快捷键',exact:true})).toBeVisible();await expect(page.locator('[data-shortcut-id="Save"] .shortcut-keycap')).toHaveText('⌘ S')
 await page.keyboard.press('Escape');await page.keyboard.press('Control+b');await expect(page.getByRole('dialog',{name:'搜索文档',exact:true})).toHaveCount(0);await page.keyboard.press('f');await expect(page.getByRole('dialog',{name:'搜索文档',exact:true})).toBeVisible();await page.keyboard.press('Escape')
 await page.reload();await expect(page.getByRole('heading',{name:'主页',exact:true})).toBeVisible();await page.keyboard.press('Control+b');await page.keyboard.press('f');await expect(page.getByRole('dialog',{name:'搜索文档',exact:true})).toBeVisible();await page.keyboard.press('Escape');await page.getByRole('button',{name:'设置',exact:true}).click();await page.getByRole('navigation',{name:'设置分类',exact:true}).getByRole('button',{name:'快捷键',exact:true}).click();await page.getByRole('button',{name:'全部恢复默认',exact:true}).click();await page.keyboard.press('Escape');await page.keyboard.press('Control+j');await expect(page.getByRole('dialog',{name:'搜索文档',exact:true})).toBeVisible()
})

test('source shortcut recorder enforces four strokes, removes bindings and preserves native text field input',async({page})=>{
 await page.goto('/writing');await page.getByRole('button',{name:'设置',exact:true}).click();await page.getByRole('navigation',{name:'设置分类',exact:true}).getByRole('button',{name:'快捷键',exact:true}).click();await page.getByRole('button',{name:'更改 保存文档',exact:true}).click();await page.keyboard.press('Control+Shift+s');for(const key of ['a','b','c','d'])await page.keyboard.press(key);await expect(page.getByRole('alert')).toContainText('已达到组合键上限');await page.keyboard.press('Backspace');await page.keyboard.press('Enter');await page.locator('[data-shortcut-id="Save"]').getByRole('button',{name:'移除 保存文档',exact:true}).click();await expect(page.locator('[data-shortcut-id="Save"] .shortcut-keycap')).toHaveText('未设置')
 const filter=page.getByLabel('搜索快捷键',{exact:true});await filter.fill('typing allowed');await filter.press('Control+a');await expect(filter).toHaveValue('typing allowed');await expect(page.getByText('没有匹配的快捷键')).toBeVisible()
})

test('source shortcut help is a 314px page drawer and reflects changed bindings',async({page})=>{
 await page.goto('/writing');await page.getByRole('button',{name:'新建文档',exact:true}).last().click();await page.getByRole('textbox',{name:'文档正文'}).fill('帮助面板保留正文');await page.getByRole('button',{name:'查看快捷键',exact:true}).click();const help=page.getByRole('complementary',{name:'快捷键帮助',exact:true});await expect(help).toHaveCSS('width','314px');await expect(help.getByRole('heading',{name:'Markdown',exact:true})).toBeVisible();await help.getByRole('button',{name:'关闭快捷键帮助',exact:true}).click();await expect(help).toHaveCount(0);await page.keyboard.press('Control+/');await expect(help).toBeVisible();await page.getByRole('button',{name:'设置',exact:true}).click();await page.getByRole('navigation',{name:'设置分类',exact:true}).getByRole('button',{name:'快捷键',exact:true}).click();await page.getByRole('button',{name:'更改 保存文档',exact:true}).click();await page.keyboard.press('Control+Shift+s');await page.keyboard.press('Enter');await page.keyboard.press('Escape');await expect(help.locator('.shortcut-help-row').filter({hasText:'保存文档'}).locator('kbd')).toHaveText('⌃ ⇧ S');await page.keyboard.press('Control+/');await expect(help).toHaveCount(0);await expect(page.getByRole('textbox',{name:'文档正文'})).toHaveText('帮助面板保留正文')
})

test('source code block language picker, caption, wrap, fold and copy persist without mixing chrome into content',async({page,context},testInfo)=>{
 await context.grantPermissions(['clipboard-read','clipboard-write']);await page.goto('/writing');await page.getByRole('button',{name:'新建文档',exact:true}).last().click();await page.getByLabel('文档标题',{exact:true}).fill('源码代码块测试');const body=page.getByRole('textbox',{name:'文档正文'});await body.fill('/');await page.getByRole('listbox',{name:'插入内容',exact:true}).getByRole('option',{name:'代码块',exact:true}).click()
 const block=page.locator('[data-code-node]').last(),code=block.locator('[data-node-view-content]');await code.click();await page.keyboard.insertText('const message = "中文😀";\nconsole.log(message); // 注释')
 await block.hover();await block.getByLabel('代码块名称',{exact:true}).fill('示例代码');await block.getByRole('button',{name:'代码语言 Plain Text',exact:true}).click();const languages=page.getByRole('dialog',{name:'代码语言',exact:true});await expect(languages).toHaveCSS('width','240px');await languages.getByLabel('搜索代码语言',{exact:true}).fill('java');await expect(languages.getByRole('option')).toHaveText(['Java','JavaScript']);await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');await expect(block).toHaveAttribute('data-code-language','JavaScript');await expect(code.locator('.token.keyword')).toHaveText('const');await expect(code.locator('.token.comment')).toHaveText('// 注释')
 await block.hover();await block.getByRole('button',{name:'自动换行',exact:true}).click();await expect(block).toHaveAttribute('data-code-wrap','true');await block.getByRole('button',{name:'复制代码',exact:true}).click();await expect.poll(()=>page.evaluate(()=>navigator.clipboard.readText())).toBe('const message = "中文😀";\nconsole.log(message); // 注释')
 await block.getByRole('button',{name:'折叠代码块',exact:true}).click();await expect(block).toHaveClass(/folded/);await expect(block.locator('pre')).not.toBeVisible();await page.keyboard.press('Control+f');const find=page.getByRole('dialog',{name:'查找和替换',exact:true});await find.getByLabel('文内查找',{exact:true}).fill('message');await expect(block.locator('pre')).toBeVisible();await page.keyboard.press('Escape')
 await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机');await page.reload();await page.getByRole('button',{name:'源码代码块测试',exact:true}).first().click();await expect(block.getByLabel('代码块名称',{exact:true})).toHaveValue('示例代码');await expect(block).toHaveAttribute('data-code-language','JavaScript');await expect(block).toHaveAttribute('data-code-wrap','true');await block.hover();await page.screenshot({path:testInfo.outputPath('code-block.png')})
 await page.getByRole('button',{name:'文档库更多',exact:true}).click();await page.getByRole('button',{name:'下载为',exact:true}).hover();const downloading=page.waitForEvent('download');await page.getByRole('button',{name:'导出 Markdown',exact:true}).click();const fs=await import('node:fs/promises');const markdown=await fs.readFile((await (await downloading).path())!,'utf8');expect(markdown).toContain('```javascript');expect(markdown).toContain('console.log(message)');expect(markdown).not.toContain('复制代码');expect(markdown).not.toContain('示例代码')
})

test('source fenced code aliases, XML metadata, line numbers and read-only controls are preserved',async({page,request})=>{
 await page.goto('/writing');await page.locator('input[accept=".md,.markdown,.xml"]').setInputFiles({name:'代码XML测试.xml',mimeType:'application/xml',buffer:Buffer.from('<title>代码XML测试</title><pre lang="rust" caption="例" wrap="true"><code>fn main() {\n    println!("安全&lt;script&gt;"); // 😀\n}</code></pre>')})
 const block=page.locator('[data-code-node]').last(),code=block.locator('[data-node-view-content]');await expect(block).toHaveAttribute('data-code-language','Rust');await expect(block.getByLabel('代码块名称',{exact:true})).toHaveValue('例');await expect(block.locator('.code-line-numbers span')).toHaveCount(3);await expect(code.locator('.token.function').first()).toHaveText('main');await expect(code).toContainText('安全<script>');await expect(code.locator('script')).toHaveCount(0)
 await page.getByRole('button',{name:'文档模式',exact:true}).click();await page.getByRole('dialog',{name:'更多操作',exact:true}).getByRole('button',{name:'阅读',exact:false}).click();await expect(block.getByLabel('代码块名称',{exact:true})).toHaveAttribute('readonly','');await expect(block.getByRole('button',{name:'代码语言 Rust',exact:true})).toHaveCount(0);await block.hover();await block.getByRole('button',{name:'折叠代码块',exact:true}).click();await expect(block).toHaveClass(/folded/);await block.getByRole('button',{name:'展开代码块',exact:true}).click();await expect(code).toBeVisible()
 await page.getByRole('button',{name:'新建文档',exact:true}).last().click();const body=page.getByRole('textbox',{name:'文档正文'});await body.click();await page.keyboard.type('```pyt ');await expect(page.locator('[data-code-node]')).toHaveAttribute('data-code-language','Python');await page.keyboard.insertText('print("hello")');await page.keyboard.press('Tab');await expect(page.locator('[data-code-node] [data-node-view-content]')).toContainText('    ')
})

async function newTable(page:Page,header=false){
 await page.goto('/writing');await page.getByRole('button',{name:'新建文档',exact:true}).last().click()
 await page.getByLabel('文档标题',{exact:true}).fill('原版表格交互');await format(page,'插入表格')
 const table=page.locator('.writing-area table');await expect(table).toBeVisible()
 if(header){
  await table.hover();await page.getByRole('button',{name:'表格更多操作',exact:true}).click()
  await page.getByRole('menuitemcheckbox',{name:'标题行',exact:true}).click()
 }
 return table
}
test('source table cell toolbar merges, splits, colors and aligns cells with separate undo and persistence',async({page},testInfo)=>{
 const table=await newTable(page);for(let i=0;i<3;i++)await table.locator('tr').nth(1).locator('td').nth(i).getByRole('paragraph').fill(['甲','乙','丙'][i])
 await table.hover();await page.getByRole('button',{name:'选择第 2 行',exact:true}).click();const toolbar=page.getByRole('toolbar',{name:'表格选区工具栏',exact:true});await expect(toolbar).toBeVisible();await expect(toolbar.locator('.source-table-toolbar-row')).toHaveCSS('height','40px');await expect(table.locator('.selectedCell')).toHaveCount(3)
 await toolbar.getByRole('button',{name:'合并单元格',exact:true}).click();await expect(table.locator('tr').nth(1).locator('td')).toHaveCount(1);await expect(table.locator('tr').nth(1).locator('td')).toHaveAttribute('colspan','3');await expect(table.locator('tr').nth(1)).toContainText('甲');await expect(table.locator('tr').nth(1)).toContainText('乙');await expect(table.locator('tr').nth(1)).toContainText('丙')
 await toolbar.getByRole('button',{name:'拆分单元格',exact:true}).click();await expect(table.locator('tr').nth(1).locator('td')).toHaveCount(3);await expect(table.locator('.selectedCell')).toHaveCount(3)
 await toolbar.getByRole('button',{name:'单元格背景颜色',exact:true}).click();const colors=page.getByRole('dialog',{name:'单元格背景颜色',exact:true});await expect(colors).toHaveCSS('width','230px');await expect(colors.getByRole('button')).toHaveCount(17);await colors.getByRole('button',{name:'单元格背景 浅蓝色',exact:true}).click();await expect(table.locator('[data-cell-bg="light-blue"]')).toHaveCount(3)
 await toolbar.getByRole('button',{name:'单元格对齐',exact:true}).click();await page.getByRole('menuitemradio',{name:'居中对齐',exact:true}).click();await expect(table.locator('tr').nth(1).locator('td').first()).toHaveCSS('text-align','center');await toolbar.getByRole('button',{name:'单元格对齐',exact:true}).click();await page.getByRole('menuitemradio',{name:'底部对齐',exact:true}).click();await expect(table.locator('[data-cell-valign="bottom"]')).toHaveCount(3)
 await format(page,'撤销');await expect(table.locator('[data-cell-valign="bottom"]')).toHaveCount(0);await expect(table.locator('[data-cell-bg="light-blue"]')).toHaveCount(3);await format(page,'重做');await expect(table.locator('[data-cell-valign="bottom"]')).toHaveCount(3)
 await table.hover();await page.getByRole('button',{name:'选择第 2 行',exact:true}).click();await toolbar.getByRole('button',{name:'单元格背景颜色',exact:true}).click();await page.screenshot({path:testInfo.outputPath('table-colors.png')});await page.keyboard.press('Escape');await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机');await page.reload();await page.getByRole('button',{name:'原版表格交互',exact:true}).first().click();await expect(table.locator('[data-cell-bg="light-blue"]')).toHaveCount(3);await expect(table.locator('[data-cell-valign="bottom"]')).toHaveCount(3);await expect(table).toContainText('乙')
})
test('source table edge bars select ranges, insert and delete rows and columns and block menu toggles headers',async({page})=>{
 const table=await newTable(page,true);await table.hover();await page.getByRole('button',{name:'在第 2 行前插入行',exact:true}).click();await expect(table.locator('tr')).toHaveCount(4);await page.getByRole('button',{name:'在表格末尾新增列',exact:true}).click();await expect(table.locator('tr').first().locator('th')).toHaveCount(4)
 await page.getByRole('button',{name:'选择第 2 列',exact:true}).click();await page.getByRole('button',{name:'选择第 3 列',exact:true}).click({modifiers:['Shift']});await expect(table.locator('.selectedCell')).toHaveCount(8);await page.getByRole('toolbar',{name:'表格选区工具栏',exact:true}).getByRole('button',{name:'删除列',exact:true}).click();await expect(table.locator('tr').first().locator('th')).toHaveCount(2)
 await page.getByRole('button',{name:'选择第 2 行',exact:true}).click();await page.getByRole('toolbar',{name:'表格选区工具栏',exact:true}).getByRole('button',{name:'删除行',exact:true}).click();await expect(table.locator('tr')).toHaveCount(3)
 await table.hover();await page.getByRole('button',{name:'表格更多操作',exact:true}).click();const menu=page.getByRole('menu',{name:'表格更多操作',exact:true});await expect(menu).toHaveCSS('width','247px');await menu.getByRole('menuitemcheckbox',{name:'标题行',exact:true}).click();await expect(table.locator('th')).toHaveCount(0);await page.getByRole('button',{name:'表格更多操作',exact:true}).click();await menu.getByRole('menuitemcheckbox',{name:'标题列',exact:true}).click();await expect(table.locator('th')).toHaveCount(3);await page.getByRole('button',{name:'表格更多操作',exact:true}).click();await menu.getByRole('menuitem',{name:'均分列宽',exact:true}).click();const widths=await table.locator('col').evaluateAll(cols=>cols.map(x=>(x as HTMLElement).style.width));expect(new Set(widths).size).toBe(1)
 await page.getByRole('button',{name:'文档模式',exact:true}).click();await page.getByRole('dialog',{name:'更多操作',exact:true}).getByRole('button',{name:'阅读',exact:false}).click();await table.hover();await expect(page.locator('[data-table-controls]')).toHaveCount(0)
})
test('source XML table keeps spanning cells, column widths and cell metadata and selected text styles persist',async({page})=>{
 await page.goto('/writing');await page.locator('input[accept=".md,.markdown,.xml"]').setInputFiles({name:'表格XML.xml',mimeType:'application/xml',buffer:Buffer.from('<title>表格XML</title><table><colgroup><col width="120"/><col width="80"/><col width="100"/></colgroup><thead><tr><th background-color="light-gray"><p>A</p></th><th><p>B</p></th><th><p>C</p></th></tr></thead><tbody><tr><td vertical-align="middle" colspan="2" rowspan="2"><p>合并格</p></td><td><p>右边</p></td></tr><tr><td><p>下边</p></td></tr></tbody></table>')})
 const table=page.locator('.writing-area table');await expect(table.locator('tr')).toHaveCount(3);const merged=table.locator('td[colspan="2"]');await expect(merged).toHaveAttribute('rowspan','2');await expect(merged).toHaveAttribute('colwidth','120,80');await expect(merged).toHaveCSS('vertical-align','middle');await expect(table.locator('th').first()).toHaveAttribute('data-cell-bg','light-gray');await expect(table.locator('col').nth(1)).toHaveCSS('width','80px')
 await table.hover();await page.getByRole('button',{name:'选择第 1 行',exact:true}).click();const toolbar=page.getByRole('toolbar',{name:'表格选区工具栏',exact:true});await toolbar.getByRole('button',{name:'粗体',exact:true}).click();await expect(table.locator('th strong')).toHaveCount(3);await toolbar.getByRole('button',{name:'文字颜色和背景',exact:true}).click();await page.getByRole('dialog',{name:'文字颜色和背景',exact:true}).getByRole('button',{name:'文字颜色 红色',exact:true}).click();await expect(table.locator('[data-text-color="red"]')).toHaveCount(3);await toolbar.getByRole('button',{name:'文字颜色和背景',exact:true}).click();await page.getByRole('dialog',{name:'文字颜色和背景',exact:true}).getByRole('button',{name:'文字背景 浅黄色',exact:true}).click();await expect(table.locator('[data-text-highlight="light-yellow"]')).toHaveCount(3);await expect(table.locator('[data-text-color="red"]')).toHaveCount(3)
 await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机');await page.reload();await page.getByRole('button',{name:'表格XML',exact:true}).first().click();await expect(table.locator('[data-text-color="red"]')).toHaveCount(3);await expect(table.locator('th strong')).toHaveCount(3);await expect(table.locator('td[colspan="2"]')).toHaveAttribute('rowspan','2')
})
test('source table copy writes rich HTML and cut waits for the clipboard before deletion and supports undo',async({page,context})=>{
 await context.grantPermissions(['clipboard-read','clipboard-write']);const table=await newTable(page,true);await table.locator('th').first().getByRole('paragraph').fill('表格复制保留内容');await table.hover();await page.getByRole('button',{name:'选择第 1 行',exact:true}).click();await page.getByRole('toolbar',{name:'表格选区工具栏',exact:true}).getByRole('button',{name:'单元格背景颜色',exact:true}).click();await page.getByRole('dialog',{name:'单元格背景颜色',exact:true}).getByRole('button',{name:'单元格背景 浅蓝色',exact:true}).click();await page.getByRole('button',{name:'表格更多操作',exact:true}).click();const menu=page.getByRole('menu',{name:'表格更多操作',exact:true});await menu.getByRole('menuitem',{name:'复制',exact:true}).click();await expect(menu).toHaveCount(0);const data=await page.evaluate(async()=>{const items=await navigator.clipboard.read();return {html:await (await items[0].getType('text/html')).text(),text:await (await items[0].getType('text/plain')).text()}});expect(data.html).toContain('<table');expect(data.html).toContain('data-cell-bg="light-blue"');expect(data.html).not.toContain('var(--background-');expect(data.html).toContain('表格复制保留内容');expect(data.text).toContain('表格复制保留内容');await expect(table).toBeVisible();await page.getByRole('button',{name:'表格更多操作',exact:true}).click();await menu.getByRole('menuitem',{name:'剪切',exact:true}).click();await expect(table).toHaveCount(0);await format(page,'撤销');await expect(table).toContainText('表格复制保留内容')
})
test('source table selected row and column strips drag as groups, keep header positions, cancel and undo atomically',async({page},testInfo)=>{
 const table=await newTable(page,true);await page.getByLabel('文档标题',{exact:true}).fill('表格行列拖动');await expect(page.getByLabel('文档标题',{exact:true})).toHaveValue('表格行列拖动');for(let r=0;r<3;r++)for(let c=0;c<3;c++)await table.locator('tr').nth(r).locator('th,td').nth(c).getByRole('paragraph').fill('ABCDEFGHI'[r*3+c])
 await table.hover();await page.getByRole('button',{name:'选择第 2 行',exact:true}).click();const rowBar=await page.getByRole('button',{name:'选择第 2 行',exact:true}).boundingBox(),rect=await table.boundingBox();await page.mouse.move(rowBar!.x+5,rowBar!.y+rowBar!.height/2);await page.mouse.down();await page.mouse.move(rowBar!.x+5,rect!.y+rect!.height+4,{steps:10});await expect(page.locator('[data-table-line-drag]')).toContainText('共 1 行');await expect(page.locator('[data-table-line-drop]')).toHaveAttribute('data-table-line-drop','3');await page.mouse.up();await expect(page.locator('[data-table-line-drag]')).toHaveCount(0);await expect(table.locator('tr').nth(1)).toHaveText('GHI');await expect(table.locator('tr').nth(2)).toHaveText('DEF');await expect(table.locator('tr').first().locator('th')).toHaveCount(3);await expect(table.locator('tr').nth(2).locator('.selectedCell')).toHaveCount(3)
 await format(page,'撤销');await expect(table.locator('tr').nth(1)).toHaveText('DEF');await expect(table.locator('tr').nth(2)).toHaveText('GHI')
 await table.hover();await page.getByRole('button',{name:'选择第 1 列',exact:true}).click();await page.getByRole('button',{name:'选择第 2 列',exact:true}).click({modifiers:['Shift']});const colBar=await page.getByRole('button',{name:'选择第 1 列',exact:true}).boundingBox(),b=await table.boundingBox();await page.mouse.move(colBar!.x+colBar!.width/2,colBar!.y+5);await page.mouse.down();await page.mouse.move(b!.x+b!.width-1,colBar!.y+5,{steps:12});await expect(page.locator('[data-table-line-drag]')).toContainText('共 2 列');await expect(page.locator('[data-table-line-drop]')).toHaveAttribute('data-table-line-drop','3');await page.screenshot({path:testInfo.outputPath('table-line-drag.png')});await page.keyboard.press('Escape');await page.mouse.up();await expect(table.locator('tr').first()).toHaveText('ABC');await expect(page.locator('[data-table-line-drag]')).toHaveCount(0)
 const again=await page.getByRole('button',{name:'选择第 1 列',exact:true}).boundingBox();await page.mouse.move(again!.x+again!.width/2,again!.y+5);await page.mouse.down();await page.mouse.move(b!.x+b!.width-1,again!.y+5,{steps:12});await expect(page.locator('[data-table-line-drop]')).toHaveAttribute('data-table-line-drop','3');await page.mouse.up();await expect(table.locator('tr').first()).toHaveText('CAB');await expect(table.locator('tr').nth(1)).toHaveText('FDE');await expect(table.locator('tr').first().locator('th')).toHaveCount(3)
 await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机');await page.reload();await page.getByRole('button',{name:'表格行列拖动',exact:true}).first().click();await expect(table.locator('tr').first()).toHaveText('CAB');await expect(table.locator('tr').nth(2)).toHaveText('IGH')
})
test('source table line drag refuses a boundary inside a merged cell',async({page})=>{
 await page.goto('/writing');await page.locator('input[accept=".md,.markdown,.xml"]').setInputFiles({name:'合并表格拖动.xml',mimeType:'application/xml',buffer:Buffer.from('<title>合并表格拖动</title><table><colgroup><col width="120"/><col width="80"/><col width="100"/></colgroup><tbody><tr><td colspan="2"><p>宽格</p></td><td><p>右格</p></td></tr><tr><td><p>A</p></td><td><p>B</p></td><td><p>C</p></td></tr></tbody></table>')})
 const table=page.locator('.writing-area table');await table.hover();await page.getByRole('button',{name:'选择第 3 列',exact:true}).click();const from=await page.getByRole('button',{name:'选择第 3 列',exact:true}).boundingBox(),target=await page.getByRole('button',{name:'选择第 2 列',exact:true}).boundingBox();await page.mouse.move(from!.x+from!.width/2,from!.y+5);await page.mouse.down();await page.mouse.move(target!.x,target!.y+5,{steps:12});await expect(page.locator('[data-table-line-drag]')).toBeVisible();await expect(page.locator('[data-table-line-drop]')).toHaveCount(0);await page.mouse.up();await expect(table.locator('td[colspan="2"]')).toContainText('宽格');await expect(table.locator('tr').last()).toHaveText('ABC')
})
test('source table strip drag scrolls at viewport edges and cancellation leaves stored content untouched',async({page,request})=>{
 const content={type:'doc',content:[{type:'table',content:Array.from({length:40},(_,r)=>({type:'tableRow',content:Array.from({length:3},(_,c)=>({type:r===0?'tableHeader':'tableCell',content:[{type:'paragraph',content:[{type:'text',text:`行${r+1}列${c+1}`}]}]}))}))},{type:'paragraph'}]};const created=await (await request.post('/api/items',{data:{kind:'note',title:'长表格自动滚动',parent:'',text:'长表格',content}})).json()
 await page.goto('/writing');await page.getByRole('button',{name:'长表格自动滚动',exact:true}).first().click();const table=page.locator('.writing-area table');await table.locator('tr').first().hover();await page.getByRole('button',{name:'选择第 1 行',exact:true}).click();const bar=await page.getByRole('button',{name:'选择第 1 行',exact:true}).boundingBox(),pane=page.locator('.document-scroll'),viewport=await pane.boundingBox();await page.mouse.move(bar!.x+5,bar!.y+bar!.height/2);await page.mouse.down();await page.mouse.move(bar!.x+5,viewport!.y+viewport!.height-5,{steps:12});await expect(page.locator('[data-table-line-drag]')).toBeVisible();await expect.poll(()=>pane.evaluate(el=>el.scrollTop)).toBeGreaterThan(80);await page.keyboard.press('Escape');await page.mouse.up();await expect(page.locator('[data-table-line-drag]')).toHaveCount(0);const saved=await (await request.get('/api/items/'+created.id)).json();expect(saved.revision).toBe(created.revision);expect(saved.content).toEqual(content)
})
test('delayed toolbar focus never steals title, search or code caption input chosen later in the frame',async({page})=>{
 await page.goto('/writing');await page.getByRole('button',{name:'新建文档',exact:true}).last().click();const title=page.getByLabel('文档标题',{exact:true}),body=page.getByRole('textbox',{name:'文档正文',exact:true});await body.fill('正文保留');await page.evaluate(()=>{const button=document.querySelector<HTMLButtonElement>('[aria-label="格式工具栏"] [aria-label="任务列表"]')!,title=document.querySelector<HTMLInputElement>('[aria-label="文档标题"]')!;button.focus();button.click();title.focus()});await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));await expect(title).toBeFocused();await title.fill('标题不会进入正文');await expect(body).not.toContainText('标题不会进入正文');await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机');await page.reload();await page.getByRole('button',{name:'标题不会进入正文',exact:true}).first().click();await expect(title).toHaveValue('标题不会进入正文');await expect(body).toContainText('正文保留');await expect(body).not.toContainText('标题不会进入正文')
 await format(page,'代码块');await expect(page.getByLabel('代码块名称',{exact:true})).toBeVisible();await page.evaluate(()=>{const button=document.querySelector<HTMLButtonElement>('[aria-label="格式工具栏"] [aria-label="加粗"]')!;button.focus();button.click();document.querySelector<HTMLInputElement>('[aria-label="代码块名称"]')!.focus()});await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));await expect(page.getByLabel('代码块名称',{exact:true})).toBeFocused();await page.getByLabel('代码块名称',{exact:true}).fill('名称不会进入代码');await expect(page.locator('[data-code-node] [data-node-view-content]')).not.toContainText('名称不会进入代码')
 await page.evaluate(()=>{const button=document.querySelector<HTMLButtonElement>('[aria-label="格式工具栏"] [aria-label="加粗"]')!;button.focus();button.click();document.querySelector<HTMLButtonElement>('.search-trigger')!.click()});const search=page.getByRole('combobox',{name:'搜索文档',exact:true});await expect(search).toBeVisible();await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));await expect(search).toBeFocused();await search.fill('不会进入正文的搜索');await expect(body).not.toContainText('不会进入正文的搜索')
})
test('source sticky table header pins 26px below the viewport, stays editable, clamps to table bottom and remains in reading mode',async({page,request},testInfo)=>{
 const p=(text:string)=>({type:'paragraph',content:[{type:'text',text}]}),content={type:'doc',content:[{type:'table',content:Array.from({length:25},(_,r)=>({type:'tableRow',content:Array.from({length:3},(_,c)=>({type:r===0?'tableHeader':'tableCell',content:[p(`行${r+1}列${c+1}`)]}))}))},...Array.from({length:30},(_,i)=>p('表格后面的正文 '+i))]};const created=await (await request.post('/api/items',{data:{kind:'note',title:'固定表头验证',parent:'',text:'固定表头',content}})).json()
 await page.goto('/writing');await page.getByRole('button',{name:'固定表头验证',exact:true}).first().click();const table=page.locator('.writing-area table'),head=table.locator('th').first(),pane=page.locator('.document-scroll');await expect(table).toHaveAttribute('data-sticky-header','true');const viewport=await pane.boundingBox();await pane.evaluate(el=>el.scrollTop=500);await expect.poll(async()=>Math.round((await head.boundingBox())!.y-viewport!.y)).toBe(26);await head.click();await page.keyboard.press('Meta+ArrowRight');await page.keyboard.insertText('固定后编辑');await expect(head).toContainText('固定后编辑');await expect(table.locator('tr').nth(1)).not.toContainText('固定后编辑');const scrollAfterEdit=await pane.evaluate(el=>el.scrollTop);await page.evaluate(()=>new Promise(resolve=>{let frames=12;const next=()=>--frames?requestAnimationFrame(next):resolve(null);requestAnimationFrame(next)}));expect(await pane.evaluate(el=>el.scrollTop)).toBe(scrollAfterEdit);const second=await table.locator('th').nth(1).boundingBox();await page.mouse.move(second!.x+20,second!.y+20);await expect.poll(async()=>Math.round((await page.getByRole('button',{name:'选择第 1 列',exact:true}).boundingBox())!.y-viewport!.y)).toBe(16);await page.screenshot({path:testInfo.outputPath('table-sticky-header.png')})
 await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机');const stored=await (await request.get('/api/items/'+created.id)).json();expect(JSON.stringify(stored.content)).not.toContain('headerShift');expect(JSON.stringify(stored.content)).not.toContain('table-header-mask');await page.getByRole('button',{name:'文档模式',exact:true}).click();await page.getByRole('dialog',{name:'更多操作',exact:true}).getByRole('button',{name:'阅读',exact:false}).click();await pane.evaluate(el=>el.scrollTop=500);await expect.poll(async()=>Math.round((await head.boundingBox())!.y-(await pane.boundingBox())!.y)).toBe(26);await expect(page.locator('[data-table-controls]')).toHaveCount(0)
 await pane.evaluate(el=>{const t=el.querySelector('table')!;el.scrollTop+=t.getBoundingClientRect().bottom-el.getBoundingClientRect().top-15});await expect.poll(async()=>Math.abs((await head.boundingBox())!.y+(await head.boundingBox())!.height-(await table.boundingBox())!.y-(await table.boundingBox())!.height)).toBeLessThan(1);expect((await head.boundingBox())!.y).toBeLessThan(viewport!.y+26)
})
test('source sticky header is disabled for a first-row cell spanning multiple rows and for a table without a header',async({page})=>{
 await page.goto('/writing');await page.locator('input[accept=".md,.markdown,.xml"]').setInputFiles({name:'跨行表头.xml',mimeType:'application/xml',buffer:Buffer.from('<title>跨行表头</title><table><tr><th rowspan="2"><p>跨行标题</p></th><th><p>另一标题</p></th></tr><tr><td><p>内容</p></td></tr></table><table><tr><td><p>没有标题</p></td></tr></table>')});const tables=page.locator('.writing-area table');await expect(tables).toHaveCount(2);await expect(tables.nth(0)).toHaveAttribute('data-sticky-header','false');await expect(tables.nth(1)).toHaveAttribute('data-sticky-header','false');await expect(page.locator('.table-header-mask:not([hidden])')).toHaveCount(0)
})
test('source table add-below panel cancels without a write and inserts a sibling heading with independent undo',async({page,request})=>{
 const p=(text:string)=>({type:'paragraph',content:[{type:'text',text}]}),content={type:'doc',content:[{type:'table',content:[{type:'tableRow',content:[{type:'tableHeader',content:[p('表头保留')]}]}]},p('后续正文保留')]};const created=await(await request.post('/api/items',{data:{kind:'note',parent:'',title:'下方添加验证',content,text:'表头保留\n后续正文保留'}})).json()
 await page.goto('/writing');await page.getByRole('button',{name:'下方添加验证',exact:true}).first().click();const body=page.getByRole('textbox',{name:'文档正文',exact:true}),table=body.locator('table'),menu=page.getByRole('menu',{name:'表格更多操作',exact:true}),panel=page.getByRole('listbox',{name:'插入内容',exact:true})
 const open=async()=>{await table.hover();await page.getByRole('button',{name:'表格更多操作',exact:true}).click();await menu.getByRole('menuitem',{name:'在下方添加',exact:true}).hover();await expect(panel).toBeVisible()};await open();await expect(panel).toHaveCSS('width','247px');expect((await panel.boundingBox())!.height).toBeLessThanOrEqual(351);await expect(body.locator('h3')).toHaveCount(0);await page.keyboard.press('Escape');await expect(panel).toHaveCount(0);expect((await(await request.get('/api/items/'+created.id)).json()).revision).toBe(created.revision)
 await open();await panel.getByRole('option',{name:'三级标题',exact:true}).click();await expect(panel).toHaveCount(0);await expect(body.locator('h3')).toHaveCount(1);await expect(body.locator(':scope > .tableWrapper + h3')).toHaveCount(1);await format(page,'撤销');await expect(body.locator('h3')).toHaveCount(0);await expect(table).toContainText('表头保留');await format(page,'重做');await expect(body.locator('h3')).toHaveCount(1);await body.locator('h3').click();await page.keyboard.insertText('新增标题');await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机');await page.reload();await page.getByRole('button',{name:'下方添加验证',exact:true}).first().click();await expect(body.locator('h3')).toHaveText('新增标题');await expect(body).toContainText('后续正文保留')
})
test('source add-below size pickers insert the chosen table and up to five columns without changing the original table',async({page},testInfo)=>{
 await page.goto('/writing');await page.getByRole('button',{name:'新建文档',exact:true}).last().click();await page.getByLabel('文档标题',{exact:true}).fill('插入尺寸验证');await format(page,'插入表格');const body=page.getByRole('textbox',{name:'文档正文',exact:true}),original=body.locator('table').first(),panel=page.getByRole('listbox',{name:'插入内容',exact:true}),menu=page.getByRole('menu',{name:'表格更多操作',exact:true})
 const open=async()=>{await original.hover();await page.getByRole('button',{name:'表格更多操作',exact:true}).click();await menu.getByRole('menuitem',{name:'在下方添加',exact:true}).hover();await expect(panel).toBeVisible()};await open();await panel.getByRole('option',{name:'表格',exact:true}).hover();const size=page.getByRole('dialog',{name:'选择表格尺寸',exact:true});await expect(size).toBeVisible();await expect(size).toHaveCSS('width','314px');await expect(size.getByRole('button')).toHaveCount(81);await size.getByRole('button',{name:'2 行 4 列',exact:true}).hover();await expect(size).toContainText('4 x 2');await page.screenshot({path:testInfo.outputPath('table-add-below.png')});await size.getByRole('button',{name:'2 行 4 列',exact:true}).click();await expect(body.locator('table')).toHaveCount(2);await expect(body.locator('table').nth(1).locator('tr')).toHaveCount(2);await expect(body.locator('table').nth(1).locator('tr').first().locator('th,td')).toHaveCount(4);await expect(original.locator('tr')).toHaveCount(3)
 await open();await panel.getByRole('option',{name:'分栏',exact:true}).hover();const columns=page.getByRole('dialog',{name:'选择栏数',exact:true});await expect(columns).toBeVisible();await expect(columns.getByRole('button',{name:'1 栏',exact:true})).toHaveAttribute('aria-disabled','true');await columns.getByRole('button',{name:'1 栏',exact:true}).click({force:true});await expect(columns).toBeVisible();await expect(body.locator('.columns-block')).toHaveCount(0);await columns.getByRole('button',{name:'5 栏',exact:true}).click();await expect(body.locator('.column-block')).toHaveCount(5);await body.locator('.column-block p').last().fill('第五栏正文');await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机');await page.reload();await page.getByRole('button',{name:'插入尺寸验证',exact:true}).first().click();await expect(body.locator('.column-block')).toHaveCount(5);await expect(body.locator('.column-block').last()).toContainText('第五栏正文');await expect(body.locator('table')).toHaveCount(2)
})
test('source generic block menu converts text, aligns it, nests structurally and outdents with following siblings',async({page,request},testInfo)=>{
 const p=(text:string)=>({type:'paragraph',content:[{type:'text',text}]}),created=await(await request.post('/api/items',{data:{kind:'note',title:'通用块操作验证',parent:'',text:'父块 子块 后续',content:{type:'doc',content:[p('父块'),p('子块'),p('后续')]}}})).json();await page.goto('/writing');await page.getByRole('button',{name:'通用块操作验证',exact:true}).first().click();const body=page.getByRole('textbox',{name:'文档正文',exact:true}),menu=page.getByRole('menu',{name:'块更多操作',exact:true})
 const open=async(text:string)=>{await body.getByText(text,{exact:true}).hover();await page.getByRole('button',{name:'块更多操作',exact:true}).click();await expect(menu).toBeVisible()};await open('子块');await expect(menu).toHaveCSS('width','247px');await menu.getByRole('menuitem',{name:'转换为二级标题',exact:true}).click();await expect(body.locator('h2')).toHaveText('子块');await open('子块');await menu.getByRole('menuitem',{name:'缩进和对齐',exact:true}).hover();const indent=page.getByRole('menu',{name:'块缩进和对齐',exact:true});await indent.getByRole('menuitemradio',{name:'居中对齐',exact:true}).click();await expect(body.locator('h2')).toHaveCSS('text-align','center');await open('子块');await menu.getByRole('menuitem',{name:'缩进和对齐',exact:true}).hover();await indent.getByRole('menuitem',{name:'增加缩进',exact:true}).click();await expect(body.locator('[data-type=nested]')).toHaveCount(1);await expect(body.locator('[data-type=nested]>h2')).toHaveText('子块');await expect(body.locator('[data-type=nested]>h2')).toHaveCSS('margin-left','25px');await expect(body.locator('[data-type=nested]>p').first()).toHaveText('父块')
 await open('后续');await menu.getByRole('menuitem',{name:'缩进和对齐',exact:true}).hover();await indent.getByRole('menuitem',{name:'增加缩进',exact:true}).click();await expect(body.locator('[data-type=nested]>p')).toHaveCount(2);await open('子块');await menu.getByRole('menuitem',{name:'缩进和对齐',exact:true}).hover();await indent.getByRole('menuitem',{name:'减少缩进',exact:true}).click();await expect(body.locator('[data-type=nested]>h2')).toHaveText('子块');await expect(body.locator('[data-type=nested]>p')).toHaveText('后续');await expect(body.locator(':scope>p').first()).toHaveText('父块');await open('子块');await menu.getByRole('menuitem',{name:'缩进和对齐',exact:true}).hover();await expect(body).toHaveClass(/ProseMirror-hideselection/);await expect(body.locator('.source-block-selected').first()).toHaveCSS('caret-color','rgba(0, 0, 0, 0)');expect(await body.locator('.source-block-selected').first().evaluate(el=>getComputedStyle(el,'::selection').backgroundColor)).toBe('rgba(0, 0, 0, 0)');await page.screenshot({path:testInfo.outputPath('block-menu-nesting.png')});await page.keyboard.press('Escape');await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机');const saved=await(await request.get('/api/items/'+created.id)).json();expect(saved.content.content[1].type).toBe('sourceNest');await page.reload();await page.getByRole('button',{name:'通用块操作验证',exact:true}).first().click();await expect(body.locator('[data-type=nested]>h2')).toHaveText('子块');await expect(body.locator('[data-type=nested]>p')).toHaveText('后续')
})
test('source empty block plus reuses its paragraph, Tab nests, Shift Tab lifts and table menu can nest under text',async({page,request})=>{
 await page.goto('/writing');await page.getByRole('button',{name:'新建文档',exact:true}).last().click();const body=page.getByRole('textbox',{name:'文档正文',exact:true});await body.locator('p').hover();await page.getByRole('button',{name:'插入块',exact:true}).click();const insert=page.getByRole('listbox',{name:'插入内容',exact:true});await expect(insert).toBeVisible();await insert.getByRole('option',{name:'三级标题',exact:true}).click();await expect(body.locator('h3')).toHaveCount(1);await expect(body.locator(':scope>p')).toHaveCount(0);await body.locator('h3').click();await page.keyboard.insertText('父标题');await page.keyboard.press('Enter');await page.keyboard.insertText('子段落');await page.keyboard.press('Tab');await expect(body.locator('[data-type=nested]>p')).toHaveText('子段落');await page.keyboard.press('Shift+Tab');await expect(body.locator('[data-type=nested]')).toHaveCount(0)
 await format(page,'插入表格');const table=body.locator('table');await table.hover();await page.getByRole('button',{name:'表格更多操作',exact:true}).click();await page.getByRole('menu',{name:'表格更多操作',exact:true}).getByRole('menuitem',{name:'缩进',exact:true}).hover();const menu=page.getByRole('menu',{name:'表格缩进',exact:true});await menu.getByRole('menuitem',{name:'增加缩进',exact:true}).click();await expect(body.locator('[data-type=nested] table')).toHaveCount(1);await table.hover();await page.getByRole('button',{name:'表格更多操作',exact:true}).click();await page.getByRole('menu',{name:'表格更多操作',exact:true}).getByRole('menuitem',{name:'缩进',exact:true}).hover();await menu.getByRole('menuitem',{name:'减少缩进',exact:true}).click();await expect(body.locator('[data-type=nested]')).toHaveCount(0);await expect(table).toBeVisible()
})
test('source block copy and cut retain nested content, failures keep the block, undo restores it and reading hides controls',async({page,context,request})=>{
 await context.grantPermissions(['clipboard-read','clipboard-write']);const p=(text:string)=>({type:'paragraph',content:[{type:'text',text}]}),content={type:'doc',content:[{type:'sourceNest',content:[p('复制父块'),p('复制子块')]},p('保留正文')]};await request.post('/api/items',{data:{kind:'note',title:'块剪贴板验证',parent:'',content,text:'复制父块 复制子块 保留正文'}});await page.goto('/writing');await page.getByRole('button',{name:'块剪贴板验证',exact:true}).first().click();const body=page.getByRole('textbox',{name:'文档正文',exact:true}),menu=page.getByRole('menu',{name:'块更多操作',exact:true});const open=async()=>{await body.getByText('复制父块',{exact:true}).hover();await page.getByRole('button',{name:'块更多操作',exact:true}).click()};await open();await menu.getByRole('menuitem',{name:'颜色',exact:true}).hover();await page.getByRole('dialog',{name:'块颜色',exact:true}).getByRole('button',{name:'文字颜色 蓝色',exact:true}).click();await expect(body.getByText('复制父块',{exact:true})).toHaveAttribute('data-block-color','blue')
 await open();await menu.getByRole('menuitem',{name:'复制',exact:true}).click();await expect(menu).toHaveCount(0);expect(await page.evaluate(()=>navigator.clipboard.readText())).toContain('data-type="nested"');const html=await page.evaluate(async()=>{const items=await navigator.clipboard.read();return (await items[0].getType('text/html')).text()});expect(html).toContain('复制子块');expect(html).not.toContain('var(--color-');expect(html).not.toContain('块更多操作')
 await page.evaluate(()=>{const original=navigator.clipboard.write.bind(navigator.clipboard);Object.assign(window,{restoreBlockClipboard:()=>Object.defineProperty(navigator.clipboard,'write',{value:original,configurable:true})});Object.defineProperty(navigator.clipboard,'write',{value:async()=>{throw new Error('拒绝剪贴板')},configurable:true})});await open();await menu.getByRole('menuitem',{name:'剪切',exact:true}).click();await expect(menu.getByRole('alert')).toContainText('复制失败');await expect(body.getByText('复制父块',{exact:true})).toBeVisible();await page.evaluate(()=>(window as any).restoreBlockClipboard());await menu.getByRole('menuitem',{name:'剪切',exact:true}).click();await expect(body).not.toContainText('复制父块');await expect(body).toContainText('保留正文');await format(page,'撤销');await expect(body.locator('[data-type=nested]')).toContainText('复制子块')
 await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机');await page.getByRole('button',{name:'文档模式',exact:true}).click();await page.getByRole('dialog',{name:'更多操作',exact:true}).getByRole('button',{name:'阅读',exact:false}).click();await body.getByText('复制父块',{exact:true}).hover();await expect(page.getByRole('button',{name:'块更多操作',exact:true})).toHaveCount(0)
})
test('source list item handles nest and lift the selected item and conversion retains siblings',async({page,request})=>{
 const p=(text:string)=>({type:'paragraph',content:[{type:'text',text}]}),li=(text:string)=>({type:'listItem',content:[p(text)]});await request.post('/api/items',{data:{kind:'note',title:'列表块操作验证',parent:'',text:'列表甲 列表乙 列表丙',content:{type:'doc',content:[{type:'bulletList',content:[li('列表甲'),li('列表乙'),li('列表丙')]}]}}});await page.goto('/writing');await page.getByRole('button',{name:'列表块操作验证',exact:true}).first().click();const body=page.getByRole('textbox',{name:'文档正文',exact:true}),menu=page.getByRole('menu',{name:'块更多操作',exact:true});const open=async()=>{await body.getByText('列表乙',{exact:true}).hover();await page.getByRole('button',{name:'块更多操作',exact:true}).click()};await open();await menu.getByRole('menuitem',{name:'缩进和对齐',exact:true}).hover();await page.getByRole('menu',{name:'块缩进和对齐',exact:true}).getByRole('menuitem',{name:'增加缩进',exact:true}).click();await expect(body.locator('li li')).toHaveText('列表乙');await open();await menu.getByRole('menuitem',{name:'缩进和对齐',exact:true}).hover();await page.getByRole('menu',{name:'块缩进和对齐',exact:true}).getByRole('menuitem',{name:'减少缩进',exact:true}).click();await expect(body.locator('li li')).toHaveCount(0);await expect(body.locator('li')).toHaveCount(3);await open();await menu.getByRole('menuitem',{name:'转换为三级标题',exact:true}).click();await expect(body.locator('h3')).toHaveText('列表乙');await expect(body.locator('li')).toHaveCount(2);await expect(body).toContainText('列表甲');await expect(body).toContainText('列表丙');await format(page,'撤销');await expect(body.locator('li')).toHaveCount(3);await expect(body.locator('h3')).toHaveCount(0)
})
test('source block drag reorders a subtree, shows the card and drop line, cancels without saving and undoes once',async({page,request},testInfo)=>{
 const p=(text:string)=>({type:'paragraph',content:[{type:'text',text}]}),content={type:'doc',content:[{type:'sourceNest',content:[p('拖动父块'),p('随行子块')]},p('目标乙'),p('目标丙')]};const created=await(await request.post('/api/items',{data:{kind:'note',title:'正文块拖动验证',parent:'',content,text:'拖动父块 随行子块 目标乙 目标丙'}})).json();await page.goto('/writing');await page.getByRole('button',{name:'正文块拖动验证',exact:true}).first().click();const body=page.getByRole('textbox',{name:'文档正文',exact:true}),handle=page.getByRole('button',{name:'块更多操作',exact:true})
 const start=async()=>{await body.getByText('拖动父块',{exact:true}).hover();const r=await handle.boundingBox();await page.mouse.move(r!.x+r!.width/2,r!.y+13);await page.mouse.down()};await start();const to=await body.getByText('目标丙',{exact:true}).boundingBox();await page.mouse.move(to!.x+8,to!.y+to!.height-2,{steps:12});await expect(page.locator('[data-source-block-drag]')).toBeVisible();await expect(page.locator('[data-block-drop]')).toHaveAttribute('data-block-drop','after');await expect(page.locator('.block-drag-ghost')).toContainText('随行子块');await page.screenshot({path:testInfo.outputPath('block-drag.png')});await page.mouse.up();await expect(body.locator(':scope>p').first()).toHaveText('目标乙');await expect(body.locator(':scope>[data-type=nested]').last()).toContainText('随行子块');await expect(body).toHaveText('目标乙目标丙拖动父块随行子块');await format(page,'撤销');await expect(body).toHaveText('拖动父块随行子块目标乙目标丙');await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机');const before=await(await request.get('/api/items/'+created.id)).json()
 await start();await page.mouse.move(to!.x+8,to!.y+to!.height-2,{steps:12});await expect(page.locator('[data-source-block-drag]')).toBeVisible();await page.keyboard.press('Escape');await page.mouse.up();await expect(page.locator('[data-source-block-drag]')).toHaveCount(0);expect((await(await request.get('/api/items/'+created.id)).json()).revision).toBe(before.revision);await expect(body).toHaveText('拖动父块随行子块目标乙目标丙')
})
test('source multi-block selection moves as a group, deletes complete blocks and restores the group in one undo',async({page,request,context})=>{
 await context.grantPermissions(['clipboard-read','clipboard-write']);const p=(text:string)=>({type:'paragraph',content:[{type:'text',text}]}),content={type:'doc',content:[p('多选甲'),p('多选乙'),p('多选丙')]};await request.post('/api/items',{data:{kind:'note',title:'多块选区验证',parent:'',content,text:'多选甲 多选乙 多选丙'}});await page.goto('/writing');await page.getByRole('button',{name:'多块选区验证',exact:true}).first().click();const body=page.getByRole('textbox',{name:'文档正文',exact:true});const select=async()=>{await body.getByText('多选甲',{exact:true}).click();await page.keyboard.press('Meta+ArrowRight');await page.keyboard.press('Shift+ArrowDown');await expect(body.locator('.source-block-selected')).toHaveCount(2)};await select();await body.getByText('多选甲',{exact:true}).hover();const handle=await page.getByRole('button',{name:'块更多操作',exact:true}).boundingBox(),to=await body.getByText('多选丙',{exact:true}).boundingBox();await page.mouse.move(handle!.x+20,handle!.y+13);await page.mouse.down();await page.mouse.move(to!.x+8,to!.y+to!.height-2,{steps:12});await expect(page.locator('.block-drag-ghost')).toContainText('多选甲');await expect(page.locator('.block-drag-ghost')).toContainText('多选乙');await page.mouse.up();await expect(body).toHaveText('多选丙多选甲多选乙');await format(page,'撤销');await expect(body).toHaveText('多选甲多选乙多选丙');await select();await page.keyboard.press('Meta+c');await expect.poll(()=>page.evaluate(()=>navigator.clipboard.readText())).toContain('多选乙');await page.keyboard.press('Backspace');await expect(body).toHaveText('多选丙');await format(page,'撤销');await expect(body).toHaveText('多选甲多选乙多选丙');await expect(body.locator('.source-block-selected')).toHaveCount(2)
})
test('source block drag enters an expanded parent and columns, protects container restrictions and persists the resulting structure',async({page,request})=>{
 const p=(text:string)=>({type:'paragraph',content:[{type:'text',text}]}),table={type:'table',content:[{type:'tableRow',content:[{type:'tableHeader',content:[p('表格内容')]}]}]},content={type:'doc',content:[p('移入子块'),{type:'sourceNest',content:[p('目标父块'),p('已有子块')]},{type:'columns',content:[{type:'column',content:[p('左栏目标')]},{type:'column',content:[p('右栏目标')]}]},{type:'blockquote',content:[p('引用目标')]},table,p('结束')]};const created=await(await request.post('/api/items',{data:{kind:'note',title:'块容器拖动验证',parent:'',content,text:'块容器拖动'}})).json();await page.goto('/writing');await page.getByRole('button',{name:'块容器拖动验证',exact:true}).first().click();const body=page.getByRole('textbox',{name:'文档正文',exact:true});const drag=async(text:string,to:{x:number;y:number})=>{await body.getByText(text,{exact:true}).hover();const r=await page.getByRole('button',{name:'块更多操作',exact:true}).boundingBox();await page.mouse.move(r!.x+20,r!.y+13);await page.mouse.down();await page.mouse.move(to.x,to.y,{steps:12});await expect(page.locator('[data-source-block-drag]')).toBeVisible()};let target=await body.getByText('目标父块',{exact:true}).boundingBox();await drag('移入子块',{x:target!.x+60,y:target!.y+target!.height-2});await expect(page.locator('[data-block-drop]')).toHaveAttribute('data-block-drop','child');await page.mouse.up();await expect(body.locator('[data-type=nested]>p')).toHaveText(['目标父块','移入子块','已有子块'])
 target=await body.getByText('右栏目标',{exact:true}).boundingBox();await drag('移入子块',{x:target!.x+8,y:target!.y+target!.height-2});await page.mouse.up();await expect(body.locator('.column-block').last()).toContainText('移入子块');await expect(body.locator('.column-block').first()).not.toContainText('移入子块');await body.locator('table').hover();let r=await page.getByRole('button',{name:'表格更多操作',exact:true}).boundingBox();target=await body.getByText('引用目标',{exact:true}).boundingBox();await page.mouse.move(r!.x+9,r!.y+10);await page.mouse.down();await page.mouse.move(target!.x+60,target!.y+target!.height-2,{steps:12});await expect(page.locator('[data-source-block-drag]')).toBeVisible();await expect(page.locator('[data-block-drop]')).toHaveCount(0);await page.mouse.up();await expect(body.locator('blockquote table')).toHaveCount(0);await expect(body.locator('table')).toContainText('表格内容');await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机');const saved=await(await request.get('/api/items/'+created.id)).json();expect(saved.content.content.find((x:any)=>x.type==='columns').content[1].content.some((x:any)=>JSON.stringify(x).includes('移入子块'))).toBe(true);await page.reload();await page.getByRole('button',{name:'块容器拖动验证',exact:true}).first().click();await expect(body.locator('.column-block').last()).toContainText('移入子块')
})
test('source block drag autoscrolls at the page edge and window blur cancels without a content write',async({page,request})=>{
 const content={type:'doc',content:Array.from({length:70},(_,i)=>({type:'paragraph',content:[{type:'text',text:'长正文块 '+i}]}))},created=await(await request.post('/api/items',{data:{kind:'note',title:'块拖动滚动验证',parent:'',content,text:'长正文'}})).json();await page.goto('/writing');await page.getByRole('button',{name:'块拖动滚动验证',exact:true}).first().click();const body=page.getByRole('textbox',{name:'文档正文',exact:true}),pane=page.locator('.document-scroll');await body.getByText('长正文块 0',{exact:true}).hover();const h=await page.getByRole('button',{name:'块更多操作',exact:true}).boundingBox(),v=await pane.boundingBox();await page.mouse.move(h!.x+20,h!.y+13);await page.mouse.down();await page.mouse.move(h!.x+20,v!.y+v!.height-3,{steps:12});await expect(page.locator('[data-source-block-drag]')).toBeVisible();await expect.poll(()=>pane.evaluate(e=>e.scrollTop)).toBeGreaterThan(80);await page.evaluate(()=>window.dispatchEvent(new Event('blur')));await page.mouse.up();await expect(page.locator('[data-source-block-drag]')).toHaveCount(0);const saved=await(await request.get('/api/items/'+created.id)).json();expect(saved.revision).toBe(created.revision);expect(saved.content).toEqual(content)
})
test('source block selection steps from the range edge, skips a parent subtree and enters a trailing line at the end',async({page,request})=>{
 const p=(text:string)=>({type:'paragraph',content:[{type:'text',text}]}),content={type:'doc',content:[p('范围甲'),p('范围乙'),{type:'sourceNest',content:[p('范围父'),p('范围子')]},p('范围末')]};await request.post('/api/items',{data:{kind:'note',title:'块选区键盘验证',parent:'',content,text:'块选区'}});await page.goto('/writing');await page.getByRole('button',{name:'块选区键盘验证',exact:true}).first().click();const body=page.getByRole('textbox',{name:'文档正文',exact:true});await body.getByText('范围乙',{exact:true}).click();await page.keyboard.press('Meta+ArrowLeft');await page.keyboard.press('Shift+ArrowUp');await expect(body.locator('.source-block-selected')).toHaveCount(2);await page.keyboard.press('ArrowDown');await expect(body.locator('.source-block-selected')).toHaveCount(1);await expect(body.locator('.source-block-selected')).toContainText('范围父');await page.keyboard.press('ArrowDown');await expect(body.locator('.source-block-selected')).toHaveText('范围末');await page.keyboard.press('ArrowDown');await expect(body.locator('.source-block-selected')).toHaveCount(0);await expect(body.locator(':scope>p').last()).toHaveText('');await page.keyboard.insertText('尾行输入');await expect(body.locator(':scope>p').last()).toHaveText('尾行输入')
})
test('source heading fold hides its section, persists and allows unfolding in reading mode',async({page,request},testInfo)=>{
 const p=(text:string)=>({type:'paragraph',content:[{type:'text',text}]}),h=(text:string,level=1)=>({type:'heading',attrs:{level},content:[{type:'text',text}]}),created=await(await request.post('/api/items',{data:{kind:'note',title:'标题折叠验证',parent:'',content:{type:'doc',content:[h('章节甲'),p('秘密正文甲'),h('子章节',2),p('秘密正文乙'),h('章节乙'),p('可见正文')]},text:'标题折叠'}})).json();await page.goto('/writing');await page.getByRole('button',{name:'标题折叠验证',exact:true}).first().click();const body=page.getByRole('textbox',{name:'文档正文',exact:true});await body.getByText('秘密正文乙',{exact:true}).click();await body.getByText('章节甲',{exact:true}).hover();const fold=page.getByRole('button',{name:'收起 章节甲',exact:true});await expect(fold).toBeVisible();await expect(fold).toHaveCSS('height','16px');await fold.click();await expect(body.getByText('秘密正文甲',{exact:true})).toBeHidden();await expect(body.getByText('子章节',{exact:true})).toBeHidden();await expect(body.getByText('秘密正文乙',{exact:true})).toBeHidden();await expect(body.getByText('章节乙',{exact:true})).toBeVisible();await expect(body.getByText('可见正文',{exact:true})).toBeVisible();await expect(body.getByText('章节甲',{exact:true})).toHaveAttribute('data-folded','true');await expect(page.getByRole('button',{name:'展开 章节甲',exact:true}).locator('span')).toHaveCSS('transform','matrix(0, -1, 1, 0, 0, 0)');await page.screenshot({path:testInfo.outputPath('heading-fold.png')});await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机');const saved=await(await request.get('/api/items/'+created.id)).json();expect(saved.content.content[0].attrs.folded).toBe(true);await page.reload();await page.getByRole('button',{name:'标题折叠验证',exact:true}).first().click();await expect(body.getByText('秘密正文甲',{exact:true})).toBeHidden();await page.getByRole('button',{name:'文档模式',exact:true}).click();await page.getByRole('dialog',{name:'更多操作',exact:true}).getByRole('button',{name:'阅读',exact:false}).click();await page.getByRole('button',{name:'展开 章节甲',exact:true}).click();await expect(body.getByText('秘密正文甲',{exact:true})).toBeVisible();await expect(body).toHaveAttribute('contenteditable','false');await body.getByText('章节甲',{exact:true}).hover();await expect(page.getByRole('button',{name:'收起 章节甲',exact:true})).toHaveCount(0);await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机');expect((await(await request.get('/api/items/'+created.id)).json()).content.content[0].attrs.folded).toBe(false)
})
test('source folded heading copy, drag and deletion carry its hidden section while the ghost stays collapsed',async({page,request,context})=>{
 await context.grantPermissions(['clipboard-read','clipboard-write']);const p=(text:string)=>({type:'paragraph',content:[{type:'text',text}]}),content={type:'doc',content:[p('可见目标'),{type:'heading',attrs:{level:1,folded:true},content:[{type:'text',text:'折叠章'}]},p('隐藏随行'),{type:'heading',attrs:{level:1},content:[{type:'text',text:'下一章'}]},p('尾部')]};await request.post('/api/items',{data:{kind:'note',title:'折叠随行验证',parent:'',content,text:'折叠随行'}});await page.goto('/writing');await page.getByRole('button',{name:'折叠随行验证',exact:true}).first().click();const body=page.getByRole('textbox',{name:'文档正文',exact:true}),handle=page.getByRole('button',{name:'块更多操作',exact:true}),menu=page.getByRole('menu',{name:'块更多操作',exact:true});await expect(body.getByText('隐藏随行',{exact:true})).toBeHidden();await body.getByText('折叠章',{exact:true}).hover();await handle.click();await menu.getByRole('menuitem',{name:'复制',exact:true}).click();await expect(menu).toHaveCount(0);expect(await page.evaluate(()=>navigator.clipboard.readText())).toContain('隐藏随行');await body.getByText('折叠章',{exact:true}).hover();const r=await handle.boundingBox(),to=await body.getByText('可见目标',{exact:true}).boundingBox();await page.mouse.move(r!.x+20,r!.y+13);await page.mouse.down();await page.mouse.move(to!.x+8,to!.y+1,{steps:12});await expect(page.locator('[data-source-block-drag]')).toBeVisible();await expect(page.locator('.block-drag-ghost')).toContainText('折叠章');await expect(page.locator('.block-drag-ghost')).not.toContainText('隐藏随行');await page.mouse.up();await expect(body.locator(':scope>h1').first()).toHaveText('折叠章');await expect(body.getByText('隐藏随行',{exact:true})).toBeHidden();await expect(body.getByText('可见目标',{exact:true})).toBeHidden();await body.getByText('折叠章',{exact:true}).hover();await handle.click();await menu.getByRole('menuitem',{name:'删除',exact:true}).click();await expect(body).not.toContainText('隐藏随行');await expect(body).toContainText('下一章');await format(page,'撤销');await expect(body).toContainText('隐藏随行');await expect(body.getByText('隐藏随行',{exact:true})).toBeHidden()
})
test('source folding stays outside structural undo and finding hidden content reveals its ancestors',async({page,request})=>{
 const p=(text:string)=>({type:'paragraph',content:[{type:'text',text}]}),h=(text:string)=>({type:'heading',attrs:{level:1},content:[{type:'text',text}]}),content={type:'doc',content:[h('移动折叠章'),p('隐藏命中正文'),h('第二章'),p('最后目标')]};await request.post('/api/items',{data:{kind:'note',title:'折叠历史验证',parent:'',content,text:'折叠历史'}});await page.goto('/writing');await page.getByRole('button',{name:'折叠历史验证',exact:true}).first().click();const body=page.getByRole('textbox',{name:'文档正文',exact:true});await body.getByText('移动折叠章',{exact:true}).hover();const from=await page.getByRole('button',{name:'块更多操作',exact:true}).boundingBox(),to=await body.getByText('最后目标',{exact:true}).boundingBox();await page.mouse.move(from!.x+20,from!.y+13);await page.mouse.down();await page.mouse.move(to!.x+8,to!.y+to!.height-2,{steps:12});await page.mouse.up();await body.getByText('移动折叠章',{exact:true}).hover();await page.getByRole('button',{name:'收起 移动折叠章',exact:true}).click();await format(page,'撤销');await expect(body.locator(':scope>h1').first()).toHaveText('移动折叠章');await expect(body.getByText('移动折叠章',{exact:true})).toHaveAttribute('data-folded','true');await expect(body.getByText('隐藏命中正文',{exact:true})).toBeHidden();await page.keyboard.press('ControlOrMeta+f');const panel=page.getByRole('dialog',{name:'查找和替换',exact:true});await panel.getByRole('textbox',{name:'文内查找',exact:true}).fill('隐藏命中正文');await expect(body.getByText('隐藏命中正文',{exact:true})).toBeVisible();await expect(body.getByText('移动折叠章',{exact:true})).not.toHaveAttribute('data-folded','true')
})
test('source Enter and add-below on a folded heading place new content after its hidden section',async({page,request})=>{
 const p=(text:string)=>({type:'paragraph',content:[{type:'text',text}]}),content={type:'doc',content:[{type:'heading',attrs:{level:2,folded:true},content:[{type:'text',text:'折叠标题'}]},p('隐藏正文'),{type:'bulletList',content:[{type:'listItem',content:[p('隐藏列表尾')]}]}]};await request.post('/api/items',{data:{kind:'note',title:'折叠插入验证',parent:'',content,text:'折叠插入'}});await page.goto('/writing');await page.getByRole('button',{name:'折叠插入验证',exact:true}).first().click();const body=page.getByRole('textbox',{name:'文档正文',exact:true});await body.getByText('折叠标题',{exact:true}).click();await page.keyboard.press('Meta+ArrowRight');await page.keyboard.press('Enter');await expect(body.locator(':scope>h2')).toHaveCount(2);await page.keyboard.insertText('新标题');await expect(body.locator(':scope>h2').last()).toHaveText('新标题');await expect(body.getByText('隐藏列表尾',{exact:true})).toBeHidden();await expect(body.locator(':scope>h2').last()).toBeVisible();await body.getByText('折叠标题',{exact:true}).hover();await page.getByRole('button',{name:'块更多操作',exact:true}).click();await page.getByRole('menu',{name:'块更多操作',exact:true}).getByRole('menuitem',{name:'在下方添加',exact:true}).hover();await page.getByRole('listbox',{name:'插入内容',exact:true}).getByRole('option',{name:'一级标题',exact:true}).click();await page.keyboard.insertText('插入的标题');await expect(body.locator(':scope>h1')).toHaveText('插入的标题');await expect(body.locator(':scope>h1')).toBeVisible();await expect(body.getByText('隐藏列表尾',{exact:true})).toBeHidden()
})

test('source paragraph and list folding hide only descendants and keep sibling blocks visible',async({page,request})=>{
 const p=(text:string)=>({type:'paragraph',content:[{type:'text',text}]}),content={type:'doc',content:[{type:'sourceNest',content:[p('段落父级'),p('段落子级')]},p('段落同级'),{type:'bulletList',content:[{type:'listItem',content:[p('列表父级'),{type:'bulletList',content:[{type:'listItem',content:[p('列表子级')]}]}]},{type:'listItem',content:[p('列表同级')]}]},p('正文结尾')]};const created=await(await request.post('/api/items',{data:{kind:'note',title:'父块折叠验证',parent:'',content,text:'父块折叠'}})).json();await page.goto('/writing');await page.getByRole('button',{name:'父块折叠验证',exact:true}).first().click();const body=page.getByRole('textbox',{name:'文档正文',exact:true});for(const label of ['段落','列表']){await body.getByText(label+'父级',{exact:true}).hover();await page.getByRole('button',{name:'收起 '+label+'父级',exact:true}).click();await expect(body.getByText(label+'子级',{exact:true})).toBeHidden();await expect(body.getByText(label+'同级',{exact:true})).toBeVisible();await page.getByRole('button',{name:'展开 '+label+'父级',exact:true}).click();await expect(body.getByText(label+'子级',{exact:true})).toBeVisible()}await expect(body.getByText('正文结尾',{exact:true})).toBeVisible();await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机');const saved=await(await request.get('/api/items/'+created.id)).json();expect(saved.content.content[0].content[0].attrs.folded).toBe(false);expect(saved.content.content[2].content[0].attrs.folded).toBe(false)
})

test('source mouse text drag selects across paragraphs and native word selection still works',async({page,request})=>{
 const p=(text:string)=>({type:'paragraph',content:[{type:'text',text}]}),created=await(await request.post('/api/items',{data:{kind:'note',title:'文字拖选验证',parent:'',content:{type:'doc',content:[p('alpha first paragraph'),p('beta second paragraph'),p('gamma last paragraph')]},text:'文字拖选'}})).json();await page.goto('/writing');await page.getByRole('button',{name:'文字拖选验证',exact:true}).first().click();const body=page.getByRole('textbox',{name:'文档正文',exact:true}),first=await body.locator('p').first().boundingBox(),last=await body.locator('p').last().boundingBox();await page.mouse.move(first!.x+1,first!.y+first!.height/2);await page.mouse.down();await page.mouse.move(last!.x+55,last!.y+last!.height/2,{steps:12});await page.mouse.up();await expect.poll(()=>body.evaluate((el:any)=>el.editor.state.doc.textBetween(el.editor.state.selection.from,el.editor.state.selection.to,'\n'))).toContain('beta second paragraph');await page.keyboard.press('Backspace');await expect(body).not.toContainText('beta second paragraph');await format(page,'撤销');await expect(body).toContainText('beta second paragraph');await body.getByText('alpha first paragraph',{exact:true}).dblclick({position:{x:20,y:12}});await expect.poll(()=>page.evaluate(()=>getSelection()?.toString())).toBe('alpha');await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机');expect((await(await request.get('/api/items/'+created.id)).json()).text).toContain('beta second paragraph')
})
test('source held text selection autoscrolls at twenty pixel edges and blur or release stops it without saving',async({page,request})=>{
 const created=await(await request.post('/api/items',{data:{kind:'note',title:'文字选区滚动验证',parent:'',content:{type:'doc',content:Array.from({length:100},(_,i)=>({type:'paragraph',content:[{type:'text',text:'拖选正文 '+i}]}))},text:'文字滚动'}})).json();await page.goto('/writing');await page.getByRole('button',{name:'文字选区滚动验证',exact:true}).first().click();const body=page.getByRole('textbox',{name:'文档正文',exact:true}),pane=page.locator('.document-scroll'),first=await body.getByText('拖选正文 0',{exact:true}).boundingBox(),r=await pane.boundingBox();await page.mouse.move(first!.x+2,first!.y+12);await page.mouse.down();await page.mouse.move(first!.x+55,r!.y+r!.height-3,{steps:10});await expect.poll(()=>pane.evaluate(el=>el.scrollTop)).toBeGreaterThan(120);await expect.poll(()=>body.evaluate((el:any)=>el.editor.state.doc.textBetween(el.editor.state.selection.from,el.editor.state.selection.to,'\n'))).toContain('拖选正文 10');await page.evaluate(()=>window.dispatchEvent(new Event('blur')));const stopped=await pane.evaluate(el=>el.scrollTop);await page.mouse.up();await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));expect(await pane.evaluate(el=>el.scrollTop)).toBe(stopped);expect((await(await request.get('/api/items/'+created.id)).json()).revision).toBe(created.revision)
})

test('opening a document resets undo history and cannot undo into another document',async({page,request})=>{
 for(const [title,text] of [['History Alpha','Alpha original'],['History Beta','Beta original']])await request.post('/api/items',{data:{kind:'note',title,parent:'',content:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text}]}]},text}})
 await page.goto('/writing');const body=page.getByRole('textbox',{name:'文档正文',exact:true}),undo=page.getByRole('button',{name:'撤销',exact:true,includeHidden:true})
 await page.getByRole('button',{name:'History Alpha',exact:true}).first().click();await expect(undo).toBeDisabled();await body.locator('p').click();await page.keyboard.press('Meta+ArrowRight');await page.keyboard.insertText(' edited');await expect(undo).toBeEnabled()
 await page.getByRole('button',{name:'History Beta',exact:true}).first().click();await expect(undo).toBeDisabled();await body.locator('p').click();await page.keyboard.press('Meta+z');await expect(body).toHaveText('Beta original');await page.keyboard.insertText(' edited');await format(page,'撤销');await expect(body).toHaveText('Beta original');await expect(undo).toBeDisabled()
})

test('source text selection scrolls in reading mode and stops on mouse release',async({page,request})=>{
 await request.post('/api/items',{data:{kind:'note',title:'Reading text selection',parent:'',reading:true,content:{type:'doc',content:Array.from({length:100},(_,i)=>({type:'paragraph',content:[{type:'text',text:'Read paragraph '+i}]}))},text:'Reading text selection'}})
 await page.goto('/writing');await page.getByRole('button',{name:'Reading text selection',exact:true}).first().click();const body=page.getByRole('textbox',{name:'文档正文',exact:true}),pane=page.locator('.document-scroll');await expect(body).toHaveAttribute('contenteditable','false');const start=await body.getByText('Read paragraph 0',{exact:true}).boundingBox(),r=await pane.boundingBox();await page.mouse.move(start!.x+2,start!.y+12);await page.mouse.down();await page.mouse.move(start!.x+55,r!.y+r!.height-3,{steps:10});await expect.poll(()=>pane.evaluate(el=>el.scrollTop)).toBeGreaterThan(100);await page.mouse.up();const released=await pane.evaluate(el=>el.scrollTop);await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));expect(await pane.evaluate(el=>el.scrollTop)).toBe(released);await expect.poll(()=>page.evaluate(()=>getSelection()?.toString())).toContain('Read paragraph 10')
})

test('source callout menu converts all direct children, shows their common kind and unwraps without nesting text',async({page,request})=>{
 const p=(text:string)=>({type:'paragraph',content:[{type:'text',text}]}),created=await(await request.post('/api/items',{data:{kind:'note',title:'Callout conversion parity',parent:'',content:{type:'doc',content:[{type:'callout',content:[p('First callout line'),p('Second callout line')]},p('Outside line')]},text:'Callout conversion'}})).json();await page.goto('/writing');await page.getByRole('button',{name:'Callout conversion parity',exact:true}).first().click();const body=page.getByRole('textbox',{name:'文档正文',exact:true}),menu=page.getByRole('menu',{name:'块更多操作',exact:true}),open=async()=>{await body.locator('aside').hover({position:{x:5,y:5}});await page.getByRole('button',{name:'块更多操作',exact:true}).click()};await open();await expect(menu.getByRole('menuitem',{name:'转换为引用',exact:true})).toHaveCount(0);await menu.getByRole('menuitem',{name:'转换为二级标题',exact:true}).click();await expect(body.locator('aside h2')).toHaveCount(2);await expect(body.locator('aside .source-nest')).toHaveCount(0);await expect(body.getByText('Outside line',{exact:true})).toBeVisible();await open();await expect(menu.getByRole('menuitem',{name:'转换为二级标题',exact:true})).toHaveAttribute('aria-pressed','true');await menu.getByRole('menuitem',{name:'转换为高亮块',exact:true}).click();await expect(body.locator('aside')).toHaveCount(0);await expect(body.locator(':scope>h2')).toHaveCount(2);await format(page,'撤销');await expect(body.locator('aside h2')).toHaveCount(2);await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机');const saved=await(await request.get('/api/items/'+created.id)).json();expect(saved.content.content[0].type).toBe('callout');expect(saved.content.content[0].content.every((x:any)=>x.type==='heading')).toBe(true)
})
test('source menu wrapping preserves a parent subtree and code conversion releases children with formatting retained outside code',async({page,request})=>{
 const p=(text:string)=>({type:'paragraph',content:[{type:'text',text}]}),created=await(await request.post('/api/items',{data:{kind:'note',title:'Parent conversion parity',parent:'',content:{type:'doc',content:[{type:'sourceNest',content:[{type:'heading',attrs:{level:2},content:[{type:'text',text:'Parent heading',marks:[{type:'bold'}]}]},p('Attached child')]},p('Following sibling')]},text:'Parent conversion'}})).json();await page.goto('/writing');await page.getByRole('button',{name:'Parent conversion parity',exact:true}).first().click();const body=page.getByRole('textbox',{name:'文档正文',exact:true}),menu=page.getByRole('menu',{name:'块更多操作',exact:true}),open=async()=>{await body.getByText('Parent heading',{exact:true}).hover();await page.getByRole('button',{name:'块更多操作',exact:true}).click()};await open();await menu.getByRole('menuitem',{name:'转换为引用',exact:true}).click();await expect(body.locator('blockquote [data-type=nested]')).toContainText('Attached child');await expect(body.locator('blockquote h2 strong')).toHaveText('Parent heading');await format(page,'撤销');await open();await menu.getByRole('menuitem',{name:'转换为代码块',exact:true}).click();await expect(body.locator('[data-code-node]')).toContainText('Parent heading');await expect(body.locator('[data-code-node] strong')).toHaveCount(0);await expect(body.locator(':scope>p').first()).toHaveText('Attached child');await expect(body.locator(':scope>p').last()).toHaveText('Following sibling');await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机');const saved=await(await request.get('/api/items/'+created.id)).json();expect(saved.content.content.slice(0,3).map((x:any)=>x.type)).toEqual(['codeBlock','paragraph','paragraph'])
})

test('source toolbar converts a whole block range into one quote, toggles it out and preserves a multi-block selection',async({page,request})=>{
 const p=(text:string)=>({type:'paragraph',content:[{type:'text',text}]}),created=await(await request.post('/api/items',{data:{kind:'note',title:'Group conversion parity',parent:'',content:{type:'doc',content:[p('Group first'),p('Group second'),p('Group outside')]},text:'Group conversion'}})).json();await page.goto('/writing');await page.getByRole('button',{name:'Group conversion parity',exact:true}).first().click();const body=page.getByRole('textbox',{name:'文档正文',exact:true});await body.getByText('Group second',{exact:true}).click();await page.keyboard.press('Meta+ArrowLeft');await page.keyboard.press('Shift+ArrowUp');await expect(body.locator('.source-block-selected')).toHaveCount(2);await format(page,'引用');await expect(body.locator('blockquote')).toHaveCount(1);await expect(body.locator('blockquote>p')).toHaveCount(2);await expect(body.locator('blockquote')).not.toContainText('Group outside');await expect(body.locator('.source-block-selected')).toHaveCount(2);await format(page,'引用');await expect(body.locator('blockquote')).toHaveCount(0);await expect(body.locator(':scope>p')).toHaveCount(3);await format(page,'撤销');await expect(body.locator('blockquote>p')).toHaveCount(2);await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机');expect((await(await request.get('/api/items/'+created.id)).json()).content.content[0].type).toBe('blockquote')
})
test('source conversion keeps a folded heading when changing rank and resets folding when switching to plain text',async({page,request})=>{
 const created=await(await request.post('/api/items',{data:{kind:'note',title:'Fold conversion parity',parent:'',content:{type:'doc',content:[{type:'heading',attrs:{level:1,folded:true},content:[{type:'text',text:'Folded title'}]},{type:'paragraph',content:[{type:'text',text:'Hidden section'}]}]},text:'Fold conversion'}})).json();await page.goto('/writing');await page.getByRole('button',{name:'Fold conversion parity',exact:true}).first().click();const body=page.getByRole('textbox',{name:'文档正文',exact:true}),menu=page.getByRole('menu',{name:'块更多操作',exact:true}),open=async()=>{await body.getByText('Folded title',{exact:true}).hover();await page.getByRole('button',{name:'块更多操作',exact:true}).click()};await open();await menu.getByRole('menuitem',{name:'转换为二级标题',exact:true}).click();await expect(body.locator('h2')).toHaveAttribute('data-folded','true');await expect(body.getByText('Hidden section',{exact:true})).toBeHidden();await open();await menu.getByRole('menuitem',{name:'转换为正文',exact:true}).click();await expect(body.locator('h2')).toHaveCount(0);await expect(body.getByText('Hidden section',{exact:true})).toBeVisible();await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机');const saved=await(await request.get('/api/items/'+created.id)).json();expect(saved.content.content[0].attrs.folded).toBe(false)
})

test('source undoing a heading to code conversion restores text structure while keeping the reset fold state',async({page,request})=>{
 await request.post('/api/items',{data:{kind:'note',title:'Fold code undo parity',parent:'',content:{type:'doc',content:[{type:'heading',attrs:{level:1,folded:true},content:[{type:'text',text:'Fold code heading'}]},{type:'paragraph',content:[{type:'text',text:'Fold code hidden'}]}]},text:'Fold code undo'}});await page.goto('/writing');await page.getByRole('button',{name:'Fold code undo parity',exact:true}).first().click();const body=page.getByRole('textbox',{name:'文档正文',exact:true});await body.getByText('Fold code heading',{exact:true}).hover();await page.getByRole('button',{name:'块更多操作',exact:true}).click();await page.getByRole('menu',{name:'块更多操作',exact:true}).getByRole('menuitem',{name:'转换为代码块',exact:true}).click();await expect(body.getByText('Fold code hidden',{exact:true})).toBeVisible();await format(page,'撤销');await expect(body.locator(':scope>h1')).toHaveText('Fold code heading');await expect(body.locator(':scope>h1')).not.toHaveAttribute('data-folded','true');await expect(body.getByText('Fold code hidden',{exact:true})).toBeVisible()
})

test('source code conversion uses the last chosen editor language and resets code caption and wrapping',async({page,request})=>{
 const created=await(await request.post('/api/items',{data:{kind:'note',title:'Code conversion language parity',parent:'',content:{type:'doc',content:[{type:'codeBlock',attrs:{language:'Plain Text'},content:[{type:'text',text:'old code'}]},{type:'paragraph',content:[{type:'text',text:'new code'}]}]},text:'Code conversion language'}})).json();await page.goto('/writing');await page.getByRole('button',{name:'Code conversion language parity',exact:true}).first().click();const body=page.getByRole('textbox',{name:'文档正文',exact:true});await body.getByRole('button',{name:'代码语言 Plain Text',exact:true}).click();await page.getByRole('dialog',{name:'代码语言',exact:true}).getByRole('option',{name:'Go',exact:true}).click();await body.getByRole('textbox',{name:'代码块名称',exact:true}).fill('Named code');await body.getByRole('button',{name:'自动换行',exact:true}).click();await body.getByText('new code',{exact:true}).hover();await page.getByRole('button',{name:'块更多操作',exact:true}).click();await page.getByRole('menu',{name:'块更多操作',exact:true}).getByRole('menuitem',{name:'转换为代码块',exact:true}).click();await expect(body.locator('[data-code-node]')).toHaveCount(2);await expect(body.locator('[data-code-node]').last()).toHaveAttribute('data-code-language','Go');await expect(body.getByRole('textbox',{name:'代码块名称',exact:true}).last()).toHaveValue('代码块');await body.locator('[data-code-node]').first().hover({position:{x:5,y:35}});await page.getByRole('button',{name:'块更多操作',exact:true}).click();await page.getByRole('menu',{name:'块更多操作',exact:true}).getByRole('menuitem',{name:'转换为代码块',exact:true}).click();await expect(body.getByRole('textbox',{name:'代码块名称',exact:true}).first()).toHaveValue('代码块');await expect(body.locator('[data-code-node]').first()).toHaveAttribute('data-code-wrap','false');await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机');const saved=await(await request.get('/api/items/'+created.id)).json();expect(saved.content.content.filter((x:any)=>x.type==='codeBlock').every((x:any)=>x.attrs.language==='Go'&&x.attrs.caption===null&&!x.attrs.wrap)).toBe(true)
})

test('source heading keyboard conversion toggles the current type and keeps the caret inside the same text',async({page,request})=>{
 await request.post('/api/items',{data:{kind:'note',title:'Keyboard conversion parity',parent:'',content:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'BeforeAfter'}]}]},text:'Keyboard conversion'}});await page.goto('/writing');await page.getByRole('button',{name:'Keyboard conversion parity',exact:true}).first().click();const body=page.getByRole('textbox',{name:'文档正文',exact:true});await body.locator('p').click();await page.keyboard.press('Meta+ArrowLeft');for(let i=0;i<6;i++)await page.keyboard.press('ArrowRight');await page.keyboard.press('Meta+Alt+3');await expect(body.locator('h3')).toHaveText('BeforeAfter');await page.keyboard.insertText('X');await expect(body.locator('h3')).toHaveText('BeforeXAfter');await page.keyboard.press('Meta+Alt+3');await expect(body.locator('h3')).toHaveCount(0);await expect(body.locator('p')).toHaveText('BeforeXAfter');await page.keyboard.insertText('Y');await expect(body.locator('p')).toHaveText('BeforeXYAfter')
})

test('source formula slash insertion opens a 400px live editor, coalesces changes and leaves the caret after the object',async({page,request},testInfo)=>{
 await page.goto('/writing');await page.getByRole('button',{name:'新建文档',exact:true}).last().click();await page.getByLabel('文档标题',{exact:true}).fill('Formula editing parity');const body=page.getByRole('textbox',{name:'文档正文',exact:true});await body.fill('/公式');await page.getByRole('listbox',{name:'插入内容',exact:true}).getByRole('option',{name:'公式',exact:true}).click();const panel=page.getByRole('dialog',{name:'公式编辑',exact:true}),field=panel.getByRole('textbox',{name:'请输入公式',exact:true});await expect(panel).toHaveCSS('width','400px');await expect(field).toBeFocused();await expect(field).toHaveAttribute('maxlength','10000');await expect(body.locator('[data-type=equation]')).toHaveText('添加 LaTeX 公式');await field.fill('x^2');await expect(body.locator('.katex')).toBeVisible();await expect(body.locator('.katex')).toHaveCSS('font-size','18px');await page.waitForTimeout(800);await field.fill('\\frac{1}{2}');await expect(body.locator('.mfrac')).toBeVisible();await expect(body.locator('[data-type=equation]')).toHaveClass(/selected-equation/);await page.screenshot({path:testInfo.outputPath('equation-editor.png')});await field.press('Escape');await expect(panel).toHaveCount(0);await format(page,'撤销');await expect(body.locator('[data-type=equation]')).toHaveAttribute('data-latex','');await format(page,'重做');await expect(body.locator('[data-type=equation]')).toHaveAttribute('data-latex','\\frac{1}{2}');await body.locator('[data-type=equation]').click();await expect(field).toHaveValue('\\frac{1}{2}');await expect.poll(()=>field.evaluate((el:HTMLTextAreaElement)=>el.selectionEnd-el.selectionStart)).toBe(11);await field.press('Escape');await page.keyboard.insertText(' AFTER');await expect(body).toContainText('AFTER');await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机');const items=await(await request.get('/api/items')).json(),saved=items.find((x:any)=>x.title==='Formula editing parity');expect(saved.content.content[0].content[0].type).toBe('equation');expect(saved.text).toContain('\\frac{1}{2}');await page.reload();await page.getByRole('button',{name:'Formula editing parity',exact:true}).first().click();await expect(body.locator('.mfrac')).toBeVisible()
})
test('source formula editor renders invalid input, permits multiline source and arrow edges exit before or after it',async({page,request})=>{
 await request.post('/api/items',{data:{kind:'note',title:'Formula boundaries parity',parent:'',content:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'Before '},{type:'equation',attrs:{latex:'x'}},{type:'text',text:' After'}]}]},text:'Before x After'}});await page.goto('/writing');await page.getByRole('button',{name:'Formula boundaries parity',exact:true}).first().click();const body=page.getByRole('textbox',{name:'文档正文',exact:true}),panel=page.getByRole('dialog',{name:'公式编辑',exact:true}),field=panel.getByRole('textbox',{name:'请输入公式',exact:true});await body.locator('[data-type=equation]').click();await field.fill('\\notARealCommand{x}');await expect(body.locator('[data-type=equation]')).toContainText('无效公式');await field.fill('x=1');await field.press('Enter');await page.keyboard.insertText('y=2');await expect(body.locator('.display-equation')).toBeVisible();await field.press('ControlOrMeta+a');await field.press('ArrowLeft');await field.press('ArrowLeft');await expect(panel).toHaveCount(0);await page.keyboard.insertText('L');await expect(body).toContainText('Before L');await body.locator('[data-type=equation]').click();await field.press('ControlOrMeta+a');await field.press('ArrowRight');await field.press('ArrowRight');await expect(panel).toHaveCount(0);await page.keyboard.insertText('R');await expect(body).toContainText('R After')
})

test('source equations import from XML and Markdown, export as original LaTeX and stay read only in reading mode',async({page,request})=>{
 await page.goto('/writing');const file=page.locator('input[accept=".md,.markdown,.xml"]');await file.setInputFiles({name:'Formula XML parity.xml',mimeType:'application/xml',buffer:Buffer.from('<title>Formula XML parity</title><p>a<latex>x&lt;1</latex>b</p>')});const body=page.getByRole('textbox',{name:'文档正文',exact:true});await expect(body.locator('[data-type=equation]')).toHaveAttribute('data-latex','x<1');await expect(body.locator('.katex')).toBeVisible();await file.setInputFiles({name:'Formula Markdown parity.md',mimeType:'text/markdown',buffer:Buffer.from('Inline $x^2$ end. Money $5$ stays. Code `$x$`.\n\n$$\n\\begin{align}x&=1\\\\y&=2\\end{align}\n$$')});await expect(body.locator('[data-type=equation]')).toHaveCount(2);await expect(body.locator('code')).toHaveText('$x$');await expect(body).toContainText('Money $5$ stays');await expect(body.locator('[data-type=equation]').last()).toHaveAttribute('data-latex','\\begin{align}x&=1\\\\y&=2\\end{align}');await page.getByRole('button',{name:'文档库更多',exact:true}).click();await page.getByRole('button',{name:'下载为',exact:true}).hover();const download=page.waitForEvent('download');await page.getByRole('dialog',{name:'下载为',exact:true}).getByRole('button',{name:'导出 Markdown',exact:true}).click();const saved=await download,path=await saved.path();const fs=await import('node:fs/promises'),md=await fs.readFile(path!,'utf8');expect(md).toContain('$x^2$');expect(md).toContain('\\begin{align}');expect(md).not.toContain('katex');await page.getByRole('button',{name:'文档模式',exact:true}).click();await page.getByRole('dialog',{name:'更多操作',exact:true}).getByRole('button',{name:'阅读',exact:false}).click();await body.locator('[data-type=equation]').first().click();await expect(page.getByRole('dialog',{name:'公式编辑',exact:true})).toHaveCount(0);await expect(body).toHaveAttribute('contenteditable','false');const items=await(await request.get('/api/items')).json();expect(items.find((x:any)=>x.title==='Formula Markdown parity').text).toContain('\\begin{align}')
})

test('source formula print output includes rendered math and loaded KaTeX fonts without the editing panel',async({page,request})=>{
 await page.addInitScript(()=>{window.print=function(){const root=window.parent.document,math=document.querySelector('.katex');root.documentElement.setAttribute('data-math-print',String(!!math));root.documentElement.setAttribute('data-math-font',math?getComputedStyle(math).fontSize:'none');root.documentElement.setAttribute('data-math-editor',String(!!document.querySelector('.equation-editor')));root.documentElement.setAttribute('data-math-fonts',document.fonts.status)}});await request.post('/api/items',{data:{kind:'note',title:'Formula print parity',parent:'',content:{type:'doc',content:[{type:'paragraph',content:[{type:'equation',attrs:{latex:'\\frac{a}{b}'}}]}]},text:'Formula print'}});await page.goto('/writing');await page.getByRole('button',{name:'Formula print parity',exact:true}).first().click();await page.getByRole('button',{name:'文档库更多',exact:true}).click();await page.getByRole('button',{name:'打印',exact:true}).click();await expect(page.locator('html')).toHaveAttribute('data-math-print','true');await expect(page.locator('html')).toHaveAttribute('data-math-font','18px');await expect(page.locator('html')).toHaveAttribute('data-math-editor','false');await expect(page.locator('html')).toHaveAttribute('data-math-fonts','loaded')
})

test('source formula home preview keeps the same thumbnail scale as other document blocks',async({page,request})=>{
 await request.post('/api/items',{data:{kind:'note',title:'Formula preview parity',parent:'',content:{type:'doc',content:[{type:'paragraph',content:[{type:'equation',attrs:{latex:'\\frac{1}{2}'}}]}]},text:'Preview formula'}});await page.goto('/writing');const card=page.locator('.native-document-card[aria-label="Formula preview parity"]');await expect(card.locator('.source-equation .katex')).toHaveCSS('font-size','5.04px');await expect(card.locator('.native-preview-body')).toHaveCSS('font-size','4.48px');await expect(card.locator('.native-preview-body')).toHaveCSS('counter-reset','katexEqnNo 0')
})

test('multi-capability layout, bitable data monitoring dashboard, custom naming and cross-module linkage',async({page})=>{
 // This journey uses the computer-grouped view's board and decision sub-tabs.
 await page.addInitScript(()=>localStorage.setItem('mws-agent-layout','classic'))
 await page.goto('/')
 await page.getByRole('link', { name: '数据监控', exact: true }).click()
 await expect(page.getByTestId('monitor-view')).toBeVisible()
 await expect(page.getByRole('heading',{name:'数据监控画板',exact:true})).toBeVisible()
 await expect(page.locator('[data-widget-id="mac-mini-temp"]')).toBeVisible()

 await page.getByRole('button', { name: '返回工作台', exact: true }).click()
 await page.getByRole('link', { name: '写作空间', exact: true }).click()
 const header=page.locator('.native-home-header')
 await expect(header.getByRole('button',{name:'实时监控状态胶囊',exact:true})).toHaveCount(0)
 for(const name of ['主页更多','导入文档','新建']){
  await expect(header.getByRole('button',{name,exact:true})).toBeVisible()
 }
 await page.getByRole('button', { name: '返回工作台', exact: true }).click()
 await page.getByRole('link', { name: '数据监控', exact: true }).click()

 // Verify summary strip and inline rename badge button are removed
 await expect(page.locator('.monitor-summary-strip')).toHaveCount(0)
 await expect(page.locator('.widget-rename-badge-btn')).toHaveCount(0)

 // Verify Bitable group tabs: 主机信息 & AI 订阅
 const tablist=page.getByRole('tablist',{name:'监控分组标签栏',exact:true})
 await tablist.getByRole('tab',{name:/主机信息/}).click()
 await expect(page.locator('[data-widget-id="mac-mini-temp"]')).toBeVisible()
 await expect(page.locator('[data-widget-id="mac-mini-fan"]')).toBeVisible()
 await expect(page.locator('[data-widget-id="mac-mini-power"]')).toBeVisible()
 await expect(page.locator('[data-widget-id="ext-disk-temp"]')).toBeVisible()
 await expect(page.locator('[data-widget-id="ext-disk-power"]')).toBeVisible()
 await expect(page.locator('[data-widget-id="deepseek-balance"]')).toHaveCount(0)

 // Free card position drag-move: drag mac-mini-fan before mac-mini-temp
 const fanCard=page.locator('[data-widget-id="mac-mini-fan"]')
 const tempCard=page.locator('[data-widget-id="mac-mini-temp"]')
 const fanBox=await fanCard.boundingBox()
 const tempBox=await tempCard.boundingBox()
 expect(fanBox).toBeTruthy();expect(tempBox).toBeTruthy()
 await page.mouse.move(fanBox!.x+30,fanBox!.y+18)
 await page.mouse.down()
 await page.mouse.move(tempBox!.x+40,tempBox!.y+40,{steps:8})
 await page.mouse.up()
 await expect.poll(async()=>await page.locator('.monitor-widgets-grid > [data-widget-id]').first().getAttribute('data-widget-id')).toBe('mac-mini-fan')

 // Free card width & height editing via corner drag handle and popover
 const seHandle=tempCard.locator('[data-resize-handle="se"]')
 const handleBox=await seHandle.boundingBox()
 expect(handleBox).toBeTruthy()
 await page.mouse.move(handleBox!.x+handleBox!.width/2,handleBox!.y+handleBox!.height/2)
 await page.mouse.down()
 await page.mouse.move(handleBox!.x+80,handleBox!.y+50,{steps:6})
 await page.mouse.up()
 const resizedBox=await tempCard.boundingBox()
 expect(resizedBox!.width).toBeGreaterThan(tempBox!.width+40)
 expect(resizedBox!.height).toBeGreaterThan(tempBox!.height+30)

 // Inline custom naming on external disk temperature widget
 await page.getByRole('button',{name:'重命名 外接磁盘温度',exact:true}).click()
 const renameInput=page.getByRole('textbox',{name:'自定义指标名称',exact:true})
 await renameInput.fill('测试盘 雷电温度')
 await renameInput.press('Enter')
 await expect(page.getByRole('button',{name:'重命名 测试盘 雷电温度',exact:true})).toBeVisible()

 // Switch to AI 订阅 tab and verify DeepSeek balance widget
 await tablist.getByRole('tab',{name:/AI 订阅/}).click()
 await expect(page.locator('[data-widget-id="deepseek-balance"]')).toBeVisible()

 // Switch to Bitable Table View (多维表视图)
 await tablist.getByRole('tab',{name:/全部视图/}).click()
 await page.getByRole('button',{name:'多维表视图',exact:true}).click()
 await expect(page.getByTestId('monitor-bitable')).toBeVisible()
 await expect(page.getByTestId('monitor-bitable')).toContainText('测试盘 雷电温度')
 await expect(page.getByTestId('monitor-bitable')).toContainText('DeepSeek 余额')

 // Switch back to Canvas view and verify Agent diagnosis UI is removed
 await page.getByRole('button',{name:'画板视图',exact:true}).click()
 await expect(page.getByRole('button',{name:/Agent 诊断/})).toHaveCount(0)

 // Switch to Multi-Agent Hub via the workbench
 await page.getByRole('button', { name: '返回工作台', exact: true }).click()
 await page.getByRole('link', { name: '多 Agent', exact: true }).click()
 await expect(page.getByTestId('agent-hub-view')).toBeVisible()
 const chatInput=page.getByRole('textbox',{name:'多 Agent 群聊输入框',exact:true})

 // Dispatch as a Raft-style task with handoff and human-in-the-loop approval
 await chatInput.fill('@deepseek 诊断 测试盘 雷电温度，交接 @codex 生成巡检脚本，记住磁盘阈值为65度')
 await page.getByLabel('作为任务',{exact:true}).check()
 await page.getByLabel('完成前需人工审批',{exact:true}).check()
 await page.getByRole('button',{name:'发送',exact:true}).click()
 const taskChip=page.locator('.aw-task-chip').filter({hasText:'诊断 测试盘 雷电温度'})
 await expect(taskChip).toHaveClass(/in_review/,{timeout:10000})
 const createdTaskNumber=await taskChip.locator('strong').innerText()
 expect(createdTaskNumber).toMatch(/^#\d+$/)
 await expect(taskChip).toContainText('待审核',{timeout:10000})
 await expect(taskChip.locator('.raft-task-owner')).toHaveText('@TestOwner')

 // Open thread, approve task, and verify decision traces + agent memory
 await taskChip.click()
 const threadPane=page.getByRole('complementary',{name:'线程',exact:true})
 await expect(threadPane).toBeVisible()
 await expect(threadPane.locator('.aw-approval-box')).toContainText('Codex CLI 提交了结果')
 await threadPane.getByRole('button',{name:'通过',exact:true}).click()
 await expect(threadPane.locator('.aw-thread-task.done')).toContainText('已完成')
 await page.getByRole('button',{name:'关闭线程',exact:true}).click()
 await page.getByRole('tab',{name:/任务看板/}).click()
 await page.getByRole('button',{name:/List \(列表\)/}).click()
 await expect(page.getByRole('table',{name:'任务列表',exact:true}).getByRole('cell',{name:createdTaskNumber,exact:true})).toBeVisible()
 await page.getByRole('tab',{name:'决策轨迹'}).click()
 await expect(page.getByRole('table',{name:'决策轨迹'})).toContainText('审批通过')
 await page.getByRole('button',{name:'查看 DeepSeek Harness 档案',exact:true}).click()
 const profileDialog=page.getByRole('dialog',{name:'DeepSeek Harness 档案',exact:true})
 await expect(profileDialog).toContainText('记住磁盘阈值为65度')
 await profileDialog.getByRole('button',{name:'编辑显示名称'}).click()
 const editor=page.getByRole('dialog',{name:'编辑显示名称'})
 await expect(editor).toBeVisible()
 await page.keyboard.press('Escape')
 await expect(editor).toBeHidden()
 await expect(profileDialog).toBeVisible()
 await page.keyboard.press('Escape')
 await expect(profileDialog).toBeHidden()
 await page.getByRole('button',{name:'查看 DeepSeek Harness 档案',exact:true}).click()
 await profileDialog.getByRole('tab',{name:'工作区',exact:true}).click()
 await expect(profileDialog).toContainText('MEMORY.md')
 await page.getByRole('button',{name:'关闭档案',exact:true}).click()

 // Switch back to Writing Space and verify Companion Drawer (笔记评论 + 文档评论 + 投递到 Agent 收件箱)
 await page.getByRole('button', { name: '返回工作台', exact: true }).click()
 await page.getByRole('link', { name: '写作空间', exact: true }).click()
 await page.getByRole('button',{name:'新建文档',exact:true}).last().click()
 await page.getByLabel('文档标题',{exact:true}).fill('跨模块联动文档')
 await page.getByRole('switch',{name:'协作与联动抽屉',exact:true}).click()
 await page.getByRole('textbox',{name:'输入评论内容',exact:true}).fill('这是一条黄色虚线笔记批注，请润色措辞')
 await page.getByRole('button',{name:'发布笔记评论',exact:true}).click()
 await expect(page.locator('.comment-card.inline-note')).toContainText('这是一条黄色虚线笔记批注')
 await page.getByRole('button',{name:'投递到 Agent 收件箱',exact:true}).first().click()
 await expect(page.getByRole('complementary',{name:'跨模块协作与联动抽屉',exact:true})).toContainText('已投递到 Agent 收件箱')
})

test('source native equation copy and paste keep plain source, rich structure, marks and a single cut undo',async({page,request,context})=>{
 await context.grantPermissions(['clipboard-read','clipboard-write']);
 await request.post('/api/items',{data:{kind:'note',title:'Equation clipboard parity',parent:'',content:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'Before ',marks:[{type:'bold'}]},{type:'equation',attrs:{latex:'x^2'}},{type:'text',text:' After'}]}]},text:'Before x^2 After'}});
 await page.goto('/writing');
 await page.getByRole('button',{name:'Equation clipboard parity',exact:true}).first().click();
 const body=page.getByRole('textbox',{name:'文档正文',exact:true});
 await body.locator('p').click({position:{x:2,y:12}});
 await page.keyboard.press('Meta+a');
 await page.keyboard.press('Meta+c');expect(await page.evaluate(()=>navigator.clipboard.readText())).toBe('Before x^2 After');
 const html=await page.evaluate(async()=>{const items=await navigator.clipboard.read();return await(await items[0].getType('text/html')).text()});expect(html).toContain('data-latex="x^2"');
 await page.keyboard.press('Meta+ArrowDown');
 await page.keyboard.press('ArrowRight');
 await page.keyboard.press('Enter');
 await page.keyboard.press('Meta+v');
 await expect(body.locator('[data-type=equation]')).toHaveCount(2);
 await expect(body.locator('strong')).toHaveCount(2);
 await format(page,'撤销');
 await expect(body.locator('[data-type=equation]')).toHaveCount(1);
 await format(page,'重做');
 await body.locator('p').last().click({position:{x:2,y:12}});
 await page.keyboard.press('Meta+a'); // Current paragraph.
 await page.keyboard.press('Meta+a'); // Source escalation: the whole document.
 await page.keyboard.press('Meta+x');
 await expect(body.locator('[data-type=equation]')).toHaveCount(0);
 await expect(body).toHaveText('');
 await format(page,'撤销');
 await expect(body.locator('[data-type=equation]')).toHaveCount(2)
})
test('source Markdown equation paste parses inline and display math but plain paste and nonempty targets keep literal markers',async({page,context})=>{
 await context.grantPermissions(['clipboard-read','clipboard-write']);
 await page.goto('/writing');
 await page.getByRole('button',{name:'新建文档',exact:true}).last().click();
 const body=page.getByRole('textbox',{name:'文档正文',exact:true});
 await body.click();
 await page.evaluate(()=>navigator.clipboard.writeText('Inline $x^2$ end. Money $5$ stays.'));
 await page.keyboard.press('Meta+v');
 await expect(body.locator('[data-type=equation]')).toHaveCount(1);
 await expect(body).toContainText('Money $5$ stays.');
 await page.keyboard.press('Meta+ArrowDown');
 await page.keyboard.press('Enter');
 await page.keyboard.insertText('prefix ');
 await page.evaluate(()=>navigator.clipboard.writeText('# Heading $y$'));
 await page.keyboard.press('Meta+v');
 await expect(body.locator('[data-type=equation]')).toHaveCount(2);
 await expect(body.locator('h1')).toHaveCount(0);
 await expect(body.locator('p').last()).toContainText('prefix # Heading');
 await page.keyboard.press('Meta+ArrowDown');
 await page.keyboard.press('Enter');
 await page.evaluate(()=>navigator.clipboard.writeText('$z$ **literal**\n# plain'));
 await page.keyboard.press('Meta+Shift+v');
 await expect(body.locator('[data-type=equation]')).toHaveCount(2);
 await expect(body.locator('strong')).toHaveCount(0);
 await expect(body).toContainText('$z$ **literal**');
 await expect(body.locator('p').last()).toHaveText('# plain');
 await format(page,'撤销');
 await expect(body).not.toContainText('**literal**');
 await page.evaluate(()=>navigator.clipboard.writeText('$$\n\\frac{a}{b}\n$$'));
 await page.keyboard.press('Meta+v');
 await expect(body.locator('[data-type=equation]')).toHaveCount(3);
 await expect(body.locator('.mfrac')).toBeVisible()
})

test('source rich equation clipboard falls back to HTML, stays plain in code and preserves the destination table cell',async({page,request,context})=>{
 await context.grantPermissions(['clipboard-read','clipboard-write'])
 const p=(text:string)=>({type:'paragraph',content:text?[{type:'text',text}]:[]}),create=async(title:string,content:any[])=>(await(await request.post('/api/items',{data:{kind:'note',title,parent:'',content:{type:'doc',content},text:title}})).json())
 await create('Equation rich source',[{type:'paragraph',content:[{type:'text',text:'Before ',marks:[{type:'bold'}]},{type:'equation',attrs:{latex:'x^2'}},{type:'text',text:' After'}]}]);const dest=await create('Equation rich destination',[p('TARGET'),{type:'codeBlock',content:[]},{type:'table',content:[{type:'tableRow',content:[{type:'tableCell',content:[p('Cell')]},{type:'tableCell',content:[p('Other')]}]}]}])
 await page.goto('/writing');await page.getByRole('button',{name:'Equation rich source',exact:true}).first().click();const body=page.getByRole('textbox',{name:'文档正文',exact:true});await body.locator('p').click({position:{x:2,y:12}});await page.keyboard.press('Meta+a');await page.keyboard.press('Meta+c');await page.getByRole('button',{name:'Equation rich destination',exact:true}).first().click();await body.locator('.code-editable').click();await page.keyboard.press('Meta+v');await expect(body.locator('.code-editable')).toHaveText('Before x^2 After');await expect(body.locator('[data-type=equation]')).toHaveCount(0);await body.getByText('Cell',{exact:true}).click();await page.keyboard.press('Meta+ArrowRight');await page.keyboard.press('Meta+v');await expect(body.locator('td').first().locator('[data-type=equation]')).toHaveCount(1);await expect(body.locator('td').last()).toHaveText('Other');await expect(body.locator('table td')).toHaveCount(2)
 await page.evaluate(()=>navigator.clipboard.write([new ClipboardItem({'text/plain':new Blob(['external approximation'],{type:'text/plain'}),'text/html':new Blob(['<p><strong>HTML before</strong> <span data-type="equation" data-latex="y^3"></span></p>'],{type:'text/html'})})]));await body.getByText('TARGET',{exact:true}).click();await page.keyboard.press('Meta+ArrowRight');await page.keyboard.press('Meta+v');await expect(body.locator(':scope>p [data-type=equation]')).toHaveAttribute('data-latex','y^3');await expect(body.locator(':scope>p strong')).toHaveText('HTML before');await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机');const saved=await(await request.get('/api/items/'+dest.id)).json();expect(JSON.stringify(saved.content)).toContain('y^3')
})
test('source asynchronous plain paste cancels when focus or document content changes',async({page})=>{
 await page.goto('/writing');await page.getByRole('button',{name:'新建文档',exact:true}).last().click();const body=page.getByRole('textbox',{name:'文档正文',exact:true});await body.fill('original');await page.evaluate(()=>Object.defineProperty(navigator.clipboard,'readText',{configurable:true,value:()=>new Promise<string>(resolve=>(window as any).__resolvePlain=resolve)}));await body.click();await page.keyboard.press('Meta+Shift+v');await expect.poll(()=>page.evaluate(()=>typeof (window as any).__resolvePlain)).toBe('function');await page.getByLabel('文档标题',{exact:true}).fill('Paste focus protection');await page.evaluate(()=>{(window as any).__resolvePlain('must not paste');(window as any).__resolvePlain=null});await expect(body).toHaveText('original');await body.click();await page.keyboard.press('Meta+ArrowRight');await page.keyboard.press('Meta+Shift+v');await expect.poll(()=>page.evaluate(()=>typeof (window as any).__resolvePlain)).toBe('function');await page.keyboard.insertText(' typed');await page.evaluate(()=>(window as any).__resolvePlain('late clipboard'));await expect(body).toHaveText('original typed');await expect(body).not.toContainText('clipboard')
})

test('source reading mode copies equation source but rejects cut and paste without changing the saved note',async({page,request,context})=>{
 await context.grantPermissions(['clipboard-read','clipboard-write']);const created=await(await request.post('/api/items',{data:{kind:'note',title:'Read equation clipboard parity',reading:true,parent:'',content:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'Before '},{type:'equation',attrs:{latex:'x^2'}},{type:'text',text:' After'}]}]},text:'Before x^2 After'}})).json();await page.goto('/writing');await page.getByRole('button',{name:'Read equation clipboard parity',exact:true}).first().click();const body=page.getByRole('textbox',{name:'文档正文',exact:true});await expect(body).toHaveAttribute('contenteditable','false');await body.locator('p').click({position:{x:2,y:12}});await page.keyboard.press('Meta+a');await page.keyboard.press('Meta+c');expect(await page.evaluate(()=>navigator.clipboard.readText())).toBe('Before x^2 After');await page.keyboard.press('Meta+x');await expect(body.locator('[data-type=equation]')).toHaveCount(1);await page.evaluate(()=>navigator.clipboard.writeText('$replacement$'));await page.keyboard.press('Meta+v');await expect(body.locator('[data-type=equation]')).toHaveAttribute('data-latex','x^2');const saved=await(await request.get('/api/items/'+created.id)).json();expect(saved.revision).toBe(created.revision);expect(saved.content).toEqual(created.content)
})
test('source display equation clipboard text takes priority over unrelated rich HTML',async({page,context})=>{
 await context.grantPermissions(['clipboard-read','clipboard-write']);await page.goto('/writing');await page.getByRole('button',{name:'新建文档',exact:true}).last().click();const body=page.getByRole('textbox',{name:'文档正文',exact:true});await body.click();await page.evaluate(()=>navigator.clipboard.write([new ClipboardItem({'text/plain':new Blob(['$$\n\\frac{a}{b}\n$$'],{type:'text/plain'}),'text/html':new Blob(['<p><strong>Unrelated HTML representation</strong></p>'],{type:'text/html'})})]));await page.keyboard.press('Meta+v');await expect(body.locator('[data-type=equation]')).toHaveAttribute('data-latex','\\frac{a}{b}');await expect(body).not.toContainText('Unrelated HTML');await expect(body.locator('strong')).toHaveCount(0)
})


test('integrated link panel preserves marked labels, edits URLs and protects reading mode',async({page,request})=>{
 await request.post('/api/items',{data:{kind:'note',title:'Link integration check',parent:'',content:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'Marked label',marks:[{type:'bold'}]}]}]}}})
 await page.goto('/writing');await page.locator('.tree-row').filter({hasText:'Link integration check'}).click()
 const body=page.getByRole('textbox',{name:'文档正文'});await body.click();await page.keyboard.press('ControlOrMeta+a')
 await format(page,'链接');await expect(page.locator('#link-text')).toHaveCount(0);await page.locator('#link-url').fill('example.com');await page.locator('#link-confirm').click()
 const link=body.locator('a');await expect(link).toHaveAttribute('href','http://example.com');await expect(link.locator('strong')).toHaveText('Marked label')
 await link.hover();await page.locator('#lc-edit').click();await expect(page.locator('#link-text')).toHaveValue('Marked label');await page.locator('#link-url').fill('example.org');await page.locator('#link-confirm').click();await expect(link).toHaveAttribute('href','http://example.org');await expect(link.locator('strong')).toHaveText('Marked label')
 await body.click();await page.keyboard.press('ControlOrMeta+a');await format(page,'链接');await expect(page.locator('#link-text')).toHaveCount(0);await page.locator('#link-url').fill('https://example.net');await page.locator('#link-confirm').click();await page.keyboard.type('Z');await expect(body).toContainText('Marked labelZ')
 await page.getByRole('button',{name:'文档模式',exact:true}).click();await page.getByRole('dialog',{name:'更多操作',exact:true}).getByRole('button',{name:'阅读',exact:false}).click();await link.hover();await expect(page.locator('#link-card')).toBeVisible();await expect(page.locator('#lc-edit')).toHaveCount(0);await expect(page.locator('#lc-remove')).toHaveCount(0)
})

test('integrated mention popup inserts a mouse or keyboard choice and survives reload',async({page,request})=>{
 const target=await(await request.post('/api/items',{data:{kind:'note',title:'Mentiontarget integration',parent:''}})).json()
 await request.post('/api/items',{data:{kind:'note',title:'Mention origin integration',parent:''}})
 await page.goto('/writing');await page.locator('.tree-row').filter({hasText:'Mention origin integration'}).click();const body=page.getByRole('textbox',{name:'文档正文'})
 await body.fill('@Mentiontarget');await expect(page.locator('#mention-box')).toBeVisible();await page.locator('.qm-mention-row').filter({hasText:'Mentiontarget integration'}).click();await expect(body.locator('[data-doc-id]')).toHaveAttribute('data-doc-id',target.id)
 await body.press('End');await page.keyboard.type(' @Mentiontarget');await expect(page.locator('#mention-box')).toBeVisible();await page.keyboard.press('Enter');await expect(body.locator('[data-doc-id]')).toHaveCount(2)
 await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机');await page.reload();await page.locator('.tree-row').filter({hasText:'Mention origin integration'}).click();await expect(body.locator('[data-doc-id]')).toHaveCount(2)
})


test('integrated emoji picker saves document icons and reference confirmation changes only after acceptance',async({page,request})=>{
 const target=await(await request.post('/api/items',{data:{kind:'note',title:'Icon refs target',parent:''}})).json()
 const item=await(await request.post('/api/items',{data:{kind:'note',title:'Icon refs integration',parent:'',content:{type:'doc',content:[{type:'paragraph',content:[{type:'docLink',attrs:{docId:target.id,title:'Icon refs target'}}]}]}}})).json()
 await page.goto('/writing');await page.locator('.tree-row').filter({hasText:'Icon refs integration'}).click()
 await page.getByRole('button',{name:'添加图标',exact:true}).click();await expect(page.locator('#emoji-picker')).toBeVisible();await page.locator('.qm-emoji-cell').first().click();await expect(page.getByRole('button',{name:'文档图标',exact:true})).toBeVisible()
 await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机');expect((await(await request.get('/api/items/'+item.id)).json()).icon).toBeTruthy()
 await page.getByRole('button',{name:'隐藏引用列表',exact:true}).click();await expect(page.locator('#confirm-modal')).toBeVisible();await page.locator('#confirm-cancel').click();await expect(page.getByRole('button',{name:'隐藏引用列表',exact:true})).toBeVisible()
 await page.getByRole('button',{name:'隐藏引用列表',exact:true}).click();await page.locator('#confirm-ok').click();await expect(page.getByRole('button',{name:'隐藏引用列表',exact:true})).toHaveCount(0)
 await expect.poll(async()=>(await(await request.get('/api/items/'+item.id)).json()).refsHidden).toBe(true)
})

test('integrated trash confirmation cancels safely and accepts restore or permanent deletion',async({page,request})=>{
 const item=await(await request.post('/api/items',{data:{kind:'note',title:'Trash confirmation integration',parent:''}})).json()
 await request.post('/api/trash',{data:{action:'delete',ids:[item.id]}})
 await page.goto('/writing');await page.getByRole('button',{name:'回收站',exact:true}).click()
 await page.locator('#trash-more-'+item.id).click();await page.locator('#tm-restore').click();await expect(page.locator('#confirm-modal')).toBeVisible();await page.locator('#confirm-cancel').click();expect((await(await request.get('/api/items/'+item.id)).json()).deleted).toBe(true)
 await page.locator('#trash-more-'+item.id).click();await page.locator('#tm-restore').click();await page.locator('#confirm-ok').click();await expect.poll(async()=>(await(await request.get('/api/items/'+item.id)).json()).deleted).toBe(false)
 await request.post('/api/trash',{data:{action:'delete',ids:[item.id]}});await page.reload();await page.getByRole('button',{name:'回收站',exact:true}).click();await page.locator('#trash-more-'+item.id).click();await page.locator('#tm-purge').click();await expect(page.locator('#confirm-modal')).toContainText('无法恢复');await page.locator('#confirm-cancel').click();expect((await request.get('/api/items/'+item.id)).status()).toBe(200)
 await page.locator('#trash-more-'+item.id).click();await page.locator('#tm-purge').click();await page.locator('#confirm-ok').click();await expect.poll(async()=>(await request.get('/api/items/'+item.id)).status()).toBe(404)
})

// Alt+F10 is the keyboard entry to the contextual formatting toolbar.
async function format(page:import('@playwright/test').Page,label:string){
 const toolbar=page.getByRole('toolbar',{name:'格式工具栏',exact:true})
 if(!await toolbar.isVisible()){await page.getByRole('textbox',{name:'文档正文',exact:true}).focus();await page.keyboard.press('Alt+F10')}
 await toolbar.getByRole('button',{name:label,exact:true}).click()
}
