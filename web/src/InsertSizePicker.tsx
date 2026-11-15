import {useState} from 'react'
import './insertSizePicker.css'

// Quiet.md overlays.rs::size_picker: table 9×9, columns 1×5 (one column disabled).
export function InsertSizePicker({kind,anchor,onPick}:{kind:'table'|'columns';anchor:{left:number;right:number;top:number;height:number};onPick:(rows:number,cols:number)=>void}){
 const [pick,setPick]=useState<[number,number]>([0,0]),table=kind==='table',rows=table?9:1,cols=table?9:5,width=table?314:196,height=table?348:164
 const left=anchor.right+width<=innerWidth-8?anchor.right:Math.max(8,anchor.left-width),top=Math.max(8,Math.min(anchor.top+anchor.height/2-height/2,innerHeight-height-8))
 return <div className="insert-size-picker" role="dialog" aria-label={table?'选择表格尺寸':'选择栏数'} style={{left,top,width}} onMouseDown={e=>e.preventDefault()}>
  <div className="insert-size-title"><span>{table?'插入支持富文本的表格':'选择栏数'}</span><span>{pick[0]&&(table||pick[1]>1)?table?`${pick[1]} x ${pick[0]}`:pick[1]:''}</span></div>
  <div className={'insert-size-grid '+(table?'table':'columns')} style={{gridTemplateColumns:`repeat(${cols},minmax(0,1fr))`}} onMouseLeave={()=>setPick([0,0])}>
   {Array.from({length:rows*cols},(_,index)=>{const r=Math.floor(index/cols)+1,c=index%cols+1,disabled=!table&&c===1;return <button key={index} aria-label={table?`${r} 行 ${c} 列`:`${c} 栏`} aria-disabled={disabled} className={(disabled?'unavailable':r<=pick[0]&&c<=pick[1]?'picked':'')} onMouseEnter={()=>setPick([r,c])} onMouseDown={e=>{e.preventDefault();if(!disabled)onPick(r,c)}}/>})}
  </div>
 </div>
}
