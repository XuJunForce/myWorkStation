import {useEffect,useRef,useState,type PointerEvent} from 'react'
import type {Panel} from './Controls'

// Hover briefly to preview. A click, keyboard activation or touch keeps the
// menu open, including while the pointer crosses the gap between surfaces.
export function useHoverMenu(panel:Panel,menu:'settings'|'zoom',show:(next:Panel)=>void){
  const timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined)
  const [preview,setPreview]=useState(false)
  const stop=()=>clearTimeout(timer.current)
  useEffect(()=>{
    if(panel!==menu)setPreview(false)
    return stop
  },[panel,menu])
  const enter=(e:PointerEvent)=>{
    stop()
    if(!panel&&e.pointerType==='mouse')timer.current=setTimeout(()=>{
      setPreview(true)
      show(menu)
    },220)
  }
  const leave=()=>{
    stop()
    if(preview)timer.current=setTimeout(()=>{setPreview(false);show(null)},240)
  }
  const pin=()=>{stop();setPreview(false)}
  const toggle=()=>{
    pin()
    show(panel===menu&&!preview?null:menu)
  }
  return {preview,pin,toggle,trigger:{onPointerEnter:enter,onPointerLeave:leave},content:{onPointerEnter:stop,onPointerLeave:leave}}
}
