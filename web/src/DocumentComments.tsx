import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import type {Editor} from '@tiptap/core'
import type {Transaction} from '@tiptap/pm/state'
import {Check,ChevronDown,ChevronUp,CircleCheck,History,MessageSquareText,RotateCcw,X} from 'lucide-react'
import {CommentComposer,DiscussionMessage,DiscussionReplies,newMessage,type ComposerTools,type ComposerDraft,type Entry} from './Discussion'
import {anchorAt,commentHighlights,locateThreads,mapAnchor,paintComments,revealComment,selectedAnchor,type CommentAnchor} from './documentCommentAnchors'
import {useMarginCards} from './useMarginCards'
import type {Thread,UpdateThreads} from './useDocumentComments'

export type CommentRequest={docId:string;kind:'list'|'compose'|'history';anchor?:CommentAnchor;id?:string}
type Props={
 editor:Editor;docId:string;comments:Thread[];update:UpdateThreads;request:CommentRequest|null
 show:(request:CommentRequest|null)=>void;reading:boolean
 feedback:(text:string)=>void;upload:(file:File)=>Promise<string>
}

const quoteText=(text?:string)=>text?.replaceAll('\uFFFC','[图片]')
const localCard=(id:string)=>document.getElementById('discussion-'+id)
const filters=['未解决','已解决','全部评论','我参与的'] as const
type Filter=typeof filters[number]

// Keep the floating action in the actual page margin. Wide tables can extend
// closer to the edge, so use their 32px gutter while they cross the button.
export function FullCommentButton({editor,onClick}:{editor:Editor;onClick:()=>void}){
 const ref=useRef<HTMLButtonElement>(null)
 useLayoutEffect(()=>{
  const action=ref.current,body=editor.view.dom,scroll=body.closest('.document-scroll')
  if(!action||!scroll)return
  let intersection:IntersectionObserver|undefined
  const layout=()=>{
   intersection?.disconnect()
   const {width,height,right}=scroll.getBoundingClientRect()
   const margin=right-body.getBoundingClientRect().right
   const inset=Math.min(37,Math.max(8,Math.floor((margin-36)/2)))
   action.style.setProperty('--comment-inset',inset+'px')
   const tables=body.querySelectorAll(':scope > .tableWrapper')
   if(!tables.length){action.removeAttribute('data-compact');return}
   const touching=new Set<Element>()
   // Observe just the area of the normal button, with four pixels of clearance.
   intersection=new IntersectionObserver(entries=>{
    for(const e of entries)e.isIntersecting?touching.add(e.target):touching.delete(e.target)
    action.toggleAttribute('data-compact',touching.size>0)
   },{root:scroll,rootMargin:`-${Math.max(0,height-128)}px 0px -84px -${Math.max(0,width-inset-40)}px`})
   tables.forEach(t=>intersection!.observe(t))
  }
  const size=new ResizeObserver(layout)
  size.observe(scroll);size.observe(body)
  const blocks=new MutationObserver(layout)
  blocks.observe(body,{childList:true})
  layout()
  return ()=>{size.disconnect();blocks.disconnect();intersection?.disconnect()}
 },[editor])
 return <button ref={ref} type="button" className="discussion-full-trigger" title="查看全文评论" aria-label="查看全文评论"
  onClick={onClick}><MessageSquareText size={16}/></button>
}

export function CommentCard({thread:t,tools,active,located,patch,remove,jump,copy}:{
 thread:Thread;tools:ComposerTools;active:boolean;located:boolean
 patch:(next:Partial<Thread>)=>boolean;remove:()=>void;jump:()=>void;copy:()=>void
}){
 const [reply,setReply]=useState(false)
 useEffect(()=>{if(t.resolved)setReply(false)},[t.resolved])
 const label=t.resolved?'重新打开':'解决评论'
 return <article id={'discussion-'+t.id} className="discussion-card" aria-current={active?'true':undefined} aria-label={t.resolved?'已解决的评论':'评论主题'}>
  <button className="discussion-quote" type="button" onClick={jump} title={t.kind==='document'?'查看全文评论':located?'定位到原文':'引用内容已更改或删除'}>
   {t.kind==='document'?<span>全文评论</span>:<span>{quoteText(t.quote)}</span>}
   {t.kind==='inline'&&!located&&<small>原文已变更</small>}
   {t.resolved&&<small><Check size={12}/>已解决</small>}
  </button>
  <DiscussionMessage {...tools} message={t} onEdit={patch} onDelete={remove} onCopy={copy}
   onReply={t.resolved?undefined:()=>setReply(!reply)}>
   <button className="discussion-resolve" aria-label={label} title={label} onClick={()=>patch({resolved:!t.resolved})}>
    {t.resolved?<RotateCcw size={15}/>:<CircleCheck size={16}/>}
   </button>
  </DiscussionMessage>
  <DiscussionReplies {...tools} items={t.replies||[]} onChange={replies=>patch({replies})} compose={reply} onCancel={()=>setReply(false)}/>
  {active&&!reply&&!t.resolved&&<button className="discussion-reply" onClick={()=>setReply(true)}>回复…</button>}
 </article>
}

