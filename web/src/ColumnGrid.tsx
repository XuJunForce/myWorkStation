import {Fragment,useEffect,useLayoutEffect,useRef,useState,type CSSProperties,type MouseEvent as ReactMouseEvent,type PointerEvent as ReactPointerEvent} from 'react'
import {NodeViewContent,NodeViewWrapper,type NodeViewProps} from '@tiptap/react'
import type {Editor} from '@tiptap/core'
import type {Node as PMNode} from '@tiptap/pm/model'
import {closeHistory} from '@tiptap/pm/history'
import {TextSelection,type Transaction} from '@tiptap/pm/state'
import {Plus} from 'lucide-react'

const minRatio=1/24,maxColumns=10

export function columnRatios(grid:PMNode){
 const widths=grid.children.map(column=>{
  const ratio=column.attrs.ratio
  return typeof ratio==='number'&&Number.isFinite(ratio)&&ratio>0?ratio:1/grid.childCount
 })
 const total=widths.reduce((sum,width)=>sum+width,0)
 return widths.map(width=>width/total)
}
export function columnTracks(ratios:number[]){return ratios.map(ratio=>`minmax(0,${ratio}fr)`).join(' ')}

function columnBoundary(grid:PMNode,pos:number,index:number){
 return grid.children.slice(0,index).reduce((n,column)=>n+column.nodeSize,pos+1)
}
function writeRatios(tr:Transaction,grid:PMNode,pos:number,ratios:number[]){
 grid.forEach((column,offset,index)=>{
  if(column.attrs.ratio!==ratios[index])tr.setNodeMarkup(pos+1+offset,undefined,{...column.attrs,ratio:ratios[index]})
 })
}

// A drag only changes its two neighbors, with the same snap points as Quiet.md.
function resizeRatios(ratios:number[],index:number,delta:number){
 const left=ratios[index],right=ratios[index+1]
 if(left+right<2*minRatio)return ratios
 const equal=(left+right)/2-left,tenth=Math.round((left+delta)*10)/10-left
 if(Math.abs(delta-equal)<.01)delta=equal
 else if(Math.abs(delta-tenth)<.01)delta=tenth
 const offset=Math.max(minRatio-left,Math.min(right-minRatio,delta))
 if(Math.abs(offset)<1e-8)return ratios
 return ratios.map((ratio,i)=>i===index?ratio+offset:i===index+1?ratio-offset:ratio)
}

export function removeEmptyColumn(editor:Editor){
 const {selection}=editor.state,{$from}=selection
 if(!editor.isEditable||!(selection instanceof TextSelection)||!selection.empty||$from.parent.type.name!=='paragraph'||$from.parent.content.size||$from.depth<3)return false
 const column=$from.node(-1),grid=$from.node(-2)
 if(column.type.name!=='column'||grid.type.name!=='columns'||column.childCount!==1)return false
 const pos=$from.before(-2),index=$from.index(-2)
 const from=columnBoundary(grid,pos,index),remaining=grid.children.filter((_,i)=>i!==index)
 const tr=closeHistory(editor.state.tr)
 let caret:number
 if(remaining.length===1){
  tr.replaceWith(pos,pos+grid.nodeSize,remaining[0].content)
  caret=index===0?pos:pos+remaining[0].content.size
 }else{
  tr.delete(from,from+column.nodeSize)
  const updated=tr.doc.nodeAt(pos)!
  writeRatios(tr,updated,pos,columnRatios(updated))
  caret=from
 }
 tr.setSelection(TextSelection.near(tr.doc.resolve(caret),index===0?1:-1))
 editor.view.dispatch(tr.scrollIntoView())
 return true
}

