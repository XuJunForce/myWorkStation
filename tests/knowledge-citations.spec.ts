import {test,expect} from '@playwright/test'
import {readFileSync} from 'node:fs'

const origin=`http://127.0.0.1:${process.env.MWS_TEST_PORT||'47822'}`
const bridge=readFileSync('scripts/openwebui_citations.js','utf8').replace('__MWS_WORKSTATION_ORIGIN__',JSON.stringify(origin))
const css=readFileSync('web/src/surfaces.css','utf8').split('/* BEGIN KNOWLEDGE CITATIONS */')[1].split('/* END KNOWLEDGE CITATIONS */')[0]
const article=`${origin}/writing/articles/eval-article`
const native=`<html class="dark"><head><meta charset="utf-8"><style>${css}</style></head><body style="padding:30px;background:#20201e;color:white">
 <div class="chat-assistant"><p>评测需要检查任务是否完成。[6]<!--native-->(<!--native--><a href="${article}">${article}</a><!--native-->) [3](<a href="${article}">${article}</a>)</p></div>
 <a id="external" href="https://example.com">其他链接</a>
 <div class="user-message">请阅读 [链接](<a href="${article}">${article}</a>)</div>
 <p id="bare" class="chat-assistant">参见<a href="${article}">${article}</a>。</p>
 <a id="preview" href="${article}">${article}</a>
 <script>${bridge}</script></body></html>`

test('embedded knowledge chat dismisses clipboard and completion notifications while showing errors',async({page})=>{
 const nativeURL='http://127.0.0.1:47831/notification-native'
 await page.route('**/notification-fixture',route=>route.fulfill({contentType:'text/html',body:`<iframe src="${nativeURL}"></iframe>`}))
 await page.route(nativeURL,route=>route.fulfill({contentType:'text/html; charset=utf-8',body:`<style>${css}</style><body><ol data-sonner-toaster></ol><script>${bridge}</script></body>`}))
 await page.goto('/notification-fixture')
 const frame=page.frameLocator('iframe')
 await frame.locator('[data-sonner-toaster]').evaluate(list=>{
  list.innerHTML=`
   <li id="copy" data-sonner-toast data-type="success"><button data-close-button>关闭</button><div data-title>成功复制到剪贴板！</div></li>
   <li id="paste" data-sonner-toast data-type="success"><button data-close-button>关闭</button><div data-title>Pasted successfully</div></li>
   <li id="completed" data-sonner-toast data-styled="false"><div role="status"><button aria-label="关闭通知">×</button><div>另一个对话的回答</div></div></li>
   <li id="error" data-sonner-toast data-type="error"><div data-title>无法读取剪贴板</div></li>
   <li id="saved" data-sonner-toast data-type="success"><div data-title>设置保存成功</div></li>`
  for(const button of list.querySelectorAll('button'))button.addEventListener('click',()=>button.closest('li')?.setAttribute('data-dismissed','true'))
 })
 for(const id of ['copy','paste','completed']){
  const toast=frame.locator(`#${id}`)
  await expect(toast).toHaveAttribute('data-dismissed','true')
  await expect(toast).toBeHidden()
 }
 await expect(frame.locator('#error')).toBeVisible()
 await expect(frame.locator('#saved')).toBeVisible()
})

