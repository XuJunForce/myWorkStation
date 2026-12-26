import {useLayoutEffect,useRef,useState,type ReactNode} from 'react'
import {createPortal} from 'react-dom'
import type {Editor} from '@tiptap/core'
import {TextSelection} from '@tiptap/pm/state'

// The native editor exposes formatting beside a text selection, leaving the page clear.
export function SelectionToolbar({editor,children}:{editor:Editor;children:ReactNode}){
 const manual=useRef(false),dismissed=useRef(false),ref=useRef<HTMLDivElement>(null),[at,setAt]=useState<{left:number;top:number}|null>(null)
 useLayoutEffect(()=>{
  const update=()=>{
   const {selection}=editor.state
   if(!editor.isEditable||dismissed.current||!manual.current&&(!(selection instanceof TextSelection)||selection.empty||!editor.state.doc.textBetween(selection.from,selection.to).trim())){setAt(null);return}
   if(!manual.current&&!editor.view.hasFocus()&&!ref.current?.contains(document.activeElement)){setAt(null);return}
   const start=editor.view.coordsAtPos(selection.from),end=editor.view.coordsAtPos(selection.to)
   const width=ref.current?.offsetWidth||520,height=ref.current?.offsetHeight||44
   const left=Math.max(8,Math.min((start.left+end.right-width)/2,window.innerWidth-width-8))
   const top=start.top>height+16?start.top-height-8:Math.min(window.innerHeight-height-8,end.bottom+8)
   setAt({left,top})
  }
  const blur=()=>requestAnimationFrame(update)
  const select=()=>{dismissed.current=false;update()}
  const keyboard=(event:KeyboardEvent)=>{
   if(event.altKey&&event.key==='F10'&&editor.isEditable&&(editor.view.dom.contains(event.target as Node)||ref.current?.contains(event.target as Node))){event.preventDefault();event.stopPropagation();manual.current=true;dismissed.current=false;update();requestAnimationFrame(()=>ref.current?.querySelector<HTMLButtonElement>('button')?.focus())}
   else if(event.key==='Escape'&&!ref.current?.hidden){manual.current=false;dismissed.current=true;setAt(null);if(ref.current?.contains(document.activeElement))editor.view.focus()}
  }
  const outside=(event:PointerEvent)=>{if(!ref.current?.contains(event.target as Node)){manual.current=false;setAt(null)}}
  document.addEventListener('pointerdown',outside,true)
  document.addEventListener('keydown',keyboard,true)
  editor.on('selectionUpdate',select);editor.on('transaction',update);editor.on('focus',update);editor.on('blur',blur)
  window.addEventListener('resize',update);document.addEventListener('scroll',update,true)
  update()
  return()=>{document.removeEventListener('pointerdown',outside,true);document.removeEventListener('keydown',keyboard,true);editor.off('selectionUpdate',select);editor.off('transaction',update);editor.off('focus',update);editor.off('blur',blur);window.removeEventListener('resize',update);document.removeEventListener('scroll',update,true)}
 },[editor])

 return createPortal(<div ref={ref} className="toolbar writing-selection-toolbar" role="toolbar" aria-label="格式工具栏" hidden={!at} style={at?at:{display:'none',pointerEvents:'none'}} onClick={event=>{if(manual.current&&event.target instanceof Element&&event.target.closest('button')){manual.current=false;dismissed.current=true;setAt(null);editor.view.focus()}}} onKeyDown={event=>{
  if(['ArrowRight','ArrowLeft','Home','End'].includes(event.key)){
   event.preventDefault();const buttons=Array.from(ref.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')||[]),index=buttons.indexOf(document.activeElement as HTMLButtonElement)
   buttons[event.key==='Home'?0:event.key==='End'?buttons.length-1:(index+(event.key==='ArrowLeft'?-1:1)+buttons.length)%buttons.length]?.focus()
  }
 }} onMouseDown={event=>{if(event.target instanceof Element&&event.target.closest('button'))event.preventDefault()}}>{children}</div>,document.body)
}
