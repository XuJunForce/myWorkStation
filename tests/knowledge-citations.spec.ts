import {test,expect} from '@playwright/test'
import {readFileSync} from 'node:fs'

const origin=`http://127.0.0.1:${process.env.MWS_TEST_PORT||'47822'}`
const bridge=readFileSync('scripts/openwebui_citations.js','utf8').replace('__MWS_WORKSTATION_ORIGIN__',JSON.stringify(origin))
const css=readFileSync('web/src/surfaces.css','utf8').split('/* BEGIN KNOWLEDGE CITATIONS */')[1].split('/* END KNOWLEDGE CITATIONS */')[0]
const article=`${origin}/writing/articles/eval-article`
const native=`<html class="dark"><head><meta charset="utf-8"><style>${css}</style></head><body style="padding:30px;background:#20201e;color:white"><p>评测需要检查任务是否完成。[6]<!--native-->(<!--native--><a href="${article}">${article}</a><!--native-->) [3](<a href="${article}">${article}</a>)</p><a id="external" href="https://example.com">其他链接</a><script>${bridge}</script></body></html>`

test('knowledge citations render as cards right after text with harmonious alignment and accessible preview',async({page})=>{
 await page.route('**/citation-fixture',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:`<iframe src="http://127.0.0.1:47831/citation-native" style="width:800px;height:600px"></iframe><script>addEventListener('message',event=>{if(event.data.type==='mws-openwebui-source-request')event.source.postMessage({type:'mws-openwebui-source',articleId:event.data.articleId,title:'Agent 评测漫谈',found:true},event.origin)})</script>`}))
 await page.route('http://127.0.0.1:47831/citation-native',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:native}))
 await page.goto('/citation-fixture')
 const frame=page.frameLocator('iframe')
 const badges=frame.locator('.mws-kb-reference')
 await expect(badges).toHaveCount(2)
 await expect(badges.nth(1)).toBeHidden()
 await expect(frame.locator('p')).not.toContainText('[6]')
 await expect(frame.locator('p')).not.toContainText('(')
 const first=badges.first()
 await expect(first).toHaveAttribute('href',article)
 await expect(first).toHaveAttribute('target','_blank')
 expect(await first.evaluate(el=>getComputedStyle(el,'::after').content)).toBe('"知识库"')

 // Harmonious vertical alignment with the preceding text
 const alignment=await first.evaluate(el=>{
  let node=el.previousSibling
  while(node&&!(node.nodeType===3&&node.textContent?.trim()))node=node.previousSibling
  const text=node as Text,range=document.createRange(),end=text.data.trimEnd().length
  range.setStart(text,end-1);range.setEnd(text,end)
  const word=range.getBoundingClientRect(),badge=el.getBoundingClientRect()
  return {offset:Math.abs((badge.top+badge.bottom-word.top-word.bottom)/2),height:badge.height,font:parseFloat(getComputedStyle(el.parentElement!).fontSize)}
 })
 expect(alignment.offset).toBeLessThan(1.5)

 // Tooltip on hover
 await first.hover()
 await expect(frame.getByRole('tooltip')).toContainText('Agent 评测漫谈')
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
 await expect(frame.getByRole('tooltip')).toBeVisible()
 await expect(frame.locator('#external')).not.toHaveClass(/mws-kb-reference/)

 // Light mode appearance
 await page.mouse.move(1000,800)
 await frame.locator('html').evaluate(el=>el.classList.remove('dark'))
 await expect.poll(async()=>first.evaluate(el=>getComputedStyle(el).backgroundColor)).toBe('rgb(238, 235, 229)')
 await first.hover()
 await expect.poll(async()=>first.evaluate(el=>getComputedStyle(el).backgroundColor)).toBe('rgb(228, 224, 216)')

 // Dynamic streaming / new source updates badge list
 await frame.locator('body').evaluate(body=>{const a=document.createElement('a');a.href='/writing/articles/streamed';a.textContent='[2]';body.append(a)})
 await expect(badges).toHaveCount(3)
})
