import DOMPurify from 'dompurify'
import { Marked } from 'marked'
import {inlineEquation,displayEquation} from './equationMarkdown'
import {countdownAttributes,countdownFromElement} from './countdown'
import {importCalloutColor} from './calloutStyle'
import TurndownService from 'turndown'
// @ts-expect-error Plugin ships without TypeScript declarations.
import { gfm } from 'turndown-plugin-gfm'
const escape = (s: string) => s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const equationSpan=(latex:string)=>`<span data-type="equation" data-latex="${escape(latex)}">${escape(latex)}</span>`
const marked=new Marked({extensions:[{name:'equationBlock',level:'block',start:source=>source.indexOf('$$'),tokenizer(source){const match=displayEquation(source);if(match)return {type:'equationBlock',...match}},renderer(token){return `<p style="text-align:center">${equationSpan(token.latex)}</p>`}},{name:'equationInline',level:'inline',start:source=>source.indexOf('$'),tokenizer(source,tokens){const previous=tokens.at(-1)?.raw.at(-1),match=inlineEquation(source,previous);if(match)return {type:'equationInline',...match}},renderer(token){return equationSpan(token.latex)}}]})
const graphemes=typeof Intl.Segmenter==='function'?new Intl.Segmenter(undefined,{granularity:'grapheme'}):null
const wideGrapheme=/[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}\p{Extended_Pictographic}\p{Regional_Indicator}\u3000-\u303f\uff01-\uff60\uffe0-\uffe6]/u
const markdownColumnLimit=480
function markdownLineWidth(text:string){
 let width=0
 for(const item of graphemes?.segment(text)??text){
  const char=typeof item==='string'?item:item.segment
  width+=/^\p{Mark}+$/u.test(char)?0:wideGrapheme.test(char)?2:1
  if(width*8+24>=markdownColumnLimit)return markdownColumnLimit
 }
 return width*8+24
}

