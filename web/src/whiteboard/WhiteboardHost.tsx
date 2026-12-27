import {useEffect, useLayoutEffect, useRef, useState} from 'react'
import {type Editor} from '@tiptap/core'
import type {Node as PMNode} from '@tiptap/pm/model'
import {closeHistory} from '@tiptap/pm/history'
import {NodeSelection} from '@tiptap/pm/state'
import {foldOnlyChange} from '../SourceFolding'
import {WritingDialog} from '../WritingDialog'
import {anchorAt} from '../documentCommentAnchors'
import type {Thread,UpdateThreads} from '../useDocumentComments'
import {boardEvent, originalLink, type OpenRequest} from './extension'
import {blankScene, readScene, safeLink, uid, type Scene} from './model'
import {boardOrigin,type BoardOrigin} from './entrance'
import {prepareBoardFont} from './drawing'
import type {EditorProps} from './WhiteboardEditor'

// Use a warmed module synchronously. A Suspense fallback on the very first
// open held the first animation frame for ~300 ms even on a cache hit.
type EditorModule=typeof import('./WhiteboardEditor')
let warmed:EditorModule|undefined
async function loadEditor(){
  const [editor]=await Promise.all([import('./WhiteboardEditor'),prepareBoardFont()])
  warmed=editor
  return editor
}
function EditorPane({savedBlock,...props}:EditorProps&{savedBlock?:string}){
  const [module,setModule]=useState(warmed)
  const [slow,setSlow]=useState(!props.origin)
  const [failed,setFailed]=useState(false)
  useEffect(()=>{
    if(module)return
    let active=true
    const timer=window.setTimeout(()=>setSlow(true),220)
    void loadEditor().then(editor=>{if(active)setModule(editor)},()=>{if(active)setFailed(true)})
    return ()=>{active=false;clearTimeout(timer)}
  },[module])
  if(module){
    const Pane=module.default
    return <Pane {...props}/>
  }
  if(failed){
    // A failed module fetch may be cached for the life of this page. A new
    // tab gets a fresh module graph and leaves the user's draft untouched.
    const next=new URL(window.location.href)
    if(savedBlock)next.hash='board-'+savedBlock
    return <WritingDialog label="画板加载失败" className="writing-tool-panel" onClose={props.onClose}>
      <h2 role="alert">画板加载失败</h2>
      <p>工作站可能正在更新或暂时无法连接。可以保留当前页面，在新标签页重试。</p>
      <footer>
        <button type="button" onClick={props.onClose}>关闭</button>
        <a href={next.href} target="_blank" rel="noopener noreferrer">在新标签页打开{savedBlock?'画板':'文档'}</a>
      </footer>
    </WritingDialog>
  }
  // Keep focus in a modal during a cold fetch so that Escape cancels it
  // and typing cannot modify the underlying document.
  return <WritingDialog label="打开画板" className={slow?'writing-tool-panel':'wb-opening'} onClose={props.onClose}>
    {slow?'正在打开画板…':null}
  </WritingDialog>
}
type Session={
  request: OpenRequest; origin?:BoardOrigin; scene:Scene; source:string; legacy:boolean; start:number; uid:string
  doc:PMNode; original?:PMNode; pos?:number; selection:{from:number;to:number}; changed:boolean
}

