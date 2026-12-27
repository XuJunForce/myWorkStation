import {useEffect,useId,useRef,useState,type CSSProperties,type ComponentType} from 'react'
import {createPortal} from 'react-dom'
import type {Editor} from '@tiptap/react'
import type {Node as PMNode} from '@tiptap/pm/model'
import {CellSelection,TableMap} from '@tiptap/pm/tables'
import {TextSelection} from '@tiptap/pm/state'
import {closeHistory} from '@tiptap/pm/history'
import {DOMSerializer} from '@tiptap/pm/model'
import {markdownFromHTML} from './formats'
import {AlignLeft,AlignCenter,AlignRight,AlignVerticalJustifyStart,AlignVerticalJustifyCenter,AlignVerticalJustifyEnd,Merge,Split,Palette,Type,ChevronDown,Bold,Italic,Strikethrough,Underline,Code,Trash2,Plus,Grip,Copy,Scissors,Columns3,Rows3,Check,ArrowDownToLine,IndentIncrease,IndentDecrease,ChevronRight} from 'lucide-react'
import {backgroundVar,cellColors,colorLabel,colorSelectedText,distributeTable,insertTableLine,setTableCellAttribute,tableAtSelection,tableCells} from './SourceTable'
import {moveTableLines,tableBoundaryOpen} from './tableMovement'
import './tableControls.css'
import {requestAddBelow,dismissInsertPanel} from './SlashMenu'
import {changeBlockNesting,indentBlockChange,outdentBlockChange} from './SourceNesting'
import {requestBlockPress} from './BlockDrag'
type Geometry={node:PMNode;pos:number;start:number;map:TableMap;table:HTMLTableElement;rect:DOMRect;rows:{top:number;bottom:number}[];cols:{left:number;right:number}[]}
type Drop='bg'|'align'|'turn'|'color'|'block'|null
type BarDrag={cols:boolean;anchor:number;geo:Geometry;mode:'select'}|{cols:boolean;geo:Geometry;mode:'move';a:number;b:number;line:number;from:[number,number];at:[number,number];started:boolean;drop:number|null}
type Moving={cols:boolean;n:number;at:[number,number];drop:number|null;geo:Geometry}
type InsertPreview={table:HTMLTableElement;cols:boolean;index:number}

