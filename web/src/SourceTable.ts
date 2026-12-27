import {Extension,Mark} from '@tiptap/core'
import {StickyTableView} from './StickyTableView'
import {Table,TableCell,TableHeader,TableRow} from '@tiptap/extension-table'
import {Fragment} from '@tiptap/pm/model'
import {TextSelection} from '@tiptap/pm/state'
import {CellSelection,TableMap,addColumn,addRow,cellAround} from '@tiptap/pm/tables'
import {closeHistory} from '@tiptap/pm/history'
import type {Editor} from '@tiptap/core'
import type {Node as PMNode} from '@tiptap/pm/model'
// Quiet.md core/palette.rs: names are stored, theme colors are resolved at render time.
export const cellColors=[null,'light-gray','light-red','light-orange','light-yellow','light-green','light-blue','light-purple','medium-gray','gray','red','orange','yellow','green','blue','purple'] as const
export const colorNames:Record<string,string>={gray:'灰色',red:'红色',orange:'橙色',yellow:'黄色',green:'绿色',blue:'蓝色',purple:'紫色','medium-gray':'中灰色'}
export const colorLabel=(name:string|null)=>!name?'无颜色':(name.startsWith('light-')?'浅'+colorNames[name.slice(6)]:colorNames[name])||name
export const backgroundVar=(name:string)=>'--background-'+(['red','orange','yellow','green','blue','purple'].includes(name)?'medium-':'')+name
const named=(value:string|null)=>{const name=value?.startsWith('medium-')&&value!=='medium-gray'?value.slice(7):value;return cellColors.includes(name as typeof cellColors[number])?name:null}
const cellAttrs=()=>({bg:{default:null,parseHTML:(el:HTMLElement)=>named(el.getAttribute('data-cell-bg')||el.getAttribute('background-color')),renderHTML:(attrs:Record<string,unknown>)=>attrs.bg?{'data-cell-bg':attrs.bg,style:`background-color:var(${backgroundVar(String(attrs.bg))})`}:{}},valign:{default:null,parseHTML:(el:HTMLElement)=>['middle','bottom'].includes(el.getAttribute('data-cell-valign')||el.style.verticalAlign)?el.getAttribute('data-cell-valign')||el.style.verticalAlign:null,renderHTML:(attrs:Record<string,unknown>)=>attrs.valign?{'data-cell-valign':attrs.valign,style:`vertical-align:${attrs.valign}`}:{}}})
export const SourceTableCell=TableCell.extend({addAttributes(){return {...this.parent?.(),...cellAttrs()}}})
export const SourceTableHeader=TableHeader.extend({addAttributes(){return {...this.parent?.(),...cellAttrs()}}})
export const SourceTextColor=Mark.create({name:'sourceTextColor',addAttributes(){return {color:{default:null,parseHTML:el=>['gray','red','orange','yellow','green','blue','purple'].includes(el.getAttribute('data-text-color')||'')?el.getAttribute('data-text-color'):null,renderHTML:attrs=>attrs.color?{'data-text-color':attrs.color,style:`color:var(--color-${attrs.color})`}:{}},highlight:{default:null,parseHTML:el=>named(el.getAttribute('data-text-highlight')),renderHTML:attrs=>attrs.highlight?{'data-text-highlight':attrs.highlight,style:`background-color:var(--highlight-${attrs.highlight})`}:{}}}},parseHTML(){return [{tag:'span[data-text-color]'},{tag:'span[data-text-highlight]'}]},renderHTML({HTMLAttributes}){return ['span',HTMLAttributes,0]}})
const defaultColumnWidth=100

