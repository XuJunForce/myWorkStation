import {useEffect,useLayoutEffect,useRef,useState,type KeyboardEvent} from 'react'
import {EditorContent,useEditorState} from '@tiptap/react'
import {ArrowLeft,Bold,Check,ChevronDown,ChevronUp,Download,Italic,List,ListOrdered,MessageSquareText,PenLine,Redo2,Underline,Undo2,X} from 'lucide-react'
import {DiscussionAuthor,DiscussionReplies,ReactionButton,Reactions,type ComposerTools} from './Discussion'
import {DocumentModeItems} from './DocumentModeItems'
import {DocumentLayout,type PageWidth} from './DocumentLayout'
import {coverObjectPosition,type CoverData} from './DocumentCover'
import {useMarginCards} from './useMarginCards'
import {WhiteboardHost} from './whiteboard/WhiteboardHost'
import {WritingDialog} from './WritingDialog'
import {revealFoldedPosition} from './SourceFolding'
import {download,safeHTML} from './formats'
import {documentPaperCSS} from './documentPaper'
import {paintSuggestions,type Change,type ReviewNote} from './documentSuggestions'
import {useReviewSession,type ReviewOptions} from './reviewSession'

type Props=ReviewOptions&ComposerTools&{
 title:string;width:number;pageWidth?:PageWidth;catalogueOpen?:boolean
 icon?:string;cover?:CoverData|null;onMode:(reading:boolean)=>Promise<boolean>
}

function RevisionCard({change:c,index,current,busy,blocked,jump,decide,discuss,tools}:{
 change:Change;index:number;current:boolean;busy:boolean;blocked:boolean;jump:()=>void
 decide:(accept:boolean)=>void;discuss:(patch:Partial<ReviewNote>)=>boolean;tools:ComposerTools
}){
 const [reply,setReply]=useState(false)
 const number='第 '+(index+1)+' 处修订'
 const reactions=(reactions:string[])=>discuss({reactions})
 return <div className="writing-review-change discussion-card" aria-current={current?'true':undefined}>
  <DiscussionAuthor date={c.note.created}>
   <button aria-label={'评论'+number} title="评论修订" onClick={()=>setReply(!reply)} disabled={busy}><MessageSquareText size={15}/></button>
   <ReactionButton value={c.note.reactions} onChange={reactions}/>
   <button className="revision-accept" aria-label={'接受'+number} title="接受修订" disabled={busy||blocked} onClick={()=>decide(true)}><Check size={17}/></button>
   <button className="revision-reject" aria-label={'拒绝'+number} title="拒绝修订" disabled={busy} onClick={()=>decide(false)}><X size={17}/></button>
  </DiscussionAuthor>
  <button className="revision-summary" aria-label={'定位'+number+'，'+c.kind} onClick={jump}>
   <span>{c.kind}</span>
   {c.kind==='格式'?<span>{c.detail||'更改样式'} · {c.proposed}</span>:<span>
    {c.previous&&<del>{c.previous}</del>}{c.kind==='替换'&&' → '}{c.proposed&&<ins>{c.proposed}</ins>}
   </span>}
  </button>
  <Reactions value={c.note.reactions} onChange={reactions}/>
  <DiscussionReplies {...tools} items={c.note.replies||[]} onChange={replies=>discuss({replies})} compose={reply} onCancel={()=>setReply(false)}/>
 </div>
}