// Reading mode has no formatting toolbar. Offer just the annotation action
// beside a native selection, without making the document editable.
function ReadingComment({editor,onCreate}:{editor:Editor;onCreate:(a:CommentAnchor)=>void}){
 const [at,setAt]=useState<{left:number;top:number;anchor:CommentAnchor}>()
 useEffect(()=>{
  const node=editor.view.dom
  const update=()=>{
   const selection=window.getSelection()
   if(!selection?.rangeCount||selection.isCollapsed||!node.contains(selection.anchorNode)||!node.contains(selection.focusNode))return setAt(undefined)
   const rect=selection.getRangeAt(0).getBoundingClientRect()
   const anchor=selectedAnchor(editor)
   if(!anchor)return setAt(undefined)
   setAt({anchor,left:Math.max(8,Math.min(innerWidth-88,rect.left+rect.width/2-36)),top:rect.top>102?rect.top-42:rect.bottom+6})
  }
  const hide=()=>setAt(undefined)
  document.addEventListener('selectionchange',update)
  window.addEventListener('scroll',hide,true)
  return ()=>{document.removeEventListener('selectionchange',update);window.removeEventListener('scroll',hide,true)}
 },[editor])
 return at&&<button className="discussion-reading" type="button" style={{left:at.left,top:at.top}}
  onMouseDown={e=>e.preventDefault()} onClick={()=>{onCreate(at.anchor);setAt(undefined)}}><MessageSquareText size={15}/>评论</button>
}

