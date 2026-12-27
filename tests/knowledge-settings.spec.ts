import {test,expect} from '@playwright/test'

const status={state:'ready',embeddingModel:'qwen3-embedding:8b',embeddingReady:true,ollamaError:'',total:10,indexed:4,pending:6,syncing:true,progress:'正在索引：开始指南',error:'',autoSync:true}

test('knowledge settings show live indexing progress and open the workspace',async({page})=>{
 let current={...status,images:{total:18,indexed:7,running:true}}
 await page.route('**/api/knowledge',route=>route.fulfill({json:current}))
 await page.route('**/api/knowledge/session',route=>route.fulfill({status:503,json:{error:'Open WebUI 正在启动，请稍候'}}))
 await page.goto('/writing')
 await page.getByRole('button',{name:'设置',exact:true}).click()
 const nav=page.getByRole('navigation',{name:'设置分类'})
 const group=nav.getByRole('button',{name:'知识问答',exact:true})
 await group.focus();await page.keyboard.press('ArrowRight')
 await nav.getByRole('button',{name:'知识库索引',exact:true}).click()
 await expect(page.locator('.settings-breadcrumb')).toHaveText('设置知识问答')
 const progress=page.getByRole('progressbar',{name:'知识库索引进度'})
 await expect(progress).toHaveAttribute('value','4')
 await expect(progress).toHaveAttribute('max','10')
 await expect(page.getByRole('status')).toHaveText('正在索引：开始指南')
 await expect(page.getByText('40%',{exact:true})).toBeVisible()
 await expect(page.getByText('7 / 18 张',{exact:true})).toBeVisible()
 current={...status,indexed:10,pending:0,syncing:false,progress:'同步完成',images:{total:18,indexed:18,running:false}}
 await expect(progress).toHaveAttribute('value','10',{timeout:10000})
 await expect(page.getByText('索引已完成',{exact:true})).toBeVisible()
 await expect(page.getByText('18 / 18 张',{exact:true})).toBeVisible()
 await page.getByRole('button',{name:'打开知识问答',exact:true}).click()
 await expect(page).toHaveURL(/\/knowledge$/)
})

test('knowledge settings recover from a failed request and show empty and error states',async({page},testInfo)=>{
 let failing=true
 let current={...status,total:0,indexed:0,pending:0,syncing:false}
 await page.route('**/api/knowledge',route=>failing?route.fulfill({status:503,json:{error:'不可用'}}):route.fulfill({json:current}))
 await page.goto('/writing')
 await page.getByRole('button',{name:'设置',exact:true}).click()
 const nav=page.getByRole('navigation',{name:'设置分类'})
 await nav.getByRole('button',{name:'知识问答',exact:true}).click()
 await nav.getByRole('button',{name:'知识库索引',exact:true}).click()
 await expect(page.getByRole('alert')).toContainText('无法读取最新索引进度')
 failing=false
 await page.getByRole('button',{name:'重试',exact:true}).click()
 await expect(page.getByText('暂无文档',{exact:true})).toBeVisible()
 await expect(page.getByRole('progressbar')).toHaveAttribute('value','0')
 await expect(page.getByRole('alert')).toHaveCount(0)
 current={...status,syncing:false,error:'文件处理失败'}
 await expect(page.getByRole('alert')).toHaveText('索引异常：文件处理失败',{timeout:10000})
 await page.screenshot({path:testInfo.outputPath('knowledge-settings-light.png')})
 await nav.getByRole('button',{name:'外观',exact:true}).click()
 await page.getByRole('radio',{name:'深色',exact:true}).click()
 await nav.getByRole('button',{name:'知识库索引',exact:true}).click()
 await expect(page.getByRole('progressbar')).toBeVisible()
 await expect(nav.getByRole('button',{name:'知识问答',exact:true})).toHaveCSS('color','rgb(240, 240, 238)')
 await page.screenshot({path:testInfo.outputPath('knowledge-settings-dark.png')})
})
