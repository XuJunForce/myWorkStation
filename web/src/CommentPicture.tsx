import {useRef,useState,type PointerEvent} from 'react'
import {Undo2,X} from 'lucide-react'
import {WritingDialog} from './WritingDialog'

// Normalized coordinates let the same annotation fit a thumbnail and full view.
// The uploaded file is kept intact, even when the draft is edited repeatedly.
export type PictureRegion={x:number;y:number;w:number;h:number}
type Point={x:number;y:number}
const clamp=(n:number,max=1,min=0)=>Math.min(max,Math.max(min,n))
export function validRegions(value?:PictureRegion[]){
 return value===undefined||Array.isArray(value)&&value.every(r=>r&&[r.x,r.y,r.w,r.h].every(v=>Number.isFinite(v)&&v>=0&&v<=1)&&
  r.w>0&&r.h>0&&r.x+r.w<=1.00001&&r.y+r.h<=1.00001)
}

export function CommentPicture({src,alt,regions=[]}:{src:string;alt:string;regions?:PictureRegion[]}){
 return <span className="discussion-picture">
  <img src={src} alt={alt} draggable={false}/>
  {regions.map(({x,y,w,h},i)=><span key={i} className="picture-region" aria-hidden="true"
   style={{left:x*100+'%',top:y*100+'%',width:w*100+'%',height:h*100+'%'}}/>)}
 </span>
}

function point(e:PointerEvent<HTMLDivElement>):Point{
 const r=e.currentTarget.getBoundingClientRect()
 return {x:clamp((e.clientX-r.left)/r.width),y:clamp((e.clientY-r.top)/r.height)}
}
const box=(a:Point,b:Point)=>({x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),w:Math.abs(a.x-b.x),h:Math.abs(a.y-b.y)})

export function CommentPictureEditor({src,initial=[],onCancel,onSave}:{
 src:string;initial?:PictureRegion[];onCancel:()=>void;onSave:(regions:PictureRegion[])=>void
}){
 const [marks,setMarks]=useState(initial)
 const [live,setLive]=useState<PictureRegion>()
 const drag=useRef<{id:number;origin:Point}|null>(null)
 const reset=()=>{drag.current=null;setLive(undefined)}
 const undo=()=>setMarks(items=>items.slice(0,-1))
 return <WritingDialog className="discussion-annotate" label="框选评论" onClose={onCancel}>
  <header><strong>框选评论</strong>
   <button type="button" aria-label="关闭框选" onClick={onCancel}><X size={18}/></button>
  </header>
  <div className="discussion-annotate-stage">
   <div tabIndex={0} role="group" aria-label="框选图片区域"
    aria-description="按回车添加选框。方向键平移最后一个框，按住 Shift 并使用方向键调整大小。"
    onPointerDown={event=>{
     if(event.button!==0||drag.current)return
     event.preventDefault()
     event.currentTarget.focus()
     event.currentTarget.setPointerCapture(event.pointerId)
     drag.current={id:event.pointerId,origin:point(event)}
    }}
    onPointerMove={event=>{if(drag.current?.id===event.pointerId)setLive(box(drag.current.origin,point(event)))}}
    onPointerUp={event=>{
     if(drag.current?.id!==event.pointerId)return
     const rect=box(drag.current.origin,point(event))
     if(rect.w>.01&&rect.h>.01)setMarks(items=>[...items,rect])
     reset()
    }}
    onPointerCancel={reset} onLostPointerCapture={reset}
    onKeyDown={event=>{
     if(event.key==='Enter'||event.key===' '){
      event.preventDefault()
      setMarks(items=>[...items,{x:.35,y:.35,w:.3,h:.3}])
     }
     if(event.key==='Backspace'||(event.ctrlKey||event.metaKey)&&event.code==='KeyZ'){event.preventDefault();undo()}
     if(!event.key.startsWith('Arrow')||!marks.length)return
     event.preventDefault()
     const x=event.key==='ArrowLeft'?-.02:event.key==='ArrowRight'?.02:0
     const y=event.key==='ArrowUp'?-.02:event.key==='ArrowDown'?.02:0
     const r=marks[marks.length-1]
     const next=event.shiftKey?{...r,w:clamp(r.w+x,1-r.x,.01),h:clamp(r.h+y,1-r.y,.01)}:
      {...r,x:clamp(r.x+x,1-r.w),y:clamp(r.y+y,1-r.h)}
     setMarks([...marks.slice(0,-1),next])
    }}>
    <CommentPicture src={src} alt="待标注图片" regions={live?[...marks,live]:marks}/>
   </div>
  </div>
  <p role="status">{marks.length?'已框选 '+marks.length+' 处':'在图片上拖动，可连续框选多处'}</p>
  <footer>
   <button type="button" disabled={!marks.length} title="撤销框选" aria-label="撤销框选" onClick={undo}><Undo2 size={16}/></button>
   <button type="button" disabled={!marks.length} onClick={()=>setMarks([])}>清空</button>
   <button type="button" onClick={onCancel}>取消</button>
   <button type="button" className="writing-primary" onClick={()=>onSave(marks)}>完成</button>
  </footer>
 </WritingDialog>
}