// Quiet.md core/paste.rs sizes pipe-table columns from rendered text.
marked.use({renderer:{table(token){
 const widths=token.header.map(()=>50)
 const scratch=document.createElement('template')
 const rows=[token.header,...token.rows].map(row=>row.map((cell,index)=>{
  const html=this.parser.parseInline(cell.tokens)
  if(widths[index]<markdownColumnLimit){
   scratch.innerHTML=html
   for(const br of scratch.content.querySelectorAll('br'))br.replaceWith('\n')
   for(const line of (scratch.content.textContent||'').split('\n'))widths[index]=Math.max(widths[index],markdownLineWidth(line))
  }
  return {html,align:cell.align}
 }))
 const budget=Math.max(720,widths.length*100),total=widths.reduce((sum,width)=>sum+width,0),minimum=widths.length*50
 if(total>budget)widths.forEach((width,i)=>{widths[i]=Math.floor(50+(width-50)*(budget-minimum)/(total-minimum))})
 const render=(row:typeof rows[number],tag:'th'|'td')=>`<tr>${row.map(({html,align},i)=>`<${tag} colwidth="${widths[i]}"${align?` style="text-align:${align}"`:''}>${html}</${tag}>`).join('')}</tr>`
 return `<table><thead>${render(rows[0],'th')}</thead><tbody>${rows.slice(1).map(row=>render(row,'td')).join('')}</tbody></table>\n`
}}})
export const safeHTML = (html: string) => DOMPurify.sanitize(html, { ADD_TAGS: ['cite'], ADD_ATTR: ['data-type','data-latex','data-checked','data-language','data-code-caption','data-code-wrap','data-cell-bg','data-cell-valign','data-text-color','data-text-highlight','colwidth','type','doc-id','data-doc-id','data-title','file-type','data-emoji'] })
export function readMarkdown(text: string,inline=false) {
 const lines=text.replace(/\r\n?/g,'\n').split('\n'),parts:string[]=[]
 if(inline){for(let i=0;i<lines.length;){const display=lines[i].trimStart().startsWith('$$')?displayEquation(lines.slice(i).join('\n')):null;if(display){parts.push(`<p style="text-align:center">${equationSpan(display.latex)}</p>`);i+=display.raw.split('\n').length-(display.raw.endsWith('\n')?1:0)}else{parts.push('<p>'+marked.parseInline(lines[i],{async:false})+'</p>');i++}}}
 const rendered=inline?parts.join(''):marked.parse(text,{async:false})
 const doc=new DOMParser().parseFromString(safeHTML(rendered),'text/html')
 for(const checkbox of doc.querySelectorAll('li > input[type="checkbox"]')) {
  const li=checkbox.parentElement!,ul=li.parentElement!
  ul.setAttribute('data-type','taskList');li.setAttribute('data-type','taskItem');li.setAttribute('data-checked',String((checkbox as HTMLInputElement).checked));checkbox.remove()
  if(!li.querySelector('p')) {const p=doc.createElement('p');while(li.firstChild)p.append(li.firstChild);li.append(p)}
 }
 return doc.body.innerHTML
}
export function readXML(text: string) {
 const xml = new DOMParser().parseFromString(`<workspace>${text.replace(/<\?xml[^?]*\?>/g,'')}</workspace>`, 'application/xml')
 if (xml.querySelector('parsererror')) throw new Error('XML 格式无效，未创建文档。')
 const losses = new Set<string>()
 const tableCells=new WeakMap<Element,{colspan:number;rowspan:number;widths:string;header:boolean}>()
 const span=(element:Element,attribute:string,max:number)=>{
  const value=Number(element.getAttribute(attribute))
  return Number.isInteger(value)?Math.max(1,Math.min(max,value)):1
 }
 for(const table of xml.querySelectorAll('table')){
  const widths=Array.from(table.querySelectorAll(':scope > colgroup > col')).flatMap(col=>{
   const value=Number(col.getAttribute('width')?.trim().replace(/px$/,''))
   const width=Number.isFinite(value)&&value>0?Math.max(50,Math.round(value)):100
   return Array<number>(span(col,'span',1000)).fill(width)
  })
  const rows=Array.from(table.querySelectorAll(':scope > tr, :scope > :is(thead,tbody,tfoot) > tr'))
  const occupied=rows.map(()=>new Set<number>())
  rows.forEach((row,r)=>{
   let column=0
   for(const cell of row.children){
    if(cell.tagName!=='td'&&cell.tagName!=='th')continue
    while(occupied[r].has(column))column++
    const colspan=span(cell,'colspan',1000),rowspan=span(cell,'rowspan',rows.length-r)
    const colwidth=Array.from({length:colspan},(_,index)=>widths[column+index]??100)
    tableCells.set(cell,{colspan,rowspan,widths:colwidth.join(','),header:row.parentElement?.tagName==='thead'})
    for(let y=r;y<r+rowspan;y++)for(let x=column;x<column+colspan;x++)occupied[y].add(x)
    column+=colspan
   }
  })
 }

 const alignment=(el:Element)=>{
  const value=el.getAttribute('align')
  return value&&['left','center','right'].includes(value)?` style="text-align:${value}"`:''
 }
 const xmlBlocks=/^(?:p|h[1-9]|ul|ol|li|checkbox|blockquote|hr|pre|img|table|grid|column|callout|whiteboard|source|figure|sheet|task|chat_card|bookmark|html5-block|okr|sub-page-list|countdown)$/
 const foldAttribute=(el:Element)=>el.getAttribute('folded')==='true'?' data-folded="true"':''
 const blockAttributes=(el:Element,foldable=true)=>{
  const color=el.getAttribute('text-color')||'',background=el.getAttribute('background-color')||''
  return alignment(el)+(foldable?foldAttribute(el):'')+
   (/^(gray|red|orange|yellow|green|blue|purple)$/.test(color)?` data-block-color="${color}"`:'')+
   (/^(?:(?:light-|medium-)?(?:gray|red|orange|yellow|green|blue|purple))$/.test(background)?` data-block-bg="${background}"`:'')
 }

 const counters:number[]=[]
 function headingMarker(el:Element,level:number){
  if(!Number.isInteger(level))return ''
  const seq=el.getAttribute('seq')
  counters.length=Math.min(level,counters.length)
  if(!seq||seq==='none'||seq==='false'){counters.length=Math.min(level-1,counters.length);return ''}
  if(seq==='auto'||seq==='true')counters[level-1]=(counters[level-1]||0)+1
  else if(/^\d+(?:\.\d+)*\.?$/.test(seq)){
   const values=seq.replace(/\.$/,'').split('.').map(Number)
   if(values.length>1)counters.splice(0,counters.length,...values)
   else counters[level-1]=values[0]
  }else{losses.add('自定义标题编号');return ''}
  const parts=counters.filter(v=>Number.isSafeInteger(v))
  if(!parts.length)return ''
  return `<span data-text-color="blue">${parts.join('.')}${parts.length===1?'.':''}</span> `
 }

 const convert = (n: Node): string => {
  if (n.nodeType === Node.TEXT_NODE) return escape(n.textContent || '')
  if (n.nodeType !== Node.ELEMENT_NODE) return ''
  const el = n as Element, tag = el.tagName.toLowerCase()
  const children = () => Array.from(el.childNodes).map(convert).join('')
  const splitText=()=>{
   const inline:Node[]=[],blocks:Node[]=[]
   for(const child of el.childNodes){
    if(child.nodeType===Node.ELEMENT_NODE&&xmlBlocks.test((child as Element).tagName))blocks.push(child)
    else if(child.nodeType!==Node.TEXT_NODE||blocks.length===0||child.textContent?.trim())inline.push(child)
   }
   const text=inline.map(convert).join('')
   return {text:blocks.length?text.trimEnd():text,blocks:blocks.map(convert).join('')}
  }
  if (tag === 'title') return ''
  if(tag==='latex')return equationSpan(el.textContent||'')
  if(tag==='countdown')return '<div data-type="countdown" '+Object.entries(countdownAttributes(countdownFromElement(el))).map(([key,value])=>key+'="'+escape(value)+'"').join(' ')+'></div>'
  if(tag==='cite'&&el.getAttribute('type')==='user'){
   const label=el.textContent?.trim()||el.getAttribute('name')||el.getAttribute('title')
   if(!label)losses.add('未提供姓名的人员提及')
   return `<span data-person-mention="true">${escape(label||'@未命名用户')}</span>`
  }
  if(tag==='whiteboard'){
   const address=el.getAttribute('href')||el.getAttribute('url')||''
   const label=escape(el.getAttribute('title')||el.textContent?.trim()||'暂时无法在飞书文档外展示此内容')
   losses.add('画板仅保留原文入口或说明')
   return `<p data-document-role="board">${/^https:\/\//i.test(address)?`<a href="${escape(address)}">${label}</a>`:label}</p>`
  }
  if(tag==='cite'&&el.getAttribute('type')==='doc'){
   const docId=el.getAttribute('doc-id')||el.getAttribute('href')||''
   const label=el.textContent||'未命名文档'
   return `<cite type="doc" data-type="doc-link" doc-id="${escape(docId)}" data-doc-id="${escape(docId)}" data-title="${escape(label)}" file-type="docx">${escape(label)}</cite>`
  }
  if(tag==='callout'){
   const attributes=[['fill','background-color'],['border','border-color'],['text','text-color']] as const
   const colors=attributes.map(([kind,attribute])=>` data-callout-${kind}="${importCalloutColor(kind,el.getAttribute(attribute))}"`).join('')
   return `<aside data-type="callout" data-emoji="${escape(el.getAttribute('emoji')||'💡')}"${colors}><div class="callout-body">${children()}</div></aside>`
  }
  if(tag==='colgroup')return '';
  if(tag==='grid'){
   const columns=Array.from(el.children).filter(c=>c.tagName==='column')
   const contents=columns.map(col=>Array.from(col.childNodes).map(convert).join(''))
   if(columns.length<2)return contents.join('')
   if(columns.length>10){losses.add('超过十列的分栏展平');return contents.join('')}
   return `<div data-type="columns">${columns.map((col,i)=>{
    const raw=Number(col.getAttribute('width-ratio'))
    const ratio=Number.isFinite(raw)&&raw>0?raw:0.5
    return `<div data-type="column" data-column-ratio="${ratio}">${contents[i]}</div>`
   }).join('')}</div>`
  }
  if(tag==='pre'){const code=el.querySelector('code');return `<pre data-language="${escape(el.getAttribute('lang')||'plaintext')}" data-code-caption="${escape(el.getAttribute('caption')??'代码块')}" data-code-wrap="${el.getAttribute('wrap')==='true'}"><code>${escape(code?.textContent??el.textContent??'')}</code></pre>`}
  if(tag==='p'||/^h[1-9]$/.test(tag)){
   const level=Number(tag[1])
   if(level>5)losses.add('六级及以上标题转换为五级')
   const marker=headingMarker(el,level)
   const output=tag==='p'?'p':`h${Math.min(level,5)}`
   const {text,blocks}=splitText(),head=`<${output}${blockAttributes(el)}>${marker}${text}</${output}>`
   return blocks?`<div data-type="nested">${head}${blocks}</div>`:head
  }
  if(tag==='checkbox'){
   const {text,blocks}=splitText()
   return `<ul data-type="taskList"><li data-type="taskItem" data-checked="${el.getAttribute('done')==='true'}"${foldAttribute(el)}><p${blockAttributes(el,false)}>${text}</p>${blocks}</li></ul>`
  }
  if (['b','em','u','del','a','code','ul','ol','li','blockquote','table','tr','td','th','br','hr','span','strong','s','tbody','thead','tfoot'].includes(tag)) {
   let attrs=''
   if(tag==='a'){const url=el.getAttribute('href')||'';if(/^https?:\/\//.test(url))attrs=` href="${escape(url)}"`;else losses.add('相对路径或非网页链接')}
   if(tag==='blockquote')attrs+=blockAttributes(el,false)
   if(tag==='ol'){
    const start=el.getAttribute('start')||el.querySelector(':scope > li:first-child')?.getAttribute('seq')
    if(start&&/^\d{1,9}$/.test(start))attrs+=` start="${start}"`
   }
   if(tag==='li')attrs+=foldAttribute(el)
   if(tag==='span'){
    const color=el.getAttribute('text-color'),highlight=el.getAttribute('background-color')
    if(color&&/^(gray|red|orange|yellow|green|blue|purple)$/.test(color))attrs+=` data-text-color="${color}"`
    if(highlight&&/^(?:(?:light-|medium-)?(?:gray|red|orange|yellow|green|blue|purple))$/.test(highlight))attrs+=` data-text-highlight="${highlight}"`
   }
   const cell=tableCells.get(el)
   if(tag==='td'||tag==='th') {
    if(cell){attrs+=` colwidth="${cell.widths}"`;if(cell.colspan>1)attrs+=` colspan="${cell.colspan}"`;if(cell.rowspan>1)attrs+=` rowspan="${cell.rowspan}"`}
    const bg=el.getAttribute('background-color'),valign=el.getAttribute('vertical-align'),align=el.getAttribute('align');if(bg&&/^(?:(?:light-|medium-)?(?:gray|red|orange|yellow|green|blue|purple))$/.test(bg))attrs+=` data-cell-bg="${bg}"`;if(valign&&['middle','bottom'].includes(valign))attrs+=` data-cell-valign="${valign}"`;if(align&&['left','center','right'].includes(align))attrs+=` style="text-align:${align}"`
   }
   const supported=tag==='span'?['text-color','background-color']:tag==='blockquote'?['align','text-color','background-color']:tag==='li'?['folded','seq']:tag==='ol'?['start']:[]
   if(!['a','td','th'].includes(tag)&&Array.from(el.attributes).some(attr=>!supported.includes(attr.name)))losses.add('颜色、对齐、折叠等块属性')
   const output=cell?.header?'th':tag
   return `<${output}${attrs}>${children()}</${output}>`
  }
  if(tag==='img'){losses.add('本地图片与附件需要单独上传');return '<blockquote><p>图片待迁移：请上传对应图片。原始路径保留在 XML 文件中。</p></blockquote>'}
  losses.add(tag);return `<blockquote><p>暂不支持的块：${escape(tag)}。原内容已保存在 XML 原文件中。</p></blockquote>`
 }
 const root=xml.documentElement
 const html=Array.from(root.childNodes).map(convert).join('')
 const titleEl=root.querySelector('title')
 const title=titleEl?.textContent || ''
 const icon=titleEl?.getAttribute('icon') || undefined
 const coverSrc=titleEl?.getAttribute('cover') || ''
 const cover=coverSrc ? { src: coverSrc, x: Number(titleEl?.getAttribute('cover-x')) || 0, y: Number(titleEl?.getAttribute('cover-y')) || 0 } : undefined
 return {html:safeHTML(html),title,icon,cover,warning:'这是基础内容转换副本；完整 XML 原文件已保留。'+(losses.size?' 转换限制：'+Array.from(losses).join('、')+'。':' 原格式的高级样式可能与桌面端不同。')}
}
// The heading is for other Markdown readers. Only our explicit export marker
// distinguishes it from an author's first section, even if the names match.
const fileTitleMarker='<!-- mws:document-title -->'
const markdownName=(title:string)=>(title.trim()||'未命名文档').replace(/[\\/:*?"<>|]/g,'-')

export function markdownFile(title:string,body:string){
 const heading=title.trim().replace(/[\r\n]+/g,' ')
 const prefix=heading?'# '+heading+'\n\n'+fileTitleMarker+'\n\n':''
 return {name:markdownName(heading)+'.md',content:prefix+body+'\n'}
}

export function markdownFileBody(title:string,text:string){
 const heading=/^# ([^\r\n]{1,400})\r?\n\r?\n/.exec(text)
 if(!heading||!text.startsWith(fileTitleMarker,heading[0].length))return {title,text}
 const source=heading[1]
 const body=text.slice(heading[0].length+fileTitleMarker.length).replace(/^\r?\n\r?\n/,'')
 return {title:title===markdownName(source)?source:title,text:body}
}

export async function markdownFromHTML(html: string) {
 const root=new DOMParser().parseFromString(html,'text/html')
 for(const image of root.querySelectorAll('img')) {
  const src=image.getAttribute('src')||''
  if(src.startsWith('/api/assets/')) {
   const response=await fetch(src);if(!response.ok)throw new Error('导出图片失败，请重试')
   const blob=await response.blob()
   image.src=await new Promise<string>((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result));r.onerror=reject;r.readAsDataURL(blob)})
  }
 }
 // Never serialize KaTeX's presentation tree, even inside retained rich HTML.
 // A display equation's own centering is implicit in Markdown.
 for(const equation of root.querySelectorAll<HTMLElement>('span[data-type=equation]')){
  equation.textContent=equation.dataset.latex||''
  const paragraph=equation.parentElement
  if(equation.classList.contains('display-equation')&&paragraph?.matches('p')&&paragraph.childNodes.length===1&&paragraph.style.textAlign==='center'){
   paragraph.style.removeProperty('text-align')
  }
 }
 const td=new TurndownService({
  headingStyle:'atx',codeBlockStyle:'fenced',bulletListMarker:'-',
  blankReplacement:(_,node)=>{
   // Markdown collapses blank lines. An empty paragraph between two blocks
   // is deliberate spacing in the editor, including between adjacent grids.
   if(node.nodeName==='P'&&!node.parentElement?.closest('li,td,th'))return '\n\n'+node.outerHTML+'\n\n'
   return 'isBlock' in node&&node.isBlock?'\n\n':''
  }
 })
 td.use(gfm)
 td.keep(node=>['columns','callout','attachment','video','nested','countdown','whiteboard'].includes(node.getAttribute('data-type')||''))
 td.remove(node=>node.nodeName==='LABEL'&&node.parentElement?.getAttribute('data-type')==='taskItem')
 // Retain HTML for formatting that has no lossless Markdown representation.
 td.addRule('richInline',{filter:node=>node.matches('span[data-text-color],span[data-text-highlight],span[data-person-mention],u'),replacement:(_,node)=>(node as Element).outerHTML})
 // CommonMark emphasis cannot open against punctuation inside a word.
 // Rich spans add angle brackets that have the same effect in Chinese prose.
 td.addRule('adjacentEmphasis',{filter:node=>{
  if(!node.matches('strong,b,em,i'))return false
  const text=node.textContent||''
  return !!node.querySelector('span,u')||
   (/^[\p{P}\p{S}]/u.test(text)&&/[\p{L}\p{N}]$/u.test(node.previousSibling?.textContent||''))||
   (/[\p{P}\p{S}]$/u.test(text)&&/^[\p{L}\p{N}]/u.test(node.nextSibling?.textContent||''))
 },replacement:(_,node)=>node.outerHTML})
 td.addRule('richBlock',{filter:node=>
  node.matches('[data-document-role],[data-block-bg],[data-block-color],:is(p,h1,h2,h3,h4,h5,h6,blockquote)[style*="text-align"]')||
  (node.nodeName==='TABLE'&&!!node.querySelector('[data-cell-bg],[data-cell-valign],[rowspan]:not([rowspan="1"]),[colspan]:not([colspan="1"]),[colwidth]')),
  replacement:(_,node)=>'\n\n'+(node as Element).outerHTML+'\n\n'})
 td.addRule('sizedImages',{filter:node=>node.nodeName==='IMG'&&(node.hasAttribute('width')||node.hasAttribute('height')),replacement:(_content,node)=>(node as Element).outerHTML})
 td.addRule('tasks',{filter:node=>node.nodeName==='LI'&&node.getAttribute('data-type')==='taskItem',replacement:(content,node)=>`\n- [${(node as Element).getAttribute('data-checked')==='true'?'x':' '}] ${content.trim()}\n`})
 td.addRule('equations',{filter:node=>node.nodeName==='SPAN'&&node.getAttribute('data-type')==='equation',replacement:(_content,node)=>{const latex=(node as Element).getAttribute('data-latex')||'';return latex.includes('\n')||(node as Element).classList.contains('display-equation')?'$$\n'+latex+'\n$$':'$'+latex+'$'}})
 td.addRule('docLinks',{filter:node=>node.nodeName==='CITE'&&(node.getAttribute('type')==='doc'||node.getAttribute('data-type')==='doc-link'),replacement:(content,node)=>{const title=(node as Element).getAttribute('data-title')||content||'未命名文档';return `@${title}`}})
 return td.turndown(root.body.innerHTML)
}
export function download(content: string, name: string, type='text/markdown;charset=utf-8') {const url=URL.createObjectURL(new Blob([content],{type}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
