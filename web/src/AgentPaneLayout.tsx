import { useEffect, useRef, useState, type UIEvent } from 'react'

/** Zero represents a responsive width, including after a double-click reset. */
export function usePaneWidth(key: string, max: number) {
  const [width, setWidth] = useState(() => {
    const stored = Number(localStorage.getItem(key))
    return stored >= 320 && stored <= max ? stored : 0
  })
  const resize = (value: number) => {
    const next = value ? Math.max(320, Math.min(max, Math.round(value))) : 0
    setWidth(next)
    try {
      if (next) localStorage.setItem(key, String(next))
      else localStorage.removeItem(key)
    } catch {}
  }
  return [width, resize] as const
}

// Work with the actual workspace, excluding both rails. Opening another panel
// never writes the temporarily reduced sizes back to the user's preferences.
export function paneLayout(space: number, thread: number | null, profile: number | null, dock: number | null, narrow = false) {
  const minChat = 336
  const minPane = 320
  const capacity = narrow ? 0 : Math.max(0, Math.floor((space - minChat) / minPane))
  const count = [thread,profile,dock].filter(v=>v!==null).length
  const foldThread = thread !== null && dock !== null && capacity < 2
  const overlayProfile = profile !== null && count - Number(foldThread) > capacity
  const overlay = capacity === 0
  const columns = Math.min(count,capacity)
  const automatic = columns <= 1 ? Math.min(435, Math.max(360, Math.round(space * .26))) :
    Math.round(space * (columns === 2 ? .22 : .20))
  let remaining = space - minChat - columns * minPane
  const size = (value:number|null, float:boolean) => {
    if (value === null) return 0
    if (float) return 435
    const w = Math.max(minPane,Math.min(minPane+remaining,value || automatic))
    remaining -= w-minPane
    return w
  }
  const rightWidth = foldThread ? 0 : size(thread,overlay)
  const profileWidth = size(profile,overlayProfile)
  const dockWidth = size(dock,overlay)
  return { rightWidth, profileWidth, dockWidth, foldThread, overlay, overlayProfile }
}

export function PaneSeparator({width, resize, label, max=840, className, testId}:{
  width: number
  resize: (w:number)=>void
  label: string
  max?: number
  className?: string
  testId?: string
}) {
  const drag = useRef<{x:number; width:number; pointer:number}|undefined>(undefined)
  return <button type="button" role="separator" tabIndex={0} aria-orientation="vertical" aria-label={label}
    aria-valuemin={320} aria-valuemax={max} aria-valuenow={width} title="拖动调整面板宽度，双击恢复默认"
    className={'rc-divider '+(className||'')} data-testid={testId}
    onDoubleClick={()=>resize(0)}
    onPointerDown={e=>{
      if (e.button!==0) return
      e.preventDefault()
      drag.current={x:e.clientX,width:e.currentTarget.parentElement?.clientWidth || width,pointer:e.pointerId}
      e.currentTarget.setPointerCapture(e.pointerId)
    }}
    onPointerMove={e=>{
      const state = drag.current
      if (state?.pointer===e.pointerId) resize(Math.max(320,state.width+state.x-e.clientX))
    }}
    onLostPointerCapture={()=>{drag.current=undefined}}
    onKeyDown={e=>{
      if (e.key==='ArrowLeft'||e.key==='ArrowRight') {
        e.preventDefault()
        resize(width+(e.shiftKey?40:12)*(e.key==='ArrowLeft'?1:-1))
      } else if (e.key==='Home'||e.key==='End') {
        e.preventDefault()
        resize(e.key==='Home'?320:max)
      }
    }}/>
}

export function useScrollThumbs() {
  const timers = useRef(new Map<HTMLElement,number>())
  useEffect(()=>{
    const active = timers.current
    return ()=>{ active.forEach(id=>window.clearTimeout(id)); active.clear() }
  },[])
  return (event:UIEvent) => {
    const el = event.target
    if (!(el instanceof HTMLElement)) return
    const active = timers.current
    if (!active.has(el)) el.dataset.scrolling = 'true'
    window.clearTimeout(active.get(el))
    active.set(el,window.setTimeout(()=>{
      delete el.dataset.scrolling
      active.delete(el)
    },650))
  }
}
