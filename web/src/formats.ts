import DOMPurify from 'dompurify'
import { Marked } from 'marked'
import {inlineEquation,displayEquation} from './equationMarkdown'
import TurndownService from 'turndown'
// @ts-expect-error Plugin ships without TypeScript declarations.
import { gfm } from 'turndown-plugin-gfm'
const escape = (s: string) => s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const equationSpan=(latex:string)=>`<span data-type="equation" data-latex="${escape(latex)}">${escape(latex)}</span>`
const marked=new Marked({extensions:[{name:'equationBlock',level:'block',start:source=>source.indexOf('$$'),tokenizer(source){const match=displayEquation(source);if(match)return {type:'equationBlock',...match}},renderer(token){return `<p style="text-align:center">${equationSpan(token.latex)}</p>`}},{name:'equationInline',level:'inline',start:source=>source.indexOf('$'),tokenizer(source,tokens){const previous=tokens.at(-1)?.raw.at(-1),match=inlineEquation(source,previous);if(match)return {type:'equationInline',...match}},renderer(token){return equationSpan(token.latex)}}]})
export const safeHTML = (html: string) => DOMPurify.sanitize(html, { ADD_ATTR: ['data-type','data-latex','data-checked','data-language','data-code-caption','data-code-wrap','data-cell-bg','data-cell-valign','data-text-color','data-text-highlight','colwidth'] })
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
 const tableWidths=new WeakMap<Element,string>()
 for(const table of xml.querySelectorAll('table')){const widths=Array.from(table.querySelectorAll('colgroup > col')).filter(col=>col.closest('table')===table).map(col=>Math.max(50,Number(col.getAttribute('width'))||120));if(!widths.length)continue;const rows=Array.from(table.querySelectorAll('tr')).filter(row=>row.closest('table')===table),used:boolean[][]=[];for(let r=0;r<rows.length;r++){used[r]??=[];let col=0;for(const cell of Array.from(rows[r].children)){if(!['td','th'].includes(cell.tagName.toLowerCase()))continue;while(used[r][col])col++;const span=Math.max(1,Math.min(widths.length,Number(cell.getAttribute('colspan'))||1)),down=Math.max(1,Math.min(rows.length-r,Number(cell.getAttribute('rowspan'))||1)),slice=widths.slice(col,col+span);if(slice.length===span)tableWidths.set(cell,slice.join(','));for(let y=r;y<r+down;y++){used[y]??=[];for(let x=col;x<col+span;x++)used[y][x]=true}col+=span}}}

 const convert = (n: Node): string => {
  if (n.nodeType === Node.TEXT_NODE) return escape(n.textContent || '')
  if (n.nodeType !== Node.ELEMENT_NODE) return ''
  const el = n as Element, tag = el.tagName.toLowerCase()
  const children = () => Array.from(el.childNodes).map(convert).join('')
  if (tag === 'title') return ''
  if(tag==='latex')return equationSpan(el.textContent||'')
  if(tag==='colgroup')return '';
  if(tag==='pre'){const code=el.querySelector('code');return `<pre data-language="${escape(el.getAttribute('lang')||'plaintext')}" data-code-caption="${escape(el.getAttribute('caption')??'代码块')}" data-code-wrap="${el.getAttribute('wrap')==='true'}"><code>${escape(code?.textContent??el.textContent??'')}</code></pre>`}
  if (/^h[1-9]$/.test(tag)) {const level=Math.min(Number(tag[1]),3); if(Number(tag[1])>3)losses.add('四级及以上标题转换为三级');return `<h${level}>${children()}</h${level}>`}
  if (['p','b','em','u','del','a','code','ul','ol','li','blockquote','pre','table','tr','td','th','br','hr','span','strong','s','tbody','thead'].includes(tag)) {
   let attrs=''
   if(tag==='a'){const url=el.getAttribute('href')||'';if(/^https?:\/\//.test(url))attrs=` href="${escape(url)}"`;else losses.add('相对路径或非网页链接')}
   if(tag==='td'||tag==='th') {for(const key of ['colspan','rowspan']){const v=el.getAttribute(key);if(v&&/^\d+$/.test(v))attrs+=` ${key}="${v}"`}
    const bg=el.getAttribute('background-color'),valign=el.getAttribute('vertical-align'),align=el.getAttribute('align');if(bg&&/^(?:(?:light-|medium-)?(?:gray|red|orange|yellow|green|blue|purple))$/.test(bg))attrs+=` data-cell-bg="${bg}"`;if(valign&&['middle','bottom'].includes(valign))attrs+=` data-cell-valign="${valign}"`;if(align&&['left','center','right'].includes(align))attrs+=` style="text-align:${align}"`
    const widths=tableWidths.get(el);if(widths)attrs+=` colwidth="${widths}"`
   }
   if(el.attributes.length && !['a','td','th'].includes(tag))losses.add('颜色、对齐、折叠等块属性')
   return `<${tag}${attrs}>${children()}</${tag}>`
  }
  if(tag==='checkbox')return `<ul data-type="taskList"><li data-type="taskItem" data-checked="${el.getAttribute('done')==='true'}"><p>${children()}</p></li></ul>`
  if(tag==='img'){losses.add('本地图片与附件需要单独上传');return '<blockquote><p>图片待迁移：请上传对应图片。原始路径保留在 XML 文件中。</p></blockquote>'}
  losses.add(tag);return `<blockquote><p>暂不支持的块：${escape(tag)}。原内容已保存在 XML 原文件中。</p></blockquote>`
 }
 const root=xml.documentElement
 const html=Array.from(root.childNodes).map(convert).join('')
 const title=root.querySelector('title')?.textContent || ''
 return {html:safeHTML(html),title,warning:'这是基础内容转换副本；完整 XML 原文件已保留。'+(losses.size?' 转换限制：'+Array.from(losses).join('、')+'。':' 原格式的高级样式可能与桌面端不同。')}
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
 const td=new TurndownService({headingStyle:'atx',codeBlockStyle:'fenced',bulletListMarker:'-'})
 td.use(gfm)
 td.keep(node=>['columns','callout','attachment','video','nested'].includes(node.getAttribute('data-type')||''))
 td.remove(node=>node.nodeName==='LABEL'&&node.parentElement?.getAttribute('data-type')==='taskItem')
 td.addRule('tasks',{filter:node=>node.nodeName==='LI'&&node.getAttribute('data-type')==='taskItem',replacement:(content,node)=>`\n- [${(node as Element).getAttribute('data-checked')==='true'?'x':' '}] ${content.trim()}\n`})
 td.addRule('equations',{filter:node=>node.nodeName==='SPAN'&&node.getAttribute('data-type')==='equation',replacement:(_content,node)=>{const latex=(node as Element).getAttribute('data-latex')||'';return latex.includes('\n')?'$$\n'+latex+'\n$$':'$'+latex+'$'}})
 return td.turndown(root.body.innerHTML)
}
export function download(content: string, name: string, type='text/markdown;charset=utf-8') {const url=URL.createObjectURL(new Blob([content],{type}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