export function insertTableLine(editor:Editor,pos:number,columns:boolean,index:number){
 const {state,view}=editor
 const table=state.doc.nodeAt(pos)
 if(!editor.isEditable||table?.type.name!=='table')return
 const map=TableMap.get(table),tableStart=pos+1
 const rect={map,table,tableStart,left:0,right:map.width,top:0,bottom:map.height}
 const tr=(columns?addColumn:addRow)(closeHistory(state.tr),rect,index)
 const updated=tr.doc.nodeAt(pos)!,next=TableMap.get(updated)
 if(columns){
  const offsets=new Set(Array.from({length:next.height},(_,row)=>next.map[row*next.width+index]))
  for(const offset of offsets){
   const cell=updated.nodeAt(offset)!,first=next.findCell(offset).left
   const widths=cell.attrs.colwidth?.slice()??Array<number>(cell.attrs.colspan).fill(0)
   widths[index-first]=defaultColumnWidth
   tr.setNodeMarkup(tableStart+offset,undefined,{...cell.attrs,colwidth:widths})
  }
 }
 const cell=tableStart+next.map[columns?index:index*next.width]
 const caret=TextSelection.findFrom(tr.doc.resolve(cell),1,true)
 if(caret)tr.setSelection(caret)
 view.dispatch(tr.scrollIntoView())
 view.focus()
}

