import {Extension} from '@tiptap/core'
import {Plugin,Selection,TextSelection} from '@tiptap/pm/state'
import type {EditorView} from '@tiptap/pm/view'
import {BlockSelection,blockDecorationKey} from './BlockSelection'
import {readSourceBlocks,sourceBlockIndex} from './blockMovement'

type Point={x:number;y:number}
type Bounds={left:number;top:number;right:number;bottom:number}
type Candidate={id:number;bounds:Bounds}
type Gesture={pointer:number;pane:HTMLElement;origin:Point;start:Point;pointerAt:Point;candidates:Candidate[]|null;hits:number[]|null}

const threshold=4
const edge=20
const speed=600
const controls='a,button,input,textarea,select,label,video,audio,[role="button"],[role="separator"],.code-caption,.doc-title,.import-warning,.table-header-mask'
const textBlock='p,h1,h2,h3,h4,h5,h6,[data-node-view-content]'
const wholeBlocks=new Set(['callout','table','blockquote'])
const clamp=(value:number,min:number,max:number)=>Math.max(min,Math.min(max,value))
const intersects=(a:Bounds,b:Bounds)=>a.left<b.right&&b.left<a.right&&a.top<b.bottom&&b.top<a.bottom

function isBlankStart(view:EditorView,target:Element,point:Point){
 if(!view.dom.contains(target))return true
 const locked=target.closest('[contenteditable="false"]')
 if((locked&&locked!==view.dom)||target.closest('table,pre,img,.code-block-node'))return false
 const line=target.closest(textBlock)
 if(!line)return true
 const range=view.dom.ownerDocument.createRange()
 range.selectNodeContents(line)
 return !Array.from(range.getClientRects()).some(rect=>point.x>=rect.left-1&&point.x<=rect.right+1&&point.y>=rect.top-2&&point.y<=rect.bottom+2)
}

function measureBlocks(view:EditorView,pane:HTMLElement):Candidate[]{
 const viewport=pane.getBoundingClientRect(),x=pane.scrollLeft-viewport.left,y=pane.scrollTop-viewport.top
 const blocks=sourceBlockIndex(readSourceBlocks(view.state.doc),true)
 const result:Candidate[]=[]
 for(const {block,chain} of blocks){
  if(block.kind==='columns'||block.kind==='column'||chain.some(parent=>wholeBlocks.has(parent.kind)))continue
  const element=view.nodeDOM(block.head)
  if(!(element instanceof HTMLElement))continue
  const rect=(block.kind==='table'?element.querySelector(':scope > table')??element:element).getBoundingClientRect()
  // A wide table occupies the visible scrollport, including while its cells are horizontally scrolled.
  const scroller=block.kind==='table'?element.getBoundingClientRect():rect
  // A list row starts at the marker, while the paragraph starts after it.
  const marker=block.list?element.closest('ul,ol')?.getBoundingClientRect().left:undefined
  const left=(marker??Math.max(rect.left,scroller.left))+x,right=Math.min(rect.right,scroller.right)+x
  if(right>left&&rect.height>0)result.push({id:block.id,bounds:{left,right,top:rect.top+y,bottom:rect.bottom+y}})
 }
 return result
}

