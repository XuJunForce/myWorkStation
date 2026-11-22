import React, { useState, useEffect, useRef, useMemo } from 'react'
import { createPortal } from 'react-dom'
import {
  Activity,
  Cpu,
  HardDrive,
  MemoryStick,
  Gauge,
  Fan,
  Zap,
  Sparkles,
  RefreshCw,
  Plus,
  LayoutGrid,
  Table2,
  Pencil,
  SlidersHorizontal,
  Trash2,
  PanelLeftClose,
  PanelLeftOpen,
  Bot,
  AlertTriangle,
  CheckCircle2,
  FolderPlus,
  X,
  ChevronDown,
  MoreHorizontal,
  GripVertical,
  Maximize2,
  RotateCcw,
  LineChart
} from 'lucide-react'
import './monitor.css'
import { MonitorSourceEditor, newMonitorSource, serializeMonitorSource, type MonitorSource, type MonitorSourceDraft } from './MonitorSourceEditor'

export const roundToTen = (v: number): number => Math.round(v / 10) * 10
export const clampWidth = (v: number): number => Math.max(240, Math.min(1400, roundToTen(v)))
export const clampHeight = (v: number): number => Math.max(160, Math.min(800, roundToTen(v)))

export type MonitorGroup = {
  id: string
  name: string
  icon?: string
  order: number
}

export type MonitorWidget = {
  id: string
  name: string
  group: string
  kind: string
  unit: string
  value: number
  min: number
  max: number
  warnAbove?: number
  warnBelow?: number
  source?: MonitorSource
  lastError?: string
  lastAttempt?: string
  manualValue?: number
  subtitle: string
  status: 'normal' | 'warning' | 'critical' | string
  sourceMode: 'live' | 'configured' | string
  updated: string
  history: number[]
  meta?: Record<string, string>
  order: number
}

export type MonitorSettings = {
  deepseekKeyMasked: string
  hasDeepseekKey: boolean
  refreshSeconds: number
}

export type MonitorBoard = {
  version: number
  groups: MonitorGroup[]
  widgets: MonitorWidget[]
  settings: MonitorSettings
}

export function formatMetricValue(w: MonitorWidget): string {
  if (w.source && !w.updated) return '—'
  if (w.unit === 'RPM') return Math.round(w.value).toLocaleString()
  if (w.unit === '¥' || w.unit === '$') return w.value.toFixed(2)
  return Number.isInteger(w.value) ? w.value.toFixed(1) : w.value.toFixed(1)
}

