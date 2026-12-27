import {useLayoutEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import type {Editor} from '@tiptap/core'
import {NodeSelection,TextSelection} from '@tiptap/pm/state'
import {Captions,MessageSquareText,Scan} from 'lucide-react'
import {ImagePreview,imageGallery} from './DocumentPresentation'
import {closeHistory} from '@tiptap/pm/history'
import './imageControls.css'

const grips=['nw','n','ne','e','se','s','sw','w'] as const
type Grip=typeof grips[number]
type Frame={pos:number;rect:DOMRect;scroll:HTMLElement;img:HTMLImageElement|null}
type Target=Frame&{img:HTMLImageElement}
function measureTarget(element:HTMLImageElement,pos:number):Target|null
function measureTarget(element:HTMLElement,pos:number):Frame|null
function measureTarget(element:HTMLElement,pos:number):Frame|null{
 const scroll=element.closest<HTMLElement>('.document-scroll')
 if(!scroll)return null
 const rect=element.getBoundingClientRect(),viewport=scroll.getBoundingClientRect()
 // Use scroll-content coordinates so the floating controls move and clip with the image.
 return {img:element instanceof HTMLImageElement?element:null,pos,scroll,rect:new DOMRect(
  rect.left-viewport.left-scroll.clientLeft+scroll.scrollLeft,
  rect.top-viewport.top-scroll.clientTop+scroll.scrollTop,
  rect.width,rect.height,
 )}
}
// image.rs::resize_to: rounded horizontal delta, inverted on left corners, minimum 32px.
export function imageResizeWidth(start:number,dx:number,left:boolean,max:number){return Math.min(Math.max(32,max),Math.max(32,start+Math.round(dx)*(left?-1:1)))}
export function ImageControls({editor,onComment}:{editor:Editor;onComment?:(from:number,to:number)=>void}){
 const [gallery,setGallery]=useState<ReturnType<typeof imageGallery>>(null)
 const [frames,setFrames]=useState<Frame[]>([])
 const [target,setTarget]=useState<Target|null>(null),targetRef=useRef<Target|null>(null),cancel=useRef<(()=>void)|null>(null)
 const show=(next:Target|null)=>{targetRef.current=next;setTarget(next)}
 useLayoutEffect(()=>{
  const editorDOM=editor.view.dom
  const open=(event:MouseEvent)=>{
   if(!(event.target instanceof HTMLImageElement)||event.target.closest('a,button')||event.type==='click'&&(editor.isEditable||event.target.hasAttribute('data-discussion-id')))return
   event.preventDefault()
   setGallery(imageGallery(editorDOM,event.target))
  }
  const previewKey=(event:KeyboardEvent)=>{
   const selection=editor.state.selection
   if(event.key!=='Enter'||event.isComposing||!(selection instanceof NodeSelection)||selection.node.type.name!=='image')return
   const img=editor.view.nodeDOM(selection.from)
   if(!(img instanceof HTMLImageElement)||!event.altKey)return
   event.preventDefault();event.stopPropagation()
   setGallery(imageGallery(editorDOM,img))
  }
  editorDOM.addEventListener('click',open)
  editorDOM.addEventListener('dblclick',open)
  editorDOM.addEventListener('keydown',previewKey,true)
  // Native <img> elements cannot draw ::before. Keep frames inside the same
  // scroll pane as the document, for both marquee preview and committed blocks.
  const selectedFrames=()=>{
   if(editorDOM.dataset.sourceSelection!=='blocks'){
    setFrames(previous=>previous.length?[]:previous)
    return false
   }
   const next:Frame[]=[]
   for(const el of editorDOM.querySelectorAll<HTMLElement>('img.source-block-selected,p.source-block-selected[data-document-role=board]')){
    const box=measureTarget(el,editor.view.posAtDOM(el,0))
    if(box&&box.rect.width>0&&box.rect.height>0)next.push(box)
   }
   setFrames(next)
   return true
  }
  const selected=()=>{
   if(selectedFrames()){show(null);return}
   if(!editor.isEditable){cancel.current?.();show(null);return}
   const selection=editor.state.selection
   if(selection instanceof NodeSelection&&selection.node.type.name==='image'){
    const img=editor.view.nodeDOM(selection.from)
    if(img instanceof HTMLImageElement)show(measureTarget(img,selection.from))
   }else if(!cancel.current)show(null)
  }
  const hover=(event:MouseEvent)=>{
   if(cancel.current||!editor.isEditable||event.buttons||editorDOM.dataset.sourceSelection==='blocks')return
   const img=event.target
   if(img instanceof HTMLImageElement&&editorDOM.contains(img)){
    const pos=editor.view.posAtDOM(img,0)
    if(editor.state.doc.nodeAt(pos)?.type.name==='image')show(measureTarget(img,pos))
   }else if(!(editor.state.selection instanceof NodeSelection&&editor.state.selection.node.type.name==='image'))show(null)
  }
  const update=()=>{
   if(cancel.current||selectedFrames())return
   const current=targetRef.current
   if(current)show(current.img.isConnected?measureTarget(current.img,current.pos):null)
  }
  const observer=new ResizeObserver(update),scroll=editorDOM.closest('.document-scroll')
  observer.observe(editorDOM)
  if(scroll)observer.observe(scroll)
  editorDOM.addEventListener('mousemove',hover);editor.on('transaction',selected)
  editorDOM.addEventListener('load',update,true)
  editorDOM.addEventListener('scroll',update,true);window.addEventListener('resize',update)
  return()=>{editorDOM.removeEventListener('click',open);editorDOM.removeEventListener('dblclick',open);editorDOM.removeEventListener('keydown',previewKey,true);observer.disconnect();cancel.current?.();editorDOM.removeEventListener('mousemove',hover);editor.off('transaction',selected);editorDOM.removeEventListener('load',update,true);editorDOM.removeEventListener('scroll',update,true);window.removeEventListener('resize',update)}
 },[editor])
 const start=(event:React.PointerEvent<HTMLButtonElement>,current:Target,grip:Grip)=>{
  if(!editor.isEditable||event.button!==0)return
  event.preventDefault();event.stopPropagation()
  cancel.current?.()
  const {img,pos}=current,node=editor.state.doc.nodeAt(pos);if(node?.type.name!=='image')return
  editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc,pos)));editor.view.focus()
  const before=editor.state.doc,rect=img.getBoundingClientRect(),from=event.clientX,top=event.clientY,parent=img.parentElement!,style=getComputedStyle(parent)
  const max=parent.clientWidth-parseFloat(style.paddingLeft||'0')-parseFloat(style.paddingRight||'0')
  const aspect=rect.height/rect.width;let width=rect.width
  const oldWidth=img.style.width,oldHeight=img.style.height,oldCursor=document.body.style.cursor
  const restore=()=>{img.style.width=oldWidth;img.style.height=oldHeight}
  const cleanup=()=>{window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',finish);window.removeEventListener('pointercancel',abort);window.removeEventListener('blur',abort);window.removeEventListener('keydown',key,true);editor.off('transaction',changed);document.body.style.cursor=oldCursor;cancel.current=null}
  const abort=()=>{restore();cleanup();show(img.isConnected?measureTarget(img,pos):null)}
  const changed=()=>{if(!editor.state.doc.eq(before)||!editor.isEditable)abort()}
  const move=(e:PointerEvent)=>{
   const delta=grip==='n'||grip==='s'?(e.clientY-top)/aspect:e.clientX-from
   width=imageResizeWidth(rect.width,delta,grip.endsWith('w')||grip==='n',max)
   img.style.width=width+'px';img.style.height=(width*aspect)+'px'
   show(measureTarget(img,pos))
  }
  const finish=()=>{
   restore();cleanup()
   if(editor.isEditable&&editor.state.doc.eq(before)&&Math.abs(width-rect.width)>.01){const tr=closeHistory(editor.state.tr).setNodeMarkup(pos,undefined,{...node.attrs,width,height:width*aspect});editor.view.dispatch(tr);editor.view.dispatch(closeHistory(editor.state.tr))}
   if(img.isConnected)show(measureTarget(img,pos))
  }
  const key=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();abort()}}
  cancel.current=abort;document.body.style.cursor=getComputedStyle(event.currentTarget).cursor
  window.addEventListener('pointermove',move);window.addEventListener('pointerup',finish);window.addEventListener('pointercancel',abort);window.addEventListener('blur',abort);window.addEventListener('keydown',key,true);editor.on('transaction',changed)
 }
 if(gallery)return <ImagePreview {...gallery} onClose={()=>setGallery(null)}/>
 const handles=(frame:Frame)=>grips.map(grip=>{
  // On thumbnails the 20px edge hit areas would cover the image's entire centre.
  if(grip.length===1&&Math.min(frame.rect.width,frame.rect.height)<40)return null
  const item=frame.img?{...frame,img:frame.img}:null
  const className='image-size-handle '+grip
  if(!item||!editor.isEditable)return <span key={grip} className={className} aria-hidden="true"><span/></span>
  return <button key={grip} className={className} aria-label={'调整图片尺寸 '+grip} onKeyDown={event=>{
   if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)||!editor.isEditable)return
   event.preventDefault();event.stopPropagation()
   const {img,pos,rect}=item,node=editor.state.doc.nodeAt(pos)
   if(node?.type.name!=='image'||editor.view.nodeDOM(pos)!==img)return
   const parent=img.parentElement!,style=getComputedStyle(parent)
   const max=parent.clientWidth-parseFloat(style.paddingLeft||'0')-parseFloat(style.paddingRight||'0')
   const vertical=event.key==='ArrowUp'||event.key==='ArrowDown'
   const step=(event.key==='ArrowLeft'||event.key==='ArrowUp'?-1:1)*(event.shiftKey?10:1)
   const width=imageResizeWidth(rect.width,vertical?step*rect.width/rect.height:step,vertical?grip.startsWith('n'):grip.endsWith('w'),max)
   editor.view.dispatch(closeHistory(editor.state.tr).setNodeMarkup(pos,undefined,{...node.attrs,width,height:width*rect.height/rect.width}))
   editor.view.dispatch(closeHistory(editor.state.tr))
  }} onPointerDown={event=>start(event,item,grip)}><span/></button>
 })
 const frameStyle=({rect}:Frame)=>({left:rect.left,top:rect.top,width:rect.width,height:rect.height})
 if(frames.length)return <>{frames.map(frame=>createPortal(
  <div className="image-size-controls selection-media-frame" style={frameStyle(frame)}>
   {handles(frame)}
  </div>,frame.scroll,String(frame.pos)))}</>
 if(!target||!editor.isEditable||target.rect.width<=0||target.rect.height<=0)return null
 const selection=editor.state.selection
 const selected=selection instanceof NodeSelection&&selection.from===target.pos&&selection.node.type.name==='image'
 const caption=selected&&editor.state.doc.nodeAt(selection.to)?.attrs.documentRole==='caption'
 const editCaption=()=>{
  const {state,view}=editor
  const image=state.doc.nodeAt(target.pos)
  if(!editor.isEditable||image?.type.name!=='image')return
  const after=target.pos+image.nodeSize
  const tr=closeHistory(state.tr)
  if(state.doc.nodeAt(after)?.attrs.documentRole!=='caption'){
   const $after=state.doc.resolve(after)
   if(!$after.parent.canReplaceWith($after.index(),$after.index(),state.schema.nodes.paragraph))return
   tr.insert(after,state.schema.nodes.paragraph.create({documentRole:'caption',blockAlign:'center'}))
  }
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc,after+1)).scrollIntoView())
  view.dispatch(closeHistory(editor.state.tr))
  view.focus()
 }
 return createPortal(<div className="image-size-controls" aria-label="图片尺寸" style={frameStyle(target)}>
  {selected&&<div className="writing-image-actions" onPointerDown={event=>{event.preventDefault();event.stopPropagation()}}>
   <button onClick={()=>setGallery(imageGallery(editor.view.dom,target.img))} aria-label="查看大图" title="查看大图 (Alt + Enter)"><Scan size={16}/></button>
   <button onClick={editCaption} aria-label={caption?'编辑图片说明':'添加图片说明'} title={caption?'编辑图片说明':'添加图片说明'}><Captions size={17}/></button>
   {onComment&&<button onClick={()=>onComment(selection.from,selection.to)} aria-label="评论图片" title="评论图片"><MessageSquareText size={16}/></button>}
  </div>}
  {handles(target)}
 </div>,target.scroll)
}
