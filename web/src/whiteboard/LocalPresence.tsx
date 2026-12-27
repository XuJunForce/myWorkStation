import {useEffect,useRef,useState,type RefObject} from 'react'
import {uid,type Point} from './model'
import {screen,world,type View} from './render'

// Broadcast only coordinates, scoped to this block and browser origin. A
// second window never needs the document contents to paint a pointer.
type Cursor=Point&{id:string;seen:number}
export function LocalPresence({canvas,board,view}:{canvas:RefObject<SVGSVGElement|null>;board:string;view:View}){
  const [others,setOthers]=useState<Cursor[]>([])
  const current=useRef(view)
  current.current=view
  useEffect(()=>{
    const element=canvas.current
    if(!element||!('BroadcastChannel' in window))return
    const channel=new BroadcastChannel('mws-local-board:'+board)
    const id=uid()
    let last=0,active=false
    const move=(e:PointerEvent)=>{
      if(e.pointerType==='touch'||performance.now()-last<30)return
      last=performance.now();active=true
      const r=element.getBoundingClientRect()
      channel.postMessage({id,...world(current.current,{x:e.clientX-r.left,y:e.clientY-r.top})})
    }
    const leave=()=>{if(active){channel.postMessage({id});active=false}}
    channel.onmessage=({data})=>{
      if(!data||typeof data.id!=='string'||data.id===id)return
      setOthers(old=>{
        const next=old.filter(c=>c.id!==data.id)
        if(Number.isFinite(data.x)&&Number.isFinite(data.y))next.push({x:data.x,y:data.y,id:data.id,seen:Date.now()})
        return next.slice(-12)
      })
    }
    const tick=window.setInterval(()=>setOthers(items=>items.length?items.filter(v=>Date.now()-v.seen<12000):items),3000)
    element.addEventListener('pointermove',move);element.addEventListener('pointerleave',leave)
    window.addEventListener('blur',leave)
    return ()=>{
      clearInterval(tick)
      element.removeEventListener('pointermove',move);element.removeEventListener('pointerleave',leave)
      window.removeEventListener('blur',leave)
      leave();channel.close()
    }
  },[board,canvas])
  return <>{others.map(other=>{
    const p=screen(view,other)
    return <div className="wb-other-window" key={other.id} style={{left:p.x,top:p.y}}>
      <svg width="18" height="20" viewBox="0 0 18 20" aria-hidden="true"><path d="M1 1 17 12 9 12 4 19 Z" fill="currentColor" stroke="#fff"/></svg>
      <span>本机窗口</span>
    </div>
  })}</>
}

