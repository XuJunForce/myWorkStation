import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Search, X, FileText, ArrowUpLeft, Clock } from 'lucide-react'
type SearchItem={id:string;title:string;text:string;updated:string;deleted:boolean;kind:string}
const label=(x:SearchItem)=>x.title.trim()||'未命名文档'
function Highlight({text,query}:{text:string;query:string}){
 const index=text.toLocaleLowerCase().indexOf(query.toLocaleLowerCase());if(!query||index<0)return <>{text}</>
 return <>{text.slice(0,index)}<mark>{text.slice(index,index+query.length)}</mark>{text.slice(index+query.length)}</>
}
function snippet(text:string,query:string){const compact=text.replace(/\s+/g,' ');const index=compact.toLocaleLowerCase().indexOf(query.toLocaleLowerCase());const start=Math.max(0,index-35);return (start?'…':'')+compact.slice(start,start+150)+(compact.length>start+150?'…':'')}
export function SearchDialog({items,onClose,onOpen}:{items:SearchItem[];onClose:()=>void;onOpen:(id:string)=>Promise<void>}){
 const [query,setQuery]=useState(''),[selected,setSelected]=useState(0),[opening,setOpening]=useState(false)
 const ref=useRef<HTMLDivElement>(null),input=useRef<HTMLInputElement>(null),returnFocus=useRef(document.activeElement as HTMLElement|null)
 const q=query.trim(),results=items.filter(x=>x.kind==='note'&&!x.deleted&&(!q||(label(x)+'\n'+x.text).toLocaleLowerCase().includes(q.toLocaleLowerCase()))).sort((a,b)=>b.updated.localeCompare(a.updated)).slice(0,100)
 useEffect(()=>{input.current?.focus();return()=>{if(returnFocus.current?.isConnected)returnFocus.current.focus()}},[])
 useEffect(()=>{ref.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({block:'nearest'})},[selected])
 const open=async(id:string)=>{if(opening)return;setOpening(true);try{await onOpen(id)}finally{setOpening(false)}}
 return createPortal(<div className="search-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}><div className="search-dialog" ref={ref} role="dialog" aria-modal="true" aria-label="搜索文档" onKeyDown={e=>{
  if(e.key==='Escape'){e.preventDefault();onClose()}
  if(!e.nativeEvent.isComposing&&(e.key==='ArrowDown'||e.key==='ArrowUp')){e.preventDefault();setSelected(i=>Math.max(0,Math.min(results.length-1,i+(e.key==='ArrowDown'?1:-1))))}
  if(e.key==='Enter'&&!e.nativeEvent.isComposing&&results[selected]){e.preventDefault();void open(results[selected].id)}
  if(e.key==='Tab'){const controls=Array.from(ref.current?.querySelectorAll<HTMLElement>('input,button:not([disabled])')||[]);const first=controls[0],last=controls[controls.length-1];if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus()}}
 }}>
 <div className="search-dialog-input"><Search size={22}/><input ref={input} role="combobox" aria-label="搜索文档" aria-autocomplete="list" aria-controls="document-search-results" aria-expanded={true} aria-activedescendant={results[selected]?'search-result-'+results[selected].id:undefined} placeholder="搜索标题或正文…" value={query} onChange={e=>{setQuery(e.target.value);setSelected(0)}}/><button aria-label="关闭搜索" title="关闭搜索" onClick={onClose}><X size={22}/></button></div>
 <div className="search-dialog-label">{q?`搜索结果 · ${results.length}${results.length===100?'+':''}`:'最近编辑的文档'}</div>
 <div className="search-results" id="document-search-results" role="listbox" aria-label="文档搜索结果">{results.length?results.map((x,i)=><button id={'search-result-'+x.id} key={x.id} role="option" aria-selected={selected===i} className={`search-result ${selected===i?'active':''}`} onMouseMove={()=>setSelected(i)} onClick={()=>void open(x.id)} disabled={opening}><FileText size={21}/><span><strong><Highlight text={label(x)} query={q}/></strong>{q&&x.text&&<small><Highlight text={snippet(x.text,q)} query={q}/></small>}</span><ArrowUpLeft className="search-result-arrow" size={17}/></button>):<div className="search-no-results"><Search size={30}/><p>{q?'没有找到匹配的文档':'还没有文档'}</p><small>{q?'试试其他标题或正文关键词。':'新建一篇文档，开始记录。'}</small></div>}</div>
 <div className="search-dialog-footer"><span><Clock size={12}/> 本机文档 · 标题与正文</span><span>↑ ↓ 选择　↵ 打开　esc 关闭</span></div>
 </div></div>,document.body)
}
