import { test, expect } from '@playwright/test'

test.beforeEach(async ({ page }) => {
 await page.route('**/api/agents/runtime-models/deepseek', route => route.fulfill({json:{
  runtime:'deepseek',source:'harness_config',defaultModel:'deepseek-flash',
  models:[{id:'deepseek-flash',label:'deepseek-flash'},{id:'deepseek-v4-pro',label:'deepseek-v4-pro'}]
 }}))
})

test('Create Agent scopes models and dependent reasoning, then submits explicit default', async ({ page }) => {
 await page.route('**/api/agents/runtime-models/codex',route=>route.fulfill({json:{runtime:'codex',source:'cli_cache',customAllowed:true,defaultModel:'gpt-6.1-sol',reasoningEfforts:['low','medium','high','xhigh','max','ultra'],fastMode:true,models:[{id:'gpt-6.1-sol',label:'GPT-6.1-Sol',supportedReasoningEfforts:['low','max','ultra'],defaultReasoningEffort:'low'},{id:'gpt-6-luna',label:'GPT-6-Luna',supportedReasoningEfforts:['low','max'],defaultReasoningEffort:'low',supportsFastMode:false}]}}))
 await page.goto('/agents/members');await page.getByRole('button',{name:'创建 Agent',exact:true}).click()
 const modal=page.getByRole('dialog',{name:'创建 Agent',exact:true}),runtime=modal.getByRole('button',{name:'运行时',exact:true}),model=modal.getByRole('combobox',{name:'模型',exact:true})
 await expect(model).toHaveText('Claude Opus')
 await model.click();let list=modal.getByRole('listbox',{name:'选择模型',exact:true})
 await expect(list.getByRole('option',{name:'deepseek-chat',exact:true})).toHaveCount(0)
 await list.getByRole('option',{name:'Claude Sonnet',exact:true}).click()
 await runtime.click();await modal.getByRole('option',{name:'Codex CLI',exact:true}).click()
 await expect(model).toHaveText('GPT-6.1-Sol')
 const reasoning=modal.getByRole('combobox',{name:'推理强度',exact:true});await expect(reasoning).toHaveText('Low')
 await reasoning.click();await modal.getByRole('option',{name:/^Ultra/}).click();await expect(reasoning).toHaveText('Ultra')
 await modal.getByRole('checkbox',{name:'快速模式',exact:true}).check()
 await model.click();await list.getByRole('option',{name:'GPT-6-Luna',exact:true}).click()
 await expect(reasoning).toHaveText('Low');await expect(modal.getByRole('checkbox',{name:'快速模式',exact:true})).toHaveCount(0)
 await reasoning.click();await expect(modal.getByRole('listbox',{name:'选择推理强度'}).getByRole('option',{name:/^Ultra/})).toHaveCount(0);await page.keyboard.press('Escape')
 await runtime.click();await modal.getByRole('button',{name:'显示所有支持的运行时',exact:true}).click();await modal.getByRole('option',{name:'DeepSeek Harness',exact:true}).click()
 await expect(model).toHaveText('deepseek-flash');await expect(reasoning).toHaveCount(0)
 await expect(modal.getByText(/已检测到 DeepSeek Harness，本机默认模型为 deepseek-flash/)).toBeVisible()
 await model.click();await expect(list.getByRole('option',{name:'deepseek-v4-pro',exact:true})).toBeVisible()
 await expect(list.getByRole('option',{name:'GPT-6.1-Sol',exact:true})).toHaveCount(0)
 await modal.getByRole('button',{name:'自定义模型 ID…',exact:true}).click();await modal.getByRole('textbox',{name:'自定义模型 ID',exact:true}).fill('custom-model')
 await model.click();await list.getByRole('option',{name:'默认',exact:true}).click()
 const request=page.waitForRequest(r=>r.method()==='POST'&&r.url().endsWith('/api/agents/members'))
 await modal.locator('#ca-agent-name').fill('Runtime Models Test');await modal.getByRole('button',{name:'创建',exact:true}).click()
 expect((await request).postDataJSON()).toMatchObject({runtime:'DeepSeek Harness',model:'',reasoning:'',fastMode:false,env:{}})
})

test('Editing runtime resets dependent fields and preserves explicit custom model ID',async({page})=>{
 const handle='model-edit-'+Date.now();await page.request.post('/api/agents/members',{data:{name:'Model Edit Test',handle,runtime:'claude',model:'sonnet',reasoning:'high'}})
 await page.goto('/agents/members');await page.getByRole('button',{name:'编辑 Model Edit Test',exact:true}).click()
 const modal=page.getByRole('dialog',{name:'编辑运行时配置',exact:true})
 await modal.getByRole('combobox',{name:'运行时',exact:true}).selectOption('deepseek')
 const model=modal.getByRole('combobox',{name:'模型',exact:true});await expect(model).toHaveText('deepseek-flash')
 await expect(modal.getByRole('combobox',{name:'推理强度',exact:true})).toHaveCount(0)
 await model.click();await modal.getByRole('button',{name:'自定义模型 ID…',exact:true}).click();await modal.getByRole('textbox',{name:'自定义模型 ID',exact:true}).fill('custom-deepseek')
 await modal.getByRole('button',{name:'保存',exact:true}).click();await expect(modal).toBeHidden()
 const data=await(await page.request.get('/api/agents')).json();const saved=data.workspace.agents.find((a:{id:string})=>a.id===handle);expect(saved).toMatchObject({model:'custom-deepseek',fastMode:false});expect(saved.reasoning||'').toBe('')
})
