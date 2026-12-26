import {useEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import type {Editor} from '@tiptap/core'
import {NodeSelection} from '@tiptap/pm/state'
import {closeHistory} from '@tiptap/pm/history'
import './imageControls.css'

type Target={img:HTMLImageElement;pos:number;rect:DOMRect;scroll:HTMLElement}
function measureTarget(img:HTMLImageElement,pos:number):Target|null{
 const scroll=img.closest<HTMLElement>('.document-scroll')
 if(!scroll)return null
 const rect=img.getBoundingClientRect(),viewport=scroll.getBoundingClientRect()
 // Use scroll-content coordinates so the floating controls move and clip with the image.
 return {img,pos,scroll,rect:new DOMRect(
  rect.left-viewport.left-scroll.clientLeft+scroll.scrollLeft,
  rect.top-viewport.top-scroll.clientTop+scroll.scrollTop,
  rect.width,rect.height,
 )}
}
// image.rs::resize_to: rounded horizontal delta, inverted on left corners, minimum 32px.
export function imageResizeWidth(start:number,dx:number,left:boolean,max:number){return Math.min(Math.max(32,max),Math.max(32,start+Math.round(dx)*(left?-1:1)))}
export function ImageControls({editor}:{editor:Editor}){
 const [target,setTarget]=useState<Target|null>(null),targetRef=useRef<Target|null>(null),cancel=useRef<(()=>void)|null>(null)
 const show=(next:Target|null)=>{targetRef.current=next;setTarget(next)}
 useEffect(()=>{
  const editorDOM=editor.view.dom
  const selected=()=>{
   if(!editor.isEditable){cancel.current?.();show(null);return}
   const selection=editor.state.selection
   if(selection instanceof NodeSelection&&selection.node.type.name==='image'){
    const img=editor.view.nodeDOM(selection.from)
    if(img instanceof HTMLImageElement)show(measureTarget(img,selection.from))
   }else if(!cancel.current)show(null)
  }
  const hover=(event:MouseEvent)=>{
   if(cancel.current||!editor.isEditable)return
   const img=event.target
   if(img instanceof HTMLImageElement&&editorDOM.contains(img)){
    const pos=editor.view.posAtDOM(img,0)
    if(editor.state.doc.nodeAt(pos)?.type.name==='image')show(measureTarget(img,pos))
   }else if(!(editor.state.selection instanceof NodeSelection&&editor.state.selection.node.type.name==='image'))show(null)
  }
  const update=()=>{if(cancel.current)return;const current=targetRef.current;if(current)show(current.img.isConnected?measureTarget(current.img,current.pos):null)}
  const observer=new ResizeObserver(update),scroll=editorDOM.closest('.document-scroll')
  observer.observe(editorDOM)
  if(scroll)observer.observe(scroll)
  editorDOM.addEventListener('mousemove',hover);editor.on('selectionUpdate',selected);editor.on('transaction',selected)
  editorDOM.addEventListener('scroll',update,true);window.addEventListener('resize',update)
  return()=>{observer.disconnect();cancel.current?.();editorDOM.removeEventListener('mousemove',hover);editor.off('selectionUpdate',selected);editor.off('transaction',selected);editorDOM.removeEventListener('scroll',update,true);window.removeEventListener('resize',update)}
 },[editor])
 const start=(event:React.PointerEvent<HTMLButtonElement>,left:boolean)=>{
  const current=targetRef.current;if(!current||!editor.isEditable||event.button!==0)return
  event.preventDefault();event.stopPropagation()
  cancel.current?.()
  const {img,pos}=current,node=editor.state.doc.nodeAt(pos);if(node?.type.name!=='image')return
  editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc,pos)));editor.view.focus()
  const before=editor.state.doc,rect=img.getBoundingClientRect(),from=event.clientX,parent=img.parentElement!,style=getComputedStyle(parent)
  const max=parent.clientWidth-parseFloat(style.paddingLeft||'0')-parseFloat(style.paddingRight||'0')
  const aspect=rect.height/rect.width;let width=rect.width
  const oldWidth=img.style.width,oldHeight=img.style.height,oldCursor=document.body.style.cursor
  const restore=()=>{img.style.width=oldWidth;img.style.height=oldHeight}
  const cleanup=()=>{window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',finish);window.removeEventListener('pointercancel',abort);window.removeEventListener('blur',abort);window.removeEventListener('keydown',key,true);editor.off('transaction',changed);document.body.style.cursor=oldCursor;cancel.current=null}
  const abort=()=>{restore();cleanup();show(img.isConnected?measureTarget(img,pos):null)}
  const changed=()=>{if(!editor.state.doc.eq(before)||!editor.isEditable)abort()}
  const move=(e:PointerEvent)=>{width=imageResizeWidth(rect.width,e.clientX-from,left,max);img.style.width=width+'px';img.style.height=(width*aspect)+'px';show(measureTarget(img,pos))}
  const finish=()=>{
   restore();cleanup()
   if(editor.isEditable&&editor.state.doc.eq(before)&&Math.abs(width-rect.width)>.01){const tr=closeHistory(editor.state.tr).setNodeMarkup(pos,undefined,{...node.attrs,width,height:width*aspect});editor.view.dispatch(tr);editor.view.dispatch(closeHistory(editor.state.tr))}
   if(img.isConnected)show(measureTarget(img,pos))
  }
  const key=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();abort()}}
  cancel.current=abort;document.body.style.cursor=getComputedStyle(event.currentTarget).cursor
  window.addEventListener('pointermove',move);window.addEventListener('pointerup',finish);window.addEventListener('pointercancel',abort);window.addEventListener('blur',abort);window.addEventListener('keydown',key,true);editor.on('transaction',changed)
 }
 if(!target||!editor.isEditable||target.rect.width<=0||target.rect.height<=0)return null
 return createPortal(<div className="image-size-controls" aria-label="图片尺寸" style={{left:target.rect.left,top:target.rect.top,width:target.rect.width,height:target.rect.height}}>{(['nw','ne','sw','se'] as const).map(corner=><button key={corner} className={'image-size-handle '+corner} aria-label={'调整图片尺寸 '+corner} onKeyDown={event=>{
  if(!['ArrowLeft','ArrowRight'].includes(event.key)||!editor.isEditable)return
  event.preventDefault();event.stopPropagation()
  const {img,pos,rect}=target,node=editor.state.doc.nodeAt(pos);if(node?.type.name!=='image')return
  const style=getComputedStyle(img.parentElement!),max=img.parentElement!.clientWidth-parseFloat(style.paddingLeft||'0')-parseFloat(style.paddingRight||'0')
  const width=imageResizeWidth(rect.width,(event.key==='ArrowLeft'?-1:1)*(event.shiftKey?10:1),corner.endsWith('w'),max)
  editor.view.dispatch(closeHistory(editor.state.tr).setNodeMarkup(pos,undefined,{...node.attrs,width,height:width*rect.height/rect.width}));editor.view.dispatch(closeHistory(editor.state.tr))
 }} onPointerDown={event=>start(event,corner.endsWith('w'))}><span/></button>)}</div>,target.scroll)
}
