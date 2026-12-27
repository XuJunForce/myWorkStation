import { useEffect, useRef, useState, type ComponentType } from 'react'
import { createPortal } from 'react-dom'
import type { Editor } from '@tiptap/react'
import { Type, Heading1, Heading2, Heading3, Heading4, Heading5, ListOrdered, List, Braces, Quote, PanelTop, SeparatorHorizontal, Link, SquareCheck, Image, Paperclip, Table2, Columns2, ChevronRight, Sigma, Timer, Presentation } from 'lucide-react'
import {closeHistory} from '@tiptap/pm/history'
import {InsertSizePicker} from './InsertSizePicker'
import './insertMenu.css'
import {lastCodeLanguage} from './codePreferences'
import {openEquation} from './Equation'
import {openBoard} from './whiteboard/extension'
import {prepareCountdown} from './CountdownBlock'
import {newCalloutAttrs} from './calloutStyle'

// Menu order, groups and bilingual/pinyin keywords adapted from
// Quiet.md src/editor/menus.rs (MIT, docs/QUIET-MD-LICENSE).
type Command={id:string;label:string;icon:ComponentType<{size?:number}>;group:'基础'|'常用'|'小应用';keywords:string[];color?:string}
const basic:Command[]=[
 {id:'text',label:'文本',icon:Type,group:'基础',keywords:['正文','文字','text','zhengwen','zw','wenben','wb']},
 ...[Heading1,Heading2,Heading3,Heading4,Heading5].map((icon,i)=>({id:'h'+(i+1),label:['一级标题','二级标题','三级标题','四级标题','五级标题'][i],icon,group:'基础' as const,keywords:['heading'+(i+1),'header'+(i+1),'h'+(i+1),['yijibiaoti','erjibiaoti','sanjibiaoti','sijibiaoti','wujibiaoti'][i]]})),
 {id:'ordered',label:'有序列表',icon:ListOrdered,group:'基础',keywords:['youxuliebiao','yxlb','numbered','ordered','list']},
 {id:'bullet',label:'无序列表',icon:List,group:'基础',keywords:['wuxuliebiao','wxlb','bullet','unordered','list']},
 {id:'code',label:'代码块',icon:Braces,group:'基础',keywords:['code','daimakuai','dmk']},
 {id:'quote',label:'引用',icon:Quote,group:'基础',keywords:['quote','yinyong','yy','cite']},
 {id:'callout-basic',label:'高亮块',icon:PanelTop,group:'基础',keywords:['callout','gaoliangkuai','glk','highlight']},
 {id:'divider',label:'分隔线',icon:SeparatorHorizontal,group:'基础',keywords:['分割线','divider','fengexian','fgx','line']},
 {id:'link',label:'链接',icon:Link,group:'基础',keywords:['lianjie','lj','link','url','hyperlink']},
]
const common:Command[]=[
 {id:'task',label:'任务',icon:SquareCheck,group:'常用',keywords:['todo','renwu','rw','task'],color:'#6b6ff5'},
 {id:'image',label:'图片',icon:Image,group:'常用',keywords:['image','tupian','tp'],color:'#e0ad00'},
 {id:'file',label:'视频或文件',icon:Paperclip,group:'常用',keywords:['视频','文件','附件','shipin','wenjian','fujian','file','video','attachment'],color:'#1295ca'},
 {id:'table',label:'表格',icon:Table2,group:'常用',keywords:['table','biaoge','bg'],color:'#20aa99'},
 {id:'columns',label:'分栏',icon:Columns2,group:'常用',keywords:['column','fenlan','fl','grid','buju'],color:'#6966f4'},
 {id:'whiteboard',label:'画板',icon:Presentation,group:'常用',keywords:['huaban','hb','board','whiteboard','白板','流程图','思维导图','画布'],color:'#3370ff'},
 {id:'callout',label:'高亮块',icon:PanelTop,group:'常用',keywords:['callout','gaoliangkuai','glk','highlight'],color:'#ef8c25'},
 {id:'formula',label:'公式',icon:Sigma,group:'常用',keywords:['gongshi','gs','latex','formula','equation','math']},
]
const miniApps:Command[]=[{id:'countdown',label:'倒计时',icon:Timer,group:'小应用',keywords:['djs','timer','daojishi','countdown'],color:'#ff811a'}]
export const slashCommands=[...basic,...common,...miniApps]
function results(query:string){
 const q=query.trim().toLowerCase();if(!q)return slashCommands
 return slashCommands.filter(x=>x.id!=='callout-basic').map((x,index)=>{
  const words=[x.label,...x.keywords],groups=x.group==='基础'?['基础','basic','jichu','jc']:x.group==='常用'?['常用','common','changyong','cy']:['小应用','miniapp','xiaoyingyong','xyy']
  const rank=words.some(w=>w.startsWith(q))?0:groups.some(w=>w.startsWith(q))?1:words.some(w=>w.includes(q))?2:groups.some(w=>w.includes(q))?3:4
  return {x,index,rank}
 }).filter(x=>x.rank<4).sort((a,b)=>a.rank-b.rank||a.index-b.index).map(x=>x.x)
}
type Popup={from:number;to:number;query:string;left:number;top:number;maxHeight:number;after?:boolean;empty?:boolean}
export function dismissInsertPanel(editor:Editor){editor.view.dom.dispatchEvent(new Event('mws-dismiss-insert'))}
export function requestEmptyInsert(editor:Editor,position:number,row:DOMRect){editor.view.dom.dispatchEvent(new CustomEvent('mws-add-below',{detail:{position:position+1,row,empty:true}}))}
export function requestAddBelow(editor:Editor,position:number,row:DOMRect){editor.view.dom.dispatchEvent(new CustomEvent('mws-add-below',{detail:{position,row}}))}
type Props={editor:Editor|null;onImage:()=>void;onFile:()=>void;onLink:()=>void;registerKey:(handler:((event:KeyboardEvent)=>boolean)|null)=>void}
export function SlashMenu({editor,onImage,onFile,onLink,registerKey}:Props){
 const [popup,setPopup]=useState<Popup|null>(null),[selected,setSelected]=useState(0),[size,setSize]=useState<{kind:'table'|'columns';anchor:DOMRect}|null>(null)
 const panel=useRef<HTMLDivElement>(null),dismissed=useRef(''),lastMatch=useRef(''),adding=useRef(false)
 const options=results(popup?.query||'')
 const close=()=>{dismissed.current=lastMatch.current;adding.current=false;setSize(null);setPopup(null)}
 useEffect(()=>{
  if(!editor)return
  const update=()=>{
   if(adding.current)return
   const {selection}=editor.state,{$from}=selection
   if(!editor.isFocused||!selection.empty||!$from.parent.isTextblock||editor.isActive('codeBlock')||editor.isActive('code')||editor.view.composing){setPopup(null);lastMatch.current='';return}
   const before=$from.parent.textBetween(0,$from.parentOffset,'\n','\ufffc'),match=/(?:^|\s)\/([^\s/]{0,40})$/u.exec(before)
   if(!match){setPopup(null);lastMatch.current='';dismissed.current='';return}
   const query=match[1],from=$from.pos-query.length-1,to=$from.pos,key=`${from}:${query}`
   if(key===dismissed.current){setPopup(null);return}
   const point=editor.view.coordsAtPos(from),width=Math.min(247,window.innerWidth-20)
   const below=window.innerHeight-point.bottom-12,above=point.top-12,placeBelow=below>=240||below>=above
   const height=Math.min(351,Math.max(100,placeBelow?below:above))
   const top=placeBelow?point.bottom:Math.max(10,point.top-height)
   if(lastMatch.current!==key)setSelected(0)
   lastMatch.current=key;setPopup({from,to,query,left:Math.max(10,Math.min(point.left,window.innerWidth-width-10)),top,maxHeight:height})
  }
  const outside=(event:PointerEvent)=>{if(!panel.current?.contains(event.target as globalThis.Node)&&!(event.target as Element).closest('.insert-size-picker')&&!editor.view.dom.contains(event.target as globalThis.Node)){close()}}
  const add=(event:Event)=>{if(!editor.isEditable)return;const {position,row,empty}=(event as CustomEvent<{position:number;row:DOMRect;empty?:boolean}>).detail;adding.current=true;setSelected(-1);setSize(null);setPopup({from:position,to:position,query:'',left:row.right+247<=innerWidth-8?row.right:Math.max(8,row.left-247),top:Math.max(8,Math.min(row.top-8,innerHeight-359)),maxHeight:351,after:true,empty})}
  const transaction=({transaction}:{transaction:{docChanged:boolean}})=>{if(adding.current&&transaction.docChanged)close();else update()}
  editor.view.dom.addEventListener('mws-dismiss-insert',close);editor.view.dom.addEventListener('mws-add-below',add);editor.on('transaction',transaction);editor.on('focus',update)
  const viewport=()=>{if(adding.current)close();else update()},scroll=(event:Event)=>{if(panel.current?.contains(event.target as Node)){setSize(null);return}viewport()}
  window.addEventListener('resize',viewport);window.addEventListener('scroll',scroll,true);document.addEventListener('pointerdown',outside)
  return()=>{editor.view.dom.removeEventListener('mws-dismiss-insert',close);editor.view.dom.removeEventListener('mws-add-below',add);editor.off('transaction',transaction);editor.off('focus',update);window.removeEventListener('resize',viewport);window.removeEventListener('scroll',scroll,true);document.removeEventListener('pointerdown',outside)}
 },[editor])
 const run=(command:Command,dimensions?:[number,number])=>{
  if(!editor||!popup)return
  if(!editor.isEditable)return
  const range={from:popup.from,to:popup.to},after=popup.after;close()
  if(command.id==='whiteboard'&&after){
   // Wait for the first edit before inserting anything below the current block.
   openBoard(editor,{insertAt:range.from})
   return
  }
  if(after)editor.view.dispatch(closeHistory(editor.state.tr))
  const chain=after?(popup.empty?editor.chain().focus().setTextSelection(range.from):editor.chain().focus().insertContentAt(range.from,{type:'paragraph'}).setTextSelection(range.from+1)):editor.chain().focus().deleteRange(range)
  switch(command.id){
   case 'text':chain.setParagraph().run();break
   case 'h1':case 'h2':case 'h3':case 'h4':case 'h5':chain.setHeading({level:Number(command.id[1]) as 1|2|3|4|5}).run();break
   case 'ordered':chain.toggleOrderedList().run();break
   case 'bullet':chain.toggleBulletList().run();break
   case 'code':chain.setCodeBlock({language:lastCodeLanguage(editor)}).run();break
   case 'quote':chain.setBlockquote().run();break
   case 'divider':chain.setHorizontalRule().run();break
   case 'task':chain.toggleTaskList().run();break
   case 'table':chain.createParagraphNear().insertTable({rows:dimensions?.[0]||3,cols:dimensions?.[1]||3}).run();break
   case 'whiteboard':chain.run();openBoard(editor);break
   case 'columns':chain.insertContent({type:'columns',content:Array.from({length:dimensions?.[1]||2},()=>({type:'column',content:[{type:'paragraph'}]}))}).run();break
   case 'callout':case 'callout-basic':chain.wrapIn('callout',newCalloutAttrs()).run();break
   case 'image':chain.run();onImage();break
   case 'file':chain.run();onFile();break
   case 'link':chain.run();onLink();break
   case 'countdown':chain.insertContent(prepareCountdown(editor)).run();break
   case 'formula':{chain.insertContent({type:'equation',attrs:{latex:''}}).run();const pos=editor.state.selection.from-1;if(editor.state.doc.nodeAt(pos)?.type.name==='equation')openEquation(editor,pos);break}
  }
 }
 useEffect(()=>{
  if(!popup){registerKey(null);return}
  registerKey(event=>{
   if(event.isComposing||editor?.view.composing)return false
   if(event.key==='Escape'){event.preventDefault();close();return true}
   if(selected<0&&['ArrowDown','ArrowUp','ArrowLeft','ArrowRight'].includes(event.key)){event.preventDefault();setSelected(0);return true}
   const grid=!popup.query&&selected<basic.length
   const step=event.key==='ArrowDown'?(grid?6:1):event.key==='ArrowUp'?(grid? -6:-1):event.key==='ArrowRight'&&grid?1:event.key==='ArrowLeft'&&grid?-1:0
   if(step){event.preventDefault();setSelected(index=>Math.max(0,Math.min(options.length-1,index+step)));return true}
   if(event.key==='ArrowRight'&&size)return true
   if(event.key==='Enter'||event.key==='Tab'){if(!options[selected]){close();return false}event.preventDefault();run(options[selected]);return true}
   return false
  })
  return()=>registerKey(null)
 })
 useEffect(()=>{
  const row=panel.current?.querySelector('[aria-selected="true"]')
  // Scrolling a hovered item would immediately dismiss its size picker.
  if(row&&!row.matches(':hover'))row.scrollIntoView({block:'nearest'})
 },[selected,popup?.query])
 if(!popup)return null
 const button=(x:Command,index:number,grid=false)=>{const Icon=x.icon;return <button key={x.id} id={'slash-'+x.id} role="option" aria-label={x.label} aria-selected={selected===index} title={x.label} className={`${grid?'slash-icon':'slash-row'} ${selected===index?'active':''}`} onMouseDown={event=>{event.preventDefault();if(!popup.after||!['table','columns'].includes(x.id))run(x)}} onMouseMove={event=>{setSelected(index);if(popup.after&&(x.id==='table'||x.id==='columns'))setSize({kind:x.id,anchor:event.currentTarget.getBoundingClientRect()});else setSize(null)}}><Icon size={grid?22:20}/>{!grid&&<span>{x.label}</span>}{!grid&&popup.after&&['table','columns'].includes(x.id)&&<ChevronRight size={14}/>} {!grid&&x.color&&<style>{`#slash-${x.id}>svg{color:${x.color}}`}</style>}</button>}
 return createPortal(<><div ref={panel} className={'slash-menu source-insert-menu '+(popup.after?'add-below-menu':'')} role="listbox" aria-label="插入内容" aria-activedescendant={options[selected]?'slash-'+options[selected].id:undefined} style={{left:popup.left,top:popup.top,maxHeight:popup.maxHeight}} onMouseDown={e=>e.preventDefault()}>
  {!popup.query?<><div className="slash-group">基础</div><div className="slash-grid">{basic.map((x,i)=>button(x,i,true))}</div><div className="slash-group">常用</div>{common.map((x,i)=>button(x,i+basic.length))}<div className="slash-group">小应用</div>{miniApps.map((x,i)=>button(x,i+basic.length+common.length))}</>:options.length?options.map((x,i)=><div key={x.id}>{(i===0||x.group!==options[i-1].group)&&<div className="slash-group">{x.group}</div>}{button(x,i)}</div>):<div className="slash-empty">未能找到相关结果</div>}
 </div>{size&&<InsertSizePicker key={size.kind} kind={size.kind} anchor={size.anchor} onPick={(rows,cols)=>run(slashCommands.find(x=>x.id===size.kind)!,[rows,cols])}/>}</>,document.body)
}
