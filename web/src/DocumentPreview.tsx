import { memo, useMemo, type CSSProperties } from 'react'
import { generateHTML, type Extensions, type JSONContent } from '@tiptap/core'
import { Pin } from 'lucide-react'
import { safeHTML } from './formats'
import { paperSwatches } from './calloutStyle'
export type HomeItem={topPinned?:boolean;icon?:string;id:string;kind:'note'|'folder';parent:string;title:string;content?:JSONContent;text:string;updated:string;created?:string;order?:number;deleted:boolean;pinned:boolean}
export const homeTitle=(x:Pick<HomeItem,'title'>)=>x.title.trim()||'未命名文档'

// Quiet.md keeps 32 document blocks, including those inside the first six table rows and columns.
function bounded(doc: JSONContent): JSONContent {
 let budget = 32

 function blocks(nodes: JSONContent[] = [], depth = 0): JSONContent[] {
  const result: JSONContent[] = []
  for (const node of nodes) {
   if (budget === 0 || depth > 8) break
   if (node.type === 'bulletList' || node.type === 'orderedList' || node.type === 'taskList') {
    result.push({...node, content: blocks(node.content, depth)})
    continue
   }
   budget--
   if (node.type === 'table') {
    result.push({...node, content: tableRows(node.content, depth + 1)})
   } else if (node.type === 'listItem' || node.type === 'taskItem' || node.type === 'sourceNest') {
    const [label, ...nested] = node.content ?? []
    result.push({...node, content: [...(label ? [clipText(label)] : []), ...blocks(nested, depth + 1)]})
   } else if (node.type === 'paragraph' || node.type === 'heading' || node.type === 'codeBlock') {
    result.push(clipText(node))
   } else {
    result.push({...node, content: node.content && blocks(node.content, depth + 1)})
   }
  }
  return result
 }

 function tableRows(rows: JSONContent[] = [], depth: number) {
  const visible = rows.slice(0, 6)
  const occupiedUntil = Array<number>(6).fill(0)
  return visible.map((row, index) => {
   const cells: JSONContent[] = []
   let column = 0
   for (const cell of row.content ?? []) {
    while (column < 6 && occupiedUntil[column] > index) column++
    if (column === 6) break
    const colspan = Math.min(cell.attrs?.colspan || 1, 6 - column)
    const rowspan = Math.min(cell.attrs?.rowspan || 1, visible.length - index)
    occupiedUntil.fill(index + rowspan, column, column + colspan)
    column += colspan
    const colwidth = cell.attrs?.colwidth?.slice(0, colspan)
    cells.push({...cell, attrs: {...cell.attrs, colspan, rowspan, colwidth}, content: blocks(cell.content, depth)})
   }
   return {...row, content: cells}
  })
 }

 return {...doc, content: blocks(doc.content)}
}

function clipText(block: JSONContent): JSONContent {
 if (!block.content) return block
 let remaining = 600
 const content: JSONContent[] = []
 for (const inline of block.content) {
  if (remaining === 0) break
  if (inline.text === undefined) {
   remaining--
   content.push(inline)
   continue
  }
  let text = ''
  for (const character of inline.text) {
   text += character
   if (--remaining === 0) break
  }
  if (text) content.push({...inline, text})
 }
 return {...block, content}
}

// Inside the picker the scaled paper keeps its light colors in either theme.
const paperStyle=Object.fromEntries(paperSwatches.split(';').map(swatch=>swatch.split(':'))) as CSSProperties
// Templates can be smaller than the stored table. Fit a copy of the column
// tracks to the available paper while preserving the editor's original widths.
export function sizePreviewTable(table: HTMLTableElement, mode: 'library'|'card'|'detail') {
 const columns = Array.from(table.querySelectorAll<HTMLTableColElement>(':scope > colgroup > col'))
 // Unsized columns use Quiet.md’s document model default, independent of the editor minimum.
 const widths = columns.map(col => parseFloat(col.style.width) || 100)
 const total = widths.reduce((sum, width) => sum + width, 0)
 table.style.removeProperty('min-width')
 if (mode !== 'detail') table.style.removeProperty('width')
 if (!total) return
 columns.forEach((col, i) => {
  col.style.removeProperty('min-width')
  if (mode === 'library') {
   col.style.removeProperty('width')
   col.style.setProperty('--preview-column-width', `${widths[i]}px`)
  } else col.style.width = `${100 * widths[i] / total}%`
 })
 if (mode === 'library') table.style.setProperty('--preview-table-width', `calc(${total}px * var(--preview-scale))`)
}

function previewHTML(doc: JSONContent, extensions: Extensions, paper: boolean) {
 const template = document.createElement('template')
 template.innerHTML = safeHTML(generateHTML(bounded(doc), extensions))
 for (const table of template.content.querySelectorAll('table')) sizePreviewTable(table, paper ? 'card' : 'library')
 for (const callout of template.content.querySelectorAll<HTMLElement>('.callout-block')) {
  const border = callout.dataset.calloutBorder
  if (border && border !== 'none') {
   const color = /^[a-z]+$/.test(border) ? `var(--border-${border})` : callout.style.borderColor
   callout.style.setProperty('--preview-callout-border', color)
  }
 }
 for (const img of template.content.querySelectorAll<HTMLImageElement>('img[width]')) {
  const width = Number(img.getAttribute('width'))
  if (Number.isFinite(width) && width > 0) img.style.width = `calc(${width}px * var(--preview-scale))`
 }
 return template.innerHTML
}

export const DocumentPreview=memo(function DocumentPreview({item,extensions,pad=18,paper=false}:{item:Pick<HomeItem,'title'|'content'|'text'|'icon'|'topPinned'>;extensions:Extensions;pad?:number;paper?:boolean}){
 const html=useMemo(()=>{try{return item.content ? previewHTML(item.content, extensions, paper) : ''}catch{return ''}},[item.content,extensions,paper])
 const blank=!item.title.trim()&&!item.text.trim()&&!item.content?.content?.some(n=>!['paragraph','text'].includes(n.type||'')||n.content?.length)
 return <div className="native-preview" style={{padding:pad,...(paper?paperStyle:undefined)}} aria-hidden="true" inert>{blank?<div className="native-blank"><img src="/illus/blank-doc.svg" alt="" width={64} height={64}/><span>空白文档</span></div>:<><div className="native-preview-title">{item.icon&&<span className="native-preview-icon">{item.icon}</span>}<span>{item.title}</span>{item.topPinned&&<Pin size={14} className="document-pin-marker"/>}</div><div className="native-preview-body" dangerouslySetInnerHTML={{__html:html}}/></>}</div>
})
export function PaperSketch({seed}:{seed:string}){
 const lines=useMemo(()=>{let n=Array.from(seed).reduce((a,c)=>(a*31+c.charCodeAt(0))>>>0,17);return Array.from({length:30},(_,i)=>{n^=n<<13;n^=n>>>17;n^=n<<5;return {width:(i===0?42:30)+((n>>>0)%1000)/1000*(i===0?30:70)+'%'}})},[seed])
 return <div className="paper-sketch" aria-hidden="true">{lines.map((line,i)=><i key={i} style={line}/>)}</div>
}
