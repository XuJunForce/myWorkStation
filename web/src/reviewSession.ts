import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {useEditor,type Editor,type JSONContent} from '@tiptap/react'
import type {Node as PMNode} from '@tiptap/pm/model'
import {Selection,type Transaction} from '@tiptap/pm/state'
import {closeHistory,undoDepth} from '@tiptap/pm/history'
import {foldOnlyChange} from './SourceFolding'
import {validDiscussion} from './Discussion'
import {captureViewport,enterReview,restoreViewport} from './reviewPosition'
import {applySuggestion,reviewHighlights,suggestions,type Change,type ReviewNote} from './documentSuggestions'

import {openDraft} from './reviewStorage'

type Draft={base:JSONContent;content:JSONContent;notes?:ReviewNote[]}
function readDraft(value:string|null,source:Editor):Draft&{failed:boolean}{
 const fresh=source.getJSON()
 try{
  if(value){
   const parsed=JSON.parse(value) as Draft
   for(const json of [parsed.base,parsed.content]){
    const node=source.schema.nodeFromJSON(json)
    if(node.type!==source.schema.topNodeType)throw new Error()
    node.check()
   }
   if(parsed.notes!==undefined&&(!Array.isArray(parsed.notes)||parsed.notes.some(note=>
    !validDiscussion(note)||typeof note.id!=='string'||typeof note.created!=='string')))throw new Error()
   return {...parsed,failed:false}
  }
 }catch{return {base:fresh,content:fresh,failed:true}}
 return {base:fresh,content:fresh,failed:false}
}

export type ReviewOptions={
 source:Editor;storageKey:string;reading:boolean;onClose:()=>void
 onApply:(base:PMNode,content:JSONContent)=>Promise<void>
}

type Frame={base:PMNode;doc:PMNode;changes:Change[];pos:number}
const newNote=():ReviewNote=>({id:crypto.randomUUID(),created:new Date().toISOString()})

// Keep discussions attached to the edit they describe, including when a
// preceding edit is accepted and all subsequent positions move.
function frame(base:PMNode,doc:PMNode,pos:number,previous:Change[]=[],notes?:ReviewNote[],fixed:'before'|'after'='before'):Frame{
 // An acceptance keeps the proposed document fixed. Typing and rejections
 // keep the source fixed. Equal words in different places must not share IDs.
 const available=new Map(previous.map(c=>[c[fixed].from,c]))
 const changes=suggestions(base,doc).map((c,i)=>{
  const hit=available.get(c[fixed].from)
  if(hit)available.delete(c[fixed].from)
  return {...c,note:hit?.note||notes?.[i]||newNote()}
 })
 return {base,doc,pos,changes}
}
const cap=(stack:Frame[],item:Frame)=>{stack.push(item);if(stack.length>100)stack.shift()}

