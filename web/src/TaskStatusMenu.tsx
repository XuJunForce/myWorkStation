import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import type { AgentTask, TaskStatus } from './agentWorkspaceApi'
import { BOARD_COLUMNS, boardColumn, canMoveTask, stateLabel, taskStatusAction, type BoardStatus } from './taskStatus'

type Props = {
  label: string
  value?: TaskStatus
  disabled?: boolean
  className?: string
  placeholder?: string
  initialOnly?: boolean
  canSelect?: (status: BoardStatus) => boolean
  onSelect: (status: BoardStatus) => unknown
}

// Keep focus on the combobox. The top layer lets the list extend beyond a
// short card, a scrolled task drawer or the bottom of a native dialog.
export function TaskStatusMenu({ label, value, disabled, className = '', placeholder, initialOnly, canSelect, onSelect }: Props) {
  const menuId = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [cursor, setCursor] = useState<BoardStatus>()
  const selected = value && boardColumn(value)
  const options = BOARD_COLUMNS.filter(({ status }) => !initialOnly || (status !== 'done' && status !== 'closed'))
  const available = (status: BoardStatus) => status === value || !canSelect || canSelect(status)
  const enabled = options.map(c => c.status).filter(available)
  const locked = disabled || saving || !enabled.length

  // A live update can change the selection in another view. Dismiss stale
  // choices without replacing the button a keyboard user is focused on.
  useLayoutEffect(() => { setOpen(false); setCursor(undefined) }, [value])

  useLayoutEffect(() => {
    if (!open) return
    if (locked) { setOpen(false); return }
    const el = list.current!
    const button = trigger.current!
    el.showPopover?.()
    const place = () => {
      const bounds = button.getBoundingClientRect()
      const below = window.innerHeight - bounds.bottom - 12
      const above = bounds.top - 12
      const top = below >= el.offsetHeight || below >= above
        ? bounds.bottom + 4 : bounds.top - el.offsetHeight - 4
      el.style.left = Math.max(8, Math.min(bounds.left, window.innerWidth - el.offsetWidth - 8)) + 'px'
      el.style.top = Math.max(8, Math.min(top, window.innerHeight - el.offsetHeight - 8)) + 'px'
    }
    place()
    const outside = (event: Event) => {
      if (event.target instanceof Node && (el.contains(event.target) || button.contains(event.target))) return
      setOpen(false)
    }
    window.addEventListener('resize', place)
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('scroll', outside, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('scroll', outside, true)
      if (el.isConnected && el.hidePopover) el.hidePopover()
    }
  }, [open, locked])
  useLayoutEffect(() => {
    if (open && cursor) document.getElementById(menuId + cursor)?.scrollIntoView({ block: 'nearest' })
  }, [cursor, open, menuId])

  async function pick(status: BoardStatus) {
    if (locked || !available(status)) return
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
    if (value === status) return
    setSaving(true)
    try { await onSelect(status) } finally { setSaving(false) }
  }
  function keyDown(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.key === 'Tab') { setOpen(false); return }
    if (locked) return
    if (e.key === 'Escape') {
      if (open) { e.preventDefault(); e.stopPropagation(); setOpen(false) }
      return
    }
    if (!['Enter', ' ', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
    e.preventDefault()
    e.stopPropagation()
    const current = (open && cursor) || selected
    if (e.key === 'Enter' || e.key === ' ') {
      if (open && current) void pick(current)
      else { setCursor(selected || enabled[0]); setOpen(true) }
      return
    }
    const index = current ? enabled.indexOf(current) : -1
    const reverse = e.key === 'ArrowUp'
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? enabled.length - 1 :
      index < 0 ? (reverse ? enabled.length - 1 : 0) :
      (index + (reverse ? -1 : 1) + enabled.length) % enabled.length
    setOpen(true)
    setCursor(enabled[next])
  }
  return <>
    <button ref={trigger} type="button" role="combobox" className={`rc-state-trigger ${className} ${value ? 'rc-task-state '+value : ''}`}
      aria-label={label} aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? menuId : undefined}
      aria-activedescendant={open && cursor ? menuId + cursor : undefined}
      disabled={locked && !saving} aria-disabled={locked} aria-busy={saving || undefined}
      data-state={value} onKeyDown={keyDown} onBlur={() => setOpen(false)}
      onClick={e => {
        e.stopPropagation()
        if (locked) return
        // Keep keyboard navigation and Escape on the combobox even in browsers
        // that don't focus buttons on a pointer click.
        e.currentTarget.focus({ preventScroll: true })
        setCursor(undefined)
        setOpen(!open)
      }}>
      {value ? <><i aria-hidden="true"/>{stateLabel(value)}</> : placeholder}<ChevronDown size={12} aria-hidden="true"/>
    </button>
    {open && <div ref={list} id={menuId} role="listbox" aria-label={label} className="rc-status-list" popover="manual"
      onMouseDown={e => e.preventDefault()} onClick={e => e.stopPropagation()}>
      {options.map(({status, label}) => (
        <div key={status} role="option" id={menuId + status} aria-selected={status === selected}
          aria-disabled={!available(status)} data-active={status === cursor || undefined}
          onPointerMove={() => { if (available(status)) setCursor(status) }} onClick={() => void pick(status)}>
          {label}{selected === status && <Check size={16} aria-hidden="true"/>}
        </div>
      ))}
    </div>}
  </>
}

export function TaskStatusControl({ task, disabled, label = '任务状态', onTask, className }: {
  task: AgentTask
  disabled?: boolean
  label?: string
  className?: string
  onTask: (id: string, body: unknown) => Promise<boolean>
}) {
  return <TaskStatusMenu key={task.id} value={task.status} label={label} className={className}
    disabled={disabled} canSelect={status => canMoveTask(task, status)}
    onSelect={status => onTask(task.id, taskStatusAction(task, status))}/>
}