function open(editor:Editor,request:OpenRequest):Session|null{
  const {pos}=request,{doc,selection}=editor.state
  const node=pos===undefined?undefined:doc.nodeAt(pos)||undefined
  const legacy=node?.attrs.documentRole==='board'
  if(pos!==undefined&&(!node||!legacy&&node.type.name!=='whiteboard'))return null
  if(!node&&!editor.isEditable)return null
  const link=legacy?originalLink(node!):null
  const scene=legacy||!node?blankScene(link?.title):readScene(node.attrs.scene)
  if(!scene)return null
  const origin=pos!==undefined&&!legacy&&(request.action==='open'||request.action==='edit')
    ?boardOrigin(editor.view.nodeDOM(pos)):undefined
  return {request,origin,scene,source:link?.href||safeLink(node?.attrs.source),legacy,start:Date.now(),doc,
    pos,selection:{from:request.insertAt??selection.from,to:request.insertAt??selection.to},original:node,uid:node?.attrs.blockUid||uid(),changed:false}
}
function findTarget(editor:Editor,s:Session){
  let pos=s.pos
  if(pos!==undefined&&editor.state.doc.nodeAt(pos)?.attrs.blockUid!==s.uid){
    // Older documents get fresh transient block IDs when changing reading mode.
    if(s.original&&foldOnlyChange(s.doc,editor.state.doc))return pos
    pos=undefined
    editor.state.doc.descendants((node,p)=>{if(node.attrs.blockUid===s.uid)pos=p})
  }
  return pos
}
function persist(editor:Editor,s:Session,value:Scene){
  // Opening an empty text tool and backing out must leave a legacy reference
  // (or a new insertion point) untouched, even after the auto-save delay.
  if(!s.changed&&(!s.original||s.legacy)&&value.items.every(n=>n.kind==='text'&&!n.text.trim()))return
  const scene=readScene(value)
  if(!scene)throw new Error('画板数据超出限制，请分到多个画板中保存。')
  if(editor.isDestroyed||!editor.isEditable)throw new Error('文档暂时不可编辑，请先导出画板。')
  const {doc}=editor.state
  const attrs={scene:JSON.parse(JSON.stringify(scene)) as Scene,source:s.source||null,blockUid:s.uid}
  // A board session is one document undo step. Canvas undo has its own finer history.
  if(s.original){
    const pos=findTarget(editor,s)
    if(pos===undefined||!doc.nodeAt(pos)||!doc.nodeAt(pos)!.eq(s.original)&&!foldOnlyChange(doc.nodeAt(pos)!,s.original))throw new Error('原位置已被修改。请导出画板后重新打开，避免覆盖其他修改。')
    const tr=editor.state.tr
    if(!s.changed)closeHistory(tr)
    tr.replaceWith(pos,pos+s.original.nodeSize,editor.schema.nodes.whiteboard.create(attrs))
    tr.setSelection(NodeSelection.create(tr.doc,pos))
    editor.view.dispatch(tr.setTime(s.start))
  }else{
    if(!s.doc.eq(doc)&&!foldOnlyChange(s.doc,doc))throw new Error('文档内容已变化。请导出画板后重新插入。')
    editor.chain().command(({tr})=>{closeHistory(tr).setTime(s.start);return true})
      .insertContentAt(s.selection,{type:'whiteboard',attrs}).run()
  }
  s.changed=true
  s.doc=editor.state.doc
  s.pos=undefined
  s.doc.descendants((node,pos)=>{
    if(node.type.name==='whiteboard'&&node.attrs.blockUid===s.uid)s.pos=pos
  })
  if(s.pos===undefined)throw new Error('无法在当前位置插入画板。请先导出，再到空白段落插入。')
  s.original=s.doc.nodeAt(s.pos)!
}

// Detached previews and presentations never opt the document into editing.
export function BoardViewer({scene,source,onClose}:{scene:Scene;source?:string;onClose:()=>void}){
  return <EditorPane initial={scene} source={source} readOnly status="" onSave={()=>{}} onClose={onClose}/>
}

function watchBoard(editor:Editor,s:Session,receive:(scene:Scene)=>boolean){
  const sync=({transaction}:{transaction:import('@tiptap/pm/state').Transaction})=>{
    if(!transaction.docChanged||transaction.getMeta('addToHistory')!==false||!s.original)return
    const pos=findTarget(editor,s)
    if(pos===undefined)return
    const doc=editor.state.doc,node=doc.nodeAt(pos)
    if(!node||node.type.name!=='whiteboard'||node.attrs.blockUid!==s.uid||
      safeLink(node.attrs.source)!==s.source||s.original.eq(node))return
    const scene=readScene(node.attrs.scene)
    if(!scene||!receive(scene))return
    s.original=node;s.pos=pos;s.doc=doc;s.scene=scene;s.start=Date.now()
  }
  editor.on('transaction',sync)
  return ()=>{editor.off('transaction',sync)}
}