// An accepted edit changes the baseline, while a rejected one changes the
// proposal. A single undo stack restores both and their discussion together.
// Frames retain immutable, structurally shared ProseMirror nodes.
export function useReviewSession({source,storageKey,reading,onClose,onApply}:ReviewOptions){
 const [storage]=useState(()=>openDraft(storageKey))
 const [scope,setScope]=useState(storage.scope)
 const [draft]=useState(()=>readDraft(storage.initial,source))
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[stored,setStored]=useState(!draft.failed)
 const [state,setState]=useState<Frame>()
 const current=useRef<Frame|undefined>(undefined)
 const undo=useRef<Frame[]>([]),redo=useRef<Frame[]>([])
 const locked=useRef(false),closed=useRef(false),dirty=useRef(false)
 const group=useRef(-1)
 const [sourceVersion,setSourceVersion]=useState(0)
 const extensions=useMemo(()=>source.options.extensions.filter(ext=>!['sourceBlockMarquee','sourceTextDrag','findHighlight'].includes(ext.name)).map(ext=>ext.configure({})),[source])
 const editor=useEditor({
  extensions,content:draft.content,editable:!draft.failed,
  editorProps:{attributes:{class:'writing-area','aria-label':'修订正文'}},
 })
 const sourceBase=useMemo(()=>state&&source.schema.nodeFromJSON(state.base.toJSON()),[state?.base,source])
 const stale=useMemo(()=>!!sourceBase&&!foldOnlyChange(sourceBase,source.state.doc),[sourceBase,source,sourceVersion])
 const set=(next:Frame)=>{
  current.current=next;setState(next);dirty.current=true;setStored(false);setError('')
 }
 const save=(silent=false)=>{
  const f=current.current
  if(!f||draft.failed||closed.current)return false
  try{
   const location=storage.write(f.changes.length?
    JSON.stringify({base:f.base.toJSON(),content:f.doc.toJSON(),notes:f.changes.map(c=>c.note)}):null)
   dirty.current=false
   if(!silent){setScope(location);setStored(true)}
   return true
  }catch{
   if(!silent){setStored(false);setError('此标签页无法保存草稿，请先下载修订副本。')}
   return false
  }
 }

 useLayoutEffect(()=>{
  if(!editor||editor.isDestroyed)return
  const initial=frame(editor.schema.nodeFromJSON(draft.base),editor.state.doc,editor.state.selection.from,[],draft.notes)
  current.current=initial;setState(initial)
  editor.registerPlugin(reviewHighlights())
  if(!draft.failed)enterReview(source,editor,initial.changes)
  const update=({transaction:tr}:{transaction:Transaction})=>{
   const prior=current.current
   if(!prior||locked.current||tr.getMeta('review-restore'))return
   if(!tr.docChanged){
    if(tr.selectionSet)current.current={...prior,pos:editor.state.selection.from}
    return
   }
   const next=editor.state.doc
   if(foldOnlyChange(prior.doc,next)){
    current.current={...prior,doc:next};return
   }
   const depth=undoDepth(editor.state)
   if(depth!==group.current||!undo.current.length)cap(undo.current,prior)
   group.current=depth;redo.current=[]
   set(frame(prior.base,next,editor.state.selection.from,prior.changes))
  }
  editor.on('transaction',update)
  const refresh=()=>setSourceVersion(v=>v+1)
  source.on('update',refresh)
  try{sessionStorage.setItem(storageKey+':open','1')}catch{}
  const flush=()=>{if(dirty.current)save(true)}
  window.addEventListener('pagehide',flush)
  return ()=>{
   flush()
   editor.off('transaction',update)
   if(!editor.isDestroyed)editor.unregisterPlugin('suggestions')
   source.off('update',refresh)
   window.removeEventListener('pagehide',flush)
  }
 },[editor,storageKey,source])
 useEffect(()=>{
  if(!state||draft.failed||busy||!dirty.current)return
  const timer=setTimeout(()=>save(),220)
  return ()=>clearTimeout(timer)
 },[state,busy])

 const leave=(allAccepted=false)=>{
  if(editor&&!editor.isDestroyed&&current.current&&!stale&&!draft.failed){
   const view=captureViewport(editor)
   const changes=allAccepted?[]:current.current.changes
   restoreViewport(source,view,changes,false)
  }
  closed.current=true
  try{sessionStorage.removeItem(storageKey+':open')}catch{}
  onClose()
 }
 const close=()=>{
  if(locked.current||(!draft.failed&&dirty.current&&!save()))return false
  leave()
  return true
 }
 const clear=(allAccepted=false)=>{
  if(locked.current)return
  dirty.current=false
  try{storage.write(null)}catch{setError('无法删除本机修订草稿');return}
  leave(allAccepted)
 }

 const restore=(next:Frame)=>{
  if(!editor||editor.isDestroyed)return
  const tr=closeHistory(editor.state.tr)
  if(!next.doc.eq(tr.doc)){
   tr.replaceWith(0,tr.doc.content.size,next.doc.content)
   tr.setSelection(Selection.near(tr.doc.resolve(Math.min(tr.doc.content.size,next.pos))))
  }
  editor.view.dispatch(tr.setMeta('review-restore',true).setMeta('addToHistory',false))
  // A decision removes the focused card. Keep keyboard undo in this editor.
  editor.view.focus()
  group.current=-1
  set({...next,doc:editor.state.doc})
  save()
 }
 const changeBase=async(next:PMNode)=>{
  if(!editor||!sourceBase||locked.current||stale||reading)return false
  locked.current=true;setBusy(true);setError('')
  editor.setEditable(false,false)
  try{
   await onApply(sourceBase,next.toJSON())
   return !editor.isDestroyed
  }catch(e){setError((e as Error).message);return false}
  finally{
   if(!editor.isDestroyed)editor.setEditable(true,false)
   locked.current=false;setBusy(false)
  }
 }
 const decide=async(accept:boolean,change?:Change)=>{
  const prior=current.current
  if(!editor||!prior||!prior.changes.length||locked.current||draft.failed)return
  if(change&&!prior.changes.includes(change))return
  try{
   const {base,doc}=prior
   const target=change?applySuggestion(accept?base:doc,accept?doc:base,change,accept):accept?doc:base
   target.check()
   if(accept&&!await changeBase(target))return
   if(accept&&!change){clear(true);return}
   cap(undo.current,prior);redo.current=[]
   const rest=prior.changes.filter(c=>c!==change)
   restore(frame(accept?target:base,accept?doc:target,change?.after.from??0,rest,undefined,accept?'after':'before'))
  }catch(e){setError('未能应用此处修订。'+(e as Error).message)}
 }
 const travel=async(forward=false)=>{
  const from=forward?redo.current:undo.current,to=forward?undo.current:redo.current
  const prior=current.current,target=from.at(-1)
  if(!target||!prior||locked.current||draft.failed)return
  if(target.base!==prior.base&&!await changeBase(target.base))return
  cap(to,prior);from.pop();restore(target)
 }
 const discuss=(id:string,patch:Partial<ReviewNote>)=>{
  const prior=current.current
  if(!prior||locked.current||!prior.changes.some(c=>c.note.id===id))return false
  const updated=(f:Frame)=>({...f,changes:f.changes.map(c=>c.note.id===id?{...c,note:{...c.note,...patch}}:c)})
  const wasDirty=dirty.current
  set(updated(prior))
  if(!save()){
   current.current=prior;setState(prior);dirty.current=wasDirty
   return false
  }
  // Undoing a separate text change should never undo a later reply.
  undo.current=undo.current.map(updated)
  redo.current=redo.current.map(updated)
  group.current=-1
  return true
 }
 return {editor,state,stored,scope,busy,error,stale,failed:draft.failed,close,clear:()=>clear(),decide,travel,discuss,
  canUndo:!!undo.current.length,canRedo:!!redo.current.length}
}