export const SourceBlockMarquee=Extension.create({name:'sourceBlockMarquee',addProseMirrorPlugins(){
 return [new Plugin({view(view){
  const doc=view.dom.ownerDocument,win=doc.defaultView!
  const overlay=doc.createElement('div')
  overlay.className='source-block-marquee'
  overlay.setAttribute('aria-hidden','true')
  overlay.hidden=true
  doc.body.append(overlay)
  let gesture:Gesture|null=null,frame=0,last=0,suppressClick=false

  const preview=(hits:number[]|null)=>view.dispatch(view.state.tr.setMeta(blockDecorationKey,{preview:hits}).setMeta('addToHistory',false))
  const reset=()=>{
   const previous=gesture
   gesture=null;win.cancelAnimationFrame(frame);frame=0;last=0;overlay.hidden=true
   return previous
  }
  const cancel=()=>{const previous=reset();if(previous?.hits&&blockDecorationKey.getState(view.state)?.preview!=null)preview(null)}
  const schedule=()=>{if(!frame)frame=win.requestAnimationFrame(tick)}
  function tick(now:number){
   frame=0
   const g=gesture
   if(!g||g.hits===null)return
   if(!g.pane.contains(view.dom)||!g.pane.isConnected){cancel();return}
   const pane=g.pane,viewport=pane.getBoundingClientRect()
   const direction=g.pointerAt.y<viewport.top+edge?-1:g.pointerAt.y>viewport.bottom-edge?1:0
   const scroll=pane.scrollTop
   if(direction&&last)pane.scrollTop+=direction*speed*Math.min(.05,(now-last)/1000)
   last=direction?now:0
   const sx=pane.scrollLeft,sy=pane.scrollTop,viewportRight=viewport.left+pane.clientWidth
   const end={x:sx+clamp(g.pointerAt.x-viewport.left,0,pane.clientWidth),y:sy+clamp(g.pointerAt.y-viewport.top,0,viewport.height)}
   const bounds={left:Math.min(end.x,g.origin.x),right:Math.max(end.x,g.origin.x),top:Math.min(end.y,g.origin.y),bottom:Math.max(end.y,g.origin.y)}
   bounds.right=Math.max(bounds.right,bounds.left+1)
   bounds.bottom=Math.max(bounds.bottom,bounds.top+1)
   const left=clamp(viewport.left+bounds.left-sx,viewport.left,viewportRight),right=clamp(viewport.left+bounds.right-sx,viewport.left,viewportRight)
   const top=clamp(viewport.top+bounds.top-sy,viewport.top,viewport.bottom),bottom=clamp(viewport.top+bounds.bottom-sy,viewport.top,viewport.bottom)
   Object.assign(overlay.style,{left:`${left}px`,top:`${top}px`,width:`${right-left}px`,height:`${bottom-top}px`})
   overlay.hidden=false
   g.candidates??=measureBlocks(view,pane)
   const hits=g.candidates.filter(block=>intersects(block.bounds,bounds)).map(block=>block.id)
   if(blockDecorationKey.getState(view.state)?.preview===null||hits.length!==g.hits.length||hits.some((hit,i)=>hit!==g.hits![i])){
    g.hits=hits
    preview(hits)
   }
   if(direction&&(direction>0?pane.scrollTop<pane.scrollHeight-pane.clientHeight:pane.scrollTop>0))schedule()
   else if(scroll===pane.scrollTop)last=0
  }

  const down=(event:PointerEvent)=>{
   suppressClick=false
   if(gesture)cancel()
   if(event.pointerType!=='mouse'||!event.isPrimary||event.button!==0||event.shiftKey||event.ctrlKey||event.metaKey||view.composing)return
   const target=event.target
   if(!(target instanceof Element)||target.closest(controls))return
   const pane=view.dom.closest<HTMLElement>('.document-scroll')
   if(!pane?.contains(target)||(!pane.querySelector('.source-document')?.contains(target)&&target!==pane))return
   const viewport=pane.getBoundingClientRect(),point={x:event.clientX,y:event.clientY}
   // The blank space alongside the author/date and before the first paragraph
   // is a common starting point for a box selection. The title stays selectable.
   const start=pane.querySelector('.document-header-zone .writing-doc-meta')??view.dom
   if(point.x<viewport.left||point.x>=viewport.left+pane.clientWidth||point.y<Math.max(start.getBoundingClientRect().top,viewport.top)||point.y>=viewport.bottom)return
   if(!event.altKey&&!isBlankStart(view,target,point))return
   event.preventDefault();event.stopPropagation()
   gesture={pointer:event.pointerId,pane,origin:{x:point.x-viewport.left+pane.scrollLeft,y:point.y-viewport.top+pane.scrollTop},start:point,pointerAt:point,candidates:null,hits:null}
  }
  const move=(event:PointerEvent)=>{
   const g=gesture
   if(!g||event.pointerId!==g.pointer)return
   if(!(event.buttons&1)){cancel();return}
   g.pointerAt={x:event.clientX,y:event.clientY}
   if(g.hits===null){
    if(Math.hypot(event.clientX-g.start.x,event.clientY-g.start.y)<threshold)return
    g.hits=[]
    event.preventDefault()
    tick(win.performance.now())
    return
   }
   event.preventDefault();schedule()
  }
  const up=(event:PointerEvent)=>{
   const g=gesture
   if(!g||event.pointerId!==g.pointer)return
   if(g.hits!==null){
    g.pointerAt={x:event.clientX,y:event.clientY}
    win.cancelAnimationFrame(frame)
    tick(win.performance.now())
   }
   reset()
   const hit=view.posAtCoords({left:event.clientX,top:event.clientY})
   if(g.hits===null&&!hit&&view.state.selection.empty)return
   event.preventDefault();event.stopPropagation();suppressClick=true
   let selection:Selection|undefined
   if(g.hits?.length){
    const first=g.hits[0],last=g.hits.at(-1)!,reverse=event.clientY-g.pane.getBoundingClientRect().top+g.pane.scrollTop<g.origin.y
    selection=new BlockSelection(view.state.doc,reverse?last:first,reverse?first:last,g.hits)
   }else if(hit)selection=TextSelection.near(view.state.doc.resolve(hit.pos))
   else if(!view.state.selection.empty)selection=TextSelection.near(view.state.selection.$from)
   const tr=view.state.tr.setMeta(blockDecorationKey,{preview:null}).setMeta('addToHistory',false)
   if(selection){tr.setSelection(selection);view.dom.focus({preventScroll:true})}
   view.dispatch(tr)
  }
  const click=(event:MouseEvent)=>{if(suppressClick){suppressClick=false;event.preventDefault();event.stopPropagation()}}
  const key=(event:KeyboardEvent)=>{if(event.key==='Escape'&&gesture){event.preventDefault();event.stopImmediatePropagation();cancel()}}
  const scroll=(event:Event)=>{
   if(gesture?.hits==null)return
   if(event.target!==gesture.pane)gesture.candidates=null
   schedule()
  }
  const visibility=()=>{if(doc.hidden)cancel()}
  doc.addEventListener('pointerdown',down,true)
  doc.addEventListener('pointermove',move,{capture:true,passive:false})
  doc.addEventListener('pointerup',up,true)
  doc.addEventListener('click',click,true)
  doc.addEventListener('scroll',scroll,true)
  doc.addEventListener('visibilitychange',visibility)
  win.addEventListener('keydown',key,true)
  win.addEventListener('pointercancel',cancel)
  win.addEventListener('blur',cancel)
  win.addEventListener('resize',cancel)
  return {
   update(current,previous){if(gesture&&(current.state.doc!==previous.doc||current.state.selection!==previous.selection))reset()},
   destroy(){
    reset();overlay.remove()
    doc.removeEventListener('pointerdown',down,true);doc.removeEventListener('pointermove',move,true);doc.removeEventListener('pointerup',up,true);doc.removeEventListener('click',click,true);doc.removeEventListener('scroll',scroll,true);doc.removeEventListener('visibilitychange',visibility)
    win.removeEventListener('keydown',key,true);win.removeEventListener('pointercancel',cancel);win.removeEventListener('blur',cancel);win.removeEventListener('resize',cancel)
   },
  }
 }})]
}})