export function Sparkline({
  values,
  status,
  id
}: {
  values: number[]
  status: string
  id: string
}) {
  if (!values || values.length === 0) return <div className="monitor-empty-trend">等待有效样本</div>
  const pts = values && values.length > 1 ? values : [values?.[0] || 0, values?.[0] || 0]
  const min = Math.min(...pts)
  const max = Math.max(...pts)
  const span = max - min || 1
  const w = 116
  const h = 36
  const coords = pts.map((v, i) => {
    const x = (i / (pts.length - 1)) * (w - 4) + 2
    const y = h - 4 - ((v - min) / span) * (h - 10)
    return `${x.toFixed(1)},${y.toFixed(1)}`
  })
  const linePath = `M ${coords.join(' L ')}`
  const areaPath = `${linePath} L ${w - 2},${h - 2} L 2,${h - 2} Z`
  const stroke =
    status === 'critical' ? '#dc2626' : status === 'warning' ? '#d97706' : '#5e7a57'
  const gradId = `spark-grad-${id}`
  return (
    <svg className="widget-sparkline" viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.28" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0.0" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#${gradId})`} />
      <path
        d={linePath}
        fill="none"
        stroke={stroke}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function widgetIcon(kind: string) {
  switch (kind) {
    case 'mac_temp':
      return <Cpu size={14} />
    case 'mac_fan':
      return <Fan size={14} />
    case 'mac_power':
      return <Zap size={14} />
    case 'ext_disk_temp':
    case 'int_disk_temp':
      return <HardDrive size={14} />
    case 'disk_usage':
      return <HardDrive size={14} />
    case 'cpu_usage':
      return <Gauge size={14} />
    case 'mem_usage':
      return <MemoryStick size={14} />
    case 'deepseek_balance':
    case 'custom_ai_balance':
      return <Sparkles size={14} />
    default:
      return <Activity size={14} />
  }
}

type MonitorViewProps = {
  board: MonitorBoard | null
  sidebar: boolean
  activeGroup: string
  selectedWidgetId?: string | null
  onSelectWidgetDetail?: (id: string | null) => void
  onSelectGroup: (group: string) => void
  onToggleSidebar: () => void
  onRefresh: () => Promise<void>
  onUpdateWidget: (id: string, patch: Record<string, unknown>) => Promise<void>
  onCreateWidget: (payload: Record<string, unknown>) => Promise<void>
  onDeleteWidget: (id: string) => Promise<void>
  onCreateGroup: (name: string) => Promise<void>
  onRenameGroup: (id: string, name: string) => Promise<void>
  onDeleteGroup: (id: string) => Promise<void>
  onAskAgentWithMetric: (widget: MonitorWidget) => void
  onOpenExplorer?: (widgetIds?: string[]) => void
}

export function MonitorView({
  board,
  sidebar,
  activeGroup,
  selectedWidgetId,
  onSelectWidgetDetail,
  onSelectGroup,
  onToggleSidebar,
  onRefresh,
  onUpdateWidget,
  onCreateWidget,
  onDeleteWidget,
  onCreateGroup,
  onRenameGroup,
  onDeleteGroup,
  onAskAgentWithMetric,
  onOpenExplorer
}: MonitorViewProps) {
  const [displayMode, setDisplayMode] = useState<'canvas' | 'table'>('canvas')
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [editingWidget, setEditingWidget] = useState<MonitorWidget | null>(null)
  const [addingWidget, setAddingWidget] = useState(false)
  const [addingGroup, setAddingGroup] = useState(false)
  const [newGroupName, setNewGroupName] = useState('')
  const [renamingGroupId, setRenamingGroupId] = useState<string | null>(null)
  const [groupRenameDraft, setGroupRenameDraft] = useState('')
  const [tabMenuState, setTabMenuState] = useState<{ id: string; top: number; left: number } | null>(null)
  const [tabDragOverGroupId, setTabDragOverGroupId] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (!(e.target as Element).closest('.monitor-group-menu-popover') &&
          !(e.target as Element).closest('.monitor-tab-more-btn')) {
        setTabMenuState(null)
      }
    }
    const handleDismiss = () => setTabMenuState(null)
    document.addEventListener('pointerdown', handleOutsideClick)
    window.addEventListener('resize', handleDismiss)
    return () => {
      document.removeEventListener('pointerdown', handleOutsideClick)
      window.removeEventListener('resize', handleDismiss)
    }
  }, [])

  const openTabMenu = (id: string, trigger: HTMLElement) => {
    if (tabMenuState?.id === id) {
      setTabMenuState(null)
      return
    }
    const rect = trigger.getBoundingClientRect()
    const menuWidth = 140
    let left = rect.right - menuWidth
    if (left < 8) left = Math.max(8, rect.left)
    if (left + menuWidth > window.innerWidth - 8) {
      left = window.innerWidth - menuWidth - 8
    }
    let top = rect.bottom + 4
    if (top + 80 > window.innerHeight - 8) {
      top = Math.max(8, rect.top - 80)
    }
    setTabMenuState({ id, top, left })
  }

  const commitCreateGroup = async () => {
    const name = newGroupName.trim()
    setAddingGroup(false)
    setNewGroupName('')
    if (name) {
      try {
        await onCreateGroup(name)
      } catch (err) {
        setErrorMsg((err as Error).message)
      }
    }
  }

  // Add widget form states
  const [newName, setNewName] = useState('')
  const [newGroup, setNewGroup] = useState('host')
  const [newKind, setNewKind] = useState('custom_ai_balance')
  const [newUnit, setNewUnit] = useState('¥')
  const [newValue, setNewValue] = useState('100')
  const [newMax, setNewMax] = useState('300')
  const [newWarnBelow, setNewWarnBelow] = useState('20')
  const [newWarnAbove, setNewWarnAbove] = useState('')
  const [newSubtitle, setNewSubtitle] = useState('')

  // Edit widget modal states
  const [editName, setEditName] = useState('')
  const [editGroup, setEditGroup] = useState('')
  const [editUnit, setEditUnit] = useState('')
  const [editSource, setEditSource] = useState<MonitorSourceDraft>(newMonitorSource())
  const [newSource, setNewSource] = useState<MonitorSourceDraft>(newMonitorSource())
  const [editManual, setEditManual] = useState('')
  const [editWarnAbove, setEditWarnAbove] = useState('')
  const [editWarnBelow, setEditWarnBelow] = useState('')
  const [editSubtitle, setEditSubtitle] = useState('')
  const [editWidth, setEditWidth] = useState('')
  const [editHeight, setEditHeight] = useState('')
  const [newWidth, setNewWidth] = useState('')
  const [newHeight, setNewHeight] = useState('')

  // Card drag reordering states
  const gridRef = useRef<HTMLDivElement | null>(null)
  const [orderedIds, setOrderedIds] = useState<string[]>([])
  const orderedIdsRef = useRef<string[]>([])
  orderedIdsRef.current = orderedIds

  const [draggingCard, setDraggingCard] = useState<{
    widget: MonitorWidget
    currentX: number
    currentY: number
    cardWidth: number
    cardHeight: number
  } | null>(null)

  // Card resizing states (quantized to 10px multiples)
  const [localSizes, setLocalSizes] = useState<Record<string, { width?: number; height?: number }>>({})
  const [resizingId, setResizingId] = useState<string | null>(null)
  const [resizingDims, setResizingDims] = useState<{ width: number; height: number } | null>(null)

  // Popover sizing states
  const [sizePopoverId, setSizePopoverId] = useState<string | null>(null)
  const [popoverWidth, setPopoverWidth] = useState<number>(380)
  const [popoverHeight, setPopoverHeight] = useState<number>(220)
  const wasDraggingRef = useRef(false)

  // Open standalone metric explorer directly
  const setSelectedDetailWidgetId = (id: string | null) => {
    if (id && onOpenExplorer) {
      onOpenExplorer([id])
      return
    }
    onSelectWidgetDetail?.(id)
  }

  useEffect(() => {
    if (board?.widgets) {
      const serverIds = board.widgets.map(w => w.id)
      setOrderedIds(prev => {
        if (prev.length === 0) return serverIds
        const prevSet = new Set(prev)
        const hasSame = serverIds.length === prev.length && serverIds.every(id => prevSet.has(id))
        return hasSame ? prev : serverIds
      })

      // 响应深链接
      try {
        const hash = window.location.hash
        const match = hash.match(/metric=([^&]+)/)
        if (match && match[1]) {
          const target = board.widgets.find(w => w.id === match[1])
          if (target) {
            setSelectedDetailWidgetId(target.id)
          }
        }
      } catch {}
    }
  }, [board?.widgets])

  const shownWidgets = useMemo(() => {
    if (!board) return []
    const filtered = board.widgets.filter(w =>
      activeGroup === 'all' ? true : w.group === activeGroup
    )
    if (orderedIds.length === 0) return filtered

    const widgetMap = new Map(filtered.map(w => [w.id, w]))
    const result: MonitorWidget[] = []

    for (const id of orderedIds) {
      const w = widgetMap.get(id)
      if (w) {
        result.push(w)
        widgetMap.delete(id)
      }
    }
    for (const w of widgetMap.values()) {
      result.push(w)
    }
    return result
  }, [board?.widgets, activeGroup, orderedIds])

  if (!board) {
    return (
      <div className="monitor-page">
        <div className="loading">正在载入数据监控画板…</div>
      </div>
    )
  }

  const groups = board.groups
  const groupNameMap = Object.fromEntries(groups.map(g => [g.id, g.name]))

  const startCardDrag = (e: React.MouseEvent, widget: MonitorWidget) => {
    if (e.button !== 0) return
    const target = e.target as HTMLElement | null
    if (
      target &&
      target.closest(
        'button, input, textarea, select, a, .widget-resize-handle, .widget-size-popover'
      )
    ) {
      return
    }

    const cardEl = e.currentTarget as HTMLElement
    const rect = cardEl.getBoundingClientRect()
    const startX = e.clientX
    const startY = e.clientY
    let hasMoved = false

    const gridEl = gridRef.current
    const cardElements = gridEl
      ? Array.from(gridEl.querySelectorAll<HTMLElement>('.monitor-widget-card[data-widget-id]'))
      : []
    const initialSlots = cardElements.map(el => {
      const r = el.getBoundingClientRect()
      return {
        id: el.getAttribute('data-widget-id') || '',
        cx: r.left + r.width / 2,
        cy: r.top + r.height / 2
      }
    })
    const initialOrder = [...orderedIdsRef.current]

    const onMouseMove = (moveEvent: MouseEvent) => {
      const dx = moveEvent.clientX - startX
      const dy = moveEvent.clientY - startY
      if (!hasMoved && Math.hypot(dx, dy) > 4) {
        hasMoved = true
        wasDraggingRef.current = true
        setDraggingCard({
          widget,
          currentX: moveEvent.clientX,
          currentY: moveEvent.clientY,
          cardWidth: rect.width,
          cardHeight: rect.height
        })
      }
      if (!hasMoved) return

      setDraggingCard(prev =>
        prev
          ? {
              ...prev,
              currentX: moveEvent.clientX,
              currentY: moveEvent.clientY
            }
          : null
      )

      let targetIndex = -1
      let minDistance = Infinity
      for (let i = 0; i < initialSlots.length; i++) {
        const dist = Math.hypot(
          moveEvent.clientX - initialSlots[i].cx,
          moveEvent.clientY - initialSlots[i].cy
        )
        if (dist < minDistance) {
          minDistance = dist
          targetIndex = i
        }
      }

      if (targetIndex >= 0) {
        const targetSlotId = initialSlots[targetIndex]?.id
        if (
          targetSlotId &&
          initialOrder.includes(targetSlotId) &&
          initialOrder.includes(widget.id)
        ) {
          const targetPos = initialOrder.indexOf(targetSlotId)
          const next = initialOrder.filter(id => id !== widget.id)
          next.splice(targetPos, 0, widget.id)
          setOrderedIds(next)
        }
      }
    }

    const onMouseUp = async () => {
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('mouseup', onMouseUp)
      if (hasMoved) {
        setTimeout(() => {
          wasDraggingRef.current = false
        }, 120)
        setDraggingCard(null)
        const currentOrder = orderedIdsRef.current
        if (currentOrder && currentOrder.length > 0) {
          try {
            await onUpdateWidget(widget.id, { reorderIds: currentOrder })
          } catch (err) {
            setErrorMsg((err as Error).message)
          }
        }
      }
    }

    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('mouseup', onMouseUp)
  }

  const startCardResize = (
    e: React.MouseEvent,
    widget: MonitorWidget,
    direction: 'e' | 's' | 'se'
  ) => {
    e.preventDefault()
    e.stopPropagation()

    const cardEl = document.querySelector<HTMLElement>(`[data-widget-id="${widget.id}"]`)
    const rect = cardEl?.getBoundingClientRect()

    const existingW =
      localSizes[widget.id]?.width ??
      (widget.meta?.width
        ? parseInt(widget.meta.width, 10)
        : widget.meta?.customW
        ? parseInt(widget.meta.customW, 10)
        : undefined)
    const existingH =
      localSizes[widget.id]?.height ??
      (widget.meta?.height
        ? parseInt(widget.meta.height, 10)
        : widget.meta?.customH
        ? parseInt(widget.meta.customH, 10)
        : undefined)

    const startW = clampWidth(existingW ?? (rect ? rect.width : 380))
    const startH = clampHeight(existingH ?? (rect ? rect.height : 220))
    const startX = e.clientX
    const startY = e.clientY

    setResizingId(widget.id)
    setResizingDims({ width: startW, height: startH })

    let latestW = startW
    let latestH = startH

    const onMouseMove = (moveEvent: MouseEvent) => {
      wasDraggingRef.current = true
      const dx = moveEvent.clientX - startX
      const dy = moveEvent.clientY - startY
      let nextW = latestW
      let nextH = latestH

      if (direction === 'e' || direction === 'se') {
        nextW = clampWidth(startW + dx)
      }
      if (direction === 's' || direction === 'se') {
        nextH = clampHeight(startH + dy)
      }

      latestW = nextW
      latestH = nextH

      if (cardEl) {
        if (direction === 'e' || direction === 'se') {
          cardEl.style.width = `${nextW}px`
          cardEl.style.flex = '0 0 auto'
        }
        if (direction === 's' || direction === 'se') {
          cardEl.style.height = `${nextH}px`
          cardEl.style.minHeight = `${nextH}px`
        }
      }

      setResizingDims({ width: nextW, height: nextH })
      setLocalSizes(prev => ({
        ...prev,
        [widget.id]: {
          width: direction === 's' ? prev[widget.id]?.width ?? startW : nextW,
          height: direction === 'e' ? prev[widget.id]?.height ?? startH : nextH
        }
      }))
    }

    const onMouseUp = async () => {
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('mouseup', onMouseUp)
      setResizingId(null)
      setResizingDims(null)
      setTimeout(() => {
        wasDraggingRef.current = false
      }, 120)

      if (cardEl) {
        if (direction === 'e' || direction === 'se') {
          cardEl.style.width = `${latestW}px`
          cardEl.style.flex = '0 0 auto'
        }
        if (direction === 's' || direction === 'se') {
          cardEl.style.height = `${latestH}px`
          cardEl.style.minHeight = `${latestH}px`
        }
      }

      const metaPatch: Record<string, string> = {}
      if (direction === 'e' || direction === 'se') {
        metaPatch.width = String(latestW)
        metaPatch.customW = String(latestW)
      }
      if (direction === 's' || direction === 'se') {
        metaPatch.height = String(latestH)
        metaPatch.customH = String(latestH)
      }

      try {
        await onUpdateWidget(widget.id, { meta: metaPatch })
      } catch (err) {
        setErrorMsg((err as Error).message)
      }
    }

    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('mouseup', onMouseUp)
  }

  const openSizePopover = (w: MonitorWidget, e: React.MouseEvent) => {
    e.stopPropagation()
    if (sizePopoverId === w.id) {
      setSizePopoverId(null)
      return
    }
    const currentW =
      localSizes[w.id]?.width ??
      (w.meta?.width
        ? parseInt(w.meta.width, 10)
        : w.meta?.customW
        ? parseInt(w.meta.customW, 10)
        : undefined)
    const currentH =
      localSizes[w.id]?.height ??
      (w.meta?.height
        ? parseInt(w.meta.height, 10)
        : w.meta?.customH
        ? parseInt(w.meta.customH, 10)
        : undefined)

    const cardEl = document.querySelector<HTMLElement>(`[data-widget-id="${w.id}"]`)
    const rect = cardEl?.getBoundingClientRect()
    setPopoverWidth(clampWidth(currentW ?? (rect ? rect.width : 380)))
    setPopoverHeight(clampHeight(currentH ?? (rect ? rect.height : 220)))
    setSizePopoverId(w.id)
  }

  const applyPopoverSize = async (widgetId: string) => {
    const w = clampWidth(popoverWidth)
    const h = clampHeight(popoverHeight)
    setLocalSizes(prev => ({
      ...prev,
      [widgetId]: { width: w, height: h }
    }))
    setSizePopoverId(null)
    try {
      await onUpdateWidget(widgetId, {
        meta: {
          width: String(w),
          height: String(h),
          customW: String(w),
          customH: String(h)
        }
      })
    } catch (err) {
      setErrorMsg((err as Error).message)
    }
  }

  const resetCardSize = async (widgetId: string) => {
    setLocalSizes(prev => {
      const next = { ...prev }
      delete next[widgetId]
      return next
    })
    setSizePopoverId(null)
    try {
      await onUpdateWidget(widgetId, {
        meta: { width: '', height: '', customW: '', customH: '' }
      })
    } catch (err) {
      setErrorMsg((err as Error).message)
    }
  }

  const handleDeleteGroup = async (gid: string) => {
    setTabMenuState(null)
    if (groups.length <= 1) {
      setErrorMsg('至少保留一个监控分组')
      return
    }
    const current = groups.find(g => g.id === gid)
    const count = board.widgets.filter(w => w.group === gid).length
    const promptMsg = count > 0
      ? `确定要删除分组“${current?.name || gid}”吗？分组内的 ${count} 个监控项将自动移至其他分组。`
      : `确定要删除分组“${current?.name || gid}”吗？`
    if (confirm(promptMsg)) {
      try {
        await onDeleteGroup(gid)
        if (activeGroup === gid) {
          onSelectGroup('all')
        }
      } catch (err) {
        setErrorMsg((err as Error).message)
      }
    }
  }

  const handleTabDrop = async (e: React.DragEvent, targetGroupId: string) => {
    e.preventDefault()
    setTabDragOverGroupId(null)
    const widgetId = e.dataTransfer.getData('text/plain')
    if (!widgetId) return
    const widget = board.widgets.find(w => w.id === widgetId)
    if (widget && widget.group !== targetGroupId) {
      try {
        await onUpdateWidget(widgetId, { group: targetGroupId })
      } catch (err) {
        setErrorMsg((err as Error).message)
      }
    }
  }

  const startInlineRename = (w: MonitorWidget) => {
    setRenamingId(w.id)
    setRenameDraft(w.name)
  }

  const commitInlineRename = async (w: MonitorWidget) => {
    const trimmed = renameDraft.trim()
    setRenamingId(null)
    if (!trimmed || trimmed === w.name) return
    try {
      await onUpdateWidget(w.id, { name: trimmed })
    } catch (e) {
      setErrorMsg((e as Error).message)
    }
  }

  const openEditModal = (w: MonitorWidget) => {
    setEditingWidget(w)
    setEditSource(w.source || newMonitorSource())
    setEditName(w.name)
    setEditGroup(w.group)
    setEditUnit(w.unit)
    setEditWidth(w.meta?.width || w.meta?.customW || '')
    setEditHeight(w.meta?.height || w.meta?.customH || '')
    setEditManual(w.manualValue !== undefined ? String(w.manualValue) : '')
    setEditWarnAbove(w.warnAbove !== undefined ? String(w.warnAbove) : '')
    setEditWarnBelow(w.warnBelow !== undefined ? String(w.warnBelow) : '')
    setEditSubtitle(w.subtitle)
  }

  const handleSaveEditWidget = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editingWidget) return
    try {
      const metaPatch: Record<string, string> = {}
      if (editWidth.trim()) {
        const cw = clampWidth(Number(editWidth))
        metaPatch.width = String(cw)
        metaPatch.customW = String(cw)
      } else {
        metaPatch.width = ''
        metaPatch.customW = ''
      }
      if (editHeight.trim()) {
        const ch = clampHeight(Number(editHeight))
        metaPatch.height = String(ch)
        metaPatch.customH = String(ch)
      } else {
        metaPatch.height = ''
        metaPatch.customH = ''
      }

      const patch: Record<string, unknown> = {
        source: serializeMonitorSource(editSource),
        name: editName.trim(),
        group: editGroup,
        unit: editUnit.trim() || editingWidget.unit,
        subtitle: editSubtitle.trim(),
        meta: metaPatch
      }
      if (editSource.type === 'manual' && editManual.trim() !== '') {
        patch.manualValue = Number(editManual)
      } else {
        patch.clearManual = true
      }
      if (editWarnAbove.trim() === '' && editWarnBelow.trim() === '') {
        patch.clearWarn = true
      } else {
        if (editWarnAbove.trim() !== '') patch.warnAbove = Number(editWarnAbove)
        if (editWarnBelow.trim() !== '') patch.warnBelow = Number(editWarnBelow)
      }
      await onUpdateWidget(editingWidget.id, patch)
      setEditingWidget(null)
    } catch (err) {
      setErrorMsg((err as Error).message)
    }
  }

  const openAddWidgetModal = () => {
    setNewName('')
    setNewSource(newMonitorSource())
    setNewGroup(activeGroup === 'all' ? groups[0]?.id || 'host' : activeGroup)
    setNewKind(activeGroup === 'ai' ? 'custom_ai_balance' : 'custom_metric')
    setNewUnit(activeGroup === 'ai' ? '¥' : '°C')
    setNewValue(activeGroup === 'ai' ? '100' : '45')
    setNewMax(activeGroup === 'ai' ? '300' : '100')
    setNewWarnBelow(activeGroup === 'ai' ? '20' : '')
    setNewWarnAbove(activeGroup === 'ai' ? '' : '75')
    setNewSubtitle('')
    setNewWidth('')
    setNewHeight('')
    setAddingWidget(true)
  }

  const handleCreateWidget = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      const meta: Record<string, string> = { custom: 'true' }
      if (newWidth.trim()) {
        const cw = clampWidth(Number(newWidth))
        meta.width = String(cw)
        meta.customW = String(cw)
      }
      if (newHeight.trim()) {
        const ch = clampHeight(Number(newHeight))
        meta.height = String(ch)
        meta.customH = String(ch)
      }

      const payload: Record<string, unknown> = {
        source: serializeMonitorSource(newSource),
        name: newName.trim(),
        group: newGroup,
        kind: newKind,
        unit: newUnit.trim() || '¥',
        value: Number(newValue) || 0,
        min: 0,
        max: Number(newMax) || 100,
        subtitle: newSubtitle.trim() || '自定义监控指标',
        meta
      }
      if (newWarnAbove.trim() !== '') payload.warnAbove = Number(newWarnAbove)
      if (newWarnBelow.trim() !== '') payload.warnBelow = Number(newWarnBelow)
      await onCreateWidget(payload)
      setAddingWidget(false)
    } catch (err) {
      setErrorMsg((err as Error).message)
    }
  }

  return (
    <div className="monitor-page" data-testid="monitor-view">
      <header className="monitor-header">
        <div className="monitor-header-left">
          <button
            type="button"
            className="widget-icon-btn"
            aria-label="切换侧栏"
            title="切换侧栏"
            onClick={onToggleSidebar}
          >
            {sidebar ? <PanelLeftClose size={18} /> : <PanelLeftOpen size={18} />}
          </button>
          <h1>数据监控画板</h1>
        </div>
        <div className="monitor-header-actions">
          {onOpenExplorer && (
            <button
              type="button"
              className="monitor-btn"
              onClick={() => onOpenExplorer(shownWidgets[0] ? [shownWidgets[0].id] : undefined)}
              title="进入多步筛选与多指标对比界面"
            >
              <LineChart size={14} />
              <span>指标分析</span>
            </button>
          )}
          <button
            type="button"
            className="monitor-btn"
            disabled={refreshing}
            onClick={async () => {
              setRefreshing(true)
              try {
                await onRefresh()
              } finally {
                setRefreshing(false)
              }
            }}
          >
            <RefreshCw size={14} className={refreshing ? 'spin' : ''} />
            <span>{refreshing ? '采集中…' : '立即采样'}</span>
          </button>
          <button type="button" className="monitor-btn primary" onClick={openAddWidgetModal}>
            <Plus size={15} />
            <span>新增监控项</span>
          </button>
        </div>
      </header>

      {errorMsg && (
        <div className="banner error">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg('')}>
            <X size={15} />
          </button>
        </div>
      )}

      {/* Bitable Group Tabs Bar */}
      <div className="monitor-tabs-bar">
        <div className="monitor-group-tabs" role="tablist" aria-label="监控分组标签栏">
          <button
            type="button"
            role="tab"
            aria-selected={activeGroup === 'all'}
            className={`monitor-group-tab ${activeGroup === 'all' ? 'active' : ''}`}
            onClick={() => onSelectGroup('all')}
          >
            <LayoutGrid size={14} />
            <span>全部视图</span>
            <span className="monitor-group-count">{board.widgets.length}</span>
          </button>
          {groups.map(g => {
            const count = board.widgets.filter(w => w.group === g.id).length
            const isSelected = activeGroup === g.id
            const isRenaming = renamingGroupId === g.id
            const isMenuOpen = tabMenuState?.id === g.id
            const isDropTarget = tabDragOverGroupId === g.id

            return (
              <div
                key={g.id}
                className={`monitor-group-tab-wrap ${isDropTarget ? 'drag-over' : ''}`}
                onDragOver={e => {
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'move'
                  setTabDragOverGroupId(g.id)
                }}
                onDragLeave={() => setTabDragOverGroupId(null)}
                onDrop={e => void handleTabDrop(e, g.id)}
              >
                {isRenaming ? (
                  <input
                    className="widget-inline-rename-input"
                    style={{ width: 120, height: 32 }}
                    aria-label="编辑分组名称"
                    value={groupRenameDraft}
                    autoFocus
                    onChange={e => setGroupRenameDraft(e.target.value)}
                    onBlur={async () => {
                      const v = groupRenameDraft.trim()
                      setRenamingGroupId(null)
                      if (v && v !== g.name) await onRenameGroup(g.id, v)
                    }}
                    onKeyDown={async e => {
                      if (e.key === 'Enter') {
                        const v = groupRenameDraft.trim()
                        setRenamingGroupId(null)
                        if (v && v !== g.name) await onRenameGroup(g.id, v)
                      } else if (e.key === 'Escape') {
                        setRenamingGroupId(null)
                      }
                    }}
                  />
                ) : (
                  <div className={`monitor-group-tab-inner ${isSelected ? 'active' : ''}`}>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      className="monitor-group-tab-btn"
                      onClick={() => onSelectGroup(g.id)}
                      onDoubleClick={() => {
                        setRenamingGroupId(g.id)
                        setGroupRenameDraft(g.name)
                      }}
                      title="点击切换分组，双击可重命名，支持拖入指标"
                    >
                      {g.id === 'host' ? (
                        <Cpu size={14} />
                      ) : g.id === 'ai' ? (
                        <Sparkles size={14} />
                      ) : (
                        <Activity size={14} />
                      )}
                      <span>{g.name}</span>
                      <span className="monitor-group-count">{count}</span>
                    </button>

                    {/* 三点更多操作按钮 */}
                    <button
                      type="button"
                      className="monitor-tab-more-btn"
                      aria-label={`${g.name} 更多选项`}
                      title="更多选项"
                      aria-expanded={isMenuOpen}
                      onClick={e => {
                        e.stopPropagation()
                        openTabMenu(g.id, e.currentTarget)
                      }}
                    >
                      <MoreHorizontal size={13} />
                    </button>
                  </div>
                )}
              </div>
            )
          })}

          {/* 嵌入式新建分组：失焦非空则建，空则取消，无需突兀按钮 */}
          {addingGroup ? (
            <div className="monitor-group-tab monitor-inline-add-active">
              <Plus size={14} className="monitor-tab-inline-add-icon" />
              <input
                className="monitor-tab-inline-input"
                placeholder="分组名称…"
                aria-label="新分组名称"
                value={newGroupName}
                autoFocus
                onChange={e => setNewGroupName(e.target.value)}
                onBlur={() => void commitCreateGroup()}
                onKeyDown={e => {
                  if (e.key === 'Enter') void commitCreateGroup()
                  if (e.key === 'Escape') {
                    setAddingGroup(false)
                    setNewGroupName('')
                  }
                }}
              />
            </div>
          ) : (
            <button
              type="button"
              className="monitor-group-tab monitor-inline-add-tab"
              onClick={() => {
                setAddingGroup(true)
                setNewGroupName('')
              }}
              title="新建监控分组"
            >
              <Plus size={14} />
              <span>新建分组</span>
            </button>
          )}
        </div>

        <div className="monitor-view-controls">
          {activeGroup !== 'all' && groups.length > 1 && (
            <button
              type="button"
              className="monitor-btn"
              style={{ height: 28, fontSize: 11 }}
              onClick={() => {
                const currentGrp = groups.find(x => x.id === activeGroup)
                if (currentGrp) {
                  setRenamingGroupId(currentGrp.id)
                  setGroupRenameDraft(currentGrp.name)
                }
              }}
            >
              <Pencil size={12} />
              <span>重命名分组</span>
            </button>
          )}
          <div className="monitor-view-segmented" role="group" aria-label="监控视图切换">
            <button
              type="button"
              className={displayMode === 'canvas' ? 'active' : ''}
              onClick={() => setDisplayMode('canvas')}
            >
              <LayoutGrid size={13} />
              <span>画板视图</span>
            </button>
            <button
              type="button"
              className={displayMode === 'table' ? 'active' : ''}
              onClick={() => setDisplayMode('table')}
            >
              <Table2 size={13} />
              <span>多维表视图</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main Canvas or Table */}
      <div className="monitor-canvas-scroll">
        <div className="monitor-canvas-inner">
          {displayMode === 'canvas' ? (
            <>
              <div className="monitor-widgets-grid" ref={gridRef}>
              {shownWidgets.map(w => {
                const ratio = Math.max(
                  0,
                  Math.min(100, ((w.value - w.min) / (w.max - w.min || 1)) * 100)
                )
                const customW =
                  localSizes[w.id]?.width ??
                  (w.meta?.width
                    ? parseInt(w.meta.width, 10)
                    : w.meta?.customW
                    ? parseInt(w.meta.customW, 10)
                    : undefined)
                const customH =
                  localSizes[w.id]?.height ??
                  (w.meta?.height
                    ? parseInt(w.meta.height, 10)
                    : w.meta?.customH
                    ? parseInt(w.meta.customH, 10)
                    : undefined)
                const hasCustomSize = Boolean(customW || customH)
                const cardStyle: React.CSSProperties = {
                  ...(customW ? { width: `${customW}px`, flex: '0 0 auto' } : {}),
                  ...(customH ? { height: `${customH}px`, minHeight: `${customH}px` } : {})
                }

                return (
                  <article
                    key={w.id}
                    data-widget-id={w.id}
                    style={cardStyle}
                    className={`monitor-widget-card status-${w.status} ${
                      draggingCard?.widget.id === w.id ? 'is-dragging-source' : ''
                    } ${resizingId === w.id ? 'is-resizing' : ''} ${
                      hasCustomSize ? 'has-custom-size' : ''
                    }`}
                    onMouseDown={e => startCardDrag(e, w)}
                    onClick={e => {
                      if (wasDraggingRef.current || draggingCard || renamingId || resizingId || sizePopoverId) return
                      const target = e.target as HTMLElement
                      if (
                        target.closest('button') ||
                        target.closest('input') ||
                        target.closest('.widget-resize-handle') ||
                        target.closest('.widget-drag-handle') ||
                        target.closest('.widget-size-popover')
                      ) {
                        return
                      }
                      setSelectedDetailWidgetId(w.id)
                    }}
                    title="点击查看每分钟折线图"
                  >
                    <div className="widget-card-top">
                      <div className="widget-title-area">
                        <span
                          className="widget-drag-handle"
                          title="按住拖拽自由调整卡片位置"
                          aria-label="拖拽调整卡片位置"
                        >
                          <GripVertical size={14} />
                        </span>
                        <span className="widget-group-tag">
                          {widgetIcon(w.kind)}
                          <span>{groupNameMap[w.group] || '未分组'}</span>
                        </span>
                        {renamingId === w.id ? (
                          <input
                            className="widget-inline-rename-input"
                            aria-label="自定义指标名称"
                            value={renameDraft}
                            autoFocus
                            onChange={e => setRenameDraft(e.target.value)}
                            onBlur={() => void commitInlineRename(w)}
                            onKeyDown={e => {
                              if (e.key === 'Enter') void commitInlineRename(w)
                              if (e.key === 'Escape') setRenamingId(null)
                            }}
                          />
                        ) : (
                          <button
                            type="button"
                            className="widget-title-button"
                            title="点击自定义命名此监控项"
                            aria-label={`重命名 ${w.name}`}
                            onClick={() => startInlineRename(w)}
                          >
                            <span>{w.name}</span>
                            <Pencil size={12} className="rename-hint-icon" />
                          </button>
                        )}
                      </div>

                      <div className="widget-card-actions">
                        <span
                          className={`widget-status-badge ${w.status}`}
                          title={
                            w.lastError ||
                            (w.updated ? `上次成功：${w.updated}` : '尚未成功采集')
                          }
                        >
                          {w.source?.type === 'unconfigured'
                            ? '待配置'
                            : w.status === 'pending'
                            ? '待采集'
                            : w.status === 'error'
                            ? '采集失败'
                            : w.status === 'critical'
                            ? '告警'
                            : w.status === 'warning'
                            ? '预警'
                            : '正常'}
                        </span>
                        {onOpenExplorer && (
                          <button
                            type="button"
                            className="widget-icon-btn"
                            title="进入独立界面，多步筛选与多指标对比"
                            aria-label={`深度分析 ${w.name}`}
                            onClick={e => {
                              e.stopPropagation()
                              onOpenExplorer([w.id])
                            }}
                          >
                            <LineChart size={13} />
                          </button>
                        )}
                        <button
                          type="button"
                          className="widget-icon-btn"
                          title="调整卡片尺寸（以 10px 步进）"
                          aria-label={`调整 ${w.name} 尺寸`}
                          onClick={e => openSizePopover(w, e)}
                        >
                          <Maximize2 size={13} />
                        </button>
                        <button
                          type="button"
                          className="widget-icon-btn"
                          title="配置指标阈值与命名"
                          aria-label={`配置 ${w.name}`}
                          onClick={() => openEditModal(w)}
                        >
                          <SlidersHorizontal size={14} />
                        </button>
                      </div>
                    </div>

                    {/* Size Popover (quantized to 10px steps) */}
                    {sizePopoverId === w.id && (
                      <div
                        className="widget-size-popover"
                        onClick={e => e.stopPropagation()}
                        onMouseDown={e => e.stopPropagation()}
                      >
                        <div className="widget-size-popover-header">
                          <span>卡片尺寸（10px 步进）</span>
                          <button
                            type="button"
                            className="widget-size-close-btn"
                            aria-label="关闭尺寸设置"
                            onClick={() => setSizePopoverId(null)}
                          >
                            <X size={12} />
                          </button>
                        </div>

                        <div className="widget-size-field">
                          <div className="widget-size-field-label">
                            <span>宽度</span>
                            <span className="widget-size-val">{popoverWidth} px</span>
                          </div>
                          <div className="widget-size-stepper-row">
                            <button
                              type="button"
                              className="widget-size-step-btn"
                              onClick={() => setPopoverWidth(clampWidth(popoverWidth - 10))}
                              title="减少 10px"
                            >
                              -10
                            </button>
                            <input
                              type="number"
                              step={10}
                              min={240}
                              max={1400}
                              value={popoverWidth}
                              aria-label="卡片宽度"
                              onChange={e =>
                                setPopoverWidth(roundToTen(Number(e.target.value) || 240))
                              }
                              className="widget-size-number-input"
                            />
                            <button
                              type="button"
                              className="widget-size-step-btn"
                              onClick={() => setPopoverWidth(clampWidth(popoverWidth + 10))}
                              title="增加 10px"
                            >
                              +10
                            </button>
                          </div>
                        </div>

                        <div className="widget-size-field">
                          <div className="widget-size-field-label">
                            <span>高度</span>
                            <span className="widget-size-val">{popoverHeight} px</span>
                          </div>
                          <div className="widget-size-stepper-row">
                            <button
                              type="button"
                              className="widget-size-step-btn"
                              onClick={() => setPopoverHeight(clampHeight(popoverHeight - 10))}
                              title="减少 10px"
                            >
                              -10
                            </button>
                            <input
                              type="number"
                              step={10}
                              min={160}
                              max={800}
                              value={popoverHeight}
                              aria-label="卡片高度"
                              onChange={e =>
                                setPopoverHeight(roundToTen(Number(e.target.value) || 160))
                              }
                              className="widget-size-number-input"
                            />
                            <button
                              type="button"
                              className="widget-size-step-btn"
                              onClick={() => setPopoverHeight(clampHeight(popoverHeight + 10))}
                              title="增加 10px"
                            >
                              +10
                            </button>
                          </div>
                        </div>

                        <div className="widget-size-presets">
                          <div className="widget-size-presets-label">快速预设（10的倍数）</div>
                          <div className="widget-size-presets-chips">
                            <button
                              type="button"
                              className="widget-size-chip"
                              onClick={() => {
                                setPopoverWidth(320)
                                setPopoverHeight(180)
                              }}
                            >
                              紧凑 320×180
                            </button>
                            <button
                              type="button"
                              className="widget-size-chip"
                              onClick={() => {
                                setPopoverWidth(380)
                                setPopoverHeight(220)
                              }}
                            >
                              标准 380×220
                            </button>
                            <button
                              type="button"
                              className="widget-size-chip"
                              onClick={() => {
                                setPopoverWidth(560)
                                setPopoverHeight(220)
                              }}
                            >
                              加宽 560×220
                            </button>
                            <button
                              type="button"
                              className="widget-size-chip"
                              onClick={() => {
                                setPopoverWidth(780)
                                setPopoverHeight(240)
                              }}
                            >
                              通栏 780×240
                            </button>
                          </div>
                        </div>

                        <div className="widget-size-popover-actions">
                          <button
                            type="button"
                            className="widget-size-reset-btn"
                            onClick={() => resetCardSize(w.id)}
                            title="恢复默认大小"
                          >
                            <RotateCcw size={12} />
                            <span>重置默认</span>
                          </button>
                          <button
                            type="button"
                            className="monitor-btn primary"
                            style={{ height: 26, fontSize: 12, padding: '0 10px' }}
                            onClick={() => applyPopoverSize(w.id)}
                          >
                            确定
                          </button>
                        </div>
                      </div>
                    )}

                    <div
                      className="widget-value-row clickable"
                      title="点击查看每分钟折线图详情"
                      onClick={e => {
                        e.stopPropagation()
                        setSelectedDetailWidgetId(w.id)
                      }}
                    >
                      <div className="widget-number-box">
                        {(w.unit === '¥' || w.unit === '$') && (
                          <span className="widget-unit">{w.unit}</span>
                        )}
                        <span className="widget-number">{formatMetricValue(w)}</span>
                        {w.unit !== '¥' && w.unit !== '$' && (
                          <span className="widget-unit">{w.unit}</span>
                        )}
                      </div>
                      <Sparkline values={w.history} status={w.status} id={w.id} />
                    </div>

                    <div
                      className="widget-meter-track"
                      title={`量程 ${w.min} ~ ${w.max} ${w.unit}`}
                    >
                      <div className="widget-meter-fill" style={{ width: `${ratio}%` }} />
                    </div>

                    {w.lastError && (
                      <div
                        className="monitor-source-error"
                        title={w.updated ? `上次成功：${w.updated}` : '尚未成功采集'}
                      >
                        {w.lastError}
                        {w.updated ? ' · 显示上次成功值' : ''}
                      </div>
                    )}
                    <div className="widget-card-footer">
                      <span className="widget-subtitle" title={w.subtitle}>
                        {w.subtitle}
                      </span>
                    </div>

                    {/* Quantized resize handles */}
                    <div
                      className="widget-resize-handle widget-resize-e"
                      data-resize-handle="e"
                      title="拖动调整宽度（以 10px 步进）"
                      onMouseDown={e => startCardResize(e, w, 'e')}
                    />
                    <div
                      className="widget-resize-handle widget-resize-s"
                      data-resize-handle="s"
                      title="拖动调整高度（以 10px 步进）"
                      onMouseDown={e => startCardResize(e, w, 's')}
                    />
                    <div
                      className="widget-resize-handle widget-resize-se"
                      data-resize-handle="se"
                      title="拖动右下角自由缩放长宽（以 10px 步进）"
                      onMouseDown={e => startCardResize(e, w, 'se')}
                    />
                    {resizingId === w.id && resizingDims && (
                      <div className="widget-dimension-badge">
                        {resizingDims.width} × {resizingDims.height} px
                      </div>
                    )}
                  </article>
                )
              })}
            </div>
            {draggingCard && (
              <div
                className="monitor-widget-drag-ghost"
                style={{
                  left: draggingCard.currentX - 24,
                  top: draggingCard.currentY - 24,
                  width: Math.min(360, draggingCard.cardWidth),
                  height: Math.min(220, draggingCard.cardHeight)
                }}
              >
                <div className="drag-ghost-title">{draggingCard.widget.name}</div>
                <div className="drag-ghost-value">
                  {formatMetricValue(draggingCard.widget)}
                  <span>{draggingCard.widget.unit}</span>
                </div>
              </div>
            )}
          </>
          ) : (
            <div className="bitable-container" data-testid="monitor-bitable">
              <table className="bitable-table">
                <thead>
                  <tr>
                    <th>指标名称（点击可自定义命名）</th>
                    <th>所属分组</th>
                    <th>当前数值</th>
                    <th>趋势曲线</th>
                    <th>预警规则</th>
                    <th>数据来源 / 传感器</th>
                    <th>状态</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {shownWidgets.map(w => (
                    <tr key={w.id}>
                      <td>
                        <div className="bitable-cell-name">
                          {widgetIcon(w.kind)}
                          {renamingId === w.id ? (
                            <input
                              className="widget-inline-rename-input"
                              aria-label="自定义指标名称"
                              value={renameDraft}
                              autoFocus
                              onChange={e => setRenameDraft(e.target.value)}
                              onBlur={() => void commitInlineRename(w)}
                              onKeyDown={e => {
                                if (e.key === 'Enter') void commitInlineRename(w)
                                if (e.key === 'Escape') setRenamingId(null)
                              }}
                            />
                          ) : (
                            <button
                              type="button"
                              className="widget-title-button"
                              onClick={() => startInlineRename(w)}
                            >
                              <span>{w.name}</span>
                              <Pencil size={12} className="rename-hint-icon" />
                            </button>
                          )}
                        </div>
                      </td>
                      <td>
                        <select
                          className="bitable-group-select"
                          aria-label={`${w.name} 所属分组`}
                          value={w.group}
                          onChange={e => void onUpdateWidget(w.id, { group: e.target.value })}
                        >
                          {groups.map(g => (
                            <option key={g.id} value={g.id}>
                              {g.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <strong>
                          {w.unit === '¥' || w.unit === '$'
                            ? `${w.unit} ${formatMetricValue(w)}`
                            : `${formatMetricValue(w)} ${w.unit}`}
                        </strong>
                      </td>
                      <td
                        style={{ cursor: 'pointer' }}
                        title="点击查看每分钟折线图详情"
                        onClick={() => setSelectedDetailWidgetId(w.id)}
                      >
                        <Sparkline values={w.history} status={w.status} id={`tbl-${w.id}`} />
                      </td>
                      <td>
                        {w.warnAbove !== undefined
                          ? `> ${w.warnAbove} ${w.unit}`
                          : w.warnBelow !== undefined
                          ? `< ${w.warnBelow} ${w.unit}`
                          : '未设限'}
                      </td>
                      <td>{w.subtitle}</td>
                      <td>
                        <span className={`widget-status-badge ${w.status}`} title={w.lastError || (w.updated ? `上次成功：${w.updated}` : '尚未成功采集')}>
                          {w.source?.type === 'unconfigured' ? '待配置' : w.status === 'pending' ? '待采集' : w.status === 'error' ? '采集失败' : w.status === 'critical'
                            ? '告警'
                            : w.status === 'warning'
                            ? '预警'
                            : '正常'}
                        </span>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 4 }}>
                          <button
                            type="button"
                            className="widget-icon-btn"
                            title="配置指标"
                            onClick={() => openEditModal(w)}
                          >
                            <SlidersHorizontal size={14} />
                          </button>
                          <button
                            type="button"
                            className="widget-icon-btn"
                            title="联动 Agent 分析"
                            onClick={() => onAskAgentWithMetric(w)}
                          >
                            <Bot size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <button type="button" className="bitable-add-row" onClick={openAddWidgetModal}>
                <Plus size={14} />
                <span>添加一行自定义监控指标…</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Edit Widget Modal */}
      {editingWidget && (
        <div
          className="modal-backdrop"
          onMouseDown={e => e.target === e.currentTarget && setEditingWidget(null)}
        >
          <form className="modal monitor-modal-form" onSubmit={handleSaveEditWidget}>
            <div className="monitor-modal-header">
              <div className="monitor-modal-header-left">
                <div className="monitor-modal-icon-badge">
                  <SlidersHorizontal size={18} />
                </div>
                <div className="monitor-modal-title-col">
                  <h2 className="monitor-modal-title">配置监控项 · {editingWidget.name}</h2>
                  <div className="monitor-modal-subtitle">
                    <span>上次尝试：{editingWidget.lastAttempt ? new Date(editingWidget.lastAttempt).toLocaleTimeString() : '尚未采集'}</span>
                    <span>·</span>
                    <span>上次成功：{editingWidget.updated ? new Date(editingWidget.updated).toLocaleTimeString() : '暂无有效读数'}</span>
                  </div>
                </div>
              </div>
              <button
                type="button"
                className="monitor-modal-close-btn"
                aria-label="关闭弹窗"
                onClick={() => setEditingWidget(null)}
              >
                <X size={16} />
              </button>
            </div>

            <MonitorSourceEditor source={editSource} onChange={setEditSource} widgetId={editingWidget.id} />
            {editingWidget.lastError && <p role="status" className="monitor-source-error">{editingWidget.lastError}</p>}

            <div className="monitor-modal-section">
              <div className="monitor-modal-section-title">基础属性</div>
              <div className="monitor-modal-group">
                <label className="monitor-field">
                  <span className="monitor-field-label">自定义显示名称</span>
                  <input
                    aria-label="自定义显示名称"
                    value={editName}
                    onChange={e => setEditName(e.target.value)}
                    required
                  />
                </label>
                <div className="monitor-field-row">
                  <label className="monitor-field">
                    <span className="monitor-field-label">所属 Tab 分组</span>
                    <div className="monitor-select-wrap">
                      <select value={editGroup} onChange={e => setEditGroup(e.target.value)}>
                        {groups.map(g => (
                          <option key={g.id} value={g.id}>
                            {g.name}
                          </option>
                        ))}
                      </select>
                      <ChevronDown size={14} className="monitor-select-chevron" />
                    </div>
                  </label>
                  <label className="monitor-field">
                    <span className="monitor-field-label">单位</span>
                    <input value={editUnit} onChange={e => setEditUnit(e.target.value)} />
                  </label>
                </div>
                <div className="monitor-field-row">
                  {editSource.type === 'manual' && (
                    <label className="monitor-field">
                      <span className="monitor-field-label">手动数值</span>
                      <input
                        type="number"
                        step="0.1"
                        aria-label="手动校准值"
                        placeholder="留空自动采集"
                        value={editManual}
                        onChange={e => setEditManual(e.target.value)}
                        required
                      />
                    </label>
                  )}
                  <label className="monitor-field">
                    <span className="monitor-field-label">来源说明 / 备注</span>
                    <input value={editSubtitle} onChange={e => setEditSubtitle(e.target.value)} />
                  </label>
                </div>
              </div>
            </div>

            <div className="monitor-modal-section">
              <div className="monitor-modal-section-title">预警与阈值</div>
              <div className="monitor-modal-group">
                <div className="monitor-field-row">
                  <label className="monitor-field">
                    <span className="monitor-field-label">高温/高负载预警上限 (&gt;)</span>
                    <input
                      type="number"
                      step="0.1"
                      placeholder="例如 75"
                      value={editWarnAbove}
                      onChange={e => setEditWarnAbove(e.target.value)}
                    />
                  </label>
                  <label className="monitor-field">
                    <span className="monitor-field-label">余额不足预警下限 (&lt;)</span>
                    <input
                      type="number"
                      step="0.1"
                      placeholder="例如 20"
                      value={editWarnBelow}
                      onChange={e => setEditWarnBelow(e.target.value)}
                    />
                  </label>
                </div>
              </div>
            </div>

            <div className="monitor-modal-section">
              <div className="monitor-modal-section-title">卡片尺寸设置（以 10px 步进）</div>
              <div className="monitor-modal-group">
                <div className="monitor-field-row">
                  <label className="monitor-field">
                    <span className="monitor-field-label">宽度 (px, 10的倍数, 留空自适应)</span>
                    <input
                      type="number"
                      step={10}
                      min={240}
                      max={1400}
                      placeholder="例如 380"
                      value={editWidth}
                      onChange={e => setEditWidth(e.target.value)}
                    />
                  </label>
                  <label className="monitor-field">
                    <span className="monitor-field-label">高度 (px, 10的倍数, 留空自适应)</span>
                    <input
                      type="number"
                      step={10}
                      min={160}
                      max={800}
                      placeholder="例如 220"
                      value={editHeight}
                      onChange={e => setEditHeight(e.target.value)}
                    />
                  </label>
                </div>
              </div>
            </div>

            <div className="monitor-modal-tip-card">
              <div className="monitor-modal-tip-text">
                <SlidersHorizontal size={14} />
                <span>在画板上可直接拖动卡片右下角缩放大小，支持自由布局与自适应流式排版。</span>
              </div>
              {(editingWidget.meta?.width || editingWidget.meta?.height || editingWidget.meta?.customW || editingWidget.meta?.customH) && (
                <button
                  type="button"
                  className="monitor-modal-reset-size-btn"
                  onClick={async () => {
                    const { customW: _w, customH: _h, width: _mw, height: _mh, ...restMeta } = editingWidget.meta || {}
                    await onUpdateWidget(editingWidget.id, {
                      meta: { width: '', height: '', customW: '', customH: '' }
                    })
                    setEditingWidget({
                      ...editingWidget,
                      meta: restMeta
                    })
                    setEditWidth('')
                    setEditHeight('')
                  }}
                  title="恢复为默认的响应式流式布局大小"
                >
                  <RefreshCw size={12} />
                  <span>恢复默认尺寸</span>
                </button>
              )}
            </div>

            <div className="monitor-modal-footer">
              <button
                type="button"
                className="monitor-btn-danger"
                onClick={async () => {
                  await onDeleteWidget(editingWidget.id)
                  setEditingWidget(null)
                }}
              >
                <Trash2 size={14} />
                <span>删除此项</span>
              </button>
              <div className="monitor-modal-footer-right">
                <button type="submit" className="monitor-btn-primary">
                  保存配置
                </button>
                <button
                  type="button"
                  className="monitor-btn-cancel"
                  onClick={() => setEditingWidget(null)}
                >
                  取消
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Create New Widget Modal */}
      {addingWidget && (
        <div
          className="modal-backdrop"
          onMouseDown={e => e.target === e.currentTarget && setAddingWidget(false)}
        >
          <form className="modal monitor-modal-form" onSubmit={handleCreateWidget}>
            <div className="monitor-modal-header">
              <div className="monitor-modal-header-left">
                <div className="monitor-modal-icon-badge">
                  <Plus size={18} />
                </div>
                <div className="monitor-modal-title-col">
                  <h2 className="monitor-modal-title">新增监控项</h2>
                  <div className="monitor-modal-subtitle">
                    添加硬件传感器、自定义指标或 AI 订阅余额卡片
                  </div>
                </div>
              </div>
              <button
                type="button"
                className="monitor-modal-close-btn"
                aria-label="关闭弹窗"
                onClick={() => setAddingWidget(false)}
              >
                <X size={16} />
              </button>
            </div>

            <MonitorSourceEditor source={newSource} onChange={setNewSource} />

            <div className="monitor-modal-section">
              <div className="monitor-modal-section-title">基础属性</div>
              <div className="monitor-modal-group">
                <label className="monitor-field">
                  <span className="monitor-field-label">自定义监控名称</span>
                  <input
                    aria-label="自定义监控名称"
                    placeholder="例如：雷电4阵列温度 / OpenAI Codex 余额"
                    value={newName}
                    onChange={e => setNewName(e.target.value)}
                    autoFocus
                    required
                  />
                </label>
                <div className="monitor-field-row">
                  <label className="monitor-field">
                    <span className="monitor-field-label">所属 Tab 分组</span>
                    <div className="monitor-select-wrap">
                      <select value={newGroup} onChange={e => setNewGroup(e.target.value)}>
                        {groups.map(g => (
                          <option key={g.id} value={g.id}>
                            {g.name}
                          </option>
                        ))}
                      </select>
                      <ChevronDown size={14} className="monitor-select-chevron" />
                    </div>
                  </label>
                  <label className="monitor-field">
                    <span className="monitor-field-label">指标模板类型</span>
                    <div className="monitor-select-wrap">
                      <select
                        value={newKind}
                        onChange={e => {
                          const k = e.target.value
                          setNewKind(k)
                          if (k === 'custom_ai_balance' || k === 'deepseek_balance') {
                            setNewUnit('¥')
                            setNewMax('300')
                          } else if (k === 'mac_temp' || k === 'ext_disk_temp') {
                            setNewUnit('°C')
                            setNewMax('100')
                          } else if (k === 'mac_fan') {
                            setNewUnit('RPM')
                            setNewMax('3200')
                          } else if (k === 'mac_power') {
                            setNewUnit('W')
                            setNewMax('65')
                          }
                        }}
                      >
                        <option value="custom_ai_balance">AI 订阅余额 / Token 额度</option>
                        <option value="ext_disk_temp">外接磁盘 SMART 温度</option>
                        <option value="mac_temp">主机温度传感器</option>
                        <option value="mac_fan">主机风扇转速</option>
                        <option value="mac_power">主机实时功耗</option>
                        <option value="custom_metric">自定义通用指标</option>
                      </select>
                      <ChevronDown size={14} className="monitor-select-chevron" />
                    </div>
                  </label>
                </div>
                <div className="monitor-field-row">
                  {newSource.type === 'manual' && (
                    <label className="monitor-field">
                      <span className="monitor-field-label">当前初始数值</span>
                      <input
                        type="number"
                        step="0.1"
                        value={newValue}
                        onChange={e => setNewValue(e.target.value)}
                      />
                    </label>
                  )}
                  <label className="monitor-field">
                    <span className="monitor-field-label">计量单位</span>
                    <input
                      placeholder="°C / RPM / W / ¥ / $"
                      value={newUnit}
                      onChange={e => setNewUnit(e.target.value)}
                    />
                  </label>
                </div>
                <label className="monitor-field">
                  <span className="monitor-field-label">数据源说明 / 备注</span>
                  <input
                    placeholder="例如：Hermes 节点集群 / 雷电硬盘盒"
                    value={newSubtitle}
                    onChange={e => setNewSubtitle(e.target.value)}
                  />
                </label>
              </div>
            </div>

            <div className="monitor-modal-section">
              <div className="monitor-modal-section-title">预警与阈值</div>
              <div className="monitor-modal-group">
                <div className="monitor-field-row">
                  <label className="monitor-field">
                    <span className="monitor-field-label">预警上限 (&gt; 可选)</span>
                    <input
                      type="number"
                      step="0.1"
                      placeholder="如温度 75"
                      value={newWarnAbove}
                      onChange={e => setNewWarnAbove(e.target.value)}
                    />
                  </label>
                  <label className="monitor-field">
                    <span className="monitor-field-label">预警下限 (&lt; 可选)</span>
                    <input
                      type="number"
                      step="0.1"
                      placeholder="如余额 20"
                      value={newWarnBelow}
                      onChange={e => setNewWarnBelow(e.target.value)}
                    />
                  </label>
                </div>
              </div>
            </div>

            <div className="monitor-modal-section">
              <div className="monitor-modal-section-title">卡片尺寸设置（以 10px 步进）</div>
              <div className="monitor-modal-group">
                <div className="monitor-field-row">
                  <label className="monitor-field">
                    <span className="monitor-field-label">宽度 (px, 10的倍数, 可选)</span>
                    <input
                      type="number"
                      step={10}
                      min={240}
                      max={1400}
                      placeholder="例如 380"
                      value={newWidth}
                      onChange={e => setNewWidth(e.target.value)}
                    />
                  </label>
                  <label className="monitor-field">
                    <span className="monitor-field-label">高度 (px, 10的倍数, 可选)</span>
                    <input
                      type="number"
                      step={10}
                      min={160}
                      max={800}
                      placeholder="例如 220"
                      value={newHeight}
                      onChange={e => setNewHeight(e.target.value)}
                    />
                  </label>
                </div>
              </div>
            </div>

            <div className="monitor-modal-tip-card">
              <div className="monitor-modal-tip-text">
                <SlidersHorizontal size={14} />
                <span>新建卡片将以自适应布局呈现，在画板中可直接拖动右下角调整大小。</span>
              </div>
            </div>

            <div className="monitor-modal-footer monitor-modal-footer-end">
              <button type="submit" className="monitor-btn-primary" aria-label="添加监控项">
                添加
              </button>
              <button
                type="button"
                className="monitor-btn-cancel"
                onClick={() => setAddingWidget(false)}
              >
                取消
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 顶部 Tab 栏分组操作菜单：使用 createPortal 挂载在 body 上，绝不被任何容器裁切 */}
      {tabMenuState && createPortal(
        <div
          className="monitor-group-menu-popover"
          role="menu"
          style={{
            position: 'fixed',
            top: tabMenuState.top,
            left: tabMenuState.left,
            zIndex: 1000
          }}
        >
          <button
            type="button"
            className="monitor-group-menu-item"
            onClick={e => {
              e.stopPropagation()
              const targetId = tabMenuState.id
              setTabMenuState(null)
              setRenamingGroupId(targetId)
              setGroupRenameDraft(groups.find(x => x.id === targetId)?.name || '')
            }}
          >
            <Pencil size={13} />
            <span>重命名分组</span>
          </button>
          <button
            type="button"
            className="monitor-group-menu-item danger"
            onClick={e => {
              e.stopPropagation()
              const targetId = tabMenuState.id
              setTabMenuState(null)
              void handleDeleteGroup(targetId)
            }}
          >
            <Trash2 size={13} />
            <span>删除分组</span>
          </button>
        </div>,
        document.body
      )}
    </div>
  )
}
