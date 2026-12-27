import {useLayoutEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {AlignCenter,AlignLeft,AlignRight,Check,ChevronDown,Code,Heading1,Heading2,ImagePlus,List,ListOrdered,ListTodo,Pilcrow,Redo2,RemoveFormatting,Slash,Table2,Undo2,type LucideIcon} from 'lucide-react'
import type {Editor} from '@tiptap/core'
import {useEditorState} from '@tiptap/react'
import {TextSelection,type Transaction} from '@tiptap/pm/state'
import {closeHistory,undoDepth,redoDepth} from '@tiptap/pm/history'
import {cellColors,colorLabel,colorSelectedText} from './SourceTable'
import {SelectionGlyph,type SelectionGlyphName} from './SelectionGlyph'
import {syncSourceNativeSelection} from './SourceFocus'

type Point={left:number;top:number}
type Props={
 editor:Editor
 reading:boolean
 convert:(type:string,fallback:()=>unknown)=>void
 onLink:()=>void
 onImage:()=>void
 onComment:()=>void
 onFeedback:(message:string)=>void
}
type Menu='color'|'align'|'list'|'blocks'
type Action={label:string;icon:LucideIcon;run:()=>void;pressed?:boolean;disabled?:boolean}
const menuLabels={color:'文字颜色和背景',align:'段落对齐方式',list:'列表样式',blocks:'更多格式'}
const divider=<span className="selection-divider" aria-hidden="true"/>
const aligns=[['left','左对齐',AlignLeft],['center','居中对齐',AlignCenter],['right','右对齐',AlignRight]] as const
const clamp=(n:number,low:number,high:number)=>Math.max(low,Math.min(n,high))

function alignText(editor:Editor,alignment:string){
 const {doc,selection}=editor.state
 const tr=closeHistory(editor.state.tr)
 doc.nodesBetween(selection.from,selection.to,(node,pos)=>{
  if(!['paragraph','heading'].includes(node.type.name))return
  const blockAlign=alignment==='left'?null:alignment
  if(node.attrs.blockAlign!==blockAlign)tr.setNodeMarkup(pos,undefined,{...node.attrs,blockAlign})
 })
 if(tr.docChanged)editor.view.dispatch(tr)
 editor.view.focus()
}

async function copySelection(editor:Editor,onFeedback:Props['onFeedback']){
 const {view}=editor
 const {selection}=view.state
 if(selection.empty||!(selection instanceof TextSelection))return
 // Use the editor's regular copy handler, including its equation/HTML serializers.
 view.focus()
 if(document.execCommand('copy'))return
 try{
  const {dom,text}=view.serializeForClipboard(selection.content())
  await navigator.clipboard.write([new ClipboardItem({
   'text/html':new Blob([dom.innerHTML],{type:'text/html'}),
   'text/plain':new Blob([text],{type:'text/plain'}),
  })])
 }catch{onFeedback('复制失败，请使用系统复制快捷键')}
}

export function SelectionToolbar({editor,reading,convert,onLink,onImage,onComment,onFeedback}:Props){
 const manual=useRef(false),dismissed=useRef(false)
 const ref=useRef<HTMLDivElement>(null),panel=useRef<HTMLDivElement>(null)
 const [at,setAt]=useState<{x:number;top:number;bottom:number;minY:number;maxY:number;manual:boolean}|null>(null)
 const [menu,setMenu]=useState<Menu|null>(null)
 const [popup,setPopup]=useState<Point>({left:0,top:0})
 // Accessing editor.can().undo() simulates an undo transaction. Depth is constant-time
 // and subscribing here keeps selection changes out of the whole workspace render.
 const history=useEditorState({editor,selector:({editor})=>({undo:undoDepth(editor.state)>0,redo:redoDepth(editor.state)>0})})
 const hide=()=>{setAt(null);setMenu(null);manual.current=false}
 useLayoutEffect(()=>{
  const bar=ref.current!
  let raf=0
  const update=()=>{
   if(editor.isDestroyed)return
   const {selection}=editor.state
   if(editor.view.dom.dataset.sourceSelection==='blocks'&&!manual.current||dismissed.current||
    (!manual.current&&(!(selection instanceof TextSelection)||selection.empty||!editor.state.doc.textBetween(selection.from,selection.to).trim()||
     (!editor.view.hasFocus()&&!bar.contains(document.activeElement))))){hide();return}
   const start=editor.view.coordsAtPos(selection.from,1),end=editor.view.coordsAtPos(selection.to,-1)
   const bounds=editor.view.dom.closest('.document-scroll')?.getBoundingClientRect()
   const minY=Math.max(0,bounds?.top??0),maxY=Math.min(innerHeight,bounds?.bottom??innerHeight)
   if(end.bottom<minY||start.top>maxY){
    // A gap cursor next to an image has no DOM rectangle when focus moves
    // into the toolbar. Keep the menu at its last position while using it.
    if(manual.current&&bar.contains(document.activeElement))return
    setAt(null);setMenu(null);return
   }
   const x=selection.head===selection.from?start.left:end.right
   setAt({x,top:start.top,bottom:end.bottom,minY,maxY,manual:manual.current})
  }
  const blur=()=>{cancelAnimationFrame(raf);raf=requestAnimationFrame(()=>{
   if(!editor.isDestroyed&&!editor.view.hasFocus()&&!bar.contains(document.activeElement))hide()
  })}
  const select=()=>{dismissed.current=false;setMenu(null);update()}
  const nativeSelection=()=>{
   if(editor.isDestroyed||manual.current||editor.view.composing||editor.view.dom.dataset.sourceSelection==='blocks')return
   const selection=document.getSelection()
   if(selection&&!selection.isCollapsed&&editor.view.dom.contains(selection.focusNode))syncSourceNativeSelection(editor.view)
  }
  const transaction=({transaction:tr}:{transaction:Transaction})=>{
   if(tr.selectionSet&&!tr.docChanged)return // selectionUpdate follows synchronously
   if(tr.docChanged||editor.view.dom.dataset.sourceSelection==='blocks')update()
  }
  const keyboard=(event:KeyboardEvent)=>{
   if(event.altKey&&event.key==='F10'&&editor.isEditable&&(editor.view.dom.contains(event.target as Node)||bar.contains(event.target as Node))){
    event.preventDefault();event.stopPropagation();manual.current=true;dismissed.current=false;update()
    requestAnimationFrame(()=>ref.current?.querySelector<HTMLButtonElement>('button')?.focus())
   }else if(event.key==='Escape'&&!bar.hidden){
    if(panel.current){event.preventDefault();event.stopPropagation();setMenu(null);bar.querySelector<HTMLButtonElement>('[aria-expanded=true]')?.focus();return}
    dismissed.current=true;hide();if(bar.contains(document.activeElement))editor.view.focus()
   }
  }
  const outside=(event:PointerEvent)=>{
   if(bar.contains(event.target as Node))return
   hide()
   if(editor.view.dom.contains(event.target as Node))bar.dataset.dragging='true'
  }
  const released=()=>{delete bar.dataset.dragging;nativeSelection()}
  const cancel=()=>{delete bar.dataset.dragging;hide()}
  const observer=new ResizeObserver(()=>{if(!bar.hidden)update()})
  observer.observe(bar)
  window.addEventListener('pointerdown',outside,true)
  window.addEventListener('pointerup',released,true)
  window.addEventListener('pointercancel',cancel,true)
  window.addEventListener('blur',cancel)
  document.addEventListener('selectionchange',nativeSelection)
  document.addEventListener('keydown',keyboard,true)
  editor.on('selectionUpdate',select);editor.on('transaction',transaction);editor.on('focus',update);editor.on('blur',blur)
  window.addEventListener('resize',update);document.addEventListener('scroll',update,true)
  update()
  return()=>{
   observer.disconnect();cancelAnimationFrame(raf)
   window.removeEventListener('pointerdown',outside,true)
   window.removeEventListener('pointerup',released,true)
   window.removeEventListener('pointercancel',cancel,true)
   window.removeEventListener('blur',cancel)
   document.removeEventListener('selectionchange',nativeSelection);document.removeEventListener('keydown',keyboard,true)
   editor.off('selectionUpdate',select);editor.off('transaction',transaction);editor.off('focus',update);editor.off('blur',blur)
   window.removeEventListener('resize',update);document.removeEventListener('scroll',update,true)
  }
 },[editor,reading])
 // Measure the actual controls (including wrapped rows) in the same paint as selection.
 useLayoutEffect(()=>{
  if(!at)return
  const bar=ref.current!,width=bar.offsetWidth,height=bar.offsetHeight
  bar.style.left=clamp(Math.round(at.x-width/2),8,innerWidth-width-8)+'px'
  bar.style.top=clamp(Math.round(at.top>=at.minY+height+8?at.top-height-8:at.bottom+8),at.minY+4,at.maxY-height-6)+'px'
 },[at])
 useLayoutEffect(()=>{
  if(!menu||!at||!panel.current)return
  const trigger=ref.current!.querySelector('[aria-expanded=true]')
  if(!trigger){setMenu(null);return}
  const rect=trigger.getBoundingClientRect()
  const {offsetWidth:w,offsetHeight:h}=panel.current
  setPopup({left:clamp(rect.left+rect.width/2-w/2,8,innerWidth-w-8),top:clamp(rect.bottom+8+h<=innerHeight-8?rect.bottom+8:rect.top-h-8,8,innerHeight-h-8)})
 },[menu,at])
 const toggle=(kind:typeof menu,keyboard:boolean)=>{
  setMenu(menu===kind?null:kind)
  if(keyboard)requestAnimationFrame(()=>panel.current?.querySelector<HTMLButtonElement>('button')?.focus())
 }
 const attrs=at?editor.getAttributes('sourceTextColor'):{}
 const style=at&&!editor.isDestroyed?getComputedStyle(editor.view.dom):null
 const swatch=(key:'color'|'highlight',name:string|null)=>name?style?.getPropertyValue('--'+key+'-'+name).trim():undefined
 const align=editor.state.selection.$from.parent.attrs.blockAlign||'left'
 const lists:Action[]=[
  {label:'无序列表',icon:List,run:()=>convert('bulletList',()=>editor.chain().focus().toggleBulletList().run()),pressed:editor.isActive('bulletList')},
  {label:'有序列表',icon:ListOrdered,run:()=>convert('orderedList',()=>editor.chain().focus().toggleOrderedList().run()),pressed:editor.isActive('orderedList')},
  {label:'任务列表',icon:ListTodo,run:()=>convert('taskList',()=>editor.chain().focus().toggleTaskList().run()),pressed:editor.isActive('taskList')},
 ]
 const blocks:Action[]=[
  {label:'一级标题',icon:Heading1,run:()=>convert('h1',()=>editor.chain().focus().toggleHeading({level:1}).run()),pressed:editor.isActive('heading',{level:1})},
  {label:'二级标题',icon:Heading2,run:()=>convert('h2',()=>editor.chain().focus().toggleHeading({level:2}).run()),pressed:editor.isActive('heading',{level:2})},
  {label:'正文',icon:Pilcrow,run:()=>convert('paragraph',()=>editor.chain().focus().setParagraph().run()),pressed:editor.isActive('paragraph')},
  {label:'代码块',icon:Code,run:()=>convert('codeBlock',()=>editor.chain().focus().toggleCodeBlock().run()),pressed:editor.isActive('codeBlock')},
  {label:'插入图片',icon:ImagePlus,run:onImage},
  {label:'插入表格',icon:Table2,run:()=>editor.chain().focus().createParagraphNear().insertTable({rows:3,cols:3}).run()},
  {label:'撤销',icon:Undo2,run:()=>editor.chain().focus().undo().run(),disabled:!history.undo},
  {label:'重做',icon:Redo2,run:()=>editor.chain().focus().redo().run(),disabled:!history.redo},
 ]
 const action=({label,icon:Icon,run,pressed,disabled}:Action,showLabel=false)=>
  <button key={label} type="button" title={label} aria-label={label} aria-pressed={pressed} disabled={disabled} onClick={run}><Icon size={17}/>{showLabel&&label}</button>
 const tool=(name:SelectionGlyphName,label:string,run:()=>void,mark?:string)=>
  <button type="button" className={'selection-'+name} title={label} aria-label={label} aria-pressed={mark?editor.isActive(mark):undefined} onClick={run}><SelectionGlyph name={name}/>{name==='copy'&&label}</button>
 const trigger=(kind:Menu,name:SelectionGlyphName,label:string,disabled=false)=>
  <button type="button" className={'writing-style-trigger '+kind} title={label} aria-label={label} aria-haspopup="dialog" aria-expanded={menu===kind} disabled={disabled} onClick={e=>toggle(kind,!e.detail)}>
   {kind==='color'?<span className="selection-color" style={{color:swatch('color',attrs.color),backgroundColor:swatch('highlight',attrs.highlight)}}><SelectionGlyph name="color"/></span>:
    kind==='list'&&lists[1].pressed?<ListOrdered size={18}/>:kind==='list'&&lists[2].pressed?<ListTodo size={18}/>:<SelectionGlyph name={name}/>}
   {kind!=='blocks'&&<ChevronDown size={16} strokeWidth={2.6}/>}
  </button>
 const expanded=!at||at.manual
 return createPortal(<div ref={ref} className="toolbar writing-selection-toolbar" role="toolbar" aria-label={reading?'阅读工具栏':'格式工具栏'} hidden={!at} data-expanded={expanded}
  onClick={e=>{
   const button=(e.target as Element).closest('button')
   if(!button||button.hasAttribute('aria-haspopup'))return
   setMenu(null)
   if(manual.current){dismissed.current=true;hide();editor.view.focus()}
  }}
  onKeyDown={e=>{
   const inPanel=panel.current?.contains(e.target as Node)
   const buttons=Array.from(inPanel?panel.current!.querySelectorAll<HTMLButtonElement>('button'):ref.current!.querySelectorAll<HTMLButtonElement>(':scope > button:not(:disabled)'))
   const index=buttons.indexOf(document.activeElement as HTMLButtonElement)
   const step=menu==='color'&&inPanel?8:1
   if(e.key==='ArrowDown'&&buttons[index]?.hasAttribute('aria-haspopup')){e.preventDefault();buttons[index].click();return}
   if(['ArrowRight','ArrowLeft','Home','End','ArrowUp','ArrowDown'].includes(e.key)&&index>=0){
    e.preventDefault()
    const delta=e.key==='ArrowDown'?step:e.key==='ArrowUp'?-step:e.key==='ArrowLeft'?-1:1
    buttons[e.key==='Home'?0:e.key==='End'?buttons.length-1:(index+delta+buttons.length)%buttons.length]?.focus()
   }
  }}
  onMouseDown={e=>{if((e.target as Element).closest('button'))e.preventDefault()}}>
  {!reading&&<>
   {expanded?<>{blocks.map(item=>action(item))}{lists.map(item=>action(item))}</>:trigger('list','list','列表样式')}
   {divider}
   {trigger('align',align,'段落对齐',editor.isActive('codeBlock'))}
   {divider}
   {tool('bold','加粗',()=>editor.chain().focus().toggleBold().run(),'bold')}
   {tool('strike','删除线',()=>editor.chain().focus().toggleStrike().run(),'strike')}
   {tool('italic','斜体',()=>editor.chain().focus().toggleItalic().run(),'italic')}
   {tool('underline','下划线',()=>editor.chain().focus().toggleUnderline().run(),'underline')}
   {tool('link','链接',onLink,'link')}
   {tool('code','行内代码',()=>editor.chain().focus().toggleCode().run(),'code')}
   {trigger('color','color','文字颜色和背景',editor.isActive('codeBlock')||editor.isActive('code'))}
   {divider}
   {!expanded&&trigger('blocks','blocks','更多格式')}
   {tool('quote','引用',()=>convert('blockquote',()=>editor.chain().focus().toggleBlockquote().run()),'blockquote')}
   {divider}
  </>}
  {tool('copy','复制',()=>void copySelection(editor,onFeedback))}
  {divider}
  {tool('comment','评论',onComment)}
  {menu&&<div ref={panel} className={'writing-style-panel '+menu} role="dialog" aria-label={menuLabels[menu]} style={popup}>
   {menu==='blocks'||menu==='list'?(menu==='list'?lists:blocks).map(item=>action(item,true)):
    menu==='align'?aligns.map(([value,label,Glyph])=><button key={value} aria-pressed={align===value} onClick={()=>alignText(editor,value)}><Glyph size={16}/>{label}{align===value&&<Check size={15}/>}</button>):<>
    {(['color','highlight'] as const).map(key=>{
     const title=key==='color'?'文字颜色':'背景颜色'
     return <div key={key}><div className="writing-style-label">{title}</div><div className="writing-style-swatches">
      {(key==='color'?[null,...cellColors.slice(9)]:cellColors).map(name=><button key={name||'reset'} type="button" title={colorLabel(name)} aria-label={title+' '+colorLabel(name)} aria-pressed={(attrs[key]||null)===name} onClick={()=>colorSelectedText(editor,key,name)}>
       {name?<span style={key==='color'?{color:swatch(key,name)}:{backgroundColor:swatch(key,name)}}>{key==='color'?'A':''}</span>:<Slash size={15}/>}
      </button>)}
     </div></div>
    })}
    <button type="button" onClick={()=>colorSelectedText(editor,'both',null)}><RemoveFormatting size={15}/>清除文字颜色和背景</button>
   </>}
  </div>}
 </div>,document.body)
}
