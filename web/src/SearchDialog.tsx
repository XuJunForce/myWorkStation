import {Fragment,useEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {Eye,FileText,Folder,PencilLine,Search,X} from 'lucide-react'
import {documentVisits} from './documentVisits'

type SearchItem={id:string;title:string;icon?:string;text:string;updated:string;deleted:boolean;kind:string}
const label=(item:SearchItem)=>item.title.trim()||(item.kind==='folder'?'未命名文件夹':'未命名文档')

function matchAt(text:string,query:string,from=0){
 if(!query)return -1
 const lower=text.toLowerCase()
 return (lower.length===text.length?lower:text).indexOf(query,from)
}

function Highlight({text,query,first=false}:{text:string;query:string;first?:boolean}){
 const output=[],needle=query.toLowerCase()
 let start=0,index=matchAt(text,needle)
 while(index>=0){
  output.push(<Fragment key={index}>{text.slice(start,index)}<mark>{text.slice(index,index+needle.length)}</mark></Fragment>)
  start=index+needle.length
  if(first)break
  index=matchAt(text,needle,start)
 }
 return <>{output}{text.slice(start)}</>
}

function snippet(text:string,query:string){
 const match=matchAt(text,query)
 if(match<0)return ''
 const start=text.lastIndexOf('\n',match-1)+1,before=Array.from(text.slice(start,match))
 const context=before.slice(-16).join('')
 const lines=(context+text.slice(match)).split('\n').map(line=>line.trimEnd()).filter(line=>line.trim())
 const prefix=before.length>16?'…':''
 return prefix+Array.from(lines.join('\u00a0\u00a0\u00a0')).slice(0,160).join('')
}

function relativeDate(value:string,now:number){
 const date=new Date(value),seconds=Math.max(0,Math.floor((now-date.getTime())/1000))
 if(seconds<60)return '刚刚'
 if(seconds<3600)return `${Math.floor(seconds/60)} 分钟前`
 const time=[date.getHours(),date.getMinutes()].map(value=>String(value).padStart(2,'0')).join(':')
 for(const [days,name] of ['今天','昨天','前天'].entries()){
  const day=new Date(now);day.setDate(day.getDate()-days)
  if(day.toDateString()===date.toDateString())return `${name} ${time}`
 }
 const short=`${date.getMonth()+1}月${date.getDate()}日`
 return date.getFullYear()===new Date(now).getFullYear()?`${short} ${time}`:`${date.getFullYear()}年${short}`
}

export function SearchDialog({items,onClose,onOpen}:{items:SearchItem[];onClose:()=>void;onOpen:(id:string)=>Promise<void>}){
 const [query,setQuery]=useState(''),[selected,setSelected]=useState(0),[opening,setOpening]=useState(false)
 const [visits]=useState(documentVisits),[now]=useState(Date.now)
 const ref=useRef<HTMLDivElement>(null),input=useRef<HTMLInputElement>(null),list=useRef<HTMLDivElement>(null)
 const returnFocus=useRef(document.activeElement as HTMLElement|null)
 const q=query.trim().toLowerCase(),live=items.filter(item=>!item.deleted)
 const order=(a:SearchItem,b:SearchItem)=>b.updated.localeCompare(a.updated)||a.id.localeCompare(b.id)
 const results=q?live.map(item=>({item,rank:item.title.toLowerCase().includes(q)?0:item.text.toLowerCase().includes(q)?1:2}))
  .filter(({rank})=>rank<2).sort((a,b)=>a.rank-b.rank||order(a.item,b.item)).map(({item})=>item):
  live.sort((a,b)=>(visits[b.id]>b.updated?visits[b.id]:b.updated).localeCompare(visits[a.id]>a.updated?visits[a.id]:a.updated)||order(a,b)).slice(0,20)
 useEffect(()=>{input.current?.focus();return()=>{if(returnFocus.current?.isConnected)returnFocus.current.focus()}},[])
 useEffect(()=>{ref.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({block:'nearest'})},[selected])
 const update=(value:string)=>{setQuery(value);setSelected(0);if(list.current)list.current.scrollTop=0}
 const open=async(id:string)=>{if(opening)return;setOpening(true);try{await onOpen(id)}finally{setOpening(false)}}
 return createPortal(<div className="search-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget)onClose()}}>
  <div className="search-dialog" ref={ref} role="dialog" aria-modal="true" aria-label="搜索文档" onKeyDown={event=>{
   if(event.key==='Escape'){event.preventDefault();onClose()}
   if(event.nativeEvent.isComposing)return
   if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();setSelected(index=>Math.max(0,Math.min(results.length-1,index+(event.key==='ArrowDown'?1:-1))))}
   if(event.key==='Enter'&&event.target===input.current&&results[selected]){event.preventDefault();void open(results[selected].id)}
   if(event.key==='Tab'){
    const controls=Array.from(ref.current?.querySelectorAll<HTMLElement>('input,button:not([disabled])')||[]),first=controls[0],last=controls.at(-1)
    if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus()}
    else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus()}
   }
  }}>
   <div className="search-dialog-input"><Search size={18}/><input ref={input} role="combobox" aria-label="搜索文档" aria-autocomplete="list" aria-controls="document-search-results" aria-expanded={true} aria-activedescendant={results[selected]?'search-result-'+results[selected].id:undefined} placeholder="搜索标题或正文…" value={query} onChange={event=>update(event.target.value)}/>
    <button aria-label={query?'清空搜索':'关闭搜索'} title={query?'清空搜索':'关闭搜索'} onClick={()=>{if(query){update('');input.current?.focus()}else onClose()}}><X size={18}/></button>
   </div>
   <div ref={list} className="search-results" id="document-search-results" role="listbox" aria-label="文档搜索结果">
    {!q&&results.length>0&&<div role="presentation" className="search-dialog-label">最近浏览</div>}
    {results.map((item,index)=>{
     const summary=snippet(item.text,q),visit=visits[item.id],Icon=item.kind==='folder'?Folder:FileText
     return <button id={'search-result-'+item.id} key={item.id} role="option" aria-selected={selected===index} className={`search-result ${selected===index?'active':''}`} onMouseMove={()=>setSelected(index)} onClick={()=>void open(item.id)} disabled={opening}>
      <span className="search-result-icon">{item.icon||<Icon size={18}/>}</span>
      <span className="search-result-text"><strong><Highlight text={label(item)} query={q} first/></strong>
       {summary&&<small className="search-result-summary"><Highlight text={summary} query={q}/></small>}
       <small className="search-result-meta"><span>所有者：我</span>{visit&&<span> · <Eye size={12}/>你在 {relativeDate(visit,now)}打开过</span>}<span> · <PencilLine size={12}/>我在 {relativeDate(item.updated,now)}修改过</span></small>
      </span>
     </button>
    })}
    {!results.length&&<p className="search-no-results">{q?'没有找到匹配的结果，尝试其他关键词进行搜索':'还没有文档'}</p>}
   </div>
   <div className="search-dialog-footer">支持 ↑↓ 键选择、Enter 键打开</div>
  </div>
 </div>,document.body)
}
