import {useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode} from 'react'
import {sidebarSizing as sizing} from './sidebarSizing'

type Props = {mode: 'writing' | 'monitor'; open: boolean; compact: boolean; children: ReactNode}
type Drag = {id: number; x: number; width: number}

function readWidth(key: string) {
  try {
    const value = Number(localStorage.getItem(key))
    if (value > 0 && Number.isFinite(value)) return value
  } catch {}
}

// Keep live resize updates local to the panel, outside the editor and dashboard render paths.
export function WorkspaceSidebar({mode, open, compact, children}: Props) {
  const panel = useRef<HTMLElement>(null)
  const drag = useRef<Drag | null>(null)
  const key = `mws-${mode}-${compact ? 'drawer' : 'sidebar'}-width`
  const [preferred, setPreferred] = useState(() => readWidth(key))
  const [preview, setPreview] = useState<number>()
  const [viewport, setViewport] = useState(window.innerWidth)

  const cancel = () => {
    drag.current = null
    setPreview(undefined)
  }
  // A drawer can close mid-gesture, before capture is released.
  useLayoutEffect(cancel, [open, compact])
  useLayoutEffect(() => {
    setPreferred(readWidth(key))
    if (!compact) return
    const measure = () => setViewport(window.innerWidth)
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [key, compact])

  // Keep the backdrop reachable with one finger on the narrow-screen drawer.
  const max = compact ? Math.min(380, Math.max(0, viewport - 40)) : sizing.max
  const min = Math.min(sizing.min, max)
  const clamp = (value: number) => Math.max(min, Math.min(max, value))
  const width = clamp(preview ?? preferred ?? (compact ? max : sizing.initial))
  const commit = (value?: number) => {
    const next = value === undefined ? undefined : clamp(value)
    setPreferred(next)
    try {
      if (next === undefined) localStorage.removeItem(key)
      else localStorage.setItem(key, String(next))
    } catch {}
  }
  const writing = mode === 'writing'
  const style = {width, marginLeft: open ? 0 : -width, '--sidebar-motion': sizing.transition} as CSSProperties
  return (
    <aside ref={panel} id="workspace-sidebar" className={`sidebar workspace-sidebar ${writing ? 'writing-sidebar' : 'monitor-sidebar-wrap'}`}
      inert={!open} aria-hidden={!open} style={style}>
      {children}
      {open && max > min && (
        <div role="separator" tabIndex={0} className="workspace-sidebar-resize"
          aria-label={writing ? '调整写作侧栏宽度' : '调整监控侧栏宽度'} aria-orientation="vertical" aria-controls="workspace-sidebar"
          aria-valuemin={min} aria-valuemax={max} aria-valuenow={width}
          title="拖动调整侧栏宽度，双击恢复默认" data-resizing={preview !== undefined}
          onPointerDown={event => {
            if (!event.isPrimary || event.button !== 0 || drag.current) return
            event.preventDefault()
            event.currentTarget.setPointerCapture(event.pointerId)
            const base = panel.current!.getBoundingClientRect().width
            drag.current = {id: event.pointerId, x: event.clientX, width: base}
            setPreview(base)
          }}
          onPointerMove={event => {
            const start = drag.current
            if (start?.id === event.pointerId) setPreview(start.width + event.clientX - start.x)
          }}
          onPointerUp={event => {
            const start = drag.current
            if (start?.id !== event.pointerId) return
            if (start.x !== event.clientX) commit(start.width + event.clientX - start.x)
            cancel()
          }}
          onPointerCancel={cancel}
          onLostPointerCapture={cancel}
          onDoubleClick={() => commit()}
          onKeyDown={event => {
            switch (event.key) {
              case 'ArrowLeft': commit(width - sizing.step); break
              case 'ArrowRight': commit(width + sizing.step); break
              case 'Home': commit(min); break
              case 'End': commit(max); break
              case 'Enter': commit(); break
              default: return
            }
            event.preventDefault()
          }}
        />
      )}
    </aside>
  )
}
