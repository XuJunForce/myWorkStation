import {test,expect} from '@playwright/test'
import {mkdtemp,rm,readFile,realpath} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

test('document libraries can be added, switched and removed without deleting files',async({page},testInfo)=>{
 const directory=await realpath(await mkdtemp(join(tmpdir(),'mws-library-ui-')))
 try {
  await page.goto('/settings/library')
  await expect(page.getByText('当前使用',{exact:true})).toBeVisible()
  await page.getByRole('button',{name:'添加位置',exact:true}).click()
  await page.getByLabel('文件夹路径',{exact:true}).fill(directory)
  await page.getByRole('button',{name:'添加',exact:true}).click()
  await expect(page.getByText(directory,{exact:true})).toBeVisible()
  await page.screenshot({path:testInfo.outputPath('libraries-light.png')})
  await page.getByRole('button',{name:'使用文档库 '+directory,exact:true}).click()
  await page.waitForLoadState('networkidle')
  await expect(page.locator('.library-location[data-active=true]')).toContainText(directory)
  const created=await page.request.post('/api/items',{data:{kind:'note',title:'独立文档库测试'}})
  expect(created.status()).toBe(201)
  await page.reload()
  await expect(page.locator('.library-location[data-active=true]')).toContainText(directory)
  await page.getByRole('navigation',{name:'设置分类'}).getByRole('button',{name:'外观',exact:true}).click()
  await page.getByRole('radio',{name:'深色',exact:true}).click()
  await page.getByRole('navigation',{name:'设置分类'}).getByRole('button',{name:'文档库',exact:true}).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark')
  await expect(page.locator('.library-location[data-active=true]')).toContainText(directory)
  await page.screenshot({path:testInfo.outputPath('libraries-dark.png')})
  await page.getByRole('button',{name:/使用文档库 /}).click()
  await page.waitForLoadState('networkidle')
  await expect(page.locator('.library-location[data-active=true]')).not.toContainText(directory)
  const items=await (await page.request.get('/api/items')).json()
  expect(items.some((x:{title:string})=>x.title==='独立文档库测试')).toBe(false)
  await page.getByRole('button',{name:'移除文档库 '+directory,exact:true}).click()
  await expect(page.getByText(directory,{exact:true})).toHaveCount(0)
  expect(await readFile(join(directory,'library.json'),'utf8')).toContain('独立文档库测试')
 }finally {await rm(directory,{recursive:true,force:true})}
})

test('folder and disk picker modal browses disks, creates folders and adheres to Apple dark style',async({page},testInfo)=>{
 const testRoot=await realpath(await mkdtemp(join(tmpdir(),'mws-picker-test-')))
 try {
  await page.goto('/settings/library')
  await expect(page.getByText('当前使用',{exact:true})).toBeVisible()
  await page.getByRole('button',{name:'添加位置',exact:true}).click()

  // Verify modal elements
  const modal=page.locator('.folder-picker-modal')
  await expect(modal).toBeVisible()
  await expect(modal.getByRole('heading',{name:'选择文档库位置'})).toBeVisible()
  await expect(modal.getByText('磁盘与卷宗')).toBeVisible()
  await expect(modal.getByText('常用位置')).toBeVisible()

  // Verify screenshot in light mode
  await page.screenshot({path:testInfo.outputPath('folder-picker-light.png')})

  // Enter test directory directly
  await page.getByLabel('文件夹路径',{exact:true}).fill(testRoot)

  // Test creating new subfolder via modal button
  await page.getByRole('button',{name:'新建文件夹',exact:true}).click()
  await expect(page.getByPlaceholder('文件夹名称')).toBeVisible()
  await page.getByPlaceholder('文件夹名称').fill('我的新知识库')
  await page.getByRole('button',{name:'创建',exact:true}).click()

  // Switch to dark theme to verify dark styling
  await page.locator('.folder-picker-close-btn').click()
  await page.getByRole('navigation',{name:'设置分类'}).getByRole('button',{name:'外观',exact:true}).click()
  await page.getByRole('radio',{name:'深色',exact:true}).click()
  await page.getByRole('navigation',{name:'设置分类'}).getByRole('button',{name:'文档库',exact:true}).click()
  await expect(page.getByText('当前使用',{exact:true})).toBeVisible()
  await page.getByRole('button',{name:'添加位置',exact:true}).click()

  // Verify modal in dark mode
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark')
  await expect(page.locator('.folder-picker-modal')).toBeVisible()
  await expect(modal.getByRole('complementary', { name: '磁盘与常用位置' }).getByRole('button', { name: 'Macintosh HD' })).toBeVisible()
  await page.screenshot({path:testInfo.outputPath('folder-picker-dark.png')})

  // Select newly created folder and add
  const newDirPath=join(testRoot,'我的新知识库')
  await page.getByLabel('文件夹路径',{exact:true}).fill(newDirPath)
  await page.getByRole('button',{name:'添加',exact:true}).click()

  // Verify added
  await expect(page.getByText(newDirPath,{exact:true})).toBeVisible()
 }finally {await rm(testRoot,{recursive:true,force:true})}
})