// Pin geometry from Quiet.md's MIT-licensed editor icons (docs/QUIET-MD-LICENSE).
function TableInsertPin({column}:{column:boolean}){
 return <svg className="table-insert-pin" viewBox={column?'0 0 22 24':'0 0 24 22'} aria-hidden="true">
  <path d={column?'M11 24 L5.14 20.31 A11 11 0 1 1 16.86 20.31 Z':'M24 11 L20.31 16.86 A11 11 0 1 1 20.31 5.14 Z'}/>
  <path className="table-insert-pin-plus" d="M11 6.75v8.5M6.75 11h8.5"/>
 </svg>
}
function dropBoundary(g:Geometry,cols:boolean,a:number,b:number,x:number,y:number,paneRight:number){
 const hot=20,{left,right,top,bottom}=g.rect,n=cols?g.map.width:g.map.height;if(x<left-hot||x>Math.min(right,paneRight)||y<top-hot||y>bottom+hot)return null
 const allowed=(to:number)=>!(to>=a&&to<=b+1)&&tableBoundaryOpen(g.node,cols,to),v=cols?x:y,lo=cols?left:top,hi=cols?right-hot:bottom
 const zone=Math.abs(v-lo)<=hot?0:Math.abs(hi-v)<=hot?n:null;if(zone!==null&&allowed(zone))return zone
 const xx=x<left&&x>=left-26?left:x,yy=y<top&&y>=top-26?top:y,r=g.rows.findIndex(row=>yy>=row.top&&yy<row.bottom),c=g.cols.findIndex(col=>xx>=col.left&&xx<col.right);if(r<0||c<0)return null
 const cell=g.map.findCell(g.map.map[r*g.map.width+c]),start=cols?cell.left:cell.top,end=cols?cell.right:cell.bottom,first=cols?g.cols[start].left:g.rows[start].top,last=cols?g.cols[end-1].right:g.rows[end-1].bottom,to=Math.abs(v-first)<=hot?start:Math.abs(last-v)<=hot?end:null
 return to!==null&&allowed(to)?to:null
}
const hues=['gray','red','orange','yellow','green','blue','purple']
export function TableControls({editor}:{editor:Editor}){
 const [blockIndent,setBlockIndent]=useState(false),[geo,setGeo]=useState<Geometry|null>(null),[drop,setDrop]=useState<Drop>(null),[hidden,setHidden]=useState(false),[danger,setDanger]=useState(false),[error,setError]=useState(''),[moving,setMoving]=useState<Moving|null>(null)
 const [insertPreview,setInsertPreview]=useState<InsertPreview|null>(null)
 const insertTipId=useId()
 const lastSelection=useRef(editor.state.selection),hovered=useRef<HTMLTableElement|null>(null),barKind=useRef<'rows'|'cols'|null>(null),barDrag=useRef<BarDrag|null>(null),portal=useRef<HTMLDivElement>(null)
 const readGeometry=(table:HTMLTableElement|null):Geometry|null=>{
  if(!table||!editor.view.dom.contains(table))return null
  let pos:number
  try{pos=editor.view.posAtDOM(table.tBodies[0],0)-1}catch{return null}
  const node=editor.state.doc.nodeAt(pos)
  if(!node||node.type.name!=='table')return null
  const map=TableMap.get(node),rect=table.getBoundingClientRect()
  const rows=Array.from(table.rows,row=>{const {top,bottom}=row.getBoundingClientRect();return {top,bottom}})
  const cols=Array.from(table.querySelectorAll(':scope > colgroup > col'),column=>{
   const {left,right}=column.getBoundingClientRect();return {left,right}
  })
  return cols.length===map.width&&rows.length===map.height?{node,pos,start:pos+1,map,table,rect,rows,cols}:null
 }
 const refresh=()=>{if(!editor.isEditable||editor.view.dom.dataset.blockDragging==='true'){setGeo(null);setDrop(null);return}const active=tableAtSelection(editor);let table:HTMLTableElement|null=null;if(active){const el=editor.view.nodeDOM(active.pos) as HTMLElement|null;table=(el?.matches('table')?el:el?.querySelector('table')) as HTMLTableElement|null}const geometry=readGeometry(hovered.current&&editor.view.dom.contains(hovered.current)?hovered.current:table);setGeo(geometry)}
 useEffect(()=>{editor.view.dom.classList.toggle('source-cell-danger',danger);return()=>editor.view.dom.classList.remove('source-cell-danger')},[editor,danger])
 useEffect(()=>{const update=()=>refresh();const transaction=({transaction}:{transaction:{selectionSet:boolean}})=>{if(transaction.selectionSet&&!lastSelection.current.eq(editor.state.selection)){setHidden(false);setDrop(null)}lastSelection.current=editor.state.selection;refresh()};const over=(event:PointerEvent)=>{const el=event.target as Element;if(portal.current?.contains(el))return;hovered.current=el.closest<HTMLTableElement>('table')||el.closest('.tableWrapper')?.querySelector<HTMLTableElement>(':scope > table')||null;refresh()};const down=(event:PointerEvent)=>{if(!portal.current?.contains(event.target as Node)){setDrop(null);setError('');if(editor.view.dom.contains(event.target as Node))barKind.current=null}};const key=(event:KeyboardEvent)=>{if(event.key==='Escape'){setDrop(null);setInsertPreview(null);if(barDrag.current){event.preventDefault();event.stopPropagation();barDrag.current=null;setMoving(null);setHidden(false);refresh()}else setHidden(true)}};editor.on('transaction',transaction);editor.view.dom.addEventListener('mws-block-drag-start',update);editor.view.dom.addEventListener('mws-block-drag-end',update);editor.view.dom.addEventListener('mws-table-sticky',update);editor.on('focus',update);editor.on('blur',update);document.addEventListener('pointerover',over);document.addEventListener('pointerdown',down);document.addEventListener('keydown',key,true);window.addEventListener('scroll',update,true);window.addEventListener('resize',update);const resize=new ResizeObserver(update);resize.observe(editor.view.dom);const mode=new MutationObserver(update);mode.observe(editor.view.dom,{attributes:true,attributeFilter:['contenteditable']});refresh();return()=>{editor.off('transaction',transaction);editor.view.dom.removeEventListener('mws-block-drag-start',update);editor.view.dom.removeEventListener('mws-block-drag-end',update);editor.view.dom.removeEventListener('mws-table-sticky',update);editor.off('focus',update);editor.off('blur',update);document.removeEventListener('pointerover',over);document.removeEventListener('pointerdown',down);document.removeEventListener('keydown',key,true);window.removeEventListener('scroll',update,true);window.removeEventListener('resize',update);resize.disconnect();mode.disconnect()}},[editor])
 const selectBar=(g:Geometry,cols:boolean,anchor:number,head:number)=>{if(!editor.isEditable||editor.state.doc.nodeAt(g.pos)!==g.node)return;const a=cols?g.map.map[anchor]:g.map.map[anchor*g.map.width],b=cols?g.map.map[(g.map.height-1)*g.map.width+head]:g.map.map[head*g.map.width+g.map.width-1];const $a=editor.state.doc.resolve(g.start+a),$b=editor.state.doc.resolve(g.start+b);editor.view.dispatch(editor.state.tr.setSelection(cols?CellSelection.colSelection($a,$b):CellSelection.rowSelection($a,$b)));editor.view.focus();setHidden(false)}
 useEffect(()=>{
  let frame=0,last=0
  const drawMove=(drag:Extract<BarDrag,{mode:'move'}>,g:Geometry)=>{const right=editor.view.dom.closest('.document-scroll')?.getBoundingClientRect().right||innerWidth;drag.drop=dropBoundary(g,drag.cols,drag.a,drag.b,...drag.at,right);setHidden(true);setMoving({cols:drag.cols,n:drag.b-drag.a+1,at:drag.at,drop:drag.drop,geo:g})}
  const auto=(now:number)=>{frame=0;const drag=barDrag.current;if(!editor.isEditable||drag?.mode!=='move'||!drag.started)return;const pane=editor.view.dom.closest<HTMLElement>('.document-scroll');if(pane){const rect=pane.getBoundingClientRect(),dy=drag.at[1]<=rect.top+20?-1:drag.at[1]>=rect.bottom-20?1:0;if(dy){const before=pane.scrollTop;pane.scrollTop+=dy*Math.min(30,Math.max(1,now-last||10))*.6;if(pane.scrollTop!==before){const g=readGeometry(drag.geo.table);if(g){drag.geo=g;drawMove(drag,g)}}}}last=now;frame=requestAnimationFrame(auto)}
  const move=(event:PointerEvent)=>{const drag=barDrag.current;if(!drag)return;const g=readGeometry(drag.geo.table);if(!g||g.node!==drag.geo.node){barDrag.current=null;setMoving(null);return}drag.geo=g
   if(drag.mode==='move'){drag.at=[event.clientX,event.clientY];if(!drag.started&&(Math.abs(event.clientX-drag.from[0])>2||Math.abs(event.clientY-drag.from[1])>2))drag.started=true;if(drag.started){event.preventDefault();drawMove(drag,g);if(!frame){last=performance.now();frame=requestAnimationFrame(auto)}}return}
   const list=drag.cols?g.cols:g.rows,point=drag.cols?event.clientX:event.clientY;let index=list.findIndex(item=>point>=('left'in item?item.left:item.top)&&point<=('right'in item?item.right:item.bottom));if(index<0)index=point<('left'in list[0]?list[0].left:list[0].top)?0:list.length-1;selectBar(g,drag.cols,drag.anchor,index)
  }
  const end=(event:PointerEvent)=>{const drag=barDrag.current;if(!drag)return;cancelAnimationFrame(frame);frame=0;barDrag.current=null;setMoving(null);setHidden(false);if(drag.mode==='move'&&event.type!=='pointercancel'){if(drag.started){if(drag.drop!==null)moveTableLines(editor,drag.geo.pos,drag.cols,drag.a,drag.b,drag.drop)}else selectBar(drag.geo,drag.cols,drag.line,drag.line)}refresh()}
  window.addEventListener('pointermove',move,{passive:false});window.addEventListener('pointerup',end);window.addEventListener('pointercancel',end);return()=>{window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',end);window.removeEventListener('pointercancel',end);cancelAnimationFrame(frame);barDrag.current=null}
 },[editor])
 if(!geo||!editor.isEditable)return null
 const sel=editor.state.selection,active=tableAtSelection(editor),selection=sel instanceof CellSelection&&active?.pos===geo.pos?sel:null,range=selection?geo.map.rectBetween(selection.$anchorCell.pos-geo.start,selection.$headCell.pos-geo.start):null,whole=selection&&barKind.current!==null,first=tableCells(editor)[0]?.node,merged=!!selection&&tableCells(editor).length===1&&((first?.attrs.colspan||1)>1||(first?.attrs.rowspan||1)>1)
 const pane=editor.view.dom.closest('.document-scroll')?.getBoundingClientRect()||editor.view.dom.closest('main')?.getBoundingClientRect(),left=pane?.left??0,right=pane?.right??innerWidth,top=pane?.top??110
 const scroller=geo.table.parentElement,scrollport=scroller?.getBoundingClientRect()
 const clipped=!!scroller&&scroller.scrollWidth>scroller.clientWidth
 const clipLeft=Math.max(left,(scrollport?.left??left)-(scroller?.scrollLeft?0:40))
 const clipRight=clipped?Math.min(right,scrollport?.right??right):right
 const headerShift=Number(geo.table.dataset.headerShift||0)
 const headerTop=geo.rect.top+headerShift
 const appendLeft=Math.min(geo.rect.right,clipRight,right-12)
 const appendTop=Math.max(top+12,headerTop-16)
 const paneBottom=pane?.bottom??innerHeight
 const showAppend=geo.rect.right>left&&geo.rect.left<right&&headerTop>=top&&headerTop<paneBottom
 const barsStyle={
  left:geo.rect.left,top:geo.rect.top,width:geo.rect.width,height:geo.rect.height,
  clipPath:`inset(${Math.max(-32,top-geo.rect.top)}px ${Math.max(-12,geo.rect.right-clipRight)}px ${Math.max(-28,geo.rect.bottom-paneBottom)}px ${Math.max(-50,clipLeft-geo.rect.left)}px)`,
 }
 const width=424+(whole?41:0),rect=range?{left:geo.cols[range.left].left,right:geo.cols[range.right-1].right,top:geo.rows[range.top].top,bottom:geo.rows[range.bottom-1].bottom}:geo.rect
 const x=Math.max(left+12,Math.min((rect.left+rect.right-width)/2,right-width-12)),bottom=(range&&rect.top-57>=geo.rect.top)?rect.top-15:geo.rect.top-22,y=bottom-42>=top?bottom-42:rect.bottom+15
 const focusTable=()=>{if(active?.pos!==geo.pos)editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(geo.start+geo.map.map[0]+2))));editor.view.focus()}
 const run=(fn:()=>unknown)=>{if(!editor.isEditable)return;focusTable();editor.view.dispatch(closeHistory(editor.state.tr));fn();setDrop(null);setDanger(false);refresh()}
 const insert=(cols:boolean,index:number)=>{
  setInsertPreview(null)
  insertTableLine(editor,geo.pos,cols,index)
  setDrop(null);setDanger(false);refresh()
 }
 const appendColumn=()=>{
  insert(true,geo.map.width)
  if(scroller)scroller.scrollLeft=scroller.scrollWidth
 }
 const preview=insertPreview?.table===geo.table?insertPreview:null
 const previewAppend=preview?.cols&&preview.index===geo.map.width
 const previewRow=preview&&!preview.cols?geo.rows[preview.index]?.top??geo.rect.bottom:0
 const previewX=preview?.cols?(previewAppend?appendLeft:geo.cols[preview.index]?.left??geo.rect.right):geo.rect.left-13.5
 const previewY=preview?.cols?(previewAppend?appendTop:headerTop-16)+2.6:previewRow
 const guideTop=Math.max(headerTop+1,top),guideBottom=Math.min(geo.rect.bottom,paneBottom)
 const guideLeft=Math.max(geo.rect.left,scrollport?.left??left,left),guideRight=Math.min(geo.rect.right,clipRight)
 const previewVisible=preview&&(preview.cols
  ? guideBottom>guideTop&&previewX>=guideLeft&&previewX<=guideRight&&(!previewAppend||showAppend)
  : previewRow>=top&&previewRow<=paneBottom&&previewX>=left&&guideRight>guideLeft)
 const tipCenter=Math.max(28,Math.min(previewX,innerWidth-28))
 const pinHeight=preview?.cols?24:22
 const tipBelow=previewY-pinHeight/2<38
 const tipStyle={
  left:tipCenter,top:previewY+(tipBelow?1:-1)*(pinHeight/2+8),
  '--table-tip-arrow':`${28+previewX-tipCenter}px`,
 } as CSSProperties
 const insertButton=(cols:boolean,index:number,style:CSSProperties,action:()=>void,append=false)=>{
  const active=!!previewVisible&&preview.cols===cols&&preview.index===index
  const show=()=>setInsertPreview({table:geo.table,cols,index})
  const hide=()=>setInsertPreview(current=>current?.table===geo.table&&current.cols===cols&&current.index===index?null:current)
  const label=append?'在表格末尾新增列':`在第 ${index+1} ${cols?'列前插入列':'行前插入行'}`
  return <button key={`${cols?'column':'row'}-${index}`} type="button"
   className={`table-insert-control ${cols?'table-insert-column':'table-insert-row'}${append?' table-append-column':''}`}
   aria-label={label} aria-describedby={active?insertTipId:undefined} data-preview={active} style={style}
   onPointerEnter={event=>{if(event.pointerType!=='touch')show()}}
   onPointerLeave={event=>{if(!event.currentTarget.matches(':focus-visible'))hide()}}
   onFocus={event=>{if(event.currentTarget.matches(':focus-visible'))show()}}
   onBlur={hide} onClick={action}>
    {append?<Plus className="table-append-icon" size={15} aria-hidden="true"/>:<span className="table-insert-dot" aria-hidden="true"/>}
    {active&&<TableInsertPin column={cols}/>}
   </button>
 }
 const button=(label:string,Icon:ComponentType<{size?:number}>,action:()=>unknown,disabled=false,wide=false)=><button key={label} aria-label={label} title={label} disabled={disabled} className={wide?'wide':''} onMouseDown={e=>{e.preventDefault();run(action)}}><Icon size={18}/>{wide&&<ChevronDown size={12}/>}</button>
 const toggle=(label:string,Icon:ComponentType<{size?:number}>,which:Drop,wide=false)=><button aria-label={label} title={label} aria-expanded={drop===which} className={wide?'wide':''} onMouseEnter={()=>{if(which==='align'||which==='turn')setDrop(which)}} onMouseDown={e=>{e.preventDefault();setDrop(v=>which==='align'||which==='turn'?which:v===which?null:which)}}><Icon size={18}/>{wide&&<ChevronDown size={12}/>}</button>
 const divider=<span className="table-tool-separator"/>
 const align=first?.attrs.align||'left',valign=first?.attrs.valign||null
 const split=()=>{if(!range)return;barKind.current=null;editor.commands.splitCell();const t=tableAtSelection(editor);if(t){const a=t.start+t.map.map[range.top*t.map.width+range.left],b=t.start+t.map.map[(range.bottom-1)*t.map.width+range.right-1];editor.view.dispatch(editor.state.tr.setSelection(CellSelection.create(editor.state.doc,a,b)))}}
 const paletteStyle=(name:string|null,kind='background'):CSSProperties=>{if(!name)return {};const variable=kind==='background'?backgroundVar(name):`--${kind}-${name}`;return {background:getComputedStyle(editor.view.dom).getPropertyValue(variable).trim()||undefined}}
 const swatches=(kind:'bg'|'highlight'|'color')=><div className="table-color-grid">{(kind==='color'?[null,...hues]:cellColors).map(name=><button key={name||'none'} aria-label={(kind==='bg'?'单元格背景 ':kind==='color'?'文字颜色 ':'文字背景 ')+colorLabel(name)} title={colorLabel(name)} className={(name?'':'none ')+(kind==='bg'&&first?.attrs.bg===name?'picked':'')} style={paletteStyle(name,kind==='bg'?'background':kind==='color'?'color':'highlight')} onMouseDown={e=>{e.preventDefault();run(()=>kind==='bg'?setTableCellAttribute(editor,'bg',name):colorSelectedText(editor,kind==='color'?'color':'highlight',name))}}>{kind==='bg'&&first?.attrs.bg===name&&<Check size={12}/>}</button>)}</div>
 const barDown=(e:React.PointerEvent,cols:boolean,index:number)=>{if(e.button!==0)return;e.preventDefault();e.stopPropagation();setDrop(null);const kind=cols?'cols':'rows',a=range?(cols?range.left:range.top):0,b=range?(cols?range.right:range.bottom)-1:0;if(!e.shiftKey&&selection&&barKind.current===kind&&range&&index>=a&&index<=b){barDrag.current={mode:'move',geo,cols,a,b,line:index,from:[e.clientX,e.clientY],at:[e.clientX,e.clientY],started:false,drop:null};return}const anchor=e.shiftKey&&range&&barKind.current===kind?a:index;barKind.current=kind;selectBar(geo,cols,anchor,index);barDrag.current={mode:'select',geo,cols,anchor}}
 const blockMenu=drop==='block'
 const copyTable=async(cut=false)=>{try{const el=DOMSerializer.fromSchema(editor.schema).serializeNode(geo.node) as HTMLElement,style=getComputedStyle(editor.view.dom);for(const node of [el,...Array.from(el.querySelectorAll<HTMLElement>('[style]'))])if(node.hasAttribute('style'))node.setAttribute('style',node.getAttribute('style')!.replace(/var\((--[\w-]+)\)/g,(_,key:string)=>style.getPropertyValue(key).trim()||'initial'));const text=await markdownFromHTML(el.outerHTML);if(navigator.clipboard.write&&typeof ClipboardItem!=='undefined')await navigator.clipboard.write([new ClipboardItem({'text/plain':new Blob([text],{type:'text/plain'}),'text/html':new Blob([el.outerHTML],{type:'text/html'})})]);else await navigator.clipboard.writeText(text);if(cut)run(()=>editor.commands.deleteTable());setDrop(null)}catch{setError('复制失败，请重试')}}
 return createPortal(<div ref={portal} className="source-table-controls" data-table-controls onMouseDown={e=>e.preventDefault()}>
 <div className={'table-bars '+(danger?'danger':'')} style={barsStyle}>
 <button className="table-block-grip" aria-label="表格更多操作" title="拖动或点击打开菜单" onPointerDown={e=>requestBlockPress(editor,geo.pos,e)} onMouseDown={e=>{e.preventDefault();focusTable();setDrop(v=>v==='block'?null:'block')}}><Grip size={14}/></button>
 {geo.cols.map((c,i)=><button key={'c'+i} className={'table-column-bar '+(barKind.current==='cols'&&selection&&range&&i>=range.left&&i<range.right?'picked':'')} aria-label={'选择第 '+(i+1)+' 列'} style={{left:c.left-geo.rect.left,width:c.right-c.left,top:-10+headerShift}} onPointerDown={e=>barDown(e,true,i)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();barKind.current='cols';selectBar(geo,true,i,i)}}}/>)}
 {geo.rows.map((r,i)=><button key={'r'+i} className={'table-row-bar '+(barKind.current==='rows'&&selection&&range&&i>=range.top&&i<range.bottom?'picked':'')} aria-label={'选择第 '+(i+1)+' 行'} style={{top:r.top-geo.rect.top,height:r.bottom-r.top}} onPointerDown={e=>barDown(e,false,i)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();barKind.current='rows';selectBar(geo,false,i,i)}}}/>)}
 {geo.cols.map((col,i)=>insertButton(true,i,{left:col.left-geo.rect.left,top:-16+headerShift},()=>insert(true,i)))}
 {Array.from({length:geo.map.height+1},(_,i)=>insertButton(false,i,{top:(geo.rows[i]?.top??geo.rect.bottom)-geo.rect.top},()=>insert(false,i)))}
 </div>
 {showAppend&&insertButton(true,geo.map.width,{left:appendLeft,top:appendTop},appendColumn,true)}
 {previewVisible&&<>
  <span aria-hidden="true" className="table-insert-guide" style={preview.cols
   ?{left:previewX-1,top:guideTop,width:2,height:guideBottom-guideTop}
   :{left:guideLeft,top:previewRow-1,width:guideRight-guideLeft,height:2}}/>
  <span role="tooltip" id={insertTipId} className="table-insert-tooltip" data-below={tipBelow} style={tipStyle}>{preview.cols?'插入列':'插入行'}</span>
 </>}
 {selection&&editor.isFocused&&!blockMenu&&!hidden&&!barDrag.current&&y>top-42&&y<innerHeight&&<div className="source-table-toolbar" role="toolbar" aria-label="表格选区工具栏" style={{left:x,top:y}}>
 <div className="source-table-toolbar-row">{button(merged?'拆分单元格':'合并单元格',merged?Split:Merge,()=>{barKind.current=null;return merged?split():editor.commands.mergeCells()},!merged&&tableCells(editor).length<2)}{divider}{toggle('单元格背景颜色',Palette,'bg')}{divider}{toggle('转换块类型',Type,'turn',true)}{divider}{toggle('单元格对齐',align==='center'?AlignCenter:align==='right'?AlignRight:AlignLeft,'align',true)}{divider}
 {button('粗体',Bold,()=>editor.commands.toggleBold())}{button('删除线',Strikethrough,()=>editor.commands.toggleStrike())}{button('斜体',Italic,()=>editor.commands.toggleItalic())}{button('下划线',Underline,()=>editor.commands.toggleUnderline())}{button('代码',Code,()=>editor.commands.toggleCode())}{toggle('文字颜色和背景',Palette,'color',true)}
 {whole&&<>{divider}<button aria-label={barKind.current==='cols'?'删除列':'删除行'} title={barKind.current==='cols'?'删除列':'删除行'} onMouseEnter={()=>setDanger(true)} onMouseLeave={()=>setDanger(false)} onMouseDown={e=>{e.preventDefault();run(()=>barKind.current==='cols'?editor.commands.deleteColumn():editor.commands.deleteRow())}}><Trash2 size={18}/></button></>}</div>
 {drop==='bg'&&<div className="table-dropdown table-cell-colors" role="dialog" aria-label="单元格背景颜色"><div className="table-color-title">单元格背景颜色</div>{swatches('bg')}<button className="table-color-reset" onMouseDown={e=>{e.preventDefault();run(()=>setTableCellAttribute(editor,'bg',null))}}>恢复默认</button></div>}
 {drop==='align'&&<div className="table-dropdown table-align-menu" role="menu" aria-label="单元格对齐">{([['左对齐','left',AlignLeft],['居中对齐','center',AlignCenter],['右对齐','right',AlignRight]] as const).map(([label,value,Icon])=><button key={value} role="menuitemradio" aria-checked={align===value} onMouseDown={e=>{e.preventDefault();run(()=>setTableCellAttribute(editor,'align',value))}}><Icon size={18}/>{label}{align===value&&<Check size={14}/>}</button>)}<hr/>{([['顶部对齐',null,AlignVerticalJustifyStart],['垂直居中','middle',AlignVerticalJustifyCenter],['底部对齐','bottom',AlignVerticalJustifyEnd]] as const).map(([label,value,Icon])=><button key={label} role="menuitemradio" aria-checked={valign===value} onMouseDown={e=>{e.preventDefault();run(()=>setTableCellAttribute(editor,'valign',value))}}><Icon size={18}/>{label}{valign===value&&<Check size={14}/>}</button>)}</div>}
 {drop==='turn'&&<div className="table-dropdown table-turn-menu" role="menu" aria-label="转换块类型">{[['文本',0],['一级标题',1],['二级标题',2],['三级标题',3],['四级标题',4],['五级标题',5],['无序列表',-1],['有序列表',-2],['任务',-3],['引用',-4],['代码块',-5]].map(([label,level])=><button key={label} role="menuitem" onMouseDown={e=>{e.preventDefault();run(()=>{const chain=editor.chain().focus();const n=Number(level);if(n>0)chain.setHeading({level:n as 1|2|3|4|5}).run();else if(n===0)chain.setParagraph().run();else if(n===-1)chain.toggleBulletList().run();else if(n===-2)chain.toggleOrderedList().run();else if(n===-3)chain.toggleTaskList().run();else if(n===-4)chain.setBlockquote().run();else chain.setCodeBlock().run()})}}><Type size={18}/>{label}</button>)}</div>}
 {drop==='color'&&<div className="table-dropdown table-text-colors" role="dialog" aria-label="文字颜色和背景"><div className="table-color-title">文字颜色</div>{swatches('color')}<div className="table-color-title">背景颜色</div>{swatches('highlight')}</div>}
 </div>}
 {blockMenu&&<div className="table-block-menu" onMouseMove={e=>{if(!(e.target as Element).closest('[aria-haspopup="listbox"]'))dismissInsertPanel(editor);if(!(e.target as Element).closest('.table-indent-menu'))setBlockIndent(!!(e.target as Element).closest('[data-block-indent]'))}} role="menu" aria-label="表格更多操作" style={{left:Math.max(8,geo.rect.left-28),top:Math.min(innerHeight-270,geo.rect.top+4)}}>
 <button role="menuitem" data-block-indent aria-haspopup="menu" onMouseEnter={()=>setBlockIndent(true)}><IndentIncrease size={18}/>缩进<ChevronRight size={14} style={{marginLeft:'auto'}}/></button><hr/>{blockIndent&&<div className="table-indent-menu table-dropdown" role="menu" aria-label="表格缩进"><button role="menuitem" disabled={!indentBlockChange(editor.state.doc,geo.pos)} onMouseDown={()=>run(()=>changeBlockNesting(editor,geo.pos))}><IndentIncrease size={18}/>增加缩进</button><button role="menuitem" disabled={!outdentBlockChange(editor.state.doc,geo.pos)} onMouseDown={()=>run(()=>changeBlockNesting(editor,geo.pos,true))}><IndentDecrease size={18}/>减少缩进</button></div>}<button role="menuitem" onMouseDown={()=>void copyTable(true)}><Scissors size={18}/>剪切</button><button role="menuitem" onMouseDown={()=>void copyTable()}><Copy size={18}/>复制</button><button role="menuitem" onMouseDown={()=>run(()=>editor.commands.deleteTable())}><Trash2 size={18}/>删除</button><hr/>
 <button role="menuitemcheckbox" aria-label="标题行" aria-checked={geo.node.firstChild?.firstChild?.type.name==='tableHeader'} onMouseDown={()=>run(()=>editor.commands.toggleHeaderRow())}><Rows3 size={18}/>标题行</button><button role="menuitemcheckbox" aria-label="标题列" aria-checked={Array.from({length:geo.node.childCount},(_,i)=>geo.node.child(i)).every(row=>row.firstChild?.type.name==='tableHeader')} onMouseDown={()=>run(()=>editor.commands.toggleHeaderColumn())}><Columns3 size={18}/>标题列</button><button role="menuitem" onMouseDown={()=>run(()=>distributeTable(editor))}><Columns3 size={18}/>均分列宽</button><hr/><button role="menuitem" aria-haspopup="listbox" onMouseEnter={e=>requestAddBelow(editor,geo.pos+geo.node.nodeSize,e.currentTarget.getBoundingClientRect())} onMouseDown={e=>{e.preventDefault();requestAddBelow(editor,geo.pos+geo.node.nodeSize,e.currentTarget.getBoundingClientRect())}}><ArrowDownToLine size={18}/>在下方添加<ChevronDown className="table-add-arrow" size={14}/></button>{error&&<div role="alert">{error}</div>}
 </div>}
 {moving&&<div className="table-line-drag-layer" data-table-line-drag><div className={'table-line-snapshot '+(moving.cols?'cols':'rows')} style={{left:moving.at[0],top:moving.at[1]}}><i/><span>共 {moving.n} {moving.cols?'列':'行'}</span></div>{moving.drop!==null&&<div className={'table-moving-slot '+(moving.cols?'cols':'rows')} data-table-line-drop={moving.drop} style={moving.cols?{left:moving.drop===moving.geo.map.width?moving.geo.rect.right:moving.geo.cols[moving.drop].left,top:moving.geo.rect.top,width:2,height:moving.geo.rect.height}:{left:moving.geo.rect.left,top:moving.drop===moving.geo.map.height?moving.geo.rect.bottom:moving.geo.rows[moving.drop].top,height:2,width:moving.geo.rect.width}}/>}</div>}
 </div>,document.body)
}