export function DocumentComments({editor,docId,comments,update,request,show,feedback,reading,upload}:Props){
 const threads=useMemo(()=>comments.filter(item=>item.docId===docId),[comments,docId])
 const panel=request?.docId===docId?request:null
 const [filter,setFilter]=useState<Filter>('未解决'),[active,setActive]=useState('')
 const [pending,setPending]=useState<CommentAnchor>()
 const [selection,setSelection]=useState<CommentAnchor>()
 const unsent=useRef<ComposerDraft|undefined>(undefined)
 const draftAnchor=useRef<CommentAnchor|undefined>(undefined)
 const [revision,setRevision]=useState(0)
 const stream=useRef<HTMLDivElement>(null)
 const close=useCallback(()=>{show(null);setPending(undefined);setActive('')},[show])
 const open=useCallback((id:string)=>show({docId,kind:'list',id}),[docId,show])
 const ranges=useMemo(()=>locateThreads(editor.state.doc,threads.filter(t=>t.kind==='inline')),[threads,revision,editor])
 const tools=useMemo(()=>({
  upload,names:[...new Set(Array.from(editor.view.dom.querySelectorAll('[data-person-mention]'),n=>n.textContent?.trim()||'').filter(Boolean))]
 }),[editor,docId,panel,upload])
 const list=threads.filter(t=>filter==='全部评论'||(filter==='已解决'?t.resolved:filter==='我参与的'?
  t.author==='我'||t.replies?.some(reply=>reply.author==='我'):!t.resolved))
  .sort((a,b)=>(ranges.get(a.id)?.from??Infinity)-(ranges.get(b.id)?.from??Infinity))
 const index=list.findIndex(t=>t.id===active)

 const jump=useCallback((id:string)=>{
  setActive(id)
  const anchor=ranges.get(id)
  if(anchor)revealComment(editor,anchor)
  else if(threads.find(t=>t.id===id)?.kind==='inline')feedback('引用内容已变更，已保留原评论')
  requestAnimationFrame(()=>localCard(id)?.scrollIntoView({block:'nearest'}))
 },[editor,ranges,threads,feedback])

 useLayoutEffect(()=>{
  if(!panel){setPending(undefined);setSelection(undefined);setActive('');return}
  setFilter(panel.kind==='history'?'全部评论':threads.find(t=>t.id===panel.id)?.resolved?'已解决':'未解决')
  setActive(panel.id||'')
  setPending(panel.anchor??(unsent.current?draftAnchor.current:undefined))
  setSelection(undefined)
  if(stream.current)stream.current.scrollTop=0
  let id=requestAnimationFrame(()=>{
   id=requestAnimationFrame(()=>{
    if(panel.id)jump(panel.id)
    if(panel.anchor)revealComment(editor,panel.anchor)
   })
  })
  return ()=>cancelAnimationFrame(id)
 },[panel])

 useEffect(()=>{
  const follow=()=>{
   const link=location.hash.match(/^#comment-([a-z0-9-]+)$/i)?.[1]
   if(!link)return
   if(threads.some(t=>t.id===link))open(link)
   else feedback('此评论不在当前浏览器的本地记录中')
  }
  follow()
  window.addEventListener('hashchange',follow)
  return ()=>window.removeEventListener('hashchange',follow)
 },[docId])
 useEffect(()=>{
  if(!panel)return
  const escape=(e:KeyboardEvent)=>{
   if(e.key!=='Escape'||e.defaultPrevented||e.isComposing||document.querySelector('dialog[open]'))return
   e.preventDefault();close()
   document.querySelector<HTMLButtonElement>('.writing-quick-comments')?.focus()
  }
  window.addEventListener('keydown',escape)
  return ()=>window.removeEventListener('keydown',escape)
 },[panel,close])

 // Only add view decorations. Comment changes must not create a new document
 // version, change the clipboard, appear in exports, or consume an undo step.
 const hasMarks=ranges.size>0||!!pending
 useLayoutEffect(()=>{
  if(!hasMarks||editor.isDestroyed)return
  editor.registerPlugin(commentHighlights())
  const node=editor.view.dom
  const click=(event:MouseEvent)=>{
   const target=event.target as Element
   if(target.closest('.doc-board button,.doc-board a'))return
   const id=target.closest<HTMLElement>('[data-discussion-id]')?.dataset.discussionId
   if(!id||id==='draft')return
   // A selected image is a non-collapsed native range, even on a single click.
   if(!(event.target instanceof HTMLImageElement)&&!target.closest('.doc-board')&&!window.getSelection()?.isCollapsed)return
   open(id)
  }
  node.addEventListener('click',click)
  return ()=>{
   node.removeEventListener('click',click)
   if(!editor.isDestroyed)editor.unregisterPlugin('documentComments')
  }
 },[editor,hasMarks,open])
 useLayoutEffect(()=>{
  if(!hasMarks)return
  const marks=new Map(ranges)
  for(const t of threads)if(t.resolved&&t.id!==active)marks.delete(t.id)
  if(pending&&!pending.detached)marks.set('draft',pending)
  paintComments(editor,marks,pending?'draft':active)
 },[editor,ranges,pending,active,hasMarks,threads])

 useLayoutEffect(()=>{
  if(!panel&&!threads.length&&!unsent.current)return
  const changed=({transaction:tr}:{transaction:Transaction})=>{
   if(tr.docChanged){
    if(!tr.getMeta('preventUpdate')){
     const moved=new Map<string,CommentAnchor>()
     for(const t of threads){
      const from=ranges.get(t.id)||t.anchor
      if(!from)continue
      const to=mapAnchor(tr,from)
      if(JSON.stringify(to)!==JSON.stringify(t.anchor))moved.set(t.id,to)
     }
     if(moved.size)update(all=>all.map(t=>t.docId===docId&&moved.has(t.id)?{...t,anchor:moved.get(t.id)}:t))
     if(pending)setPending(value=>value&&mapAnchor(tr,value))
     if(draftAnchor.current)draftAnchor.current=mapAnchor(tr,draftAnchor.current)
    }
    setRevision(n=>n+1)
   }
   if(panel&&tr.selectionSet&&!pending&&!unsent.current)setSelection(anchorAt(editor.state.doc,editor.state.selection))
   else if(panel&&tr.docChanged&&unsent.current)setSelection(draftAnchor.current)
  }
  editor.on('transaction',changed)
  return ()=>{editor.off('transaction',changed)}
 },[editor,panel,threads,ranges,pending,update,docId])

 const send=(entry:Entry)=>{
  const anchor=pending||selection
  if(anchor?.detached){feedback('引用文字已删除，请重新选择正文');return false}
  const thread:Thread={...newMessage(entry),docId,kind:anchor?'inline':'document',quote:anchor?.text,anchor}
  if(!update(all=>[thread,...all]))return false
  setSelection(undefined);setPending(undefined)
  open(thread.id)
  return true
 }
 const copy=async(id:string)=>{
  try{
   const url=new URL('/writing/articles/'+encodeURIComponent(docId),location.origin)
   url.hash='comment-'+id
   await navigator.clipboard.writeText(url.href)
   feedback('已复制本机评论链接')
  }catch{feedback('无法复制评论链接，请检查剪贴板权限')}
 }
 const create=(anchor:CommentAnchor)=>show({docId,kind:'compose',anchor})
 const current=pending||selection
 useLayoutEffect(()=>{if(panel)draftAnchor.current=current},[panel,current])
 const byId=new Map(list.map(t=>[t.id,t]))
 const slots=list.map(t=>t.id)
 if(pending)slots.splice(list.filter(t=>(ranges.get(t.id)?.from??Infinity)<pending.from).length,0,'draft')
 useMarginCards(editor,stream,!!panel&&panel.kind!=='history'&&filter==='未解决',slots,pending?'draft':active)
 const composer=<CommentComposer {...tools} draft={unsent} focus={panel?.kind==='compose'}
  label="输入评论内容" submitLabel="发送评论" placeholder={current?'添加评论…':'添加全文评论…'} onSend={entry=>send(entry)}
  onCancel={current?()=>{setPending(undefined);setSelection(undefined)}:undefined}>
  {current&&<div className="discussion-quote" title={quoteText(current.text)}>
   <span>{quoteText(current.text)}</span>
   <button type="button" aria-label="移除引用" onClick={()=>{setPending(undefined);setSelection(undefined)}}><X size={13}/></button>
  </div>}
 </CommentComposer>
 const card=(t:Thread)=><CommentCard key={t.id} thread={t} tools={tools}
  active={t.id===active} located={ranges.has(t.id)}
  patch={patch=>{
   const saved=update(all=>all.map(v=>v.docId===docId&&v.id===t.id?{...v,...patch}:v))
   if(saved&&patch.resolved!==undefined){
    setActive('');feedback(patch.resolved?'已解决，可在历史评论中重新打开':'已重新打开评论')
   }
   return saved
  }}
  remove={()=>{if(update(all=>all.filter(v=>v.id!==t.id||v.docId!==docId))){setActive('');feedback('评论已删除')}}}
  jump={()=>jump(t.id)} copy={()=>void copy(t.id)}/>
 return <>
  {!panel&&reading&&<ReadingComment editor={editor} onCreate={create}/>}
  {panel&&<aside className="discussion-panel" aria-label="文档评论">
   <header className="discussion-heading">
    <strong>{panel.kind==='history'?'历史评论':'评论'}（{list.length}）</strong>
    <button type="button" aria-label={panel.kind==='history'?'返回评论':'历史评论'} title={panel.kind==='history'?'返回评论':'历史评论'}
     onClick={()=>show({docId,kind:panel.kind==='history'?'list':'history'})}><History size={16}/></button>
    <button type="button" aria-label="关闭评论" title="关闭评论" onClick={close}><X size={18}/></button>
   </header>
   <div className="discussion-filters">
    <select aria-label="筛选评论" value={filter} onChange={e=>{setFilter(e.target.value as Filter);setActive('')}}>
     {filters.map(name=><option key={name}>{name}</option>)}
    </select>
    <span>{index>=0?(index+1)+' / '+list.length:''}</span>
    <button type="button" aria-label="上一条评论" disabled={!list.length||index===0} onClick={()=>jump(list[index===-1?list.length-1:index-1].id)}><ChevronUp size={16}/></button>
    <button type="button" aria-label="下一条评论" disabled={index>=list.length-1} onClick={()=>jump(list[index+1].id)}><ChevronDown size={16}/></button>
   </div>
   <div className="discussion-stream" ref={stream}>
    {!list.length&&!pending&&<div className="discussion-empty">
     <MessageSquareText size={38} strokeWidth={1.35}/>
     <strong>{filter==='已解决'?'暂无已解决的评论':filter==='未解决'&&threads.length?'评论已全部解决':'暂无评论'}</strong>
     {filter==='未解决'&&<span>选中正文添加评论，或在下方评论全文</span>}
    </div>}
    {slots.map(id=>{
     if(id==='draft')return <div className="discussion-new" key="draft">{composer}</div>
     return card(byId.get(id)!)
    })}
   </div>
   {!pending&&<footer>{composer}</footer>}
  </aside>}
 </>
}
