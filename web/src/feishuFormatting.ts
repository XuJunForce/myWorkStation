import {importCalloutColor} from './calloutStyle'

// Values from the two palettes exported by Feishu. Store only the swatch name.
const highlights=new Map([
 ['medium-gray','light-gray'],['light-gray','light-gray'],['#fbbfbc','light-red'],['#fed4a4cc','light-orange'],
 ['#fff67acc','light-yellow'],['#b7edb1cc','light-green'],['#bacefdb3','light-blue'],['#cdb2fab3','light-purple'],
 ['#dee0e3cc','medium-gray'],['#bbbfc4','gray'],['#f76964','red'],['#ffa53d','orange'],
 ['#ffe928','yellow'],['#62d256','green'],['#4e83fd8c','blue'],['#935af68c','purple'],
 ['#7b4947','light-red'],['#7f5b2dcc','light-orange'],['#dfd658cc','light-yellow'],
 ['#6ea068cc','light-green'],['#485881b3','light-blue'],['#a68bd0b3','light-purple'],
 ['#303234cc','medium-gray'],['#474a4f','gray'],['#ead400','yellow'],['#965df98c','purple'],
 ['#ff635e2e','light-red'],['#ffa2382e','light-orange'],['#ffe9442e','light-yellow'],
 ['#63cf4e3d','light-green'],['#4782ff38','light-blue'],['#ad82ff30','light-purple'],
])
const foreground=new Map([
 ['#a6a6a6','gray'],['#f97976','red'],['#f4a54d','orange'],['#efce53','yellow'],
 ['#6fd064','green'],['#79a6ff','blue'],['#b99aff','purple'],
])
const emojiNames:Record<string,string>={
 four_leaf_clover:'🍀',broken_heart:'💔',dart:'🎯',direct_hit:'🎯',target:'🎯',bulb:'💡',light_bulb:'💡',
 bar_chart:'📊',chart_with_upwards_trend:'📈',pushpin:'📌',round_pushpin:'📍',trophy:'🏆',
 memo:'📝',warning:'⚠️',fire:'🔥',books:'📚',sparkles:'✨',rocket:'🚀',heart:'❤️',
 white_check_mark:'✅',heavy_check_mark:'✔️',thumbsup:'👍',star:'⭐',tada:'🎉',bell:'🔔',
}
export function feishuEmoji(value:string){
 const key=value.toLowerCase().replace(/^:|:$/g,'').replaceAll('-','_')
 if(Object.hasOwn(emojiNames,key))return emojiNames[key]
 return /^\p{Extended_Pictographic}/u.test(value)&&value.length<=24?value:'💡'
}
function textColor(raw:string){
 const color=importCalloutColor('text',raw)
 return color==='none'?null:color.startsWith('#')?foreground.get(color):color
}
function blockColor(raw:string){
 const named=importCalloutColor('fill',raw)
 return named==='none'||named.startsWith('#')?null:named
}

