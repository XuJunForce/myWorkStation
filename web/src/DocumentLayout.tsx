import {isDocumentSelectAll} from './documentKeys'
import {useEffect,useLayoutEffect,useMemo,useRef,useState,type CSSProperties,type ReactNode} from 'react'
import type {Editor} from '@tiptap/core'
import {Extension} from '@tiptap/core'
import {Plugin,type Transaction} from '@tiptap/pm/state'
import {ListTree,PanelLeftClose,ChevronDown,ChevronRight,FileText,Search,X,ChevronsDownUp,ChevronsUpDown} from 'lucide-react'
import './documentLayout.css'
import {foldMutation,foldOnlyChange,revealFoldedPosition} from './SourceFolding'
import {sourceSelectAll} from './BlockSelection'
export type PageWidth='standard'|'wide'|'full'
// Source reading.rs: a read-only snapshot must reject every editing path, not only typing.
export const ReadingGuard=Extension.create({name:'readingGuard',addProseMirrorPlugins(){const editor=this.editor;return [new Plugin({filterTransaction:(tr,state)=>!tr.docChanged||editor.isEditable||tr.getMeta('preventUpdate')===true||!!tr.getMeta(foldMutation)&&foldOnlyChange(state.doc,tr.doc)})]}})
// Source catalogue.rs: minimum page padding 66, catalogue 236.5, text minimum 520.
export function pageLayout(o:number,max:number|null,hasCat:boolean,pinned:boolean){const center=(mode:'none'|'closed'|'overlay')=>{const margin=max===null?66:Math.max(66,(o-max)/2);return {left:margin,right:margin,mode,catWidth:236.5}};if(!hasCat)return center('none');if(!pinned)return center('closed');if(o<796)return center('overlay');let left:number,right:number;if(max===null){left=302.5;right=66}else if(o-66>=236.5+66+520){const a=Math.min(o-236.5-66,max),l=o-a;if(l/2<302.5){left=236.5+Math.max(66,(l-236.5)/2);right=Math.max(66,(l-236.5)/2)}else left=right=l/2}else{left=o-520-66;right=66}return {left,right,mode:'pinned' as const,catWidth:Math.min(left-66,265)-4}}
type Entry={pos:number;key:string;text:string;level:number;h1:boolean}
export function DocumentLayout({editor,title,id,width='standard',catalogueOpen:pinned=false,onCatalogue,cover,children,standardWidth=820,dismissibleOutline=false,discussion=false,revision=false}:{revision?:boolean;discussion?:boolean;standardWidth?:number;dismissibleOutline?:boolean;editor:Editor;title:string;id:string;width?:PageWidth;catalogueOpen?:boolean;onCatalogue:(open:boolean)=>void;cover?:ReactNode;children:ReactNode}){
 const frame=useRef<HTMLDivElement>(null),scroll=useRef<HTMLDivElement>(null),[pane,setPane]=useState(1012),[generation,setGeneration]=useState(0),[active,setActive]=useState(-1),[folds,setFolds]=useState<Set<string>>(new Set())
 const transient=dismissibleOutline&&pane<(discussion?1160:796)
 const [overlay,setOverlay]=useState(false)
 const catalogueOpen=transient?overlay:pinned
 useEffect(()=>{setOverlay(false)},[id,transient])
 useEffect(()=>{
  if(!transient||!overlay)return
  const dismiss=(event:PointerEvent)=>{if(!(event.target as Element).closest('.document-catalogue'))setOverlay(false)}
  const escape=(event:KeyboardEvent)=>{
   if(event.key==='Escape'&&!event.defaultPrevented){
    setOverlay(false)
    frame.current?.querySelector<HTMLButtonElement>('.catalogue-toggle')?.focus()
   }
  }
  document.addEventListener('pointerdown',dismiss,true)
  window.addEventListener('keydown',escape)
  return ()=>{document.removeEventListener('pointerdown',dismiss,true);window.removeEventListener('keydown',escape)}
 },[transient,overlay])
 const list=useRef<HTMLDivElement>(null),searchButton=useRef<HTMLButtonElement>(null),[query,setQuery]=useState<string|null>(null)
 const jumpLock=useRef<number|null>(null),jumpFrame=useRef(0)
 const hasCover=Boolean(cover),previousCover=useRef({id,hasCover})
 const syncCoverScroll=()=>frame.current?.style.setProperty('--document-scroll-top',`${scroll.current?.scrollTop||0}px`)
 useLayoutEffect(()=>{const el=frame.current!;const observer=new ResizeObserver(([entry])=>setPane(entry.contentRect.width));observer.observe(el);setPane(el.clientWidth);return()=>observer.disconnect()},[])
 useEffect(()=>{const changed=({transaction}:{transaction:Transaction})=>{if(transaction.docChanged)setGeneration(x=>x+1)};editor.on('transaction',changed);return()=>{editor.off('transaction',changed)}},[editor])
 useLayoutEffect(()=>{
  const pane=scroll.current
  if(!pane||revision)return
  const key=`mws-document-scroll:${id}`
  let position=0,lastSaved=0
  try{const saved=Number(localStorage.getItem(key));if(Number.isFinite(saved)&&saved>0)lastSaved=saved}catch{}
  pane.scrollTop=lastSaved
  position=pane.scrollTop
  const record=()=>{position=pane.scrollTop}
  const save=()=>{
   if(position===lastSaved)return
   try{if(position>0)localStorage.setItem(key,String(position));else localStorage.removeItem(key);lastSaved=position}catch{}
  }
  pane.addEventListener('scroll',record,{passive:true})
  window.addEventListener('pagehide',save)
  return()=>{save();pane.removeEventListener('scroll',record);window.removeEventListener('pagehide',save)}
 },[id,revision])
 useLayoutEffect(()=>{
  if(previousCover.current.id===id&&!previousCover.current.hasCover&&hasCover&&scroll.current)scroll.current.scrollTop=0
  previousCover.current={id,hasCover}
  syncCoverScroll()
 },[id,hasCover])
 useEffect(()=>{setActive(-1);setFolds(new Set());setQuery(null);jumpLock.current=null},[id])
 useEffect(()=>{if(!catalogueOpen)setQuery(null)},[catalogueOpen])
 useEffect(()=>{
  const handleGlobalKeyDown=(event:KeyboardEvent)=>{
   if(event.defaultPrevented||event.isComposing)return
   if(!isDocumentSelectAll(event))return
   const target=event.target as HTMLElement|null
   const activeEl=document.activeElement as HTMLElement|null
   const isDocTarget=(el:HTMLElement|null)=>Boolean(el&&(el.closest('.document-frame,.editor-pane,.document-scroll,.source-document,.document-catalogue')||frame.current?.contains(el)))
   const inDoc=isDocTarget(target)||isDocTarget(activeEl)
   if(!inDoc||target?.closest('dialog,.writing-templates,.catalogue-search'))return
   if(activeEl&&['INPUT','SELECT'].includes(activeEl.tagName))return
   if(activeEl&&activeEl.tagName==='TEXTAREA'&&!activeEl.classList.contains('doc-title'))return
   if(activeEl?.classList.contains('doc-title')){
    const field=activeEl as HTMLTextAreaElement
    if(field.selectionStart!==0||field.selectionEnd!==field.value.length)return
   }
   event.preventDefault()
   event.stopPropagation()
   editor.commands.focus()
   editor.view.dispatch(editor.state.tr.setSelection(sourceSelectAll(editor.state)).setMeta('addToHistory',false))
  }
  window.addEventListener('keydown',handleGlobalKeyDown,true)
  return()=>window.removeEventListener('keydown',handleGlobalKeyDown,true)
 },[editor])
 const handleScrollPointerDown=(event:React.PointerEvent<HTMLDivElement>)=>{
  if(event.button!==0)return
  const target=event.target as HTMLElement|null
  if(!target)return
  if(target.closest('button,input,textarea,select,a,[contenteditable="true"],.callout-icon,.source-block-handle,.document-catalogue'))return
  if(editor&&editor.isEditable){
   const scrollEl=scroll.current
   const writingArea=scrollEl?.querySelector('.writing-area')
   if(writingArea){
    const rect=writingArea.getBoundingClientRect()
    if(event.clientY>rect.bottom){
     editor.commands.focus('end')
     return
    }
   }
   editor.commands.focus()
  }
 }
 const entries=useMemo(()=>{const raw:Entry[]=[];editor.state.doc.descendants((node,pos)=>{if(['table','callout'].includes(node.type.name))return false;if(node.type.name==='heading')raw.push({pos,key:node.attrs.blockUid||String(pos),text:node.textContent.replaceAll('\n',' ').trim()||'未命名标题',level:node.attrs.level,h1:node.attrs.level===1})});if(!raw.length)return [];const levels=[...new Set(raw.map(x=>x.level))].sort((a,b)=>a-b);return [{pos:-1,key:'page-title',text:title.trim()||'未命名文档',level:1,h1:false},...raw.map(x=>({...x,level:levels.indexOf(x.level)+1}))]},[editor,generation,title,id])
 const baseLayout=pageLayout(pane,width==='full'?null:width==='wide'?1020:standardWidth,!!entries.length,catalogueOpen&&!transient)
 const layout=transient&&catalogueOpen&&entries.length?{...baseLayout,mode:'overlay' as const}:baseLayout
 const spy=()=>{
  const box=scroll.current
  if(!box||jumpLock.current!==null||editor.isDestroyed)return
  const top=box.getBoundingClientRect().top,atEnd=box.scrollTop>0&&box.scrollTop+box.clientHeight>=box.scrollHeight-2
  let found=-1
  for(const e of entries){
   if(e.pos<0)continue
   const dom=editor.view.nodeDOM(e.pos)
   if(!(dom instanceof Element)||!dom.getClientRects().length)continue
   if(dom.getBoundingClientRect().top-top<=90||atEnd)found=e.pos
  }
  setActive(found)
 }
 useEffect(()=>{
  const raf=requestAnimationFrame(spy)
  return()=>cancelAnimationFrame(raf)
 },[id,pane,layout.mode,width,entries.length])
 useLayoutEffect(()=>{
  const box=list.current,selected=box?.querySelector<HTMLElement>('.current')
  if(!box||!selected||query!==null)return
  const row=selected.getBoundingClientRect(),bounds=box.getBoundingClientRect()
  if(row.top<bounds.top)box.scrollTop+=row.top-bounds.top-8
  if(row.bottom>bounds.bottom)box.scrollTop+=row.bottom-bounds.bottom+8
 },[active,catalogueOpen,query,folds])
 useEffect(()=>{
  const selection=()=>{
   if(!editor.isFocused||jumpLock.current!==null)return
   const pos=editor.state.selection.from
   setActive(entries.filter(e=>e.pos<pos).at(-1)?.pos??-1)
  }
  editor.on('selectionUpdate',selection)
  return()=>{editor.off('selectionUpdate',selection)}
 },[editor,entries])
 useEffect(()=>()=>cancelAnimationFrame(jumpFrame.current),[])
 const branchKeys=entries.filter((e,i)=>e.pos!==-1&&entries[i+1]?.level>e.level).map(e=>e.key)
 const allFolded=branchKeys.length>0&&branchKeys.every(key=>folds.has(key))
 const search=query?.trim().toLowerCase()
 let below:number|null=null
 const rows=entries.flatMap((e,i)=>{
  if(search)return e.text.toLowerCase().includes(search)?[{...e,parent:false}]:[]
  if(below!==null){if(e.level>below)return [];below=null}
  const parent=e.pos!==-1&&entries[i+1]?.level>e.level
  if(parent&&folds.has(e.key))below=e.level
  return [{...e,parent}]
 })
 const closeSearch=()=>{setQuery(null);searchButton.current?.focus()}
 const displayActive=search?active:rows.filter(e=>e.pos<=active).at(-1)?.pos
 const jump=(entry:Entry)=>{
  if(query!==null){
   const parents:Entry[]=[]
   for(const candidate of entries){
    if(candidate.pos>=entry.pos)break
    while(parents.length&&parents.at(-1)!.level>=candidate.level)parents.pop()
    parents.push(candidate)
   }
   setFolds(old=>new Set([...old].filter(key=>!parents.some(p=>p.level<entry.level&&p.key===key))))
   closeSearch()
  }
  setActive(entry.pos)
  if(transient)setOverlay(false)
  jumpLock.current=entry.pos
  if(entry.pos<0)scroll.current?.scrollTo({top:0})
  else {
   revealFoldedPosition(editor,entry.pos)
   const dom=editor.view.nodeDOM(entry.pos)
   if(dom instanceof HTMLElement&&scroll.current){
    const top=dom.getBoundingClientRect().top-scroll.current.getBoundingClientRect().top+scroll.current.scrollTop
    scroll.current.scrollTo({top:top-20})
   }
  }
  cancelAnimationFrame(jumpFrame.current)
  jumpFrame.current=requestAnimationFrame(()=>{jumpFrame.current=requestAnimationFrame(()=>{jumpLock.current=null})})
 }
 const pageInsets={'--document-inset-left':`${layout.left}px`,'--document-inset-right':`${layout.right}px`} as CSSProperties
 return <div ref={frame} className="document-frame" data-has-cover={hasCover} data-page-width={width} data-catalogue-mode={layout.mode} style={pageInsets}>
  <div className={revision?'document-scroll writing-review-scroll':'document-scroll'} ref={scroll} onPointerDown={handleScrollPointerDown} onScroll={()=>{if(hasCover)syncCoverScroll();spy()}}>
   {cover}
   <article className="document source-document">{children}</article>
  </div>
  {!!entries.length&&<aside className={`document-catalogue ${layout.mode}`} aria-label="文档目录" data-local-escape={transient&&overlay?'':undefined} style={{width:layout.mode==='closed'?42:layout.catWidth+4}} onKeyDown={e=>{
   if((e.target as Element).closest('input'))return
   if(e.key==='Escape'&&transient&&overlay&&!e.nativeEvent.isComposing){
    e.preventDefault();e.stopPropagation();setOverlay(false)
    frame.current?.querySelector<HTMLButtonElement>('.catalogue-toggle')?.focus()
    return
   }
   if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)&&catalogueOpen){
    const buttons=Array.from(list.current?.querySelectorAll<HTMLButtonElement>('.catalogue-heading')||[])
    const index=buttons.indexOf(document.activeElement as HTMLButtonElement)
    e.preventDefault()
    buttons[e.key==='Home'?0:e.key==='End'?buttons.length-1:Math.max(0,Math.min(buttons.length-1,index+(e.key==='ArrowDown'?1:-1)))]?.focus()
   }
  }}>
   <button className="catalogue-toggle" aria-label={catalogueOpen?'收起目录':'展开目录'} title={catalogueOpen?'收起目录':'展开目录'} aria-expanded={catalogueOpen} onClick={()=>transient?setOverlay(!overlay):onCatalogue(!catalogueOpen)}>{catalogueOpen?<PanelLeftClose size={18}/>:<ListTree size={18}/>}</button>
   {catalogueOpen&&<>
    <div className="catalogue-tools">
     {!!branchKeys.length&&!search&&<button aria-label={allFolded?'展开全部目录':'折叠全部目录'} title={allFolded?'展开全部目录':'折叠全部目录'} onClick={()=>setFolds(new Set(allFolded?[]:branchKeys))}>{allFolded?<ChevronsUpDown size={15}/>:<ChevronsDownUp size={15}/>}</button>}
     <button ref={searchButton} aria-label="搜索目录" title="搜索目录" aria-expanded={query!==null} onClick={()=>setQuery(query===null?'':null)}><Search size={15}/></button>
    </div>
    {query!==null&&<div className="catalogue-search">
     <input autoFocus data-local-escape="" aria-label="筛选目录标题" placeholder="搜索目录" value={query} onChange={event=>setQuery(event.target.value)} onKeyDown={event=>{
      if(event.nativeEvent.isComposing)return
      if(event.key==='Escape'){event.preventDefault();event.stopPropagation();closeSearch()}
      if(event.key==='Enter'&&rows[0]){event.preventDefault();jump(rows[0])}
      if(event.key==='ArrowDown')list.current?.querySelector<HTMLButtonElement>('.catalogue-heading')?.focus()
     }}/>
     <button aria-label="关闭目录搜索" onClick={closeSearch}><X size={14}/></button>
    </div>}
    <div className="catalogue-list" ref={list}>
     {!rows.length&&<span className="catalogue-no-results">没有匹配的标题</span>}
     {rows.map(e=><div className={'catalogue-row '+(displayActive===e.pos?'current':'')} key={e.key} style={{paddingLeft:14*(e.level-1)}}>
      {e.parent?<button className={'catalogue-fold '+(folds.has(e.key)?'folded':'')} aria-expanded={!folds.has(e.key)} aria-label={(folds.has(e.key)?'展开 ':'折叠 ')+e.text} onClick={()=>setFolds(old=>{
       const next=new Set(old)
       if(next.has(e.key))next.delete(e.key);else next.add(e.key)
       return next
      })}>{folds.has(e.key)?<ChevronRight size={10}/>:<ChevronDown size={10}/>}</button>:<span className="catalogue-fold"/>}
      <button className={'catalogue-heading '+(e.pos<0?'catalogue-title ':'')+(e.h1?'h1':'')} aria-current={displayActive===e.pos?'location':undefined} title={e.text} onClick={()=>jump(e)}>
       {e.pos<0&&<FileText size={13}/>}<span>{e.text}</span>
      </button>
     </div>)}
    </div>
   </>}
  </aside>}
 </div>
}
