// Quiet.md table.rs::table_drop_at / core table_ops.rs::table_move_selected.
// Reorder a whole strip in one transaction; a merged cell may never be split.
import type {Node as PMNode} from '@tiptap/pm/model'
import type {Editor} from '@tiptap/core'
import {CellSelection,TableMap} from '@tiptap/pm/tables'
import {closeHistory} from '@tiptap/pm/history'
export function tableBoundaryOpen(table:PMNode,cols:boolean,at:number){const map=TableMap.get(table),n=cols?map.width:map.height;if(at<=0||at>=n)return at===0||at===n;for(let k=0;k<(cols?map.height:map.width);k++){const before=map.map[cols?k*map.width+at-1:(at-1)*map.width+k],after=map.map[cols?k*map.width+at:at*map.width+k];if(before===after)return false}return true}
export function reorderTableLines(table:PMNode,cols:boolean,a:number,b:number,to:number){
 const map=TableMap.get(table),n=cols?map.width:map.height;if(a<0||b<a||b>=n||to<0||to>n||to>=a&&to<=b+1||![a,b+1,to].every(i=>tableBoundaryOpen(table,cols,i)))return null
 const order=Array.from({length:n},(_,i)=>i),moving=order.splice(a,b-a+1),at=to<a?to:to-moving.length;order.splice(at,0,...moving);const position=new Map(order.map((old,index)=>[old,index]))
 const headerRow=Array.from({length:table.firstChild!.childCount},(_,i)=>table.firstChild!.child(i)).every(cell=>cell.type.name==='tableHeader'),headerCol=Array.from({length:table.childCount},(_,i)=>table.child(i).firstChild?.type.name==='tableHeader').every(Boolean)
 const rows:{col:number;cell:PMNode}[][]=Array.from({length:map.height},()=>[])
 for(const offset of new Set(map.map)){const cell=table.nodeAt(offset)!,r=map.findCell(offset),old=cols?r.left:r.top,span=cols?r.right-r.left:r.bottom-r.top,start=position.get(old)!;for(let j=1;j<span;j++)if(position.get(old+j)!==start+j)return null;const row=cols?r.top:start,col=cols?start:r.left,kind=headerRow&&row===0||headerCol&&col===0?'tableHeader':'tableCell';const type=table.type.schema.nodes[kind];rows[row].push({col,cell:cell.type===type?cell:type.create(cell.attrs,cell.content,cell.marks)})}
 const node=table.type.create(table.attrs,rows.map((cells,r)=>table.child(cols?r:order[r]).type.create(table.child(cols?r:order[r]).attrs,cells.sort((x,y)=>x.col-y.col).map(x=>x.cell))),table.marks)
 if(TableMap.get(node).problems?.length)return null
 return {node,from:at,to:at+moving.length-1}
}
export function moveTableLines(editor:Editor,pos:number,cols:boolean,a:number,b:number,to:number){if(!editor.isEditable)return false;const table=editor.state.doc.nodeAt(pos);if(!table||table.type.name!=='table')return false;const result=reorderTableLines(table,cols,a,b,to);if(!result)return false;const tr=closeHistory(editor.state.tr).replaceWith(pos,pos+table.nodeSize,result.node),map=TableMap.get(result.node),start=pos+1,$a=tr.doc.resolve(start+map.map[cols?result.from:result.from*map.width]),$b=tr.doc.resolve(start+map.map[cols?(map.height-1)*map.width+result.to:result.to*map.width+map.width-1]);tr.setSelection(cols?CellSelection.colSelection($a,$b):CellSelection.rowSelection($a,$b));editor.view.dispatch(tr);editor.view.focus();return true}