test('knowledge citations sit at paragraph ends with an accessible source name',async({page})=>{
 await page.route('**/citation-fixture',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:`<iframe src="http://127.0.0.1:47831/citation-native" style="width:800px;height:600px"></iframe><script>addEventListener('message',event=>{if(event.data.type==='mws-openwebui-source-request')event.source.postMessage({type:'mws-openwebui-source',articleId:event.data.articleId,title:'Agent 评测漫谈',found:true},event.origin)})</script>`}))
 await page.route('http://127.0.0.1:47831/citation-native',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:native}))
 await page.goto('/citation-fixture')
 const frame=page.frameLocator('iframe')
 const sentLink=frame.locator('.user-message').getByRole('link',{name:'Agent 评测漫谈',exact:true})
 await expect(sentLink).toHaveClass('mws-message-article')
 await expect(sentLink).toHaveAttribute('href',article)
 await expect(frame.locator('#bare .mws-kb-article')).toHaveText('Agent 评测漫谈')
 await expect(frame.locator('#bare .mws-kb-reference')).toHaveCount(0)
 await expect(frame.locator('#preview')).toHaveText(article)
 await expect(frame.locator('#preview')).not.toHaveAttribute('data-mws-article')
 await expect(sentLink).toHaveAttribute('target','_blank')
 await expect(frame.locator('.user-message')).not.toContainText('[链接]')
 expect(await sentLink.evaluate(el=>({
  title:getComputedStyle(el,'::after').content,
  icon:getComputedStyle(el,'::before').maskImage!=='none',
 }))).toEqual({title:'"Agent 评测漫谈"',icon:true})
 const badges=frame.locator('.mws-kb-reference')
 await expect(badges).toHaveCount(1)
 await expect(frame.locator('p').first()).not.toContainText('[6]')
 await expect(frame.locator('p').first()).not.toContainText('(')
 const first=badges.first()
 await expect(first).toHaveAttribute('href',article)
 await expect(first).toHaveAttribute('target','_blank')
 await expect(first).toHaveText('知识库')

 // Harmonious vertical alignment with the preceding text
 const alignment=await first.evaluate(el=>{
  let node=el.parentElement!.previousSibling
  while(node&&!(node.nodeType===3&&node.textContent?.trim()))node=node.previousSibling
  const text=node as Text,range=document.createRange(),end=text.data.trimEnd().length
  range.setStart(text,end-1);range.setEnd(text,end)
  const word=range.getBoundingClientRect(),badge=el.getBoundingClientRect()
  return {offset:Math.abs((badge.top+badge.bottom-word.top-word.bottom)/2),height:badge.height,font:parseFloat(getComputedStyle(el.parentElement!).fontSize)}
 })
 expect(alignment.offset).toBeLessThan(1.5)

 // Only the short label is visible, including on hover and keyboard focus.
 await first.hover()
 await expect(frame.getByRole('tooltip')).toHaveCount(0)
 await expect(first).not.toHaveAttribute('title')
 await expect(first).toHaveAccessibleName('知识库：Agent 评测漫谈')

 // Pure dark grey without green/olive tint
 await page.mouse.move(1000,800)
 await expect.poll(async()=>first.evaluate(el=>getComputedStyle(el).backgroundColor)).toBe('rgb(44, 44, 42)')
 await first.hover()
 await expect.poll(async()=>first.evaluate(el=>getComputedStyle(el).backgroundColor)).toBe('rgb(56, 56, 53)')

 // Keyboard navigation
 await first.focus()
 await page.keyboard.press('Escape')
 await expect(frame.getByRole('tooltip')).toBeHidden()
 await frame.locator('#external').focus()
 await page.keyboard.press('Shift+Tab')
 await expect(first).toBeFocused()
 await expect(frame.locator('#external')).not.toHaveClass(/mws-kb-reference/)

 // Light mode appearance
 await page.mouse.move(1000,800)
 await frame.locator('html').evaluate(el=>el.classList.remove('dark'))
 await expect.poll(async()=>first.evaluate(el=>getComputedStyle(el).backgroundColor)).toBe('rgb(238, 235, 229)')
 await first.hover()
 await expect.poll(async()=>first.evaluate(el=>getComputedStyle(el).backgroundColor)).toBe('rgb(228, 224, 216)')

 // Dynamic streaming / new source updates badge list
 await frame.locator('#bare').evaluate(p=>{const a=document.createElement('a');a.href='/writing/articles/streamed';a.textContent='[2]';p.append(a)})
 await expect(badges).toHaveCount(2)
})

test('named article links stay blue while citations follow the text during streaming',async({page})=>{
 await page.route('**/article-title-links',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:`
  <html class="dark"><head><style>${css}</style></head><body>
   <div id="response-content-container">
    <p id="intro">最匹配的是<a href="${article}">《转正述职答辩文档》</a>。也可阅读<a href="/writing/articles/guide">使用说明</a>。</p>
    <p id="detail">第一项<a href="${article}">[1]</a>见第五节。</p>
    <p id="source"><a href="${article}">1</a></p>
    <p id="other"><a href="https://example.org/writing/articles/test">普通站外链接</a></p>
    <p id="escaped">原文为[季度汇报]<!--native-->(<a href="${article}">${article}</a>)。</p>
   </div><script>${bridge}</script>
  </body></html>`}))
 await page.goto('/article-title-links')
 const titles=page.locator('#intro .mws-kb-article')
 await expect(titles).toHaveCount(2)
 await expect(titles.first()).toHaveText('《转正述职答辩文档》')
 await expect(titles.first()).toHaveCSS('color','rgb(130, 179, 255)')
 await expect(titles.first()).toHaveAttribute('href',article)
 await expect(titles.first()).toHaveAttribute('target','_blank')
 await expect(page.locator('#intro .mws-kb-reference')).toHaveCount(0)
 await expect(page.locator('#source')).toBeHidden()
 await expect(page.locator('#other .mws-kb-article')).toHaveCount(0)
 await expect(page.locator('#escaped')).toHaveText('原文为季度汇报。')
 await expect(page.locator('#escaped .mws-kb-article')).toHaveText('季度汇报')
 const detail=page.locator('#detail')
 await expect(detail).toHaveText('第一项见第五节。知识库',{useInnerText:true})
 await detail.evaluate(el=>el.append('继续输出。'))
 await expect(detail).toHaveText('第一项见第五节。继续输出。知识库',{useInnerText:true})
 await expect(page.locator('.mws-kb-reference')).toHaveCount(1)
 await page.locator('html').evaluate(el=>el.classList.remove('dark'))
 await expect(titles.first()).toHaveCSS('color','rgb(28, 99, 187)')
 await page.locator('#source').evaluate(el=>el.remove())
 await detail.locator('[data-mws-source]').evaluate(el=>el.remove())
 await expect(page.locator('.mws-kb-reference')).toHaveCount(0)
})

