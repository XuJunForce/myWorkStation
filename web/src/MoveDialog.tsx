import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronRight, Folder, Library, Search, X } from 'lucide-react'
import './moveDialog.css'
type Entry={id:string;title:string;kind:'note'|'folder';parent:string;deleted:boolean;order?:number}
const name=(entry:Entry)=>entry.title.trim()||'未命名文件夹'
// Port of Quiet.md src/tree.rs::render_move_dialog (MIT).
export function MoveDialog({items,ids,onClose,onMove}:{items:Entry[];ids:string[];onClose:()=>void;onMove:(target:string)=>Promise<void>}){
 const [query,setQuery]=useState(''),[target,setTarget]=useState<string|null>(null),[expanded,setExpanded]=useState(new Set<string>()),[busy,setBusy]=useState(false),[error,setError]=useState('')
 const dialog=useRef<HTMLDivElement>(null),search=useRef<HTMLInputElement>(null),returnFocus=useRef(document.activeElement as HTMLElement|null)
 const excluded=useMemo(()=>{const set=new Set<string>();const visit=(id:string)=>{if(set.has(id))return;set.add(id);for(const entry of items)if(!entry.deleted&&entry.parent===id)visit(entry.id)};ids.forEach(visit);return set},[items,ids])
 const available=items.filter(x=>!x.deleted&&!excluded.has(x.id)),folders=available.filter(x=>x.kind==='folder')
 const q=query.trim().toLocaleLowerCase(),ready=target!==null&&(target===''||folders.some(x=>x.id===target))
 const rows:{entry:Entry;depth:number}[]=[]
 if(q){for(const entry of folders.filter(x=>name(x).toLocaleLowerCase().includes(q)))rows.push({entry,depth:0})}
 else{
  const visited=new Set<string>();const add=(parent:string,depth:number)=>{if(depth>64||visited.has(parent))return;visited.add(parent);for(const entry of folders.filter(x=>x.parent===parent).sort((a,b)=>(a.order??0)-(b.order??0)||a.id.localeCompare(b.id))){rows.push({entry,depth});if(expanded.has(entry.id))add(entry.id,depth+1)}};add('',0)
 }
 useLayoutEffect(()=>{search.current?.focus()},[])
 useEffect(()=>()=>{if(returnFocus.current?.isConnected)returnFocus.current.focus()},[])
 const toggle=(id:string)=>setExpanded(previous=>{const next=new Set(previous);next.has(id)?next.delete(id):next.add(id);return next})
 const confirm=async()=>{if(!ready||busy)return;setBusy(true);setError('');try{await onMove(target!)}catch(e){setError((e as Error).message);setBusy(false)}}
 const keyRow=(event:React.KeyboardEvent<HTMLElement>,id:string)=>{
  if(busy)return
  if(event.key==='Enter'||event.key===' '){event.preventDefault();setTarget(id)}
  if(event.key==='ArrowRight'&&id){event.preventDefault();setExpanded(previous=>new Set([...previous,id]))}
  if(event.key==='ArrowLeft'&&id){event.preventDefault();setExpanded(previous=>{const next=new Set(previous);next.delete(id);return next})}
  if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();const rows=Array.from(dialog.current?.querySelectorAll<HTMLElement>('[role=treeitem]')||[]),index=rows.indexOf(event.currentTarget);rows[Math.max(0,Math.min(rows.length-1,index+(event.key==='ArrowDown'?1:-1)))]?.focus()}
 }
 return createPortal(<div className="move-mask" onMouseDown={e=>{if(e.target===e.currentTarget&&!busy)onClose()}}><div className="move-dialog" ref={dialog} role="dialog" aria-modal="true" aria-label="移动到" aria-busy={busy} onKeyDown={e=>{
  if(e.key==='Escape'&&!busy){e.preventDefault();e.stopPropagation();onClose()}
  if(e.key==='Tab'){const controls=Array.from(dialog.current?.querySelectorAll<HTMLElement>('input,button:not([disabled]),[role=treeitem][tabindex="0"]')||[]),first=controls[0],last=controls[controls.length-1];if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus()}}
 }}>
 <div className="move-title">从 我的文档 移动到</div><button className="move-close" aria-label="关闭移动窗口" disabled={busy} onClick={onClose}><X size={18}/></button>
 <div className="move-browser"><aside className="move-locations"><div className="move-search"><Search size={15}/><input ref={search} aria-label="搜索目标位置" placeholder="搜索目标位置" value={query} disabled={busy} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==='ArrowDown'){e.preventDefault();dialog.current?.querySelector<HTMLElement>('[role=treeitem]')?.focus()}}}/></div><div className="move-library"><Library size={15}/><span>我的文档</span></div></aside>
 <div className="move-destinations" role="tree" aria-label="目标位置">
 {!q&&<div role="treeitem" aria-label="我的文档" aria-selected={target===''} aria-level={1} tabIndex={target===null||target===''?0:-1} className={`move-target-row move-root ${target===''?'picked':''}`} onClick={()=>!busy&&setTarget('')} onKeyDown={e=>keyRow(e,'')}><Library size={16}/><span>我的文档</span></div>}
 {q&&!rows.length&&<div className="move-no-results">无搜索结果</div>}
 {rows.map(({entry,depth},index)=>{const kids=available.some(x=>x.parent===entry.id),open=expanded.has(entry.id);return <div key={entry.id} role="treeitem" aria-label={name(entry)} aria-level={q?1:depth+2} aria-selected={target===entry.id} aria-expanded={!q&&kids?open:undefined} tabIndex={target===entry.id||(q&&index===0&&target===null)?0:-1} className={`move-target-row ${target===entry.id?'picked':''}`} style={{paddingLeft:16+(q?0:depth*20)}} onClick={()=>!busy&&setTarget(entry.id)} onKeyDown={e=>keyRow(e,entry.id)}>
 {!q&&<div className="move-arrow-space">{kids&&<button aria-label={(open?'收起 ':'展开 ')+name(entry)} aria-expanded={open} disabled={busy} onClick={e=>{e.stopPropagation();toggle(entry.id)}}><ChevronRight size={10} style={{transform:open?'rotate(90deg)':'rotate(0deg)'}}/></button>}</div>}
 <Folder size={16}/><span>{name(entry)}</span></div>})}
 </div></div>
 {error&&<div className="move-error" role="alert">{error}</div>}
 <div className="move-footer"><button className="move-cancel" disabled={busy} onClick={onClose}>取消</button><button className="move-confirm" disabled={!ready||busy} onClick={()=>void confirm()}>{busy?'正在移动…':'确定'}</button></div>
 </div></div>,document.body)
}
