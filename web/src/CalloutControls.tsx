import {useEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import type {Editor} from '@tiptap/core'
import {closeHistory} from '@tiptap/pm/history'
import {Palette} from 'lucide-react'
import {calloutFills,calloutHues,calloutFillToken,saveCalloutSetting} from './calloutStyle'
import {colorLabel} from './SourceTable'
import {hitBlockAtPoint} from './BlockControls'
import {logicalBlockPosition} from './SourceNesting'
import './callout.css'

// Quiet.md editor/overlays.rs: a centred hover bar with independent palettes.
export function CalloutControls({editor}:{editor:Editor}){
 const [target,setTarget]=useState<HTMLElement|null>(null),[open,setOpen]=useState(false),[,redraw]=useState(0),portal=useRef<HTMLDivElement>(null),pinned=useRef(false),targetPos=useRef<number|null>(null)
 const position=(el:HTMLElement)=>{const raw=editor.view.posAtDOM(el,0),$pos=editor.state.doc.resolve(raw);for(let d=$pos.depth;d>0;d--)if($pos.node(d).type.name==='callout')return $pos.before(d);return null}
 useEffect(()=>{
  const close=()=>{pinned.current=false;setOpen(false);setTarget(null);targetPos.current=null}
  const hover=(e:PointerEvent)=>{
   if(editor.view.dom.dataset.blockDragging==='true'||e.buttons!==0)return
   if(pinned.current||portal.current?.contains(e.target as Node))return
   const el=e.target as Element
   if(!editor.isEditable||el.closest?.('.source-block-controls,.source-insert-menu,.insert-size-picker'))return
   if(editor.view.dom.contains(el)&&el.closest('table')){targetPos.current=null;setTarget(null);return}
   let pos:number|null=null
   if(editor.view.dom.contains(el)){
    const block=el.closest('aside[data-type=callout]')||el.closest('p,h1,h2,h3,h4,h5,[data-code-node],blockquote,aside,hr,img,[data-type=attachment],[data-type=video]')
    if(block){
     try{
      const raw=editor.view.posAtDOM(block,0),$raw=editor.state.doc.resolve(raw)
      let p=$raw.depth?$raw.before($raw.depth):raw
      if(editor.state.doc.nodeAt(raw)?.isBlock&&editor.state.doc.nodeAt(raw)?.isAtom)p=raw
      pos=logicalBlockPosition(editor.state.doc,p)
     }catch{}
    }
   }
   if(pos===null)pos=hitBlockAtPoint(editor,e.clientX,e.clientY)
   if(pos!==null){
    const node=editor.state.doc.nodeAt(pos),dom=editor.view.nodeDOM(pos)
    if(node?.type.name==='callout'&&dom instanceof HTMLElement){targetPos.current=pos;setTarget(dom)}
    else{targetPos.current=null;setTarget(null)}
   }
  }
  const outside=(e:PointerEvent)=>{if(!portal.current?.contains(e.target as Node)){pinned.current=false;setOpen(false)}}
  const key=(e:KeyboardEvent)=>{if(e.key==='Escape')close();else if(e.key.length===1&&!e.metaKey&&!e.ctrlKey){if(!pinned.current){targetPos.current=null;setTarget(null)}}}
  const refresh=()=>{if(!editor.isEditable){close();return}if(targetPos.current!==null){const pos=targetPos.current,el=editor.view.nodeDOM(pos);if(editor.state.doc.nodeAt(pos)?.type.name!=='callout'||!(el instanceof HTMLElement)){close();return}setTarget(el)}redraw(n=>n+1)}
  const observer=new MutationObserver(refresh);observer.observe(editor.view.dom,{attributes:true,attributeFilter:['contenteditable']})
  document.addEventListener('pointerover',hover);document.addEventListener('pointermove',hover);document.addEventListener('pointerdown',outside);document.addEventListener('keydown',key);window.addEventListener('scroll',refresh,true);window.addEventListener('resize',refresh);editor.on('transaction',refresh);editor.view.dom.addEventListener('mws-block-drag-start',close)
  return()=>{observer.disconnect();document.removeEventListener('pointerover',hover);document.removeEventListener('pointermove',hover);document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',key);window.removeEventListener('scroll',refresh,true);window.removeEventListener('resize',refresh);editor.off('transaction',refresh);editor.view.dom.removeEventListener('mws-block-drag-start',close)}
 },[editor])
 if(!editor.isEditable||!target||!editor.view.dom.contains(target))return null
 const pos=position(target),node=pos===null?null:editor.state.doc.nodeAt(pos);if(!node||node.type.name!=='callout')return null
 const rect=target.getBoundingClientRect(),pane=editor.view.dom.closest('.document-scroll')!.getBoundingClientRect();if(rect.top<pane.top||rect.top+26>pane.bottom)return null
 const left=Math.max(8,Math.min(rect.left+rect.width/2-23,innerWidth-54)),top=Math.max(pane.top+4,rect.top-49),panelLeft=Math.max(8,Math.min(rect.left+rect.width/2-120,innerWidth-248)),panelTop=Math.max(8,Math.min(top+44,innerHeight-290)),computed=getComputedStyle(target)
 const change=(attrs:Record<string,string|null>)=>{
  if(!editor.isEditable||pos===null)return;
  const current=editor.state.doc.nodeAt(pos);
  if(current?.type.name!=='callout')return;
  const next={...current.attrs,...attrs}
  saveCalloutSetting(next.calloutBg,next.calloutBorder)
  editor.view.dispatch(closeHistory(editor.state.tr).setNodeMarkup(pos,undefined,next));
  editor.commands.focus();
 }
 const sections=[['字体颜色','calloutColor',[null,...calloutHues],'color'],['填充颜色','calloutBg',calloutFills,'callout']] as const
 return createPortal(<div ref={portal} className="callout-controls" onMouseDown={e=>e.preventDefault()}>
  <div className="callout-hover-bar" style={{left,top}}><button aria-label="高亮块配色" aria-haspopup="dialog" aria-expanded={open} onMouseEnter={()=>{if(!open){pinned.current=true;setOpen(true)}}} onClick={()=>{const next=!open;pinned.current=next;setOpen(next)}}><Palette size={18}/></button></div>
  {open&&<div className="callout-color-panel" role="dialog" aria-label="高亮块配色" style={{left:panelLeft,top:panelTop}}>
   {sections.map(([label,key,colors,prefix])=><div key={key}><div className="callout-color-title">{label}</div><div className="callout-color-grid">{colors.map(value=><button key={value||'none'} className={'callout-swatch '+(!value?'none':'')} aria-label={label+' '+(value?colorLabel(value):'默认')} aria-pressed={(node.attrs[key]??null)===value} title={value?colorLabel(value):'默认'} onClick={()=>change({[key]:node.attrs[key]===value?null:value})}><span style={value?prefix==='color'?{color:computed.getPropertyValue('--color-'+value)}:{background:computed.getPropertyValue(calloutFillToken(value))}:undefined}>{prefix==='color'?'A':null}</span></button>)}</div></div>)}
   <div className="callout-color-actions"><button onClick={()=>{const hue=calloutHues[Math.floor(Math.random()*calloutHues.length)];change({calloutBg:'light-'+hue,calloutBorder:hue})}}>随机</button><button onClick={()=>change({calloutBg:'light-orange',calloutBorder:'orange',calloutColor:null})}>恢复默认</button></div>
  </div>}
 </div>,document.body)
}
