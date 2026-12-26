import {useEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import type {Editor} from '@tiptap/core'
import {closeHistory} from '@tiptap/pm/history'
import {Fragment,Slice} from '@tiptap/pm/model'
import {Palette,Copy,Trash2,Type,RotateCw,Check} from 'lucide-react'
import {calloutFills,calloutHues,calloutFillToken,saveCalloutSetting} from './calloutStyle'
import {colorLabel} from './SourceTable'
import {hitBlockAtPoint} from './BlockControls'
import {logicalBlockPosition,selectBlockTransaction} from './SourceNesting'
import {readSourceBlocks,sourceBlockIndex} from './blockMovement'
import {unwrapSourceBlocks} from './blockConversion'
import {markdownFromHTML} from './formats'
import './callout.css'

function NoneSlash(){
 return <svg width="24" height="24" viewBox="0 0 24 24" className="callout-none-slash" aria-hidden="true"><rect x="2" y="2" width="20" height="20" rx="4" fill="none" stroke="currentColor" strokeWidth="1"/><line x1="4.5" y1="19.5" x2="19.5" y2="4.5" stroke="#e55353" strokeWidth="1.5" strokeLinecap="round"/></svg>
}

// Feishu Cloud Docs style Callout toolbar & color picker
export function CalloutControls({editor}:{editor:Editor}){
 const [target,setTarget]=useState<HTMLElement|null>(null),[open,setOpen]=useState(false),[copied,setCopied]=useState(false),[,redraw]=useState(0),portal=useRef<HTMLDivElement>(null),pinned=useRef(false),targetPos=useRef<number|null>(null)
 const position=(el:HTMLElement)=>{const raw=editor.view.posAtDOM(el,0),$pos=editor.state.doc.resolve(raw);for(let d=$pos.depth;d>0;d--)if($pos.node(d).type.name==='callout')return $pos.before(d);return null}
 useEffect(()=>{
  const close=()=>{pinned.current=false;setOpen(false);setTarget(null);targetPos.current=null}
  const hover=(e:PointerEvent)=>{
   if(editor.view.dom.dataset.blockDragging==='true'||e.buttons!==0)return
   if(portal.current?.contains(e.target as Node))return
   const el=e.target as Element
   if(!editor.isEditable)return
   if(el.closest?.('.source-block-controls,.source-insert-menu,.insert-size-picker')){
    close()
    return
   }
   const currentDom=targetPos.current!==null?editor.view.nodeDOM(targetPos.current):null
   const callout=el.closest<HTMLElement>('aside[data-type=callout]')
   if(currentDom instanceof HTMLElement&&currentDom.contains(el)&&(!callout||callout===currentDom))return
   let pos:number|null=null
   if(editor.view.dom.contains(el)){
    const cell=el.closest('td,th')
    if(callout&&(!cell||cell.contains(callout))){
     pos=position(callout)
    }else if(el.closest('table')){
     // Keep the toolbar reachable across the small gap above a callout in a cell.
     const bar=portal.current?.querySelector('.callout-hover-bar')?.getBoundingClientRect()
     const currentRect=currentDom instanceof HTMLElement&&currentDom.closest('td,th')?currentDom.getBoundingClientRect():null
     if(bar&&currentRect&&e.clientX>=bar.left&&e.clientX<=bar.right&&e.clientY>=bar.bottom&&e.clientY<=currentRect.top)return
     close()
     return
    }else{
     const block=el.closest('p,h1,h2,h3,h4,h5,[data-code-node],blockquote,aside,hr,img,[data-type=attachment],[data-type=video]')
     if(block){
      try{
       const raw=editor.view.posAtDOM(block,0),$raw=editor.state.doc.resolve(raw)
       let p=$raw.depth?$raw.before($raw.depth):raw
       if(editor.state.doc.nodeAt(raw)?.isBlock&&editor.state.doc.nodeAt(raw)?.isAtom)p=raw
       pos=logicalBlockPosition(editor.state.doc,p)
      }catch{}
     }
    }
   }
   if(pos===null)pos=hitBlockAtPoint(editor,e.clientX,e.clientY)
   if(pos!==null){
    if(pos===targetPos.current)return
    const node=editor.state.doc.nodeAt(pos),dom=editor.view.nodeDOM(pos)
    if(node?.type.name==='callout'&&dom instanceof HTMLElement){
     pinned.current=false;setOpen(false);targetPos.current=pos;setTarget(dom)
    }else{
     if(pinned.current&&targetPos.current!==null){
      const currNode=editor.state.doc.nodeAt(targetPos.current)
      const isAdjacentNext=currNode&&pos===targetPos.current+currNode.nodeSize
      const calloutRect=currentDom instanceof HTMLElement?currentDom.getBoundingClientRect():null
      const inPanelSpan=calloutRect&&e.clientY>=calloutRect.top-10&&e.clientY<=calloutRect.bottom+360&&e.clientX>=calloutRect.left-80&&e.clientX<=calloutRect.right+80
      if(isAdjacentNext&&inPanelSpan)return
     }
     close()
    }
   }
  }
  const outside=(e:PointerEvent)=>{
   if(!portal.current?.contains(e.target as Node)){
    pinned.current=false;setOpen(false)
    const currentDom=targetPos.current!==null?editor.view.nodeDOM(targetPos.current):null
    if(!(currentDom instanceof HTMLElement)||!currentDom.contains(e.target as Node)){
     setTarget(null);targetPos.current=null
    }
   }
  }
  const onSelection=()=>{
   if(!editor.isEditable||targetPos.current===null)return
   const {from,to}=editor.state.selection
   const pos=targetPos.current,node=editor.state.doc.nodeAt(pos)
   if(!node||node.type.name!=='callout'){close();return}
   if(from<pos||to>pos+node.nodeSize){
    setOpen(false);pinned.current=false
    const dom=editor.view.nodeDOM(pos)
    if(!(dom instanceof HTMLElement)||!dom.matches(':hover')){
     if(!portal.current?.matches(':hover')){setTarget(null);targetPos.current=null}
    }
   }
  }
  const key=(e:KeyboardEvent)=>{
   if(e.key==='Escape')close();
   else if(e.key.length===1&&!e.metaKey&&!e.ctrlKey){
    const {from,to}=editor.state.selection
    const pos=targetPos.current,node=pos!==null?editor.state.doc.nodeAt(pos):null
    if(!node||from<pos!||to>pos!+node.nodeSize)close()
   }
  }
  const refresh=()=>{
   if(!editor.isEditable){close();return}
   const pos=targetPos.current
   if(pos!==null){
    const {doc}=editor.state
    if(pos>=doc.content.size||doc.nodeAt(pos)?.type.name!=='callout'){close();return}
    const el=editor.view.nodeDOM(pos)
    if(!(el instanceof HTMLElement)){close();return}
    setTarget(el)
   }
   redraw(n=>n+1)
  }
  const observer=new MutationObserver(refresh);observer.observe(editor.view.dom,{attributes:true,attributeFilter:['contenteditable']})
  document.addEventListener('pointerover',hover);document.addEventListener('pointermove',hover);document.addEventListener('pointerdown',outside);document.addEventListener('keydown',key);window.addEventListener('scroll',refresh,true);window.addEventListener('resize',refresh);editor.on('transaction',refresh);editor.on('selectionUpdate',onSelection);editor.view.dom.addEventListener('mws-block-drag-start',close)
  return()=>{observer.disconnect();document.removeEventListener('pointerover',hover);document.removeEventListener('pointermove',hover);document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',key);window.removeEventListener('scroll',refresh,true);window.removeEventListener('resize',refresh);editor.off('transaction',refresh);editor.off('selectionUpdate',onSelection);editor.view.dom.removeEventListener('mws-block-drag-start',close)}
 },[editor])
 if(!editor.isEditable||!target||!editor.view.dom.contains(target))return null
 const pos=position(target),node=pos===null?null:editor.state.doc.nodeAt(pos);if(!node||node.type.name!=='callout')return null
 const rect=target.getBoundingClientRect(),pane=editor.view.dom.closest('.document-scroll')!.getBoundingClientRect()
 const tableViewport=target.closest('td,th')?.closest('.tableWrapper')?.getBoundingClientRect()
 const visibleLeft=Math.max(rect.left,pane.left,tableViewport?.left??0)
 const visibleRight=Math.min(rect.right,pane.right,tableViewport?.right??innerWidth)
 if(visibleRight<=visibleLeft||rect.top+26>pane.bottom||(tableViewport?rect.bottom<=pane.top:rect.top<pane.top))return null
 const center=(visibleLeft+visibleRight)/2
 const barWidth=126,left=Math.max(8,Math.min(center-barWidth/2,innerWidth-barWidth-12)),top=Math.max(pane.top+4,rect.top-42),panelLeft=Math.max(8,Math.min(center-134,innerWidth-282)),panelTop=Math.max(8,Math.min(top+38,innerHeight-350)),computed=getComputedStyle(target)
 const resolveColor=(token:string)=>computed.getPropertyValue(token).trim()||`var(${token})`
 const change=(attrs:Record<string,string|null>)=>{
  if(!editor.isEditable||pos===null)return;
  const current=editor.state.doc.nodeAt(pos);
  if(current?.type.name!=='callout')return;
  const next={...current.attrs,...attrs}
  saveCalloutSetting(next.calloutBg,next.calloutBorder)
  editor.view.dispatch(closeHistory(editor.state.tr).setNodeMarkup(pos,undefined,next));
  editor.commands.focus();
 }
 const copyCallout=async()=>{
  try{
   const {dom}=editor.view.serializeForClipboard(new Slice(Fragment.from(node),0,0))
   const copy=dom.firstElementChild as HTMLElement
   const plain=await markdownFromHTML(copy.querySelector('.callout-body')?.innerHTML||'')
   if(navigator.clipboard?.write&&typeof ClipboardItem!=='undefined'){
    for(const property of ['background-color','border','color'])copy.style.setProperty(property,computed.getPropertyValue(property))
    await navigator.clipboard.write([new ClipboardItem({'text/plain':new Blob([plain.trim()],{type:'text/plain'}),'text/html':new Blob([copy.outerHTML],{type:'text/html'})})])
   }else{
    await navigator.clipboard.writeText(plain.trim())
   }
   setCopied(true)
   setTimeout(()=>setCopied(false),1500)
  }catch{}
 }
 const unwrapCallout=()=>{
  if(!editor.isEditable||pos===null)return;
  if(tableViewport){
   const $pos=editor.state.doc.resolve(pos),index=$pos.index()
   if(!$pos.parent.canReplace(index,index+1,node.content))return
   const tr=closeHistory(editor.state.tr).replaceWith(pos,pos+node.nodeSize,node.content)
   selectBlockTransaction(tr,pos)
   editor.view.dispatch(tr.scrollIntoView())
   editor.view.focus()
   return
  }
  const entry=sourceBlockIndex(readSourceBlocks(editor.state.doc)).find(x=>x.block.id===pos)
  if(!entry)return;
  const ids=entry.block.kind==='callout'?entry.block.children.map(b=>b.id):[pos]
  const result=unwrapSourceBlocks(editor.state.doc,ids)
  if(!result)return;
  const tr=closeHistory(editor.state.tr).replaceWith(0,editor.state.doc.content.size,result.doc.content)
  const point=result.changed[0]??pos
  selectBlockTransaction(tr,Math.min(point,tr.doc.content.size-1))
  editor.view.dispatch(tr.scrollIntoView())
  editor.view.focus()
  setTarget(null)
  setOpen(false)
 }
 const deleteCallout=()=>{
  if(!editor.isEditable||pos===null)return;
  const current=editor.state.doc.nodeAt(pos)
  if(!current)return;
  const tr=closeHistory(editor.state.tr).delete(pos,pos+current.nodeSize)
  editor.view.dispatch(tr)
  editor.view.focus()
  setTarget(null)
  setOpen(false)
 }
 return createPortal(<div ref={portal} className="callout-controls" onMouseDown={e=>e.preventDefault()}>
  <div className="callout-hover-bar" style={{left,top}}>
   <button type="button" className={'callout-bar-btn '+(open?'active':'')} aria-label="高亮块配色" title="高亮块配色" aria-haspopup="dialog" aria-expanded={open} onMouseEnter={()=>{if(!open){pinned.current=true;setOpen(true)}}} onClick={()=>{const next=!open;pinned.current=next;setOpen(next)}}><Palette size={16}/></button>
   <button type="button" className="callout-bar-btn" aria-label="复制高亮块" title="复制高亮块" onClick={copyCallout}>{copied?<Check size={16}/>:<Copy size={16}/>}</button>
   <button type="button" className="callout-bar-btn" aria-label="转换为正文" title="转换为正文" onClick={unwrapCallout}><Type size={16}/></button>
   <button type="button" className="callout-bar-btn danger" aria-label="删除高亮块" title="删除高亮块" onClick={deleteCallout}><Trash2 size={16}/></button>
  </div>
  {open&&<div className="callout-color-panel" role="dialog" aria-label="高亮块配色" style={{left:panelLeft,top:panelTop}}>
   <div className="callout-color-section">
    <div className="callout-color-header">
     <span className="callout-color-title">字体颜色</span>
     <button type="button" className="callout-random-btn" title="随机配色" onClick={()=>{const hue=calloutHues[Math.floor(Math.random()*calloutHues.length)];change({calloutBg:'light-'+hue,calloutBorder:hue})}}><RotateCw size={12}/><span>随机</span></button>
    </div>
    <div className="callout-color-grid font-colors">
     {[null,...calloutHues].map(value=>{
      const isSelected=(node.attrs.calloutColor??null)===value
      return <button key={value||'default'} type="button" className={'callout-swatch font-swatch '+(isSelected?'selected':'')} aria-label={'字体颜色 '+(value?colorLabel(value):'默认')} aria-pressed={isSelected} title={value?colorLabel(value):'默认'} onClick={()=>change({calloutColor:node.attrs.calloutColor===value?null:value})}><span className="callout-swatch-letter" style={value?{color:resolveColor(`--color-${value}`)}:isSelected?{color:'#3370ff'}:undefined}>A</span></button>
     })}
    </div>
   </div>
   <div className="callout-color-section">
    <div className="callout-color-header">
     <span className="callout-color-title">边框颜色</span>
    </div>
    <div className="callout-color-grid border-colors">
     {[null,...calloutHues].map(value=>{
      const isSelected=(node.attrs.calloutBorder??null)===value
      return <button key={value||'none'} type="button" className={'callout-swatch border-swatch '+(isSelected?'selected':'')} aria-label={'边框颜色 '+(value?colorLabel(value):'无边框')} aria-pressed={isSelected} title={value?colorLabel(value):'无边框'} onClick={()=>change({calloutBorder:node.attrs.calloutBorder===value?null:value})}>{value?<span className="callout-swatch-box" style={{background:resolveColor(`--border-${value}`)}}/>:<NoneSlash/>}</button>
     })}
    </div>
   </div>
   <div className="callout-color-section">
    <div className="callout-color-header">
     <span className="callout-color-title">填充颜色</span>
    </div>
    <div className="callout-color-grid fill-colors">
     {calloutFills.map((value,idx)=>{
      const isSelected=(node.attrs.calloutBg??null)===value
      return <button key={value||`none-${idx}`} type="button" className={'callout-swatch fill-swatch '+(isSelected?'selected':'')} aria-label={'填充颜色 '+(value?colorLabel(value):'无填充')} aria-pressed={isSelected} title={value?colorLabel(value):'无填充'} onClick={()=>change({calloutBg:node.attrs.calloutBg===value?null:value})}>{value?<span className="callout-swatch-box" style={{background:resolveColor(calloutFillToken(value))}}/>:<NoneSlash/>}</button>
     })}
    </div>
   </div>
   <div className="callout-color-footer">
    <button type="button" className="callout-reset-btn" onClick={()=>change({calloutBg:'light-orange',calloutBorder:'orange',calloutColor:null})}>恢复默认</button>
   </div>
  </div>}
 </div>,document.body)
}
