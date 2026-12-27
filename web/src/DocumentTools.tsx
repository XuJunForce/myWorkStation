import {useEffect,useMemo,useState} from 'react'
import {Bell,BookmarkPlus,ChevronRight,ContactRound,LayoutTemplate,MessagesSquare,Presentation,X} from 'lucide-react'
import type {Editor} from '@tiptap/core'
import {revealFoldedPosition} from './SourceFolding'
import {WritingDialog} from './WritingDialog'
import type {useWritingOptions} from './writingOptions'

export type DocumentTool='presentation'|'mentions'|'version'|'review'
type Choices=ReturnType<typeof useWritingOptions>
type MenuProps={id:string;options:Choices;open:(tool:DocumentTool)=>void;comments:()=>void;toggle:(setting:'watching'|'template')=>void}

export function DocumentActions({group,id,options,open,comments,toggle}:MenuProps&{group:'view'|'template'|'version'|'mentions'|'comments'}){
 const {watching,template}=options.values[id]||{}
 return <div role="group" className="writing-document-actions">
  {group==='view'&&<>
   <button onClick={()=>open('presentation')}><Presentation size={16}/>演示模式</button>
   <button role="menuitemcheckbox" aria-checked={!!watching} title="在此工作空间打开时接收文档更新提示" onClick={()=>toggle('watching')}>
    <Bell size={16}/>关注文档更新<span className="document-menu-switch" data-on={!!watching}/>
   </button>
  </>}
  {group==='template'&&<button role="menuitemcheckbox" aria-checked={!!template} onClick={()=>toggle('template')} title="把本文档的最新正文用作本机模板">
   <LayoutTemplate size={16}/>转换为模板<span className="document-menu-switch" data-on={!!template}/>
  </button>}
  {group==='version'&&<button onClick={()=>open('version')}><BookmarkPlus size={16}/>另存为版本</button>}
  {group==='mentions'&&<button onClick={()=>open('mentions')}><ContactRound size={16}/>提及的人</button>}
  {group==='comments'&&<button onClick={comments}><MessagesSquare size={16}/>历史评论</button>}
 </div>
}

export function MentionList({editor,onClose}:{editor:Editor;onClose:()=>void}){
 const [generation,setGeneration]=useState(0)
 useEffect(()=>{
  const update=()=>setGeneration(n=>n+1)
  editor.on('update',update)
  return ()=>{editor.off('update',update)}
 },[editor])
 const mentions=useMemo(()=>{
  const positions=new Map<string,number[]>()
  const source=editor.view.dom
  for(const tag of source.querySelectorAll('[data-person-mention]')){
   const name=tag.textContent?.trim()
   if(!name)continue
   const list=positions.get(name)||[]
   list.push(editor.view.posAtDOM(tag,0))
   positions.set(name,list)
  }
  return [...positions]
 },[editor,generation])
 const reveal=(pos:number)=>{
  onClose()
  revealFoldedPosition(editor,pos)
  requestAnimationFrame(()=>{
   if(editor.isDestroyed||pos>editor.state.doc.content.size)return
   const {node}=editor.view.domAtPos(pos)
   const target=(node instanceof Element?node:node.parentElement)?.closest('[data-person-mention]')||editor.view.nodeDOM(pos)?.parentElement
   target?.scrollIntoView({block:'center'})
   if(!matchMedia('(prefers-reduced-motion: reduce)').matches)target?.animate([{boxShadow:'0 0 0 5px #558bff66'},{boxShadow:'0 0 0 0 transparent'}],{duration:1200})
  })
 }
 return <WritingDialog className="writing-tool-panel" label="提及的人" onClose={onClose}>
  <header><h2>提及的人</h2><button aria-label="关闭" onClick={onClose}><X size={17}/></button></header>
  {!mentions.length&&<p>文档中暂未提及任何人</p>}
  {mentions.map(([name,locations])=><div className="writing-mention-row" key={name}>
   <button onClick={()=>reveal(locations[0])}><span>{name.replace(/^@/,'').slice(0,1)}</span>{name}<ChevronRight size={15}/></button>
   {locations.length>1&&<div>{locations.map((pos,i)=><button key={pos} onClick={()=>reveal(pos)}>第 {i+1} 处</button>)}</div>}
  </div>)}
 </WritingDialog>
}

type VersionList={entries:{version:number;time:string}[];revision:number}
export function NameVersion({load,save,names,onClose}:{load:(signal:AbortSignal)=>Promise<VersionList>;save:(number:number,name:string)=>void;names?:Record<number,string>;onClose:()=>void}){
 const [version,setVersion]=useState<number>(),[name,setName]=useState(''),[error,setError]=useState('')
 useEffect(()=>{
  const controller=new AbortController()
  load(controller.signal).then(({entries})=>{
   if(controller.signal.aborted)return
   const head=entries[0]
   if(!head)throw new Error('暂无已保存的版本。')
   setVersion(head.version)
   setName(names?.[head.version]||'版本 '+head.version)
  }).catch(e=>{if(!controller.signal.aborted)setError(e.message)})
  return ()=>controller.abort()
 },[])
 return <WritingDialog className="writing-tool-panel" label="另存为版本" onClose={onClose}>
  <header><h2>另存为版本</h2><button aria-label="关闭" onClick={onClose}><X size={17}/></button></header>
  <form onSubmit={event=>{
   event.preventDefault()
   if(version===undefined||!name.trim())return
   try{save(version,name.trim());onClose()}catch(e){setError((e as Error).message)}
  }}>
   <p>{version===undefined?'正在读取已保存的版本…':'为已保存的版本 '+version+' 命名，可在本机的历史记录中查看。'}</p>
   {version!==undefined&&<input autoFocus aria-label="版本名称" placeholder="输入版本名称" maxLength={100} value={name} onFocus={e=>e.target.select()} onChange={e=>setName(e.target.value)}/>}
   {error&&<p role="alert">{error}</p>}
   <footer><button type="button" onClick={onClose}>取消</button><button type="submit" className="writing-primary" disabled={version===undefined||!name.trim()}>保存</button></footer>
  </form>
 </WritingDialog>
}