export type HostProps={
  editor:Editor;docId?:string;threads?:Thread[];update?:UpdateThreads;status:string;upload?:(f:File)=>Promise<string>
  onEdit?:()=>Promise<boolean>;flush?:()=>Promise<void>;onComment?:(from:number,to:number)=>void
}
export function WhiteboardHost({editor,docId,threads,update,status,upload,onEdit,flush,onComment}:HostProps){
  const [session,setSession]=useState<Session|null>(null)
  const comment=!!onComment,commentRef=useRef(onComment)
  commentRef.current=onComment
  useLayoutEffect(()=>{
    const dom=editor.view.dom
    dom.classList.add('has-whiteboard-host')
    if(comment)dom.classList.add('has-board-discussion')
    const listen=(e:Event)=>{
      const request=(e as CustomEvent<OpenRequest>).detail
      if(request.action==='comment'){
        const pos=request.pos
        if(pos!==undefined&&editor.state.doc.nodeAt(pos)?.type.name==='whiteboard')commentRef.current?.(pos,pos+1)
        return
      }
      const next=open(editor,request)
      if(next)setSession(next)
    }
    // Give the first double-click the same start as a reopened drawing.
    // A text-only document never requests the editor. Pointer entry covers
    // boards pasted after mount and browsers without IntersectionObserver.
    let visibility:IntersectionObserver|undefined
    const warmup=(event?:Event)=>{
      if(event&&(!(event.target instanceof Element)||!event.target.closest('.doc-board')))return
      visibility?.disconnect()
      dom.removeEventListener('pointerover',warmup)
      void loadEditor().catch(()=>{}) // Opening can retry a failed prefetch.
    }
    if(!warmed){
      dom.addEventListener('pointerover',warmup)
      const boards=dom.querySelectorAll('.doc-board')
      if(boards.length&&typeof IntersectionObserver!=='undefined'){
        visibility=new IntersectionObserver(entries=>{
          if(entries.some(entry=>entry.isIntersecting&&entry.target.isConnected))warmup()
        })
        for(const board of boards)visibility.observe(board)
      }
    }
    dom.addEventListener(boardEvent,listen)
    return ()=>{
      visibility?.disconnect()
      dom.removeEventListener('pointerover',warmup)
      dom.removeEventListener(boardEvent,listen)
      dom.classList.remove('has-whiteboard-host','has-board-discussion')
    }
  },[editor,comment])
  useLayoutEffect(()=>{
    // A copied link addresses just this document and one stable block. Wait for
    // the initial document load if the editor has only mounted a placeholder.
    let handled=''
    const follow=()=>{
      const id=location.hash.match(/^#board-([a-zA-Z0-9_-]{1,160})$/)?.[1]
      if(!id){handled='';return}
      if(id===handled||editor.isDestroyed||!location.pathname.endsWith('/'+docId))return
      let pos:number|undefined
      editor.state.doc.descendants((node,at)=>{
        if(node.type.name==='whiteboard'&&node.attrs.blockUid===id)pos=at
      })
      if(pos===undefined)return
      handled=id
      const next=open(editor,{action:'view',pos})
      if(next)setSession(previous=>previous||next)
    }
    const hash=()=>{handled='';follow()}
    follow();window.addEventListener('hashchange',hash)
    editor.on('update',follow)
    return ()=>{window.removeEventListener('hashchange',hash);editor.off('update',follow)}
  },[docId,editor])
  if(!session)return null
  const end=()=>{
    setSession(null)
    // A link opens the full canvas before the document has scrolled to
    // the board. Return to that block, even after a read-only visit.
    const linked=location.hash==='#board-'+session.uid&&location.pathname.endsWith('/'+docId)
    if(linked)history.replaceState(history.state,'',location.pathname+location.search)
    if(editor.isDestroyed||(!session.changed&&!linked))return
    if(session.changed){
      editor.view.dispatch(closeHistory(editor.state.tr))
      void flush?.().catch(()=>{}) // document draft handling displays a retry banner
    }
    const pos=findTarget(editor,session)
    if(pos===undefined)return
    requestAnimationFrame(()=>{
      if(editor.isDestroyed||editor.state.doc.nodeAt(pos)?.attrs.blockUid!==session.uid)return
      const node=editor.view.nodeDOM(pos)
      if(node instanceof HTMLElement)node.scrollIntoView({block:linked?'center':'nearest'})
    })
  }
  const readable=editor.isEditable
  return <EditorPane origin={session.origin} initial={session.scene} source={session.source} legacy={session.legacy}
      savedBlock={docId&&!session.legacy?session.original?.attrs.blockUid:undefined}
      initialAction={session.request.action} readOnly={!readable||session.request.action==='view'}
      status={status} upload={upload} id={session.uid} docId={docId}
      share={docId?async()=>{
        await flush?.()
        const pos=findTarget(editor,session)
        if(pos===undefined||editor.state.doc.nodeAt(pos)?.type.name!=='whiteboard')throw Error('请先添加画板内容')
        const url=new URL(location.href)
        url.hash='board-'+session.uid
        await navigator.clipboard.writeText(url.toString())
      }:undefined}
      discussion={threads&&update?{threads:threads.filter(t=>t.docId===docId&&t.anchor?.board===session.uid),update,
        anchor:()=>{
          const pos=findTarget(editor,session)
          if(pos!==undefined&&editor.state.doc.nodeAt(pos)?.type.name==='whiteboard')
            return anchorAt(editor.state.doc,{from:pos,to:pos+1})
        }}:undefined}
      onEdit={onEdit||editor.isEditable?async()=>editor.isEditable||!!await onEdit?.():undefined}
      watch={receive=>watchBoard(editor,session,receive)} onSave={scene=>persist(editor,session,scene)} onClose={end}/>
}

