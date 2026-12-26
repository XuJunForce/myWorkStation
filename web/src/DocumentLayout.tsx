import {useEffect,useLayoutEffect,useMemo,useRef,useState,type CSSProperties,type ReactNode} from 'react'
import type {Editor} from '@tiptap/core'
import {Extension} from '@tiptap/core'
import {Plugin,type Transaction} from '@tiptap/pm/state'
import {ListTree,PanelLeftClose,ChevronDown,ChevronRight,FileText} from 'lucide-react'
import './documentLayout.css'
import {foldMutation,foldOnlyChange,revealFoldedPosition} from './SourceFolding'
import {sourceSelectAll} from './BlockSelection'
export type PageWidth='standard'|'wide'|'full'
// Source reading.rs: a read-only snapshot must reject every editing path, not only typing.
export const ReadingGuard=Extension.create({name:'readingGuard',addProseMirrorPlugins(){const editor=this.editor;return [new Plugin({filterTransaction:(tr,state)=>!tr.docChanged||editor.isEditable||tr.getMeta('preventUpdate')===true||!!tr.getMeta(foldMutation)&&foldOnlyChange(state.doc,tr.doc)})]}})
// Source catalogue.rs: minimum page padding 66, catalogue 236.5, text minimum 520.
export function pageLayout(o:number,max:number|null,hasCat:boolean,pinned:boolean){const center=(mode:'none'|'closed'|'overlay')=>{const margin=max===null?66:Math.max(66,(o-max)/2);return {left:margin,right:margin,mode,catWidth:236.5}};if(!hasCat)return center('none');if(!pinned)return center('closed');if(o<796)return center('overlay');let left:number,right:number;if(max===null){left=302.5;right=66}else if(o-66>=236.5+66+520){const a=Math.min(o-236.5-66,max),l=o-a;if(l/2<302.5){left=236.5+Math.max(66,(l-236.5)/2);right=Math.max(66,(l-236.5)/2)}else left=right=l/2}else{left=o-520-66;right=66}return {left,right,mode:'pinned' as const,catWidth:Math.min(left-66,265)-4}}
type Entry={pos:number;text:string;level:number;h1:boolean}
export function DocumentLayout({editor,title,id,width='standard',catalogueOpen=false,onCatalogue,cover,children,standardWidth=820}:{standardWidth?:number;editor:Editor;title:string;id:string;width?:PageWidth;catalogueOpen?:boolean;onCatalogue:(open:boolean)=>void;cover?:ReactNode;children:ReactNode}){
 const frame=useRef<HTMLDivElement>(null),scroll=useRef<HTMLDivElement>(null),[pane,setPane]=useState(1012),[generation,setGeneration]=useState(0),[active,setActive]=useState(-1),[folds,setFolds]=useState<Set<number>>(new Set())
 const jumpLock=useRef<number|null>(null),jumpFrame=useRef(0)
 const hasCover=Boolean(cover),previousCover=useRef({id,hasCover})
 const syncCoverScroll=()=>frame.current?.style.setProperty('--document-scroll-top',`${scroll.current?.scrollTop||0}px`)
 useLayoutEffect(()=>{const el=frame.current!;const observer=new ResizeObserver(([entry])=>setPane(entry.contentRect.width));observer.observe(el);setPane(el.clientWidth);return()=>observer.disconnect()},[])
 useEffect(()=>{const changed=({transaction}:{transaction:Transaction})=>{if(transaction.docChanged)setGeneration(x=>x+1)};editor.on('transaction',changed);return()=>{editor.off('transaction',changed)}},[editor])
 useLayoutEffect(()=>{
  const pane=scroll.current
  if(!pane)return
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
 },[id])
 useLayoutEffect(()=>{
  if(previousCover.current.id===id&&!previousCover.current.hasCover&&hasCover&&scroll.current)scroll.current.scrollTop=0
  previousCover.current={id,hasCover}
  syncCoverScroll()
 },[id,hasCover])
 useEffect(()=>{setActive(-1);setFolds(new Set())},[id])
 useEffect(()=>{
  const handleGlobalKeyDown=(event:KeyboardEvent)=>{
   if(event.defaultPrevented||event.isComposing)return
   const isKeyA=event.key.toLowerCase()==='a'||event.code==='KeyA'
   if(!isKeyA||!(event.metaKey||event.ctrlKey)||event.shiftKey||event.altKey)return
   const target=event.target as HTMLElement|null
   const activeEl=document.activeElement as HTMLElement|null
   const isDocTarget=(el:HTMLElement|null)=>Boolean(el&&(el.closest('.document-frame,.editor-pane,.document-scroll,.source-document,.document-catalogue')||frame.current?.contains(el)))
   const inDoc=isDocTarget(target)||isDocTarget(activeEl)
   if(!inDoc)return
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
 const entries=useMemo(()=>{const raw:Entry[]=[];editor.state.doc.descendants((node,pos)=>{if(['table','callout'].includes(node.type.name))return false;if(node.type.name==='heading')raw.push({pos,text:node.textContent.replaceAll('\n',' '),level:node.attrs.level,h1:node.attrs.level===1})});if(!raw.length)return [];const levels=[...new Set(raw.map(x=>x.level))].sort((a,b)=>a-b);return [{pos:-1,text:title.trim()||'未命名文档',level:1,h1:false},...raw.map(x=>({...x,level:levels.indexOf(x.level)+1}))]},[editor,generation,title,id])
 const layout=pageLayout(pane,width==='full'?null:width==='wide'?1020:standardWidth,!!entries.length,catalogueOpen)
 const spy=()=>{if(jumpLock.current!==null)return;const top=scroll.current?.getBoundingClientRect().top||0;let found=-1;for(const e of entries){if(e.pos<0)continue;const dom=editor.view.nodeDOM(e.pos);if(dom instanceof Element&&dom.getBoundingClientRect().top-top<=90)found=e.pos}setActive(found)}
 useEffect(()=>{const selection=()=>{if(!editor.isFocused)return;const pos=editor.state.selection.from;setActive(entries.filter(e=>e.pos<pos).at(-1)?.pos??-1)};editor.on('selectionUpdate',selection);return()=>{editor.off('selectionUpdate',selection)}},[editor,entries])
 useEffect(()=>()=>cancelAnimationFrame(jumpFrame.current),[])
 const jump=(entry:Entry)=>{setActive(entry.pos);jumpLock.current=entry.pos;if(entry.pos<0)scroll.current?.scrollTo({top:0});else {revealFoldedPosition(editor,entry.pos);const dom=editor.view.nodeDOM(entry.pos);if(dom instanceof HTMLElement&&scroll.current){const top=dom.getBoundingClientRect().top-scroll.current.getBoundingClientRect().top+scroll.current.scrollTop;scroll.current.scrollTo({top:top-20})}}cancelAnimationFrame(jumpFrame.current);jumpFrame.current=requestAnimationFrame(()=>{jumpFrame.current=requestAnimationFrame(()=>{jumpLock.current=null})})}
 let below:number|null=null
 const rows=entries.flatMap((e,i)=>{if(below!==null){if(e.level>below)return [];below=null}const parent=e.pos!==-1&&entries[i+1]?.level>e.level;if(parent&&folds.has(e.pos))below=e.level;return [{...e,parent}]})
 const pageInsets={'--document-inset-left':`${layout.left}px`,'--document-inset-right':`${layout.right}px`} as CSSProperties
 return <div ref={frame} className="document-frame" data-has-cover={hasCover} data-page-width={width} data-catalogue-mode={layout.mode} style={pageInsets}>
  <div className="document-scroll" ref={scroll} onPointerDown={handleScrollPointerDown} onScroll={()=>{if(hasCover)syncCoverScroll();spy()}}>
   {cover}
   <article className="document source-document">{children}</article>
  </div>
  {!!entries.length&&<aside className={`document-catalogue ${layout.mode}`} aria-label="文档目录" style={{width:layout.mode==='closed'?42:layout.catWidth+4}} onKeyDown={e=>{const isKeyA=e.key.toLowerCase()==='a'||e.code==='KeyA';if((e.metaKey||e.ctrlKey)&&!e.shiftKey&&!e.altKey&&isKeyA){e.preventDefault();e.stopPropagation();if(editor&&editor.isEditable){editor.commands.focus();editor.view.dispatch(editor.state.tr.setSelection(sourceSelectAll(editor.state)).setMeta('addToHistory',false))}}}}><button className="catalogue-toggle" aria-label={catalogueOpen?'收起目录':'展开目录'} title={catalogueOpen?'收起目录':'展开目录'} onClick={()=>onCatalogue(!catalogueOpen)}>{catalogueOpen?<PanelLeftClose size={18}/>:<ListTree size={18}/>}</button>{catalogueOpen&&<div className="catalogue-list">{rows.map(e=><div className={'catalogue-row '+(active===e.pos?'current':'')} key={e.pos} style={{paddingLeft:14*(e.level-1)}}>{e.parent?<button className={'catalogue-fold '+(folds.has(e.pos)?'folded':'')} aria-label={(folds.has(e.pos)?'展开 ':'折叠 ')+e.text} onClick={()=>setFolds(old=>{const next=new Set(old);next.has(e.pos)?next.delete(e.pos):next.add(e.pos);return next})}>{folds.has(e.pos)?<ChevronRight size={10}/>:<ChevronDown size={10}/>}</button>:<span className="catalogue-fold"/>}<button className={'catalogue-heading '+(e.pos<0?'catalogue-title ':'')+(e.h1?'h1':'')} aria-current={active===e.pos?'location':undefined} title={e.text} onClick={()=>jump(e)}>{e.pos<0&&<FileText size={13}/>}<span>{e.text}</span></button></div>)}</div>}</aside>}
 </div>
}
