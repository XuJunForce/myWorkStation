import {useEffect,useLayoutEffect,useMemo,useRef,useState,type KeyboardEvent} from 'react'
import {Extension,type Editor} from '@tiptap/core'
import {closeHistory} from '@tiptap/pm/history'
import {Plugin,PluginKey} from '@tiptap/pm/state'
import {Decoration,DecorationSet} from '@tiptap/pm/view'
import type {Node as PMNode} from '@tiptap/pm/model'
import {ChevronLeft,ChevronRight,X} from 'lucide-react'
import './findPanel.css'
import {revealFoldedPosition} from './SourceFolding'
type Hit={from:number;to:number;title?:boolean}
const key=new PluginKey<{hits:Hit[];current:number}>('document-find')
export const FindHighlight=Extension.create({name:'findHighlight',addProseMirrorPlugins(){return [new Plugin<{hits:Hit[];current:number}>({key,state:{init:()=>({hits:[],current:0}),apply(tr,value){return tr.getMeta(key)||{...value,hits:value.hits.map(h=>({...h,from:tr.mapping.map(h.from),to:tr.mapping.map(h.to)}))}}},props:{decorations(state){const v=key.getState(state)!;return DecorationSet.create(state.doc,v.hits.flatMap((h,i)=>!h.title&&h.from<h.to&&h.to<=state.doc.content.size?[Decoration.inline(h.from,h.to,{class:i===v.current?'find-hit find-current':'find-hit'})]:[]))}}})]}})
// Source find.rs folds each Unicode scalar independently, then skips overlapping hits.
function ranges(text:string,query:string){const chars=Array.from(text),q=Array.from(query).map(c=>Array.from(c.toLowerCase())[0]),offsets=[0];for(const c of chars)offsets.push(offsets.at(-1)!+c.length);const result:{from:number;to:number}[]=[];if(!q.length)return result;for(let i=0;i+q.length<=chars.length;){if(q.every((c,j)=>c===Array.from(chars[i+j].toLowerCase())[0])&&!chars.slice(i,i+q.length).includes('\ufffc')){result.push({from:offsets[i],to:offsets[i+q.length]});i+=q.length}else i++}return result}
function matches(doc:PMNode,title:string,query:string){const hits:Hit[]=ranges(title,query).map(h=>({...h,title:true}));doc.descendants((node,pos)=>{if(!node.isTextblock)return;let text='';node.forEach(child=>{text+=child.isText?child.text:'\ufffc'.repeat(child.nodeSize)});hits.push(...ranges(text,query).map(h=>({from:pos+1+h.from,to:pos+1+h.to})));return false});return hits}
const titleField=(editor:Editor)=>editor.view.dom.closest('.source-document')?.querySelector<HTMLTextAreaElement>('.doc-title')
export function FindPanel({editor,title,onTitle,replace,token,onClose,readOnly=false}:{readOnly?:boolean;editor:Editor;title:string;onTitle:(title:string)=>void;replace:boolean;token:number;onClose:()=>void}){
 const [query,setQuery]=useState(''),[draftQuery,setDraftQuery]=useState(''),[withText,setWithText]=useState(''),[tab,setTab]=useState(replace),[current,setCurrent]=useState(0),[generation,setGeneration]=useState(0)
 const composing=useRef(false)
 const input=useRef<HTMLInputElement>(null),titleRef=useRef(title);titleRef.current=title
 const doc=editor.state.doc
 const hits=useMemo(()=>query?matches(doc,title,query):[],[doc,title,query])
 const index=Math.min(current,Math.max(0,hits.length-1))
 useEffect(()=>{const update=()=>setGeneration(n=>n+1);editor.on('update',update);return()=>{editor.off('update',update);if(!editor.isDestroyed)editor.view.dispatch(editor.state.tr.setMeta(key,{hits:[],current:0}))}},[editor])
 useLayoutEffect(()=>{
  setTab(replace)
  const field=input.current
  if(!field)return
  const focused=document.activeElement
  let selected=''
  if(!focused?.closest('.find-panel')){
   const title=titleField(editor)
   const {from,to}=editor.state.selection
   selected=title&&focused===title?title.value.slice(title.selectionStart,title.selectionEnd):editor.state.doc.textBetween(from,to,'\n')
  }
  const value=selected&&!selected.includes('\n')?selected:field.value
  if(value!==field.value)changeQuery(value)
  field.focus()
  const frame=requestAnimationFrame(()=>{
   if(document.activeElement===field&&field.value===value)field.select()
  })
  return()=>cancelAnimationFrame(frame)
 },[token])
 useEffect(()=>{
  const hit=hits[index]
  if(hit&&!hit.title)revealFoldedPosition(editor,hit.from)
  const {view}=editor
  view.dispatch(view.state.tr.setMeta(key,{hits,current:index}))
  if(!hit)return

  const activeMatch=()=>hit.title?titleField(editor):view.dom.querySelector('.find-current')
  activeMatch()?.closest('[data-code-node].folded')?.dispatchEvent(new Event('mws-code-reveal'))
  const frame=requestAnimationFrame(()=>activeMatch()?.scrollIntoView({block:'center',inline:'nearest'}))
  return()=>cancelAnimationFrame(frame)
 },[editor,hits,index,generation,token])
 const close=()=>{const hit=hits[index];onClose();if(hit?.title){const field=titleField(editor);field?.focus();field?.setSelectionRange(hit.from,hit.to)}else if(hit)editor.chain().focus().setTextSelection(hit).run();else editor.commands.focus()}
 const step=(delta:number)=>{
  if(!hits.length)return
  const next=(index+delta+hits.length)%hits.length
  if(next===index)setGeneration(n=>n+1)
  else setCurrent(next)
 }
 function changeQuery(value:string){
  setDraftQuery(value)
  setQuery(value)
  setCurrent(0)
 }
 const handleKeyDown=(event:KeyboardEvent<HTMLElement>)=>{
  if(composing.current||event.nativeEvent.isComposing||event.nativeEvent.keyCode===229)return
  if(event.key==='Escape'){
   event.preventDefault()
   event.stopPropagation()
   close()
  }else if(event.key==='Enter'&&event.target instanceof HTMLInputElement){
   event.preventDefault()
   step(event.shiftKey?-1:1)
  }
 }
 const replaceHits=(all:boolean)=>{if(readOnly)return;const chosen=all?hits:[hits[index]].filter(Boolean);let nextTitle=titleRef.current;let tr=closeHistory(editor.state.tr);for(const hit of [...chosen].reverse()){if(hit.title)nextTitle=nextTitle.slice(0,hit.from)+withText+nextTitle.slice(hit.to);else{const marks=editor.state.doc.nodeAt(hit.from)?.marks||editor.state.doc.resolve(hit.from).marks();tr=withText?tr.replaceWith(hit.from,hit.to,editor.schema.text(withText,marks)):tr.delete(hit.from,hit.to)}}if(tr.docChanged)editor.view.dispatch(tr);if(nextTitle!==titleRef.current)onTitle(nextTitle);setGeneration(n=>n+1)}
 return <section className="find-panel" role="dialog" aria-label="查找和替换" onKeyDown={handleKeyDown}>
  <div className="find-header">
   <div className="find-tabs" role="tablist" aria-label="查找模式">
    {['查找','替换'].map((label,i)=><button key={label} role="tab" disabled={readOnly&&i===1} aria-selected={tab===!!i} onClick={()=>{setTab(!!i);input.current?.focus()}}>{label}</button>)}
   </div>
   <button className="find-close" aria-label="关闭查找" onClick={close}><X size={18}/></button>
  </div>
  <div className="find-body">
   <div className="find-input" onClick={()=>input.current?.focus()}>
    <input id="find-query" ref={input} placeholder="文内查找" aria-label="文内查找" value={draftQuery}
     onCompositionStart={()=>{composing.current=true}}
     onCompositionEnd={e=>{composing.current=false;changeQuery(e.currentTarget.value)}}
     onChange={e=>{if(composing.current)setDraftQuery(e.target.value);else changeQuery(e.target.value)}}/>
    <span role="status">{hits.length?index+1:0} / {hits.length}</span>
   </div>
   {tab&&<div className="find-input" onClick={e=>e.currentTarget.querySelector('input')?.focus()}>
    <input id="replace-value" placeholder="替换为" aria-label="替换为" value={withText} onChange={e=>setWithText(e.target.value)}/>
   </div>}
   <div className="find-actions">
    {tab&&<>
     <button className="find-primary" disabled={!hits.length} onClick={()=>replaceHits(true)}>全部替换</button>
     <button disabled={!hits.length} onClick={()=>replaceHits(false)}>替换</button>
    </>}
    <button disabled={!hits.length} title="Shift + Enter" onClick={()=>step(-1)}><ChevronLeft size={14} aria-hidden="true"/>上一处</button>
    <button disabled={!hits.length} title="Enter" onClick={()=>step(1)}>下一处<ChevronRight size={14} aria-hidden="true"/></button>
   </div>
  </div>
 </section>
}