export function restoreFeishuFormatting(root:ParentNode){
 for(const element of root.querySelectorAll<HTMLElement>('span[style],strong[style],b[style],em[style],i[style],u[style],s[style],a[style]')){
  const color=textColor(element.style.color)
  const highlight=highlights.get(importCalloutColor('fill',element.style.backgroundColor))
  if(!color&&!highlight)continue
  const span=element.matches('span')?element:document.createElement('span')
  if(span!==element){span.append(...element.childNodes);element.append(span)}
  if(color)span.dataset.textColor=color
  if(highlight)span.dataset.textHighlight=highlight
 }
 // A ProseMirror mark cannot be nested inside another mark of its own type.
 // Merge foreground and background only within the same inline run.
 for(const span of root.querySelectorAll<HTMLElement>('span[data-text-color],span[data-text-highlight]')){
  const ancestor=span.parentElement?.closest<HTMLElement>('span[data-text-color],span[data-text-highlight]')
  if(ancestor?.dataset.textColor&&!span.dataset.textColor)span.dataset.textColor=ancestor.dataset.textColor
  if(ancestor?.dataset.textHighlight&&!span.dataset.textHighlight)span.dataset.textHighlight=ancestor.dataset.textHighlight
 }
 for(const person of root.querySelectorAll<HTMLElement>('[data-lark-mention-type="user"],[data-mention-type="user"],[data-type="mention_user"],.mention-user,.mention-user-inline,cite[type="user"]')){
  if(!person.textContent?.trim())continue
  const label=document.createElement('span')
  label.dataset.personMention='true'
  label.textContent=person.textContent.trim()
  person.replaceWith(label)
 }
 for(const board of root.querySelectorAll<HTMLElement>('[data-type="whiteboard"],[data-type="board"],.zoneType-whiteboard,.zoneType-board')){
  if(board.hasAttribute('data-board-scene')||board.querySelector('img,table,ul,ol'))continue
  const fallback=document.createElement('p')
  fallback.dataset.documentRole='board'
  const link=board.querySelector('a[href]')
  if(link)fallback.append(link)
  else fallback.textContent=board.textContent?.trim()||'暂时无法在飞书文档外展示此内容'
  board.replaceWith(fallback)
 }
 for(const caption of root.querySelectorAll<HTMLElement>('figcaption,.image-caption,.gallery-caption,[data-type="image-caption"],[data-type="image_caption"]')){
  const paragraph=document.createElement('p')
  paragraph.dataset.documentRole='caption'
  paragraph.style.textAlign='center'
  const line=caption.querySelector(':scope > .ace-line:only-child, :scope > p:only-child')
  paragraph.append(...(line||caption).childNodes)
  caption.replaceWith(paragraph)
 }
 for(const el of root.querySelectorAll<HTMLElement>('td,th')){
  const bg=blockColor(el.style.backgroundColor)
  if(bg)el.dataset.cellBg=bg
  const valign=el.style.verticalAlign||el.getAttribute('valign')
  if(valign==='middle'||valign==='bottom')el.dataset.cellValign=valign
 }
 for(const list of root.querySelectorAll<HTMLUListElement>('ul')){
  const items=Array.from(list.children)
  if(!items.length||!items.every(item=>item.matches('li[data-list="todo"],li[data-list="check"],li[data-list="task"],li[data-list="checked"],li[data-list="unchecked"],li:has(>input[type=checkbox])')))continue
  list.dataset.type='taskList'
  for(const item of items){
   const checkbox=item.querySelector<HTMLInputElement>(':scope > input[type=checkbox]')
   item.setAttribute('data-type','taskItem')
   item.setAttribute('data-checked',String(checkbox?.checked||item.matches('[data-checked=true],[data-done=true],[data-list=checked],.checked')))
   checkbox?.remove()
  }
 }
 for(const el of root.querySelectorAll<HTMLElement>('p,h1,h2,h3,h4,h5,h6,blockquote,div.ace-line,li[data-list]>div')){
  const bg=blockColor(el.style.backgroundColor),color=textColor(el.style.color)
  if(bg)el.dataset.blockBg=bg
  if(color)el.dataset.blockColor=color
  const align=el.style.textAlign||el.getAttribute('align')||el.closest<HTMLElement>('td,th')?.style.textAlign
  if(align&&['left','center','right'].includes(align))el.style.textAlign=align
 }
 // Literal newlines in pre-wrapped runs are intentional line breaks. Ignore
 // HTML indentation, code blocks and adjacent elements with explicit <br>.
 const walker=document.createTreeWalker(root as Node,NodeFilter.SHOW_TEXT)
 const breaks:Text[]=[]
 while(walker.nextNode()){
  const text=walker.currentNode as Text
  const parent=text.parentElement
  if(!parent||!text.data.includes('\n')||parent.closest('pre,code,script,style'))continue
  if(parent.closest('[style*="pre-wrap"],[style*="pre-line"],[style*="break-spaces"]')||
     (parent.closest('blockquote .ace-line')&&/\S *\n *\S/.test(text.data)))breaks.push(text)
 }
 for(const text of breaks){
  const lines=text.data.replaceAll('\r\n','\n').split('\n')
  text.replaceWith(...lines.flatMap((line,index)=>index?[document.createElement('br'),line]:[line]))
 }
}

export function restoreImageSize(image:HTMLImageElement){
 const read=(key:'width'|'height')=>{
  const valid=(raw:string|null)=>{
   if(!raw||!/^\d+(?:\.\d+)?(?:px)?$/.test(raw))return null
   const num=Math.round(parseFloat(raw))
   return num>0&&num<=100000?num:null
  }
  const original=valid(image.getAttribute('data-lark-image-'+key))||valid(image.getAttribute('data-'+key))||valid(image.getAttribute(key))
  const display=valid(image.style[key])||valid(image.getAttribute('data-display-'+key))||valid(image.getAttribute(key))
  return {original,display}
 }
 const w=read('width'),h=read('height')
 let width=w.display||w.original,height=h.display||h.original
 if(w.original&&h.original){
  if(w.display&&!h.display)height=Math.max(1,Math.round(w.display*h.original/w.original))
  if(h.display&&!w.display)width=Math.max(1,Math.round(h.display*w.original/h.original))
 }
 if(width)image.width=width
 if(height)image.height=height
 return {width,height}
}
