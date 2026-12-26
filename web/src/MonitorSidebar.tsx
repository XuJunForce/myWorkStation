import React, { useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import {
  Activity,
  Cpu,
  Sparkles,
  HardDrive,
  LayoutGrid,
  Check,
  FolderPlus,
  Plus,
  ChevronDown,
  MoreHorizontal,
  Pencil,
  Trash2
} from 'lucide-react'
import { formatMetricValue, type MonitorBoard, type MonitorWidget } from './MonitorView'

export type MonitorSidebarProps = {
  board: MonitorBoard | null
  activeGroup: string
  onSelectGroup: (groupId: string) => void
  onCreateGroup?: (name: string) => Promise<void>
  onRenameGroup?: (id: string, name: string) => Promise<void>
  onDeleteGroup?: (id: string) => Promise<void>
  onUpdateWidget?: (id: string, patch: Record<string, unknown>) => Promise<void>
  onOpenDetail?: (widget: MonitorWidget) => void
}

export function MonitorSidebar({
  board,
  activeGroup,
  onSelectGroup,
  onCreateGroup,
  onRenameGroup,
  onDeleteGroup,
  onUpdateWidget,
  onOpenDetail
}: MonitorSidebarProps) {
  const [addingGroup, setAddingGroup] = useState(false)
  const [newGroupName, setNewGroupName] = useState('')
  const [renamingGroupId, setRenamingGroupId] = useState<string | null>(null)
  const [groupRenameDraft, setGroupRenameDraft] = useState('')
  const [menuState, setMenuState] = useState<{ id: string; top: number; left: number } | null>(null)
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => {
    try {
      const saved = localStorage.getItem('mws-monitor-sidebar-collapsed')
      return saved ? new Set<string>(JSON.parse(saved)) : new Set<string>()
    } catch {
      return new Set<string>()
    }
  })
  const [draggingWidgetId, setDraggingWidgetId] = useState<string | null>(null)
  const [dragOverGroupId, setDragOverGroupId] = useState<string | null>(null)
  const hoverExpandTimer = useRef<number | null>(null)

  const widgets = board?.widgets || []
  const groups = board?.groups || []
  const abnormalCount = widgets.filter(w => ['warning', 'critical', 'error'].includes(w.status)).length

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (!(e.target as Element).closest('.monitor-group-menu-popover') &&
          !(e.target as Element).closest('.monitor-group-more-trigger')) {
        setMenuState(null)
      }
    }
    const handleDismiss = () => setMenuState(null)
    document.addEventListener('pointerdown', handleOutsideClick)
    window.addEventListener('resize', handleDismiss)
    return () => {
      document.removeEventListener('pointerdown', handleOutsideClick)
      window.removeEventListener('resize', handleDismiss)
    }
  }, [])

  const openGroupMenu = (id: string, trigger: HTMLElement) => {
    if (menuState?.id === id) {
      setMenuState(null)
      return
    }
    const rect = trigger.getBoundingClientRect()
    const menuWidth = 140
    // 对齐到按钮右侧偏内，保证完全留在视口内且不被右边界阻挡
    let left = rect.right - menuWidth
    if (left < 8) left = Math.max(8, rect.left)
    if (left + menuWidth > window.innerWidth - 8) {
      left = window.innerWidth - menuWidth - 8
    }
    let top = rect.bottom + 4
    if (top + 80 > window.innerHeight - 8) {
      top = Math.max(8, rect.top - 80)
    }
    setMenuState({ id, top, left })
  }

  const commitCreateGroup = async () => {
    const name = newGroupName.trim()
    setAddingGroup(false)
    setNewGroupName('')
    if (name && onCreateGroup) {
      try {
        await onCreateGroup(name)
      } catch {}
    }
  }

  const commitRenameGroup = async (id: string) => {
    const name = groupRenameDraft.trim()
    setRenamingGroupId(null)
    const current = groups.find(g => g.id === id)
    if (name && current && name !== current.name && onRenameGroup) {
      try {
        await onRenameGroup(id, name)
      } catch {}
    }
  }

  const handleDeleteGroup = async (id: string) => {
    setMenuState(null)
    if (groups.length <= 1 && widgets.length > 0) {
      alert('至少保留一个监控分组')
      return
    }
    const current = groups.find(g => g.id === id)
    const count = widgets.filter(w => w.group === id).length
    const promptMsg = count > 0
      ? `确定要删除分组“${current?.name || id}”吗？分组内的 ${count} 个监控项将自动移至其他分组。`
      : `确定要删除分组“${current?.name || id}”吗？`
    if (confirm(promptMsg) && onDeleteGroup) {
      try {
        await onDeleteGroup(id)
      } catch {}
    }
  }

  const toggleGroupCollapse = (gid: string) => {
    setCollapsedGroups(prev => {
      const next = new Set(prev)
      if (next.has(gid)) {
        next.delete(gid)
      } else {
        next.add(gid)
      }
      try {
        localStorage.setItem('mws-monitor-sidebar-collapsed', JSON.stringify([...next]))
      } catch {}
      return next
    })
  }

  const getGroupIcon = (icon?: string) => {
    switch (icon) {
      case 'cpu':
        return <Cpu size={14} />
      case 'sparkles':
        return <Sparkles size={14} />
      case 'hard-drive':
        return <HardDrive size={14} />
      default:
        return <Activity size={14} />
    }
  }

  const scrollToWidget = (id: string) => {
    const el = document.querySelector(`[data-widget-id="${id}"]`) as HTMLElement | null
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' })
      el.classList.add('monitor-card-flash')
      setTimeout(() => el.classList.remove('monitor-card-flash'), 1200)
    }
  }

  // Drag and drop handlers
  const handleDragStart = (e: React.DragEvent, widget: MonitorWidget) => {
    e.dataTransfer.setData('text/plain', widget.id)
    e.dataTransfer.effectAllowed = 'move'
    setDraggingWidgetId(widget.id)
  }

  const handleDragEnd = () => {
    setDraggingWidgetId(null)
    setDragOverGroupId(null)
    if (hoverExpandTimer.current) {
      window.clearTimeout(hoverExpandTimer.current)
      hoverExpandTimer.current = null
    }
  }

  const handleDragOver = (e: React.DragEvent, targetGroupId: string) => {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    if (dragOverGroupId !== targetGroupId) {
      setDragOverGroupId(targetGroupId)
      if (collapsedGroups.has(targetGroupId)) {
        if (hoverExpandTimer.current) window.clearTimeout(hoverExpandTimer.current)
        hoverExpandTimer.current = window.setTimeout(() => {
          setCollapsedGroups(prev => {
            const next = new Set(prev)
            next.delete(targetGroupId)
            return next
          })
        }, 450)
      }
    }
  }

  const handleDragLeave = (e: React.DragEvent) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
      setDragOverGroupId(null)
      if (hoverExpandTimer.current) {
        window.clearTimeout(hoverExpandTimer.current)
        hoverExpandTimer.current = null
      }
    }
  }

  const handleDrop = async (e: React.DragEvent, targetGroupId: string) => {
    e.preventDefault()
    setDragOverGroupId(null)
    if (hoverExpandTimer.current) {
      window.clearTimeout(hoverExpandTimer.current)
      hoverExpandTimer.current = null
    }
    const widgetId = e.dataTransfer.getData('text/plain') || draggingWidgetId
    if (!widgetId || !onUpdateWidget) return
    const targetWidget = widgets.find(w => w.id === widgetId)
    if (targetWidget && targetWidget.group !== targetGroupId) {
      try {
        await onUpdateWidget(widgetId, { group: targetGroupId })
        setCollapsedGroups(prev => {
          const next = new Set(prev)
          next.delete(targetGroupId)
          return next
        })
      } catch {}
    }
    setDraggingWidgetId(null)
  }

  return (
    <div className="monitor-sidebar" data-testid="monitor-sidebar">
      {/* 顶部标题与健康度徽章 */}
      <div className="monitor-sidebar-header">
        <div className="monitor-sidebar-title">
          <Activity size={16} />
          <span>数据监控</span>
        </div>
        {abnormalCount > 0 ? (
          <span className="monitor-health-badge warning" title={`${abnormalCount} 项指标异常`}>
            <Activity size={11} />
            {abnormalCount} 项告警
          </span>
        ) : (
          <span className="monitor-health-badge normal" title="所有监控指标正常">
            <Check size={11} />
            全部正常
          </span>
        )}
      </div>

      {/* 分组导航列表 */}
      <div className="monitor-sidebar-section">
        <div className="monitor-section-title">
          <span>监控分组</span>
          <button
            type="button"
            className="monitor-section-icon-btn"
            title="新增监控分组"
            aria-label="新增分组"
            onClick={() => {
              setAddingGroup(true)
              setNewGroupName('')
            }}
          >
            <FolderPlus size={13} />
          </button>
        </div>

        <div className="monitor-group-nav-list" role="list">
          {/* 全部视图（一体化完整胶囊） */}
          <div className={`monitor-group-nav-row ${activeGroup === 'all' ? 'active' : ''}`}>
            <button
              type="button"
              className="monitor-group-nav-btn"
              onClick={() => onSelectGroup('all')}
            >
              <LayoutGrid size={14} />
              <span className="monitor-group-nav-name">全部视图</span>
              <span className="monitor-group-count">{widgets.length}</span>
            </button>
          </div>

          {/* 各分组行（一体化完整胶囊，三点按钮内嵌于胶囊内部右侧） */}
          {groups.map(g => {
            const groupWidgets = widgets.filter(w => w.group === g.id)
            const hasIssue = groupWidgets.some(w => ['warning', 'critical', 'error'].includes(w.status))
            const isSelected = activeGroup === g.id
            const isRenaming = renamingGroupId === g.id
            const isMenuOpen = menuState?.id === g.id
            const isDropTarget = dragOverGroupId === g.id

            return (
              <div
                key={g.id}
                className={`monitor-group-nav-row ${isSelected ? 'active' : ''} ${isDropTarget ? 'drag-over' : ''}`}
                onDragOver={e => handleDragOver(e, g.id)}
                onDragLeave={handleDragLeave}
                onDrop={e => void handleDrop(e, g.id)}
              >
                {isRenaming ? (
                  <input
                    className="monitor-side-inline-rename-input"
                    value={groupRenameDraft}
                    autoFocus
                    aria-label="重命名分组"
                    onChange={e => setGroupRenameDraft(e.target.value)}
                    onBlur={() => void commitRenameGroup(g.id)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') void commitRenameGroup(g.id)
                      if (e.key === 'Escape') setRenamingGroupId(null)
                    }}
                  />
                ) : (
                  <>
                    <button
                      type="button"
                      className="monitor-group-nav-btn"
                      onClick={() => onSelectGroup(g.id)}
                      title={g.name}
                    >
                      {getGroupIcon(g.icon)}
                      <span className="monitor-group-nav-name">{g.name}</span>
                      {hasIssue && <i className="monitor-group-warn-dot" title="包含异常告警项" />}
                      <span className="monitor-group-count">{groupWidgets.length}</span>
                    </button>

                    {/* 三点更多操作按钮：一体化嵌入在胶囊内部 */}
                    <button
                      type="button"
                      className="monitor-group-more-trigger"
                      aria-label={`${g.name} 更多选项`}
                      title="更多选项"
                      aria-expanded={isMenuOpen}
                      onClick={e => {
                        e.stopPropagation()
                        openGroupMenu(g.id, e.currentTarget)
                      }}
                    >
                      <MoreHorizontal size={13} />
                    </button>
                  </>
                )}
              </div>
            )
          })}

          {/* 嵌入式新建分组：失焦非空则建，空则取消，无需突兀按钮 */}
          {addingGroup && (
            <div className="monitor-group-nav-row adding-row">
              <Plus size={14} className="monitor-side-add-icon" />
              <input
                className="monitor-side-inline-add-input"
                autoFocus
                placeholder="分组名称…"
                aria-label="新分组名称"
                value={newGroupName}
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
          )}
        </div>
      </div>

      {/* 下方的指标快栏：按照分组进行折叠和呈现，参考写作空间UI，支持拖动快速切换分组 */}
      <div className="monitor-sidebar-section metric-list-section">
        <div className="monitor-section-title">
          <span>指标快览</span>
          <small>{widgets.length} 项</small>
        </div>

        <div className="monitor-collapsible-group-container">
          {groups.map(g => {
            const groupWidgets = widgets.filter(w => w.group === g.id)
            const isCollapsed = collapsedGroups.has(g.id)
            const hasIssue = groupWidgets.some(w => ['warning', 'critical', 'error'].includes(w.status))
            const isDropTarget = dragOverGroupId === g.id

            return (
              <section
                key={g.id}
                className={`monitor-collapsible-group ${isCollapsed ? 'is-collapsed' : ''} ${isDropTarget ? 'drag-over' : ''}`}
                onDragOver={e => handleDragOver(e, g.id)}
                onDragLeave={handleDragLeave}
                onDrop={e => void handleDrop(e, g.id)}
              >
                {/* 分组折叠头部，参考写作空间 pin-section / 目录树折叠 */}
                <button
                  type="button"
                  className="monitor-collapsible-header"
                  aria-expanded={!isCollapsed}
                  onClick={() => toggleGroupCollapse(g.id)}
                  title={`点击${isCollapsed ? '展开' : '折叠'} ${g.name} 分组（可拖入指标快速归属）`}
                >
                  <ChevronDown
                    size={13}
                    className={`monitor-collapsible-chevron ${isCollapsed ? 'collapsed' : ''}`}
                  />
                  <span className="monitor-collapsible-header-icon">{getGroupIcon(g.icon)}</span>
                  <span className="monitor-collapsible-header-title">{g.name}</span>
                  {hasIssue && <i className="monitor-group-warn-dot" title="包含告警指标" />}
                  <span className="monitor-group-count">{groupWidgets.length}</span>
                </button>

                {/* 分组展开呈现的指标列表 */}
                {!isCollapsed && (
                  <div className="monitor-collapsible-body">
                    {groupWidgets.length === 0 ? (
                      <div className="monitor-collapsible-empty">
                        <span>暂无指标，可拖拽至此</span>
                      </div>
                    ) : (
                      groupWidgets.map((w: MonitorWidget) => {
                        const statusClass =
                          (w.status === 'critical' || w.status === 'error')
                            ? 'critical'
                            : w.status === 'warning'
                            ? 'warning'
                            : 'normal'
                        const formattedVal =
                          w.unit === '¥'
                            ? `¥ ${formatMetricValue(w)}`
                            : `${formatMetricValue(w)} ${w.unit}`
                        const isDragging = draggingWidgetId === w.id

                        return (
                          <div
                            key={w.id}
                            className={`monitor-metric-quick-item ${isDragging ? 'is-dragging' : ''}`}
                            draggable
                            onDragStart={e => handleDragStart(e, w)}
                            onDragEnd={handleDragEnd}
                            onClick={() => scrollToWidget(w.id)}
                            title={`${w.name}: ${formattedVal} · 拖拽可快速切换分组，点击在画板中定位`}
                          >
                            <i className={`monitor-dot ${statusClass}`} />
                            <span className="monitor-metric-quick-name">{w.name}</span>
                            <span className="monitor-metric-quick-val">{formattedVal}</span>
                          </div>
                        )
                      })
                    )}
                  </div>
                )}
              </section>
            )
          })}
        </div>
      </div>

      {/* 浮层操作菜单：使用 createPortal 挂载在 body 上，绝对不受侧边栏任何 overflow 限制或遮挡 */}
      {menuState && createPortal(
        <div
          className="monitor-group-menu-popover"
          role="menu"
          style={{
            position: 'fixed',
            top: menuState.top,
            left: menuState.left,
            zIndex: 1000
          }}
        >
          <button
            type="button"
            className="monitor-group-menu-item"
            onClick={e => {
              e.stopPropagation()
              const targetId = menuState.id
              setMenuState(null)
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
              const targetId = menuState.id
              setMenuState(null)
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