const SourceTable=Table.extend({
 addCommands(){
  const commands=this.parent!()
  return {...commands,insertTable:({rows=3,cols=3,withHeaderRow=false}={})=>({tr,dispatch,editor})=>{
   if(!dispatch)return true
   const {table,tableRow,tableCell,tableHeader,paragraph}=editor.schema.nodes
   const node=table.create(null,Array.from({length:rows},(_,row)=>tableRow.create(null,
    Array.from({length:cols},()=>((row===0&&withHeaderRow)?tableHeader:tableCell).createAndFill({colwidth:[defaultColumnWidth]})!),
   )))
   const from=tr.selection.from
   const step=tr.steps.length
   tr.replaceSelectionWith(node)
   const end=tr.mapping.slice(step).map(from)
   const $end=tr.doc.resolve(end)
   if($end.nodeBefore?.type===table){
    if(!$end.nodeAfter?.isTextblock&&$end.parent.canReplaceWith($end.index(),$end.index(),paragraph))tr.insert(end,paragraph.create())
    tr.setSelection(TextSelection.near(tr.doc.resolve(end-node.nodeSize+1),1))
   }else tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(from+1,tr.doc.content.size)),1))
   tr.scrollIntoView()
   return true
  }}
 },
 addKeyboardShortcuts(){
  const stepCell=(forward:boolean)=>{
   const {state,view,isEditable}=this.editor
   const selection=state.selection
   const current=selection instanceof CellSelection?selection.$anchorCell:cellAround(selection.$head)
   if(!isEditable||!current)return false
   const table=current.node(-1),tableStart=current.start(-1),map=TableMap.get(table)
   const cells=[...new Set(map.map)]
   const index=cells.indexOf(current.pos-tableStart)
   let next=cells[index+(forward?1:-1)]
   const tr=state.tr
   if(next===undefined&&forward){
    addRow(closeHistory(tr),{map,table,tableStart,left:0,right:map.width,top:0,bottom:map.height},map.height)
    const updated=TableMap.get(tr.doc.nodeAt(tableStart-1)!)
    next=updated.map[map.height*updated.width]
   }
   if(next!==undefined){
    const pos=tableStart+next,end=pos+tr.doc.nodeAt(pos)!.nodeSize-1
    const caret=TextSelection.findFrom(tr.doc.resolve(end),-1,true)
    if(caret)view.dispatch(tr.setSelection(caret).scrollIntoView())
   }
   return true
  }
  const clearCells=()=>{
   const {state,view,isEditable}=this.editor
   if(!isEditable||!(state.selection instanceof CellSelection))return false
   const tr=closeHistory(state.tr)
   state.selection.forEachCell((cell,pos)=>{
    const blank=Fragment.from(state.schema.nodes.paragraph.create())
    if(!cell.content.eq(blank))tr.replaceWith(tr.mapping.map(pos+1),tr.mapping.map(pos+cell.nodeSize-1),blank)
   })
   if(tr.docChanged)view.dispatch(tr)
   return true
  }
  return {
   Tab:()=>stepCell(true),'Shift-Tab':()=>stepCell(false),
   Backspace:clearCells,Delete:clearCells,'Mod-Backspace':clearCells,'Mod-Delete':clearCells,
   Escape:()=>{
    const {state,view}=this.editor
    if(!(state.selection instanceof CellSelection))return false
    const anchor=TextSelection.findFrom(state.selection.$anchorCell,1,true)
    if(anchor)view.dispatch(state.tr.setSelection(anchor))
    return true
   },
  }
 },
})
export const SourceTables=Extension.create({name:'sourceTables',addExtensions(){return [SourceTable.configure({resizable:true,cellMinWidth:50,View:StickyTableView}),SourceTableCell,SourceTableHeader,TableRow,SourceTextColor]}})
export function tableAtSelection(editor:Editor):{node:PMNode;pos:number;start:number;map:TableMap}|null{const {$from}=editor.state.selection;for(let d=$from.depth;d>0;d--)if($from.node(d).type.name==='table'){const node=$from.node(d);return {node,pos:$from.before(d),start:$from.start(d),map:TableMap.get(node)}}return null}
export function tableCells(editor:Editor){const s=editor.state.selection;const result:{node:PMNode;pos:number}[]=[];if(s instanceof CellSelection)s.forEachCell((node,pos)=>result.push({node,pos}));else {const t=tableAtSelection(editor);if(t){for(let d=s.$from.depth;d>0;d--)if(['tableCell','tableHeader'].includes(s.$from.node(d).type.name)){result.push({node:s.$from.node(d),pos:s.$from.before(d)});break}}}return result}
export function setTableCellAttribute(editor:Editor,key:string,value:unknown){if(!editor.isEditable)return;const tr=editor.state.tr;for(const {pos,node} of tableCells(editor))tr.setNodeMarkup(pos,undefined,{...node.attrs,[key]:value});editor.view.dispatch(tr);editor.view.focus()}
export function distributeTable(editor:Editor){if(!editor.isEditable)return;const t=tableAtSelection(editor);if(!t)return;const element=editor.view.nodeDOM(t.pos) as HTMLElement|null,table=element?.matches('table')?element:element?.querySelector('table');const width=Math.max(50,Math.round((table?.getBoundingClientRect().width||t.map.width*120)/t.map.width));const tr=editor.state.tr;t.node.descendants((node,offset)=>{if(['tableCell','tableHeader'].includes(node.type.name))tr.setNodeMarkup(t.start+offset,undefined,{...node.attrs,colwidth:Array(node.attrs.colspan||1).fill(width)})});editor.view.dispatch(tr);editor.view.focus()}
// Preserve the other attribute on each individual run, including mixed selections.
export function colorSelectedText(editor:Editor,key:'color'|'highlight'|'both',value:string|null){
 if(!editor.isEditable)return
 const {selection,schema,storedMarks,doc}=editor.state
 const type=schema.marks.sourceTextColor
 const tr=closeHistory(editor.state.tr)
 const updated=(marks:typeof selection.$from.parent.marks)=>{
  const attrs=key==='both'?{}:{...type.isInSet(marks)?.attrs,[key]:value}
  return attrs.color||attrs.highlight?type.create(attrs):null
 }
 if(selection instanceof TextSelection&&selection.empty){
  if(!selection.$from.parent.type.allowsMarkType(type))return
  const mark=updated(storedMarks||selection.$from.marks())
  tr.removeStoredMark(type)
  if(mark)tr.addStoredMark(mark)
 }else for(const {$from,$to} of selection.ranges){
  doc.nodesBetween($from.pos,$to.pos,(node,pos,parent)=>{
   if(!node.isText||!parent?.type.allowsMarkType(type)||node.marks.some(m=>m.type.excludes(type)&&m.type!==type))return
   const from=Math.max(pos,$from.pos),to=Math.min(pos+node.nodeSize,$to.pos)
   const previous=type.isInSet(node.marks),mark=updated(node.marks)
   if(from>=to||(!previous&&!mark)||(mark&&previous?.eq(mark)))return
   tr.removeMark(from,to,type)
   if(mark)tr.addMark(from,to,mark)
  })
 }
 if(tr.docChanged||tr.storedMarksSet)editor.view.dispatch(tr)
 editor.view.focus()
}
