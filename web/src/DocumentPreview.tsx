import { memo, useMemo } from 'react'
import { generateHTML, type Extensions, type JSONContent } from '@tiptap/core'
import { FileText, Pin } from 'lucide-react'
import { safeHTML } from './formats'
export type HomeItem={topPinned?:boolean;icon?:string;id:string;kind:'note'|'folder';parent:string;title:string;content?:JSONContent;text:string;updated:string;created?:string;order?:number;deleted:boolean;pinned:boolean}
export const homeTitle=(x:Pick<HomeItem,'title'>)=>x.title.trim()||'未命名文档'
function bounded(doc:JSONContent){let budget=32;function cut(node:JSONContent,depth=0):JSONContent|null{if(budget--<=0||depth>8)return null;return {...node,text:node.text?.slice(0,600),content:node.content?.map(n=>cut(n,depth+1)).filter((n):n is JSONContent=>!!n)}}return cut(doc)||{type:'doc'}}
export const DocumentPreview=memo(function DocumentPreview({item,extensions,pad=18}:{item:HomeItem;extensions:Extensions;pad?:number}){
 const html=useMemo(()=>{try{return safeHTML(generateHTML(bounded(item.content||{type:'doc',content:[{type:'paragraph'}]}),extensions))}catch{return ''}},[item.content,extensions])
 const blank=!item.title.trim()&&!item.text.trim()&&!item.content?.content?.some(n=>!['paragraph','text'].includes(n.type||'')||n.content?.length)
 return <div className="native-preview" style={{padding:pad}} aria-hidden="true" inert>{blank?<div className="native-blank"><img src="/illus/blank-doc.svg" alt="" width={64} height={64}/><span>空白文档</span></div>:<><div className="native-preview-title">{item.icon&&<span style={{marginRight:4}}>{item.icon}</span>}{item.title}{item.topPinned&&<Pin size={14} className="document-pin-marker"/>}</div><div className="native-preview-body" dangerouslySetInnerHTML={{__html:html}}/></>}</div>
})
export function PaperSketch({seed}:{seed:string}){
 const lines=useMemo(()=>{let n=Array.from(seed).reduce((a,c)=>(a*31+c.charCodeAt(0))>>>0,17);return Array.from({length:30},(_,i)=>{n^=n<<13;n^=n>>>17;n^=n<<5;return {width:(i===0?42:30)+((n>>>0)%1000)/1000*(i===0?30:70)+'%'}})},[seed])
 return <div className="paper-sketch" aria-hidden="true">{lines.map((line,i)=><i key={i} style={line}/>)}</div>
}