type Drag={index:number;pointer:number;start:number;width:number;original:PMNode;ratios:number[];live:number[]}
export function ColumnGridView({node,editor,getPos}:NodeViewProps){
 const root=useRef<HTMLDivElement>(null),drag=useRef<Drag|null>(null)
 const [wide,setWide]=useState(false),[editable,setEditable]=useState(editor.isEditable),[live,setLive]=useState<number[]|null>(null)
 // Three text columns need about 200px each plus both gutters. Keep the
 // stacking points in sync with the read-only presentation in surfaces.css.
 const minGridWidth=node.childCount>=3?640:578
 const current=columnRatios(node),ratios=live??current
 const cancel=()=>{drag.current=null;setLive(null)}
 useLayoutEffect(()=>{
  root.current?.querySelector(':scope > .columns-content > [data-node-view-content-react]')?.classList.add('columns-block')
 },[])
 useEffect(()=>{
  const entry=root.current
  if(!entry)return
  const observe=new ResizeObserver(([entry])=>{
   setWide(entry.contentRect.width>=minGridWidth)
   if(entry.contentRect.width<minGridWidth&&drag.current)cancel()
  })
  observe.observe(entry)
  const mode=new MutationObserver(()=>{setEditable(editor.isEditable);if(!editor.isEditable)cancel()})
  mode.observe(editor.view.dom,{attributes:true,attributeFilter:['contenteditable']})
  const escape=(event:KeyboardEvent)=>{if(drag.current&&event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();cancel()}}
  window.addEventListener('keydown',escape,true)
  window.addEventListener('blur',cancel)
  return()=>{observe.disconnect();mode.disconnect();window.removeEventListener('keydown',escape,true);window.removeEventListener('blur',cancel)}
 },[editor,minGridWidth])

 const apply=(values:number[],original=node)=>{
  const pos=getPos()
  if(!editor.isEditable||typeof pos!=='number'||editor.state.doc.nodeAt(pos)!==original)return
  const tr=closeHistory(editor.state.tr)
  writeRatios(tr,original,pos,values)
  if(tr.docChanged)editor.view.dispatch(tr)
 }
 const down=(event:ReactPointerEvent<HTMLButtonElement>,index:number)=>{
  const width=root.current?.getBoundingClientRect().width
  if(event.button!==0||!width||!editor.isEditable)return
  event.preventDefault();event.stopPropagation()
  event.currentTarget.setPointerCapture(event.pointerId)
  drag.current={index,pointer:event.pointerId,start:event.clientX,width,original:node,ratios:current,live:current}
  setLive(current)
 }
 const move=(event:ReactPointerEvent)=>{
  const state=drag.current
  if(!state||state.pointer!==event.pointerId)return
  state.live=resizeRatios(state.ratios,state.index,(event.clientX-state.start)/state.width)
  setLive(state.live)
 }
 const up=(event:ReactPointerEvent)=>{
  const state=drag.current
  if(!state||state.pointer!==event.pointerId)return
  if(state.live!==state.ratios)apply(state.live,state.original)
  cancel()
 }
 const add=(index:number)=>{
  const pos=getPos()
  if(!editor.isEditable||typeof pos!=='number'||node.childCount>=maxColumns||editor.state.doc.nodeAt(pos)!==node)return
  const ratio=1/(node.childCount+1)
  const eligible=(width:number)=>width*(1-ratio)>minRatio
  const pool=current.filter(eligible).reduce((sum,width)=>sum+width,0)
  const values=current.map(width=>eligible(width)&&pool>ratio?width*(1-ratio/pool):width)
  const tr=closeHistory(editor.state.tr),at=columnBoundary(node,pos,index)
  writeRatios(tr,node,pos,values)
  tr.insert(at,editor.schema.nodes.column.create({ratio},editor.schema.nodes.paragraph.create()))
  tr.setSelection(TextSelection.create(tr.doc,at+2))
  editor.view.dispatch(tr.scrollIntoView());editor.view.focus()
 }
 const openColumnEnd=(event:ReactMouseEvent)=>{
  const target=event.target
  if(!editable||!wide||!(target instanceof HTMLElement)||!target.matches('.column-block'))return
  const last=target.lastElementChild
  if(last&&event.clientY<last.getBoundingClientRect().bottom)return
  const gridPos=getPos(),index=Array.from(target.parentElement!.children).indexOf(target)
  if(typeof gridPos!=='number'||index<0||index>=node.childCount)return
  event.preventDefault()
  const column=node.child(index),tail=column.lastChild!,end=columnBoundary(node,gridPos,index)+column.nodeSize-1
  const tr=closeHistory(editor.state.tr)
  if(tail.type.name==='paragraph'&&!tail.content.size)tr.setSelection(TextSelection.create(tr.doc,end-1))
  else{tr.insert(end,editor.schema.nodes.paragraph.create());tr.setSelection(TextSelection.create(tr.doc,end+1))}
  editor.view.dispatch(tr.scrollIntoView());editor.view.focus()
 }

 let flow=0
 return <NodeViewWrapper ref={root} className={'columns-shell'+(live?' is-resizing':'')} data-layout={wide?'horizontal':'stacked'} onMouseDown={openColumnEnd}>
  <NodeViewContent className="columns-content" data-type="columns" style={{'--column-tracks':columnTracks(ratios)} as CSSProperties}/>
  {editable&&wide&&<div className="columns-controls" contentEditable={false}>
   {ratios.map((ratio,index)=>{
    const last=index===ratios.length-1
    const middle=flow+ratio/2
    flow+=ratio
    const left=last?'calc(100% + 6px)':`calc(${flow*100}% + ${(index+.5-(ratios.length-1)*flow)} * var(--column-gap))`
    const labelLeft=`calc(${middle*100}% + ${(index-(ratios.length-1)*middle)} * var(--column-gap))`
    return <Fragment key={index}>
     <div className="column-gap" style={{left}}>
      {!last&&<button type="button" role="separator" aria-orientation="vertical" aria-label={`调整第 ${index+1} 和 ${index+2} 栏宽度`} aria-valuenow={Math.round(ratio*100)} className="column-resize" onPointerDown={event=>down(event,index)} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel} onLostPointerCapture={cancel}
       onKeyDown={event=>{if(event.key==='ArrowLeft'||event.key==='ArrowRight'){event.preventDefault();event.stopPropagation();const values=resizeRatios(current,index,(event.key==='ArrowLeft'?-1:1)*(event.shiftKey?.05:.02));if(values!==current)apply(values)}}}/>}
      {!live&&node.childCount<maxColumns&&<button type="button" className="column-add" aria-label={`在第 ${index+1} 栏后新增分栏`} title="新增分栏" onMouseDown={event=>event.preventDefault()} onClick={()=>add(index+1)}><Plus size={13}/></button>}
     </div>
     {live&&<output className="column-share" style={{left:labelLeft}}>{Math.round(ratio*100)}%</output>}
    </Fragment>
   })}
  </div>}
 </NodeViewWrapper>
}