export function DocumentReview(props:Props){
 const {title,width,reading,upload,names,onMode,pageWidth,icon,cover}=props
 const [outline,setOutline]=useState(!!props.catalogueOpen)
 const [switching,setSwitching]=useState(false),[switchFailed,setSwitchFailed]=useState(false)
 const session=useReviewSession(props)
 const {editor,state,stored,scope,busy,error,stale,failed,close,clear,decide,travel,discuss}=session
 const saveStatus=!stored?'正在保存草稿…':scope==='device'?'草稿已保存到本机':'草稿仅保存在此标签页'
 const [discard,setDiscard]=useState(false),[active,setActive]=useState(0),[modes,setModes]=useState(false)
 const list=useRef<HTMLDivElement>(null),mode=useRef<HTMLDivElement>(null)
 const selection=useEditorState({editor,selector:({editor})=>({
  bold:editor?.isActive('bold'),italic:editor?.isActive('italic'),underline:editor?.isActive('underline'),
  bullet:editor?.isActive('bulletList'),ordered:editor?.isActive('orderedList'),
  pos:editor?.state.selection.from
 })})
 const changes=state?.changes||[]
 const current=Math.min(active,changes.length-1)
 const blocked=stale||reading||failed
 const focusCard=(index:number)=>{
  if(index<0||!changes[index])return
  list.current?.children[index]?.scrollIntoView({block:'nearest'})
  setActive(index)
 }
 const jump=(index:number)=>{
  if(!editor||!changes[index])return
  const {from}=changes[index].after
  revealFoldedPosition(editor,from)
  const anchor=editor.view.dom.querySelector('[data-revision="'+index+'"]')
  if(anchor)anchor.scrollIntoView({block:'center'})
  focusCard(index)
 }
 useLayoutEffect(()=>{
  if(editor&&state)paintSuggestions(editor,state.changes,current)
 },[editor,state,current])
 useMarginCards(editor,list,true,changes.map((_,i)=>String(i)),String(current),true)
 useEffect(()=>{
  if(!editor)return
  const click=(event:MouseEvent)=>{
   const target=(event.target as Element).closest<HTMLElement>('[data-revision]')
   if(target)focusCard(Number(target.dataset.revision))
  }
  const node=editor.view.dom
  node.addEventListener('click',click)
  return ()=>node.removeEventListener('click',click)
 },[editor,state])
 useEffect(()=>{
  if(!editor||!editor.isFocused||!selection?.pos)return
  const pos=selection.pos
  const at=changes.findIndex(c=>c.after.from<=pos&&pos<=c.after.to)
  if(at!==-1)focusCard(at)
 },[editor,state,selection?.pos])
 useEffect(()=>{
  if(!modes)return
  mode.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus()
  const hide=(e:Event)=>{if(!mode.current?.contains(e.target as Node))setModes(false)}
  document.addEventListener('pointerdown',hide,true)
  return ()=>document.removeEventListener('pointerdown',hide,true)
 },[modes])
 const keys=(event:KeyboardEvent)=>{
  if((event.target as Element).closest('.writing-board'))return
  if(event.nativeEvent.isComposing||(event.target as Element).closest('textarea,input'))return
  if(!event.metaKey&&!event.ctrlKey)return
  if(event.altKey&&event.code==='KeyX'){
   event.preventDefault();event.stopPropagation();close()
  }else if(event.code==='KeyZ'||event.code==='KeyY'){
   event.preventDefault();event.stopPropagation();void travel(event.shiftKey||event.code==='KeyY')
  }
 }
 const saveCopy=()=>{
  if(!editor)return
  const heading=document.createElement('h1')
  heading.textContent=title
  const style='body{font:16px/1.625 system-ui;color:#222;margin:40px auto;padding:0 24px;max-width:820px;overflow-wrap:anywhere}table{border-collapse:collapse}td,th{padding:6px 10px;border:1px solid #ddd}'+documentPaperCSS
  download('<!doctype html><meta charset="utf-8"><style>'+style+'</style><article>'+heading.outerHTML+safeHTML(editor.getHTML())+'</article>',title.replace(/[\\/:*?"<>|]/g,'-')+'-修订.html','text/html;charset=utf-8')
 }
 const changeMode=(read:boolean)=>{if(close()&&reading!==read)void onMode(read)}
 const enableEditing=async()=>{
  if(switching||!reading||busy)return
  setSwitching(true)
  const ok=await onMode(false)
  setSwitching(false);setSwitchFailed(!ok)
  if(ok&&editor&&!editor.isDestroyed)editor.view.focus()
 }
 const dismissModes=()=>{setModes(false);mode.current?.querySelector('button')?.focus()}
 return <WritingDialog className="writing-review" label="修订模式" onClose={()=>{if(modes)dismissModes();else close()}}>
  <div className="revision-workspace" onKeyDownCapture={keys}>
   <header className="writing-view-tools">
    <button onClick={close} disabled={busy} aria-label="返回文档"><ArrowLeft size={17}/><span>返回文档</span></button>
    <span className="writing-tool-title">{title}</span>
    <span className="writing-revision-status" role="status">{failed?'无法读取草稿':changes.length?saveStatus:'正文尚未更改'}</span>
    <button disabled={busy||!editor||failed} onClick={saveCopy} title="下载修订副本" aria-label="下载修订副本"><Download size={16}/></button>
    <div className="revision-mode" ref={mode}>
     <button aria-label="修订模式切换" aria-expanded={modes} onClick={()=>setModes(!modes)} disabled={busy}><PenLine size={15}/>修订<ChevronDown size={13}/></button>
     {modes&&<div role="group" aria-label="选择文档模式" onKeyDown={event=>{
      if(!['ArrowUp','ArrowDown','Home','End'].includes(event.key))return
      event.preventDefault()
      const buttons=Array.from(event.currentTarget.querySelectorAll('button'))
      const i=buttons.indexOf(event.target as HTMLButtonElement)
      buttons[event.key==='Home'?0:event.key==='End'?buttons.length-1:(i+(event.key==='ArrowUp'?-1:1)+buttons.length)%buttons.length]?.focus()
     }}>
      <DocumentModeItems active="review" busy={busy} select={value=>value==='review'?dismissModes():changeMode(value==='read')}/>
     </div>}
    </div>
    <button disabled={busy||(!failed&&!changes.length)} onClick={()=>setDiscard(true)}>放弃修订</button>
    <button className="writing-primary" title="接受全部修订" disabled={busy||blocked||!changes.length} onClick={()=>void decide(true)}><Check size={16}/>{busy?'处理中…':'全部采纳'}</button>
   </header>
   {scope==='conflict'&&!!changes.length&&!error&&<div role="alert" className="writing-review-notice">其他标签页已更新本机草稿。当前修改单独保留在此标签页，关闭前请下载修订副本。</div>}
   {(error||blocked)&&<div role="alert" className="writing-review-notice">{error||(failed?'无法打开此修订草稿。原文与草稿均已保留。':stale?'原文已有其他改动。请下载修订副本，核对后再调整正文。':<>
    {switchFailed?'开启编辑失败，已保留修订。': '当前为阅读模式，开启编辑后可采纳修订。'}
    <button disabled={switching} onClick={enableEditing}>{switching?'正在开启…':'开启编辑'}</button>
   </>)}</div>}
   <div className="writing-review-main">
    <div className="writing-review-paper">
     {editor&&<div className="writing-view-tools" role="toolbar" aria-label="修订格式">
      {([
       [Undo2,'撤销',()=>void travel(),undefined,!session.canUndo],
       [Redo2,'重做',()=>void travel(true),undefined,!session.canRedo],
       [Bold,'加粗',()=>editor.chain().focus().toggleBold().run(),selection?.bold],
       [Italic,'斜体',()=>editor.chain().focus().toggleItalic().run(),selection?.italic],
       [Underline,'下划线',()=>editor.chain().focus().toggleUnderline().run(),selection?.underline],
       [List,'无序列表',()=>editor.chain().focus().toggleBulletList().run(),selection?.bullet],
       [ListOrdered,'有序列表',()=>editor.chain().focus().toggleOrderedList().run(),selection?.ordered],
      ] as const).map(([Icon,label,run,on,disabled])=><button key={label} aria-label={label} title={label} aria-pressed={on} disabled={disabled||busy||failed} onMouseDown={e=>e.preventDefault()} onClick={run}><Icon size={16}/></button>)}
     </div>}
     {editor&&<DocumentLayout editor={editor} title={title} id={props.storageKey}
      width={pageWidth} standardWidth={width} catalogueOpen={outline} onCatalogue={setOutline}
      revision discussion dismissibleOutline
      cover={cover?.src&&<img className="writing-review-cover" src={cover.src} alt="" style={{objectPosition:coverObjectPosition(cover.x,cover.y)}}/>}>
      <h1>{icon&&icon+' '}{title}</h1><EditorContent editor={editor}/><WhiteboardHost editor={editor} status={saveStatus} upload={upload}/>
     </DocumentLayout>}
    </div>
    <aside aria-label="修订记录">
     <header className="discussion-heading"><strong>修订（{changes.length}）</strong>
      <button aria-label="上一处修订" onClick={()=>jump(current-1)} disabled={current<=0}><ChevronUp size={16}/></button>
      <button aria-label="下一处修订" onClick={()=>jump(current+1)} disabled={current>=changes.length-1}><ChevronDown size={16}/></button>
     </header>
     {!changes.length&&<div className="discussion-empty"><PenLine size={34} strokeWidth={1.4}/><strong>暂无修订</strong><span>编辑正文提出建议，接受后写入文档</span></div>}
     <div className="writing-review-list" ref={list}>
      {changes.map((c,i)=><RevisionCard key={c.note.id} change={c} index={i} current={i===current} busy={busy} blocked={blocked}
       jump={()=>jump(i)} decide={accept=>void decide(accept,c)} discuss={patch=>discuss(c.note.id,patch)} tools={{names,upload}}/>)}
     </div>
    </aside>
   </div>
   {discard&&<WritingDialog className="writing-tool-panel" label="放弃修订" onClose={()=>setDiscard(false)}>
    <header><h2>放弃本次修订？</h2><button aria-label="关闭" onClick={()=>setDiscard(false)}><X size={16}/></button></header>
    <p>将删除这份草稿中尚未采纳的建议和相关回复。已采纳的修改会保留。</p>
    <footer><button onClick={()=>setDiscard(false)}>取消</button><button className="writing-primary" onClick={clear}>确定放弃</button></footer>
   </WritingDialog>}
  </div>
 </WritingDialog>
}