test('recalled originals form a compact, keyboard-accessible gallery below each answer',async({page})=>{
 const attachments=(count:number)=>Array.from({length:count},(_,i)=>`<div><div><button type="button"><img data-cy="image" src="/workstation/article-assets/${String(i).repeat(32)}.png" alt="界面方案 ${i+1}"></button></div></div>`).join('')
 await page.route('**/workstation/article-assets/*.png',route=>route.fulfill({
  contentType:'image/png',
  body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII=','base64'),
 }))
 await page.route('**/gallery-fixture',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:`
  <html class="dark"><head><style>${css}</style></head><body style="width:520px">
  <div class="chat-assistant"><div>
   <div id="files" class="flex-wrap">${attachments(5)}<div><button>普通附件</button></div></div>
   <div id="response-content-container">这里是正文。</div><button id="actions">复制回答</button>
  </div></div>
  <div class="chat-assistant"><div>
   <div id="single-file" class="flex-wrap">${attachments(1)}</div>
   <div id="response-content-container">第二条回答。</div>
  </div></div>
  <dialog><button onclick="this.closest('dialog').close()">关闭预览</button></dialog>
  <script>
   document.querySelector('#files').addEventListener('click',event=>{
    const name=event.target.querySelector('img')?.alt;
    if(!name)return;
    const dialog=document.querySelector('dialog');dialog.setAttribute('aria-label',name);dialog.showModal();
   });
   ${bridge}
  </script></body></html>`}))
 await page.goto('/gallery-fixture')
 const galleries=page.getByRole('region',{name:'原文图片'})
 await expect(galleries).toHaveCount(2)
 const gallery=galleries.first()
 const track=gallery.locator('.mws-kb-gallery-track')
 const first=track.getByRole('button',{name:'查看原图：界面方案 1'})
 const next=gallery.getByRole('button',{name:'向右浏览原图'})
 const previous=gallery.getByRole('button',{name:'向左浏览原图'})
 await expect(gallery).toContainText('原文图片 · 5 张')
 await expect(page.locator('[id="response-content-container"] + .mws-kb-gallery + #actions')).toBeVisible()
 await expect(track.getByRole('button')).toHaveCount(5)
 await expect(page.getByRole('button',{name:'普通附件'})).toBeVisible()
 await expect(page.locator('#files img').first()).toBeHidden()
 await expect(page.locator('#single-file')).toBeHidden()
 await expect(galleries.nth(1).getByRole('button',{name:'向右浏览原图'})).toBeHidden()
 await expect(first.locator('img')).toHaveCSS('object-fit','contain')
 await expect(first).toHaveCSS('background-color','rgb(44, 44, 42)')
 await expect(next).toBeEnabled()
 await expect(previous).toBeDisabled()
 await next.click()
 await expect.poll(()=>track.evaluate(el=>el.scrollLeft)).toBeGreaterThan(0)
 await expect(previous).toBeEnabled()
 await previous.click()
 await expect.poll(()=>track.evaluate(el=>el.scrollLeft)).toBe(0)
 await first.focus()
 await first.press('Enter')
 await expect(page.getByRole('dialog',{name:'界面方案 1'})).toBeVisible()
 await page.keyboard.press('Escape')
 await expect(first).toBeFocused()

 // Streamed text and attachment removal update the view without duplicating the gallery.
 await page.locator('#files').evaluate(el=>el.children[4].remove())
 await expect(gallery).toContainText('原文图片 · 4 张')
 await expect(galleries).toHaveCount(2)
 await page.locator('html').evaluate(el=>el.classList.remove('dark'))
 await expect(first).toHaveCSS('background-color','rgb(244, 241, 236)')
 await page.locator('body').evaluate(el=>el.style.width='310px')
 await expect.poll(()=>gallery.evaluate(el=>el.getBoundingClientRect().width)).toBe(310)
 await expect(next).toBeEnabled()
})
