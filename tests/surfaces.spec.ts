import {test,expect} from '@playwright/test'

for(const appearance of ['light','dark'])test(`borderless surfaces remain readable in ${appearance} appearance`,async({page,request})=>{
 await page.addInitScript(appearance=>localStorage.setItem('mws-preferences',JSON.stringify({appearance,theme:'feishu',motion:'low',uiSize:'standard'})),appearance)
 const p=(text:string)=>({type:'paragraph',content:[{type:'text',text}]})
 const item=await(await request.post('/api/items',{data:{kind:'note',title:'Surface design check',parent:'',content:{type:'doc',content:[{type:'callout',attrs:{calloutBorder:'red'},content:[p('柔和圆角与清晰的层次。')]},{type:'codeBlock',content:[{type:'text',text:'const surface = "borderless"'}]}]}}})).json()
 await page.goto('/writing');await page.locator(`[data-tree-id="${item.id}"] .tree-row`).click()
 const body=page.getByRole('textbox',{name:'文档正文',exact:true})
 for(const theme of ['feishu','craft','notion','obsidian']){
  await page.evaluate(theme=>document.documentElement.dataset.documentTheme=theme,theme)
  // Explicit document formatting survives theme changes. It is separate
  // from the borderless application controls that surround the editor.
  await expect(body.locator('.callout-block')).toHaveCSS('border-top-width','1px')
  await expect(body.locator('.callout-block')).toHaveAttribute('data-callout-border','red')
  await expect(body.locator('.callout-block')).toHaveCSS('border-radius',theme==='feishu'?'8px':'10px')
  await expect(body.locator('.code-block-node')).toHaveCSS('border-top-width','0px')
  await expect(body.locator('.code-block-node')).toHaveCSS('border-radius','16px')
 }
 await page.evaluate(()=>document.documentElement.dataset.documentTheme='feishu')
 await page.screenshot({path:`work/surfaces-editor-${appearance}.png`})
 await body.locator('.callout-block').hover();await page.getByRole('button',{name:'高亮块配色',exact:true}).hover();const panel=page.getByRole('dialog',{name:'高亮块配色',exact:true});await expect(panel).toHaveCSS('border-top-width','0px');await expect(panel.getByText('边框颜色',{exact:true})).toBeVisible()
 await panel.getByRole('button',{name:'边框颜色 无边框',exact:true}).click()
 await expect(body.locator('.callout-block')).toHaveCSS('border-top-width','0px')
 await page.keyboard.press('Escape')
 await page.getByRole('button', { name: '返回工作台', exact: true }).click()
 await page.getByRole('link', { name: '数据监控', exact: true }).click()
 await expect(page.getByTestId('monitor-view')).toBeVisible();await expect(page.locator('.monitor-widget-card').first()).toBeVisible()
 for(const card of await page.locator('.monitor-widget-card').all()){await expect(card).toHaveCSS('border-top-width','0px');await expect(card).toHaveCSS('border-radius','16px')}
 await page.screenshot({path:`work/surfaces-monitor-${appearance}.png`})
 const framed=()=>page.locator('body *').evaluateAll(elements=>elements.filter(el=>{
  if(!(el instanceof HTMLElement)||el.closest('.katex'))return false
  const rect=el.getBoundingClientRect(),s=getComputedStyle(el)
  return rect.width>16&&rect.height>16&&s.visibility!=='hidden'&&rect.bottom>0&&rect.top<innerHeight&&parseFloat(s.borderRadius)<Math.min(rect.width,rect.height)/2&&['Top','Right','Bottom','Left'].every(side=>parseFloat(s.getPropertyValue('border-'+side.toLowerCase()+'-width'))>0&&s.getPropertyValue('border-'+side.toLowerCase()+'-style')!=='none')
 }).map(el=>el.className))
 expect(await framed()).toEqual([])
 const posted=await request.post('/api/agents/messages',{data:{channel:'general',content:`表面验收 ${appearance} #all @hermes`}})
 expect(posted.ok()).toBe(true)
 await page.getByRole('button', { name: '返回工作台', exact: true }).click()
 await page.getByRole('link', { name: '多 Agent', exact: true }).click()
 await expect(page.locator('.raft-shell')).toBeVisible()
 const agentMessage=page.locator('[data-slot="message-item-body"]').filter({hasText:`表面验收 ${appearance}`}).first()
 await expect(agentMessage.locator('.raft-channel-pill')).toHaveCSS('border-top-width','0px')
 await expect(agentMessage.locator('.raft-mention-pill')).toHaveCSS('border-top-width','0px')
 await page.screenshot({path:`work/surfaces-agents-${appearance}.png`})
 expect(await framed()).toEqual([])
 await request.delete('/api/items/'+item.id)
})
