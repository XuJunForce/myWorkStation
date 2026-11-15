import React, { useState } from 'react'
import {
  Activity,
  Cpu,
  HardDrive,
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
  KeyRound,
  AlertTriangle,
  CheckCircle2,
  FolderPlus,
  X
} from 'lucide-react'
import './monitor.css'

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

export function LiveTelemetryPill({
  board,
  onOpenMonitor
}: {
  board: MonitorBoard | null
  onOpenMonitor: (groupId?: string) => void
}) {
  if (!board) return null
  const macTemp = board.widgets.find(w => w.id === 'mac-mini-temp' || w.kind === 'mac_temp')
  const extTemp = board.widgets.find(w => w.id === 'ext-disk-temp' || w.kind === 'ext_disk_temp')
  const power = board.widgets.find(w => w.id === 'mac-mini-power' || w.kind === 'mac_power')
  const ds = board.widgets.find(w => w.id === 'deepseek-balance' || w.kind === 'deepseek_balance')

  return (
    <button
      type="button"
      className="live-telemetry-pill"
      title="点击打开数据监控画板"
      aria-label="实时监控状态胶囊"
      onClick={() => onOpenMonitor('all')}
    >
      {macTemp && (
        <span
          className={`telemetry-chip ${
            macTemp.status === 'critical' ? 'crit' : macTemp.status === 'warning' ? 'warn' : ''
          }`}
        >
          <i />
          <span>{macTemp.name.replace('Mac mini ', '')} { macTemp.value.toFixed(1) }°C</span>
        </span>
      )}
      {extTemp && (
        <>
          <span className="telemetry-divider" />
          <span
            className={`telemetry-chip ${
              extTemp.status === 'critical' ? 'crit' : extTemp.status === 'warning' ? 'warn' : ''
            }`}
          >
            <span>外接盘 {extTemp.value.toFixed(0)}°C</span>
          </span>
        </>
      )}
      {power && (
        <>
          <span className="telemetry-divider" />
          <span className="telemetry-chip">
            <span>{power.value.toFixed(1)}W</span>
          </span>
        </>
      )}
      {ds && (
        <>
          <span className="telemetry-divider" />
          <span
            className={`telemetry-chip ${
              ds.status === 'critical' ? 'crit' : ds.status === 'warning' ? 'warn' : ''
            }`}
          >
            <span>
              {ds.unit}
              {ds.value.toFixed(2)}
            </span>
          </span>
        </>
      )}
    </button>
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
  onSelectGroup: (group: string) => void
  onToggleSidebar: () => void
  onRefresh: () => Promise<void>
  onUpdateWidget: (id: string, patch: Record<string, unknown>) => Promise<void>
  onCreateWidget: (payload: Record<string, unknown>) => Promise<void>
  onDeleteWidget: (id: string) => Promise<void>
  onCreateGroup: (name: string) => Promise<void>
  onRenameGroup: (id: string, name: string) => Promise<void>
  onDeleteGroup: (id: string) => Promise<void>
  onSaveSettings: (payload: { deepseekApiKey?: string; refreshSeconds?: number }) => Promise<void>
  onAskAgentWithMetric: (widget: MonitorWidget) => void
}

export function MonitorView({
  board,
  sidebar,
  activeGroup,
  onSelectGroup,
  onToggleSidebar,
  onRefresh,
  onUpdateWidget,
  onCreateWidget,
  onDeleteWidget,
  onCreateGroup,
  onRenameGroup,
  onDeleteGroup,
  onSaveSettings,
  onAskAgentWithMetric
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
  const [settingsModal, setSettingsModal] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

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
  const [editManual, setEditManual] = useState('')
  const [editWarnAbove, setEditWarnAbove] = useState('')
  const [editWarnBelow, setEditWarnBelow] = useState('')
  const [editSubtitle, setEditSubtitle] = useState('')

  // Settings modal states
  const [apiKeyInput, setApiKeyInput] = useState('')
  const [refreshSecInput, setRefreshSecInput] = useState(
    String(board?.settings.refreshSeconds || 10)
  )

  if (!board) {
    return (
      <div className="monitor-page">
        <div className="loading">正在载入数据监控画板…</div>
      </div>
    )
  }

  const groups = board.groups
  const groupNameMap = Object.fromEntries(groups.map(g => [g.id, g.name]))
  const shownWidgets = board.widgets.filter(w =>
    activeGroup === 'all' ? true : w.group === activeGroup
  )

  const hostWidgets = board.widgets.filter(w => w.group === 'host')
  const aiWidgets = board.widgets.filter(w => w.group === 'ai')
  const alertCount = board.widgets.filter(w => w.status !== 'normal').length
  const macTempWidget = board.widgets.find(w => w.kind === 'mac_temp')
  const extDiskWidget = board.widgets.find(w => w.kind === 'ext_disk_temp')
  const deepseekWidget = board.widgets.find(w => w.kind === 'deepseek_balance')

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
    setEditName(w.name)
    setEditGroup(w.group)
    setEditUnit(w.unit)
    setEditManual(w.manualValue !== undefined ? String(w.manualValue) : String(w.value))
    setEditWarnAbove(w.warnAbove !== undefined ? String(w.warnAbove) : '')
    setEditWarnBelow(w.warnBelow !== undefined ? String(w.warnBelow) : '')
    setEditSubtitle(w.subtitle)
  }

  const handleSaveEditWidget = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editingWidget) return
    try {
      const patch: Record<string, unknown> = {
        name: editName.trim(),
        group: editGroup,
        unit: editUnit.trim() || editingWidget.unit,
        subtitle: editSubtitle.trim()
      }
      if (editManual.trim() !== '') {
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
    setNewGroup(activeGroup === 'all' ? groups[0]?.id || 'host' : activeGroup)
    setNewKind(activeGroup === 'ai' ? 'custom_ai_balance' : 'custom_metric')
    setNewUnit(activeGroup === 'ai' ? '¥' : '°C')
    setNewValue(activeGroup === 'ai' ? '100' : '45')
    setNewMax(activeGroup === 'ai' ? '300' : '100')
    setNewWarnBelow(activeGroup === 'ai' ? '20' : '')
    setNewWarnAbove(activeGroup === 'ai' ? '' : '75')
    setNewSubtitle('')
    setAddingWidget(true)
  }

  const handleCreateWidget = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      const payload: Record<string, unknown> = {
        name: newName.trim(),
        group: newGroup,
        kind: newKind,
        unit: newUnit.trim() || '¥',
        value: Number(newValue) || 0,
        min: 0,
        max: Number(newMax) || 100,
        subtitle: newSubtitle.trim() || '自定义监控指标'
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
          <span className="monitor-live-badge">
            <i />
            <span>
              本机硬件与 AI 订阅实时采集 · {board.settings.refreshSeconds}s 轮询
            </span>
          </span>
        </div>
        <div className="monitor-header-actions">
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
          <button
            type="button"
            className="monitor-btn"
            onClick={() => {
              setApiKeyInput('')
              setRefreshSecInput(String(board.settings.refreshSeconds || 10))
              setSettingsModal(true)
            }}
          >
            <KeyRound size={14} />
            <span>DeepSeek 密钥与频率</span>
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
            return (
              <div key={g.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                {renamingGroupId === g.id ? (
                  <input
                    className="widget-inline-rename-input"
                    style={{ width: 120, height: 30 }}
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
                  <button
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    className={`monitor-group-tab ${isSelected ? 'active' : ''}`}
                    onClick={() => onSelectGroup(g.id)}
                    onDoubleClick={() => {
                      setRenamingGroupId(g.id)
                      setGroupRenameDraft(g.name)
                    }}
                    title="双击可重命名分组"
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
                )}
              </div>
            )
          })}
          {addingGroup ? (
            <form
              style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}
              onSubmit={async e => {
                e.preventDefault()
                if (!newGroupName.trim()) return
                await onCreateGroup(newGroupName.trim())
                setNewGroupName('')
                setAddingGroup(false)
              }}
            >
              <input
                className="widget-inline-rename-input"
                style={{ width: 120, height: 30 }}
                placeholder="新分组名称…"
                aria-label="新分组名称"
                value={newGroupName}
                autoFocus
                onChange={e => setNewGroupName(e.target.value)}
                onKeyDown={e => e.key === 'Escape' && setAddingGroup(false)}
              />
              <button type="submit" className="monitor-btn primary" style={{ height: 30 }}>
                确定
              </button>
            </form>
          ) : (
            <button
              type="button"
              className="monitor-add-group-btn"
              onClick={() => setAddingGroup(true)}
            >
              <FolderPlus size={13} />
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
          {/* Summary Strip */}
          <div className="monitor-summary-strip">
            <div className="monitor-summary-pill">
              <div>
                <span>主机信息指标 ({hostWidgets.length} 项)</span>
                <strong>
                  {macTempWidget ? `${macTempWidget.value.toFixed(1)} °C` : '正常'}
                </strong>
              </div>
              <small>
                外接盘 {extDiskWidget ? `${extDiskWidget.value.toFixed(0)} °C` : '—'}
              </small>
            </div>
            <div className="monitor-summary-pill">
              <div>
                <span>AI 订阅监控 ({aiWidgets.length} 项)</span>
                <strong>
                  {deepseekWidget
                    ? `${deepseekWidget.unit} ${deepseekWidget.value.toFixed(2)}`
                    : '已就绪'}
                </strong>
              </div>
              <small>
                {board.settings.hasDeepseekKey
                  ? `已绑密钥 ${board.settings.deepseekKeyMasked}`
                  : '支持 DeepSeek API 实时拉取'}
              </small>
            </div>
            <div className="monitor-summary-pill">
              <div>
                <span>阈值监控状态</span>
                <strong style={{ color: alertCount > 0 ? '#d97706' : '#3b7a43' }}>
                  {alertCount > 0 ? `${alertCount} 项预警` : '全部正常'}
                </strong>
              </div>
              <small>点击任意指标名称可自定义命名</small>
            </div>
          </div>

          {displayMode === 'canvas' ? (
            <div className="monitor-widgets-grid">
              {shownWidgets.map(w => {
                const ratio = Math.max(
                  0,
                  Math.min(100, ((w.value - w.min) / (w.max - w.min || 1)) * 100)
                )
                return (
                  <article
                    key={w.id}
                    data-widget-id={w.id}
                    className={`monitor-widget-card status-${w.status}`}
                  >
                    <div className="widget-card-top">
                      <div className="widget-title-area">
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
                        <span className={`widget-status-badge ${w.status}`}>
                          {w.status === 'critical'
                            ? '告警'
                            : w.status === 'warning'
                            ? '预警'
                            : '正常'}
                        </span>
                        <button
                          type="button"
                          className="widget-icon-btn"
                          title="联动 Agent 诊断此指标"
                          aria-label={`Agent 诊断 ${w.name}`}
                          onClick={() => onAskAgentWithMetric(w)}
                        >
                          <Bot size={14} />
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

                    <div className="widget-value-row">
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

                    <div className="widget-meter-track" title={`量程 ${w.min} ~ ${w.max} ${w.unit}`}>
                      <div className="widget-meter-fill" style={{ width: `${ratio}%` }} />
                    </div>

                    <div className="widget-card-footer">
                      <span className="widget-subtitle" title={w.subtitle}>
                        {w.subtitle}
                      </span>
                      <span className="widget-source-tag">
                        {w.sourceMode === 'live' ? '实时传感器' : '支持校准'}
                      </span>
                    </div>
                  </article>
                )
              })}
            </div>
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
                      <td>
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
                        <span className={`widget-status-badge ${w.status}`}>
                          {w.status === 'critical'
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
            <h2>配置监控项 · {editingWidget.name}</h2>
            <label className="monitor-field">
              <span>自定义显示名称</span>
              <input
                aria-label="自定义显示名称"
                value={editName}
                onChange={e => setEditName(e.target.value)}
                required
              />
            </label>
            <div className="monitor-field-row">
              <label className="monitor-field">
                <span>所属 Tab 分组</span>
                <select value={editGroup} onChange={e => setEditGroup(e.target.value)}>
                  {groups.map(g => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="monitor-field">
                <span>单位</span>
                <input value={editUnit} onChange={e => setEditUnit(e.target.value)} />
              </label>
            </div>
            <div className="monitor-field-row">
              <label className="monitor-field">
                <span>手动校准值（留空则使用实时传感器）</span>
                <input
                  type="number"
                  step="0.1"
                  aria-label="手动校准值"
                  placeholder="留空自动采集"
                  value={editManual}
                  onChange={e => setEditManual(e.target.value)}
                />
              </label>
              <label className="monitor-field">
                <span>来源说明 / 备注</span>
                <input value={editSubtitle} onChange={e => setEditSubtitle(e.target.value)} />
              </label>
            </div>
            <div className="monitor-field-row">
              <label className="monitor-field">
                <span>高温/高负载预警上限 (&gt;)</span>
                <input
                  type="number"
                  step="0.1"
                  placeholder="例如 75"
                  value={editWarnAbove}
                  onChange={e => setEditWarnAbove(e.target.value)}
                />
              </label>
              <label className="monitor-field">
                <span>余额不足预警下限 (&lt;)</span>
                <input
                  type="number"
                  step="0.1"
                  placeholder="例如 20"
                  value={editWarnBelow}
                  onChange={e => setEditWarnBelow(e.target.value)}
                />
              </label>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 12 }}>
              <button
                type="button"
                className="secondary"
                style={{ color: '#ac6253' }}
                onClick={async () => {
                  await onDeleteWidget(editingWidget.id)
                  setEditingWidget(null)
                }}
              >
                <Trash2 size={14} />
                删除此项
              </button>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="secondary" onClick={() => setEditingWidget(null)}>
                  取消
                </button>
                <button type="submit" className="primary">
                  保存配置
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
            <h2>新增监控项</h2>
            <label className="monitor-field">
              <span>自定义监控名称</span>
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
                <span>所属 Tab 分组</span>
                <select value={newGroup} onChange={e => setNewGroup(e.target.value)}>
                  {groups.map(g => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="monitor-field">
                <span>指标模板类型</span>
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
              </label>
            </div>
            <div className="monitor-field-row">
              <label className="monitor-field">
                <span>当前初始数值</span>
                <input
                  type="number"
                  step="0.1"
                  value={newValue}
                  onChange={e => setNewValue(e.target.value)}
                />
              </label>
              <label className="monitor-field">
                <span>单位（°C / RPM / W / ¥ / $）</span>
                <input value={newUnit} onChange={e => setNewUnit(e.target.value)} />
              </label>
            </div>
            <div className="monitor-field-row">
              <label className="monitor-field">
                <span>预警上限 (&gt; 可选)</span>
                <input
                  type="number"
                  step="0.1"
                  placeholder="如温度 75"
                  value={newWarnAbove}
                  onChange={e => setNewWarnAbove(e.target.value)}
                />
              </label>
              <label className="monitor-field">
                <span>预警下限 (&lt; 可选)</span>
                <input
                  type="number"
                  step="0.1"
                  placeholder="如余额 20"
                  value={newWarnBelow}
                  onChange={e => setNewWarnBelow(e.target.value)}
                />
              </label>
            </div>
            <label className="monitor-field">
              <span>数据源描述</span>
              <input
                placeholder="例如：Hermes 节点集群 / 雷电硬盘盒"
                value={newSubtitle}
                onChange={e => setNewSubtitle(e.target.value)}
              />
            </label>
            <div>
              <button type="button" className="secondary" onClick={() => setAddingWidget(false)}>
                取消
              </button>
              <button type="submit" className="primary">
                添加监控项
              </button>
            </div>
          </form>
        </div>
      )}

      {/* DeepSeek API Key & Polling Settings Modal */}
      {settingsModal && (
        <div
          className="modal-backdrop"
          onMouseDown={e => e.target === e.currentTarget && setSettingsModal(false)}
        >
          <form
            className="modal monitor-modal-form"
            onSubmit={async e => {
              e.preventDefault()
              const payload: { deepseekApiKey?: string; refreshSeconds?: number } = {
                refreshSeconds: Number(refreshSecInput) || 10
              }
              if (apiKeyInput.trim() !== '') {
                payload.deepseekApiKey = apiKeyInput.trim()
              }
              await onSaveSettings(payload)
              setSettingsModal(false)
            }}
          >
            <h2>DeepSeek 余额接入与采样设置</h2>
            <label className="monitor-field">
              <span>
                DeepSeek API Key{' '}
                {board.settings.hasDeepseekKey
                  ? `（当前已绑定：${board.settings.deepseekKeyMasked}）`
                  : '（配置后自动请求 api.deepseek.com/user/balance）'}
              </span>
              <input
                type="password"
                placeholder="输入 sk-... 更新密钥，留空保持现有设置"
                value={apiKeyInput}
                onChange={e => setApiKeyInput(e.target.value)}
              />
            </label>
            <label className="monitor-field">
              <span>自动轮询采样间隔（秒）</span>
              <input
                type="number"
                min={3}
                max={3600}
                value={refreshSecInput}
                onChange={e => setRefreshSecInput(e.target.value)}
              />
            </label>
            <div>
              <button type="button" className="secondary" onClick={() => setSettingsModal(false)}>
                取消
              </button>
              <button type="submit" className="primary">
                保存并同步
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}
