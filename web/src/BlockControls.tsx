import {useEffect,useRef,useState,type ComponentType} from 'react'
import {createPortal} from 'react-dom'
import {DOMSerializer,type Node as PMNode} from '@tiptap/pm/model'
import {closeHistory} from '@tiptap/pm/history'
import type {Editor} from '@tiptap/core'
import {Type,Heading1,Heading2,Heading3,Heading4,Heading5,List,ListOrdered,SquareCheck,Braces,Quote,PanelTop,GripVertical,Plus,ChevronRight,IndentIncrease,IndentDecrease,AlignLeft,AlignCenter,AlignRight,Palette,Copy,Scissors,Trash2,SquarePlus,Image,Paperclip,SeparatorHorizontal,Table} from 'lucide-react'
import {canChangeBlockNesting,changeBlockNesting,logicalBlockPosition,selectBlockTransaction} from './SourceNesting'
import {requestAddBelow,dismissInsertPanel,requestEmptyInsert} from './SlashMenu'
import {markdownFromHTML} from './formats'
import './blockControls.css'
import {cellColors,colorLabel} from './SourceTable'
import {requestBlockPress} from './BlockDrag'
import {BlockSelection} from './BlockSelection'
import {sourceCanFold,foldMutation} from './SourceFolding'
import {turnSourceBlocks,unwrapSourceBlocks,conversionActive} from './blockConversion'
import {lastCodeLanguage} from './codePreferences'
import {readSourceBlocks,sourceBlockIndex,sourceSelectionIds,selectedBlockFragment,sourceFoldEnd} from './blockMovement'
import {blockGutterLeft,blockFoldSlot} from './blockGutter'
type Target={pos:number;node:PMNode;rect:DOMRect;line:number;gutter:number}
export function hitBlockAtPoint(editor:Editor,x:number,y:number):number|null{
 const pane=editor.view.dom.closest('.document-scroll')?.getBoundingClientRect()
 if(!pane||x<pane.left||x>pane.right||y<pane.top||y>pane.bottom)return null
 let best:number|null=null,bestArea=Infinity
 for(const {block,chain} of sourceBlockIndex(readSourceBlocks(editor.state.doc),true)){
  if(block.kind==='column'||chain.some(c=>c.kind==='callout'||c.kind==='table'))continue
  const dom=editor.view.nodeDOM(block.id)
  if(!(dom instanceof HTMLElement))continue
  const r=dom.getBoundingClientRect()
  if(r.width<=0&&r.height<=0)continue
  if(x<=r.right&&y>=r.top&&y<=r.bottom&&x>=blockGutterLeft(dom,editor.view.dom)-66){
   const area=r.width*r.height
   if(area<bestArea){bestArea=area;best=block.id}
  }
 }
 return best
}
const kinds:[string,string,ComponentType<{size?:number}>][]=[['paragraph','正文',Type],...[Heading1,Heading2,Heading3,Heading4,Heading5].map((Icon,i)=>['h'+(i+1),['一级标题','二级标题','三级标题','四级标题','五级标题'][i],Icon] as [string,string,ComponentType<{size?:number}>]),['orderedList','有序列表',ListOrdered],['bulletList','无序列表',List],['taskList','任务',SquareCheck],['codeBlock','代码块',Braces],['blockquote','引用',Quote],['callout','高亮块',PanelTop]]
function iconFor(node:PMNode):ComponentType<{size?:number}>{const head=node.type.name==='sourceNest'?node.firstChild!:node;if(head.type.name==='heading')return [Heading1,Heading2,Heading3,Heading4,Heading5][Math.min(4,head.attrs.level-1)];return kinds.find(k=>k[0]===head.type.name)?.[2]||({listItem:List,taskItem:SquareCheck,image:Image,attachment:Paperclip,horizontalRule:SeparatorHorizontal,table:Table} as Record<string,ComponentType<{size?:number}>>)[head.type.name]||Type}
function turn(editor:Editor,target:Target,kind:string){const blocks=readSourceBlocks(editor.state.doc),entry=sourceBlockIndex(blocks).find(x=>x.block.id===target.pos);if(!entry)return;const callout=entry.block.kind==='callout',ids=callout?entry.block.children.map(b=>b.id):[target.pos],result=callout&&kind==='callout'?unwrapSourceBlocks(editor.state.doc,ids):turnSourceBlocks(editor.state.doc,ids,kind,lastCodeLanguage(editor));if(!result)return;const tr=closeHistory(editor.state.tr).replaceWith(0,editor.state.doc.content.size,result.doc.content),point=result.changed[0]??result.positions.get(target.pos)??target.pos;selectBlockTransaction(tr,Math.min(point,tr.doc.content.size-1));const updates:Record<string,boolean>={...result.foldUpdates};tr.doc.descendants(node=>{if(node.attrs.blockUid)updates[node.attrs.blockUid]=!!node.attrs.folded});editor.view.dispatch(tr.setMeta(foldMutation,{updates,explicit:true}).scrollIntoView());editor.view.focus()
}
export function BlockControls({editor}:{editor:Editor}){
 const [target,setTarget]=useState<Target|null>(null),[menu,setMenu]=useState(false),[sub,setSub]=useState<'indent'|'color'|null>(null),[error,setError]=useState(''),portal=useRef<HTMLDivElement>(null),current=useRef<Target|null>(null),open=useRef(false)
 const read=(pos:number):Target|null=>{
  const {view,state}=editor
  if(pos>=state.doc.content.size)return null
  const node=state.doc.nodeAt(pos),element=view.nodeDOM(pos)
  if(!node||!(element instanceof HTMLElement))return null
  const child=['sourceNest','listItem','taskItem'].includes(node.type.name)?view.nodeDOM(pos+1):null
  const label=child instanceof HTMLElement?child:element
  const style=getComputedStyle(label),line=parseFloat(style.lineHeight)||parseFloat(style.fontSize)*1.5
  return {pos,node,rect:label.getBoundingClientRect(),line,gutter:blockGutterLeft(label,view.dom)}
 }
 const close=()=>{open.current=false;setMenu(false);setSub(null);setError('')}
 useEffect(()=>{
  const hover=(event:PointerEvent)=>{
   const {view,state}=editor,el=event.target
   if(!(el instanceof Element)||!editor.isEditable||view.dom.dataset.blockDragging==='true'||event.buttons!==0)return
   if(open.current||portal.current?.contains(el)||el.closest('.callout-controls,.source-insert-menu,.insert-size-picker'))return
   const inEditor=view.dom.contains(el)
   if(inEditor&&el.closest('table,.columns-controls')){current.current=null;setTarget(null);return}
   const block=inEditor?(el.closest('aside[data-type=callout]')||el.closest('p,h1,h2,h3,h4,h5,[data-code-node],blockquote,aside,hr,img,[data-type=attachment],[data-type=video]')):null
   const active=current.current
   // Preserve the row while crossing the quote padding or blank space to its handle.
   if(active&&event.clientX>=active.gutter-66&&event.clientX<active.rect.left&&event.clientY>=active.rect.top&&event.clientY<=active.rect.bottom&&
      (!block||block.matches('blockquote')&&block.contains(view.nodeDOM(active.pos))))return
   let pos:number|null=null
   if(block){
    try{
     const raw=view.posAtDOM(block,0),$raw=state.doc.resolve(raw),atom=state.doc.nodeAt(raw)
     const start=atom?.isBlock&&atom.isAtom?raw:$raw.depth?$raw.before($raw.depth):raw
     pos=logicalBlockPosition(state.doc,start)
    }catch{}
   }
   pos??=hitBlockAtPoint(editor,event.clientX,event.clientY)
   const found=pos===null?null:read(pos)
   if(found){current.current=found;setTarget(found)}
  }
  const refresh=()=>{if(!editor.isEditable){close();setTarget(null);return}if(current.current){const found=read(current.current.pos);if(found&&found.node.type.name===current.current.node.type.name){current.current=found;setTarget(found)}else{close();current.current=null;setTarget(null)}}}
  const outside=(event:PointerEvent)=>{const el=event.target as Element;if(!portal.current?.contains(el)&&!el.closest('.source-insert-menu,.insert-size-picker'))close()}
  const key=(event:KeyboardEvent)=>{if(event.key==='Escape'){close();dismissInsertPanel(editor)}else if(event.key.length===1&&!event.metaKey&&!event.ctrlKey){if(!open.current)setTarget(null)}}
  const started=()=>{close();setTarget(null);current.current=null};editor.view.dom.addEventListener('mws-block-drag-start',started);
  editor.on('transaction',refresh);document.addEventListener('pointerover',hover);document.addEventListener('pointermove',hover);document.addEventListener('pointerdown',outside);document.addEventListener('keydown',key);window.addEventListener('scroll',refresh,true);window.addEventListener('resize',refresh);const observer=new ResizeObserver(refresh);observer.observe(editor.view.dom);return()=>{editor.view.dom.removeEventListener('mws-block-drag-start',started);editor.off('transaction',refresh);document.removeEventListener('pointerover',hover);document.removeEventListener('pointermove',hover);document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',key);window.removeEventListener('scroll',refresh,true);window.removeEventListener('resize',refresh);observer.disconnect()}
 },[editor])
 if(!target||!editor.isEditable)return null
 const pane=editor.view.dom.closest('.document-scroll')!.getBoundingClientRect(),node=target.node
 const head=node.type.name==='sourceNest'?node.firstChild!:node
 const empty=head.type.name==='paragraph'&&head.content.size===0&&node.type.name!=='sourceNest'
 const entry=sourceBlockIndex(readSourceBlocks(editor.state.doc)).find(x=>x.block.id===target.pos)
 const Icon=entry?.block.kind==='orderedList'?ListOrdered:iconFor(node)
 const fold=entry&&sourceCanFold(entry.block,entry.chain)?blockFoldSlot(target.gutter,entry.parent?.kind):null
 const right=fold?fold.left-4:target.gutter-6
 const width=Math.min(empty?28:42,right-pane.left-3)
 const left=right-width,top=target.rect.top+(target.line-26)/2
 if(width<16||top+26<pane.top||top>pane.bottom)return null
 const text=['paragraph','heading','listItem','taskItem','blockquote'].includes(head.type.name),showTurn=text||['codeBlock','callout'].includes(head.type.name),menuX=Math.max(pane.left+4,Math.min(left,innerWidth-255)),menuY=Math.max(pane.top+4,Math.min(top+30,innerHeight-(showTurn?320:220))),appearanceNode=['sourceNest','listItem','taskItem'].includes(node.type.name)?node.firstChild!:node,headPos=['sourceNest','listItem','taskItem'].includes(node.type.name)?target.pos+1:target.pos
 const act=(fn:()=>unknown)=>{if(!editor.isEditable||editor.state.doc.nodeAt(target.pos)!==node)return;fn();close();dismissInsertPanel(editor)}
 const appearance=(key:string,value:string|null)=>act(()=>{const tr=closeHistory(editor.state.tr).setNodeMarkup(headPos,undefined,{...appearanceNode.attrs,[key]:value});editor.view.dispatch(tr);editor.view.focus()})
 const copy=async(cut=false)=>{try{const holder=document.createElement('div');holder.append(DOMSerializer.fromSchema(editor.schema).serializeFragment(selectedBlockFragment(editor.state.doc,sourceSelectionIds(readSourceBlocks(editor.state.doc),target.pos,target.pos))));const computed=getComputedStyle(editor.view.dom);for(const el of holder.querySelectorAll('[style]'))el.setAttribute('style',el.getAttribute('style')!.replace(/var\((--[\w-]+)\)/g,(_,key:string)=>computed.getPropertyValue(key).trim()||'initial'));const html=holder.innerHTML,plain=await markdownFromHTML(html);await navigator.clipboard.write([new ClipboardItem({'text/plain':new Blob([plain],{type:'text/plain'}),'text/html':new Blob([html],{type:'text/html'})})]);if(cut)act(()=>{const tr=closeHistory(editor.state.tr);new BlockSelection(editor.state.doc,target.pos,target.pos).replace(tr);editor.view.dispatch(tr);editor.view.focus()});else close()}catch{setError('复制失败，请重试')}}
 return createPortal(<div ref={portal} className="source-block-controls" onMouseDown={e=>e.preventDefault()}>
 <button type="button" className={'source-block-handle '+(empty?'empty':width<38?'compact':'')} aria-label={empty?'插入块':'块更多操作'} title={empty?'插入块':'拖动或点击打开菜单'} style={{left,top,width}} onPointerDown={e=>{if(!empty)requestBlockPress(editor,target.pos,e)}} onMouseDown={e=>e.preventDefault()} onClick={e=>{if(e.shiftKey||!editor.isEditable||editor.state.doc.nodeAt(target.pos)!==node)return;if(empty){requestEmptyInsert(editor,target.pos,e.currentTarget.getBoundingClientRect());return}if(open.current){close();return}open.current=true;setMenu(true);setSub(null);editor.view.focus();editor.view.dispatch(editor.state.tr.setSelection(new BlockSelection(editor.state.doc,target.pos,target.pos)))}}>{empty?<Plus size={14}/>:<><span><Icon size={14}/></span><GripVertical size={14}/></>}</button>
 {menu&&<div className="source-block-menu" role="menu" aria-label="块更多操作" style={{left:menuX,top:menuY}}>
 {showTurn&&<><div className="block-turn-grid">{kinds.filter(([kind])=>head.type.name==='codeBlock'?kind!=='callout':head.type.name==='callout'?!['codeBlock','blockquote'].includes(kind):true).map(([kind,label,Glyph])=><button key={kind} role="menuitem" aria-label={'转换为'+label} title={label} aria-pressed={conversionActive(editor.state.doc,target.pos,kind)} className={conversionActive(editor.state.doc,target.pos,kind)?'active':''} onMouseEnter={()=>{setSub(null);dismissInsertPanel(editor)}} onMouseDown={()=>act(()=>turn(editor,target,kind))}><Glyph size={18}/></button>)}</div><hr/></>}
 <button role="menuitem" aria-haspopup="menu" onMouseEnter={()=>{setSub('indent');dismissInsertPanel(editor)}}><IndentIncrease size={16}/>{text?'缩进和对齐':'缩进'}<ChevronRight size={14}/></button>
 {text&&<button role="menuitem" aria-haspopup="menu" onMouseEnter={()=>{setSub('color');dismissInsertPanel(editor)}}><Palette size={16}/>颜色<ChevronRight size={14}/></button>}<hr/>
 <button role="menuitem" onMouseEnter={()=>{setSub(null);dismissInsertPanel(editor)}} onMouseDown={()=>void copy(true)}><Scissors size={16}/>剪切</button><button role="menuitem" onMouseEnter={()=>{setSub(null);dismissInsertPanel(editor)}} onMouseDown={()=>void copy()}><Copy size={16}/>复制</button><button role="menuitem" onMouseEnter={()=>{setSub(null);dismissInsertPanel(editor)}} onMouseDown={()=>act(()=>{const tr=closeHistory(editor.state.tr);new BlockSelection(editor.state.doc,target.pos,target.pos).replace(tr);editor.view.dispatch(tr);editor.view.focus()})}><Trash2 size={16}/>删除</button><hr/>
 <button role="menuitem" aria-haspopup="listbox" onMouseEnter={e=>{setSub(null);requestAddBelow(editor,sourceFoldEnd(readSourceBlocks(editor.state.doc),target.pos),e.currentTarget.getBoundingClientRect())}}><SquarePlus size={16}/>在下方添加<ChevronRight size={14}/></button>
 {sub==='indent'&&<div className="block-submenu" role="menu" aria-label="块缩进和对齐" style={{top:showTurn?83:0,left:menuX+498>innerWidth?-251:251}}>{text&&<>{([['左对齐','left',AlignLeft],['居中对齐','center',AlignCenter],['右对齐','right',AlignRight]] as const).map(([label,value,Glyph])=><button key={value} role="menuitemradio" aria-checked={(appearanceNode.attrs.blockAlign||'left')===value} onMouseDown={()=>appearance('blockAlign',value)}><Glyph size={16}/>{label}</button>)}<hr/></>}
 <button role="menuitem" disabled={!canChangeBlockNesting(editor,target.pos)} onMouseDown={()=>act(()=>changeBlockNesting(editor,target.pos))}><IndentIncrease size={16}/>增加缩进</button><button role="menuitem" disabled={!canChangeBlockNesting(editor,target.pos,true)} onMouseDown={()=>act(()=>changeBlockNesting(editor,target.pos,true))}><IndentDecrease size={16}/>减少缩进</button></div>}
 {sub==='color'&&<div className="block-submenu block-color-menu" role="dialog" aria-label="块颜色" style={{top:115,left:menuX+498>innerWidth?-251:251}}>{(['blockColor','blockBg'] as const).map(key=><div key={key}><div className="block-color-title">{key==='blockColor'?'文字颜色':'背景颜色'}</div><div className="block-color-grid">{(key==='blockColor'?[null,'gray','red','orange','yellow','green','blue','purple']:cellColors).map(value=><button key={value||'none'} aria-label={(key==='blockColor'?'文字颜色 ':'背景颜色 ')+(value?colorLabel(value):'默认')} style={{background:value?getComputedStyle(editor.view.dom).getPropertyValue(key==='blockColor'?`--color-${value}`:'--table-swatch-'+value):undefined}} className={value?'':'none'} onMouseDown={()=>appearance(key,value)}/>)}</div></div>)}</div>}{error&&<div role="alert">{error}</div>}
 </div>}
 </div>,document.body)
}
