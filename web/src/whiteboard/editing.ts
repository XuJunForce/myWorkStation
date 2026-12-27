import {clamp,MAX_CHARS,type Item,type Point} from './model'
import {cellBox,fitText,lineHeight,textBounds,wrap} from './drawing'
import type {Index} from './geometry'
import type {TextEdit} from './render'
import type {Operation} from './SelectionTools'

export function cellAt(n:Item,p:Point):[number,number]{
  if(!n.cells)return [0,0]
  return [clamp(Math.floor((p.y-n.y)/n.h*n.cells.length),0,n.cells.length-1),
    clamp(Math.floor((p.x-n.x)/n.w*n.cells[0].length),0,n.cells[0].length-1)]
}
export function editValue(n:Item,edit:TextEdit){
  return edit.row!==undefined?n.cells?.[edit.row]?.[edit.col||0]||'':n.text
}
export function editBounds(n:Item,edit:TextEdit,map:Index){
  if(edit.row!==undefined&&n.cells){
    const b=cellBox(n,edit.row,edit.col||0)
    return {...b,x:b.x+5,w:Math.max(1,b.w-10)}
  }
  if(n.kind==='line'){
    const b=textBounds(n,map)
    return {...b,x:b.x+b.w/2-Math.max(80,b.w/2),w:Math.max(b.w,160)}
  }
  return textBounds(n,map)
}
export function editText(n:Item,edit:TextEdit,text:string){
  if(edit.row!==undefined&&n.cells){
    const cells=n.cells.map((row,r)=>row.map((value,c)=>r===edit.row&&c===edit.col?text.slice(0,1000):value))
    if(n.kind==='swimlane')return {...n,cells}
    const count=wrap(n,text,Math.max(1,n.w/cells[0].length-12)).length
    const h=Math.max(n.h,(count*lineHeight(n)+12)*cells.length)
    return {...n,cells,h}
  }
  return fitText({...n,text:text.slice(0,MAX_CHARS)},edit.fresh||n.kind==='mind')
}
export function tableOp(n:Item,cell:[number,number],op:Operation):Item{
  if(!n.cells)return n
  const rows=n.cells.length,cols=n.cells[0].length
  const cells=n.cells.map(row=>[...row])
  const r=clamp(cell[0],0,rows-1),c=clamp(cell[1],0,cols-1)
  if(op==='row'&&rows<40)cells.splice(r+1,0,Array(cols).fill(''))
  if(op==='column'&&cols<24)cells.forEach(row=>row.splice(c+1,0,''))
  if(op==='deleteRow'&&rows>1)cells.splice(r,1)
  if(op==='deleteColumn'&&cols>1)cells.forEach(row=>row.splice(c,1))
  return {...n,cells,w:n.w/cols*cells[0].length,h:n.h/rows*cells.length}
}
export function copyStyle(n:Item){
  const {fill,color,stroke,dash,weight,font,align,bold,italic,underline,strike,vertical,opacity}=n
  return {fill,color,stroke,dash,weight,font,align,bold,italic,underline,strike,vertical,opacity}
}
export function stack(items:Item[],selected:Set<string>,op:Operation){
  const front=op==='front'||op==='up'
  if(op==='back'||op==='front'){
    const other=items.filter(n=>!selected.has(n.id)),group=items.filter(n=>selected.has(n.id))
    return front?[...other,...group]:[...group,...other]
  }
  const result=items.slice()
  const step=front?1:-1
  for(let i=front?items.length-2:1;front?i>=0:i<items.length;i-=step){
    if(selected.has(result[i].id)&&!selected.has(result[i+step].id)){
      const swap=result[i];result[i]=result[i+step];result[i+step]=swap
    }
  }
  return result
}
export function searchItems(items:Item[],query:string){
  const q=query.trim().toLowerCase()
  return q?items.filter(n=>[n.text,...n.cells?.flat()||[]].some(t=>t.toLowerCase().includes(q))):[]
}
export function replaceItems(items:Item[],ids:Set<string>,query:string,value:string){
  const escaped=query.trim().replace(/[.*+?^$(){}|[\]\\]/g,'\\$&')
  if(!escaped)return items
  const exp=new RegExp(escaped,'gi')
  const change=(t:string)=>t.replace(exp,()=>value).slice(0,MAX_CHARS)
  return items.map(n=>{
    if(!ids.has(n.id)||n.locked)return n
    const text=change(n.text)
    return fitText({...n,text,cells:n.cells?.map(row=>row.map(t=>change(t).slice(0,1000)))})
  })
}
