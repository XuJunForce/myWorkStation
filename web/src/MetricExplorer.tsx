import {WorkbenchButton} from './Workbench'
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  Bookmark,
  Bot,
  Check,
  ChevronDown,
  Download,
  EyeOff,
  Filter,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Trash2,
  Undo2,
  X
} from 'lucide-react'
import type { MonitorBoard, MonitorWidget } from './MonitorView'
import {
  ALL_METRICS,
  BUCKET_LABELS,
  CONDITION_LABELS,
  FIELD_LABELS,
  OP_LABELS,
  RANGE_PRESETS,
  STATUS_LABELS,
  WEEKDAY_LABELS,
  applyFilters,
  computeStats,
  decodeState,
  defaultCondition,
  describeCondition,
  describeSteps,
  encodeState,
  formatAxisTime,
  formatTime,
  formatValue,
  medianInterval,
  newId,
  prepareSeries,
  resolveRange,
  type ApiPoint,
  type Bucket,
  type Condition,
  type ConditionType,
  type ExplorerState,
  type FilterStep,
  type RangeKey,
  type SampleStatus,
  type SeriesPoint,
  type SeriesStats,
  type ValueOp
} from './metricFilters'
import './metricExplorer.css'

const PALETTE = ['#38bdf8', '#f59e0b', '#a78bfa', '#34d399', '#f472b6', '#fb7185', '#60a5fa', '#facc15', '#2dd4bf', '#c084fc', '#f97316', '#94a3b8']
const MAX_METRICS = 12
const LIVE_REFRESH_MS = 30_000

type HistoryResponse = { bucket: Exclude<Bucket, 'auto'>; from: number; to: number; series: Record<string, ApiPoint[]> }
type SavedView = { id: string; name: string; query: string; created: string }

export type MetricExplorerProps = {
  board: MonitorBoard | null
  sidebar: boolean
  onToggleSidebar: () => void
  onBack: () => void
  onRefresh: () => Promise<void>
  onAskAgent: (prompt: string) => void
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch('/api/' + path, init)
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error((data as { error?: string }).error || '请求失败')
  return data as T
}

export function explorerHref(ids: string[]) {
  return '/monitor/explore?' + encodeState({ ids, range: '24h', bucket: 'auto', steps: [], scale: 'auto' })
}

function fallbackSeriesFromWidget(w: MonitorWidget | undefined, from: number, to: number): ApiPoint[] {
  if (!w) return []
  const raw = w.history && w.history.length > 0 ? w.history : Number.isFinite(w.value) && w.updated ? [w.value] : []
  if (!raw.length) return []
  const intervalMs = Math.max(1000, (w.source?.intervalSeconds || 60) * 1000)
  const parsed = w.updated ? new Date(w.updated).getTime() : NaN
  const base = Number.isFinite(parsed) ? parsed : Date.now()
  const out: ApiPoint[] = []
  for (let i = 0; i < raw.length; i++) {
    const t = base - (raw.length - 1 - i) * intervalMs
    if (t < from || t > to) continue
    const v = raw[i]
    let s: SampleStatus = 'normal'
    if (w.warnAbove !== undefined && v >= w.warnAbove) s = v >= w.warnAbove * 1.12 ? 'critical' : 'warning'
    else if (w.warnBelow !== undefined && v <= w.warnBelow) s = v <= w.warnBelow * 0.5 ? 'critical' : 'warning'
    out.push({ t, v, lo: v, hi: v, n: 1, s })
  }
  return out
}

export function MetricExplorer({ board, sidebar, onToggleSidebar, onBack, onRefresh, onAskAgent }: MetricExplorerProps) {
  const widgets = board?.widgets || []
  const [state, setState] = useState<ExplorerState>(() => decodeState(window.location.search))
  const [data, setData] = useState<HistoryResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [live, setLive] = useState(true)
  const [zoomStack, setZoomStack] = useState<Pick<ExplorerState, 'range' | 'from' | 'to'>[]>([])
  const [refreshing, setRefreshing] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(() => !matchMedia('(max-width: 600px)').matches)
  const [reloadTick, setReloadTick] = useState(0)

  const byId = useMemo(() => Object.fromEntries(widgets.map(w => [w.id, w])), [widgets])
  const ids = useMemo(() => state.ids.filter(id => byId[id] || !board), [state.ids, byId, board])
  const colorOf = useCallback((id: string) => PALETTE[Math.max(0, state.ids.indexOf(id)) % PALETTE.length], [state.ids])
  const nameOf = useCallback((id: string) => byId[id]?.name || id, [byId])
  const unitOf = useCallback((id: string) => byId[id]?.unit || '', [byId])

  // Default to the first metric when the URL carries none.
  useEffect(() => {
    if (state.ids.length === 0 && widgets.length > 0) setState(s => ({ ...s, ids: [widgets[0].id] }))
  }, [state.ids.length, widgets])

  // URL is the source of truth for sharing and the Agent.
  useEffect(() => {
    const target = '/monitor/explore?' + encodeState(state)
    if (window.location.pathname + window.location.search !== target) window.history.replaceState(window.history.state, '', target)
  }, [state])

  const update = (patch: Partial<ExplorerState>) => setState(s => ({ ...s, ...patch }))

  // Fetch history.
  useEffect(() => {
    if (ids.length === 0) {
      setData(null)
      return
    }
    const ctrl = new AbortController()
    const { from, to } = resolveRange(state)
    const q = new URLSearchParams({ ids: ids.join(','), from: String(from), to: String(to), bucket: state.bucket })
    setLoading(true)
    request<HistoryResponse>('monitor/history?' + q.toString(), { signal: ctrl.signal })
      .then(res => {
        setData(res)
        setError('')
      })
      .catch(e => {
        if ((e as Error).name !== 'AbortError') setError((e as Error).message)
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false)
      })
    return () => ctrl.abort()
  }, [ids.join(','), state.range, state.from, state.to, state.bucket, reloadTick])

  // Live refresh for relative ranges.
  useEffect(() => {
    if (!live || state.range === 'custom') return
    const t = window.setInterval(() => setReloadTick(x => x + 1), LIVE_REFRESH_MS)
    return () => window.clearInterval(t)
  }, [live, state.range])

  const range = data ? { from: data.from, to: data.to } : resolveRange(state)
  const filtered = state.steps.length > 0

  const series = useMemo(() => {
    const out: Record<string, SeriesPoint[]> = {}
    for (const id of ids) {
      const apiPts = data?.series[id]
      const pts = apiPts && apiPts.length > 0 ? apiPts : fallbackSeriesFromWidget(byId[id], range.from, range.to)
      out[id] = prepareSeries(pts)
    }
    return out
  }, [data, ids.join(','), byId, range.from, range.to])

  const result = useMemo(() => applyFilters(series, ids, state.steps), [series, ids.join(','), state.steps])
  const stats = useMemo(() => {
    const out: Record<string, SeriesStats> = {}
    for (const id of ids) out[id] = computeStats(series[id] || [], result.masks[id])
    return out
  }, [series, result, ids.join(',')])

  // ---- Actions ----
  const toggleMetric = (id: string) => {
    setState(s => {
      if (s.ids.includes(id)) {
        const next = s.ids.filter(x => x !== id)
        return { ...s, ids: next, steps: pruneSteps(s.steps, next) }
      }
      if (s.ids.length >= MAX_METRICS) return s
      return { ...s, ids: [...s.ids, id] }
    })
  }
  const setRange = (key: RangeKey) => {
    setZoomStack([])
    if (key === 'custom') {
      const r = resolveRange(state)
      update({ range: 'custom', from: r.from, to: r.to })
    } else update({ range: key, from: undefined, to: undefined })
  }
  const zoomTo = (from: number, to: number) => {
    setZoomStack(z => [...z, { range: state.range, from: state.from, to: state.to }])
    update({ range: 'custom', from: Math.round(from), to: Math.round(to) })
  }
  const undoZoom = () => {
    const prev = zoomStack[zoomStack.length - 1]
    if (!prev) return
    setZoomStack(z => z.slice(0, -1))
    update(prev)
  }
  const setSteps = (steps: FilterStep[]) => update({ steps })
  const triggerRefresh = async () => {
    setRefreshing(true)
    try {
      await onRefresh()
      await new Promise(r => setTimeout(r, 600))
      setReloadTick(x => x + 1)
    } finally {
      setRefreshing(false)
    }
  }

  const exportCsv = () => {
    const header = ['指标', '时间', '数值', '最低', '最高', '样本数', '较前一点变化', '变化百分比', '状态', '单位']
    const rows: (string | number)[][] = []
    for (const id of ids) {
      const pts = series[id] || []
      const mask = result.masks[id]
      pts.forEach((p, i) => {
        if (!mask?.[i]) return
        rows.push([
          nameOf(id),
          formatTime(p.t, true),
          p.n ? p.v : '',
          p.n ? p.lo : '',
          p.n ? p.hi : '',
          p.n,
          p.diff === null ? '' : p.diff.toFixed(3),
          p.pct === null ? '' : p.pct.toFixed(2) + '%',
          STATUS_LABELS[p.s],
          unitOf(id)
        ])
      })
    }
    const esc = (v: string | number) => {
      const s = String(v)
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
    }
    const blob = new Blob(['\uFEFF' + [header, ...rows].map(r => r.map(esc).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `监控分析_${ids.map(nameOf).join('+').slice(0, 60)}_${new Date().toISOString().slice(0, 10)}.csv`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }

  const askAgent = () => {
    const lines = [
      '请分析以下监控数据筛选结果，找出异常模式、可能原因和建议。',
      `时间范围：${formatTime(range.from)} 至 ${formatTime(range.to)}，粒度：${data ? BUCKET_LABELS[data.bucket] : '—'}`,
      `筛选条件：${filtered ? describeSteps(state.steps, nameOf, unitOf) : '无'}`,
      `筛选漏斗：${result.counts.map(n => n.toLocaleString('zh-CN')).join(' → ')}`,
      '指标统计（基于筛选后的数据）：'
    ]
    for (const id of ids) {
      const s = stats[id]
      const u = unitOf(id)
      lines.push(
        `- ${nameOf(id)}：保留 ${s.count}/${(series[id] || []).length} 条；均值 ${formatValue(s.avg, u)} ${u}；最高 ${formatValue(s.max, u)} ${u}${s.maxT ? `（${formatTime(s.maxT)}）` : ''}；最低 ${formatValue(s.min, u)} ${u}${s.minT ? `（${formatTime(s.minT)}）` : ''}；P95 ${formatValue(s.p95, u)}；告警占比 ${(s.alertRatio * 100).toFixed(1)}%；采集失败 ${s.errors} 次`
      )
      const kept = (series[id] || []).filter((_, i) => result.masks[id]?.[i]).slice(-12)
      if (kept.length) lines.push(`  最近命中：${kept.map(p => `${formatTime(p.t)} ${p.n ? formatValue(p.v, u) : '失败'}`).join('，')}`)
    }
    lines.push(`分析链接：${window.location.origin}/monitor/explore?${encodeState(state)}`)
    onAskAgent(lines.join('\n'))
  }

  const loadView = (v: SavedView) => {
    setZoomStack([])
    setState(decodeState(v.query, state.ids))
  }

  return (
    <div className="monitor-page mx-page" data-testid="metric-explorer">
      <header className="monitor-header">
        <div className="monitor-header-left">
          <WorkbenchButton />
          <button type="button" className="widget-icon-btn" aria-label="切换侧栏" title="切换侧栏" onClick={onToggleSidebar}>
            {sidebar ? <PanelLeftClose size={18} /> : <PanelLeftOpen size={18} />}
          </button>
          <button type="button" className="mx-back" onClick={onBack} title="返回监控画板">
            <ArrowLeft size={15} />
            <span>监控画板</span>
          </button>
          <h1>指标分析</h1>
        </div>
        <div className="monitor-header-actions">
          <SavedViews currentQuery={encodeState(state)} onLoad={loadView} />
          <button type="button" className={`monitor-btn mx-live ${live && state.range !== 'custom' ? 'on' : ''}`} onClick={() => setLive(!live)} disabled={state.range === 'custom'} title="相对时间范围下每 30 秒自动刷新" aria-pressed={live}>
            <Radio size={14} />
            <span>实时</span>
          </button>
          <button type="button" className="monitor-btn" disabled={refreshing} onClick={triggerRefresh}>
            <RefreshCw size={14} className={refreshing ? 'spin' : ''} />
            <span>{refreshing ? '采集中…' : '即时采样'}</span>
          </button>
          <button type="button" className="monitor-btn" onClick={exportCsv} disabled={!data}>
            <Download size={14} />
            <span>导出 CSV</span>
          </button>
          <button type="button" className="monitor-btn primary" onClick={askAgent} disabled={!data}>
            <Bot size={14} />
            <span>Agent 诊断</span>
          </button>
        </div>
      </header>

      <div className="mx-body">
        <MetricPicker
          open={pickerOpen}
          onToggle={() => setPickerOpen(!pickerOpen)}
          board={board}
          selected={state.ids}
          colorOf={colorOf}
          onToggleMetric={toggleMetric}
          onOnly={id => setState(s => ({ ...s, ids: [id], steps: pruneSteps(s.steps, [id]) }))}
        />

        <main className="mx-main">
          <section className="mx-toolbar" aria-label="时间范围与粒度">
            <div className="mx-segmented" role="group" aria-label="时间范围">
              {RANGE_PRESETS.map(r => (
                <button key={r.key} type="button" className={state.range === r.key ? 'active' : ''} onClick={() => setRange(r.key)}>
                  {r.label}
                </button>
              ))}
              <button type="button" className={state.range === 'custom' ? 'active' : ''} onClick={() => setRange('custom')}>
                自定义
              </button>
            </div>
            {state.range === 'custom' && (
              <div className="mx-custom-range">
                <input type="datetime-local" aria-label="开始时间" value={toLocalInput(state.from)} onChange={e => { const t = fromLocalInput(e.target.value); if (t) update({ from: t }) }} />
                <span>至</span>
                <input type="datetime-local" aria-label="结束时间" value={toLocalInput(state.to)} onChange={e => { const t = fromLocalInput(e.target.value); if (t) update({ to: t }) }} />
              </div>
            )}
            {zoomStack.length > 0 && (
              <button type="button" className="mx-chip-btn" onClick={undoZoom}>
                <Undo2 size={13} />
                <span>撤销缩放</span>
              </button>
            )}
            <div className="mx-toolbar-spacer" />
            <label className="mx-select-label">
              <span>粒度</span>
              <select value={state.bucket} onChange={e => update({ bucket: e.target.value as Bucket })}>
                {(Object.keys(BUCKET_LABELS) as Bucket[]).map(b => (
                  <option key={b} value={b}>
                    {BUCKET_LABELS[b]}
                  </option>
                ))}
              </select>
              {data && state.bucket !== data.bucket && <em title="跨度较大或原始数据已归档时自动调整">实际 {BUCKET_LABELS[data.bucket]}</em>}
            </label>
            {ids.length > 1 && (
              <label className="mx-select-label">
                <span>纵轴</span>
                <select value={state.scale} onChange={e => update({ scale: e.target.value as ExplorerState['scale'] })}>
                  <option value="auto">自动</option>
                  <option value="shared">共享刻度</option>
                  <option value="normalized">各自归一化</option>
                </select>
              </label>
            )}
          </section>

          <FilterSteps
            steps={state.steps}
            ids={ids}
            counts={result.counts}
            nameOf={nameOf}
            unitOf={unitOf}
            colorOf={colorOf}
            widgetsById={byId}
            aggregated={!!data && data.bucket !== 'raw'}
            onChange={setSteps}
          />

          {error && (
            <div className="mx-banner" role="alert">
              <span>{error}</span>
              <button type="button" onClick={() => setError('')} aria-label="关闭">
                <X size={14} />
              </button>
            </div>
          )}

          <section className="mx-card mx-chart-card">
            <div className="mx-legend">
              {ids.map(id => (
                <span key={id} className="mx-legend-item">
                  <i style={{ background: colorOf(id) }} />
                  <span>{nameOf(id)}</span>
                  <em>
                    {filtered ? `${result.perSeries[id]?.at(-1)?.toLocaleString('zh-CN')} / ` : ''}
                    {(series[id] || []).length.toLocaleString('zh-CN')} 点
                  </em>
                </span>
              ))}
              {loading && <span className="mx-loading">加载中…</span>}
            </div>
            <ExplorerChart
              ids={ids}
              series={series}
              masks={result.masks}
              filtered={filtered}
              from={range.from}
              to={range.to}
              colorOf={colorOf}
              widgetsById={byId}
              scale={state.scale}
              onZoom={zoomTo}
            />
            <p className="mx-hint">在图上拖动可框选放大；{filtered ? '彩色为筛选命中，浅色为全部数据。' : '添加筛选步骤后，命中数据会高亮显示。'}</p>
          </section>

          <StatsPanel ids={ids} stats={stats} series={series} nameOf={nameOf} unitOf={unitOf} colorOf={colorOf} />

          <SampleTable ids={ids} series={series} masks={result.masks} nameOf={nameOf} unitOf={unitOf} colorOf={colorOf} aggregated={!!data && data.bucket !== 'raw'} />
        </main>
      </div>
    </div>
  )
}

function pruneSteps(steps: FilterStep[], ids: string[]): FilterStep[] {
  return steps
    .map(s => ({ ...s, conditions: s.conditions.filter(c => !('metric' in c) || c.metric === ALL_METRICS || ids.includes(c.metric)) }))
    .filter(s => s.conditions.length > 0)
}

const pad = (n: number) => String(n).padStart(2, '0')
function toLocalInput(t?: number) {
  if (!t) return ''
  const d = new Date(t)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}
function fromLocalInput(v: string) {
  const t = new Date(v).getTime()
  return Number.isFinite(t) ? t : 0
}

// ======================================================================
// Metric picker
// ======================================================================

function MetricPicker({
  open,
  onToggle,
  board,
  selected,
  colorOf,
  onToggleMetric,
  onOnly
}: {
  open: boolean
  onToggle: () => void
  board: MonitorBoard | null
  selected: string[]
  colorOf: (id: string) => string
  onToggleMetric: (id: string) => void
  onOnly: (id: string) => void
}) {
  const [query, setQuery] = useState('')
  if (!open) {
    return (
      <aside className="mx-picker collapsed">
        <button type="button" className="mx-picker-toggle" onClick={onToggle} title="展开指标列表" aria-label="展开指标列表">
          <PanelLeftOpen size={16} />
        </button>
        {selected.map(id => (
          <i key={id} className="mx-picker-dot" style={{ background: colorOf(id) }} />
        ))}
      </aside>
    )
  }
  const q = query.trim().toLowerCase()
  const groups = [...(board?.groups || [])].sort((a, b) => a.order - b.order)
  const widgets = board?.widgets || []
  return (
    <aside className="mx-picker" aria-label="选择指标">
      <div className="mx-picker-head">
        <span>指标 · {selected.length}/{MAX_METRICS}</span>
        <button type="button" className="mx-picker-toggle" onClick={onToggle} title="收起指标列表" aria-label="收起指标列表">
          <PanelLeftClose size={15} />
        </button>
      </div>
      <label className="mx-search">
        <Search size={13} />
        <input value={query} onChange={e => setQuery(e.target.value)} placeholder="搜索指标" aria-label="搜索指标" />
      </label>
      <div className="mx-picker-list">
        {groups.map(g => {
          const items = widgets.filter(w => w.group === g.id && (!q || w.name.toLowerCase().includes(q)))
          if (!items.length) return null
          return (
            <div key={g.id} className="mx-picker-group">
              <div className="mx-picker-group-name">{g.name}</div>
              {items.map(w => {
                const on = selected.includes(w.id)
                const disabled = !on && selected.length >= MAX_METRICS
                return (
                  <div key={w.id} className={`mx-picker-item ${on ? 'on' : ''}`}>
                    <button type="button" role="checkbox" aria-checked={on} disabled={disabled} onClick={() => onToggleMetric(w.id)} title={disabled ? `最多同时对比 ${MAX_METRICS} 个指标` : undefined}>
                      <span className="mx-check" style={on ? { background: colorOf(w.id) } : undefined}>
                        {on && <Check size={11} strokeWidth={3} />}
                      </span>
                      <span className="mx-picker-name">{w.name}</span>
                      <span className={`mx-picker-status ${w.status}`} />
                    </button>
                    <button type="button" className="mx-only" onClick={() => onOnly(w.id)} title="只看此指标">
                      仅此
                    </button>
                  </div>
                )
              })}
            </div>
          )
        })}
      </div>
    </aside>
  )
}

// ======================================================================
// Filter steps
// ======================================================================

function FilterSteps({
  steps,
  ids,
  counts,
  nameOf,
  unitOf,
  colorOf,
  widgetsById,
  aggregated,
  onChange
}: {
  steps: FilterStep[]
  ids: string[]
  counts: number[]
  nameOf: (id: string) => string
  unitOf: (id: string) => string
  colorOf: (id: string) => string
  widgetsById: Record<string, MonitorWidget>
  aggregated: boolean
  onChange: (steps: FilterStep[]) => void
}) {
  const [editing, setEditing] = useState<{ step: string; index: number } | null>(null)
  const [adding, setAdding] = useState<string | null>(null) // step id or 'new'
  const primary = ids[0]
  const defaultMetric = ids.length > 1 ? ALL_METRICS : primary || ALL_METRICS

  const makeCondition = (type: ConditionType) => defaultCondition(type, defaultMetric, widgetsById[primary]?.warnAbove)

  const addStep = (type: ConditionType) => {
    const step: FilterStep = { id: newId(), conditions: [makeCondition(type)] }
    onChange([...steps, step])
    setEditing({ step: step.id, index: 0 })
    setAdding(null)
  }
  const addCondition = (stepId: string, type: ConditionType) => {
    const next = steps.map(s => (s.id === stepId ? { ...s, conditions: [...s.conditions, makeCondition(type)] } : s))
    onChange(next)
    const s = next.find(x => x.id === stepId)
    if (s) setEditing({ step: stepId, index: s.conditions.length - 1 })
    setAdding(null)
  }
  const patchCondition = (stepId: string, index: number, c: Condition) =>
    onChange(steps.map(s => (s.id === stepId ? { ...s, conditions: s.conditions.map((x, i) => (i === index ? c : x)) } : s)))
  const removeCondition = (stepId: string, index: number) => {
    onChange(
      steps
        .map(s => (s.id === stepId ? { ...s, conditions: s.conditions.filter((_, i) => i !== index) } : s))
        .filter(s => s.conditions.length > 0)
    )
    setEditing(null)
  }
  const moveStep = (index: number, delta: number) => {
    const next = [...steps]
    const [s] = next.splice(index, 1)
    next.splice(Math.max(0, Math.min(next.length, index + delta)), 0, s)
    onChange(next)
  }

  const total = counts[0] || 0
  const pct = (n: number) => (total ? `${((n / total) * 100).toFixed(n / total < 0.01 && n > 0 ? 2 : 1)}%` : '—')

  return (
    <section className="mx-card mx-filters" aria-label="多步筛选">
      <div className="mx-filters-head">
        <div className="mx-filters-title">
          <Filter size={14} />
          <span>筛选步骤</span>
          <em>步骤之间为“且”，同一步骤内条件为“或”</em>
        </div>
        <div className="mx-funnel" aria-label="筛选漏斗">
          <span className="mx-funnel-node">
            全部 <b>{total.toLocaleString('zh-CN')}</b>
          </span>
          {steps.map((s, i) => (
            <React.Fragment key={s.id}>
              <span className="mx-funnel-arrow">→</span>
              <span className="mx-funnel-node" title={`步骤 ${i + 1} 后剩余 ${pct(counts[i + 1] || 0)}`}>
                {i + 1} <b>{(counts[i + 1] || 0).toLocaleString('zh-CN')}</b>
              </span>
            </React.Fragment>
          ))}
          {steps.length > 0 && (
            <>
              <span className="mx-funnel-pct">{pct(counts[steps.length] || 0)}</span>
              <button type="button" className="mx-text-btn" onClick={() => onChange([])}>
                清空
              </button>
            </>
          )}
        </div>
      </div>

      {steps.map((step, si) => {
        const before = counts[si] || 0
        const after = counts[si + 1] || 0
        return (
          <div key={step.id} className={`mx-step ${step.exclude ? 'exclude' : ''}`}>
            <div className="mx-step-index">{si + 1}</div>
            <div className="mx-step-body">
              <div className="mx-step-conditions">
                <span className="mx-step-verb">{step.exclude ? '排除' : '保留'}</span>
                {step.conditions.map((c, ci) => (
                  <React.Fragment key={ci}>
                    {ci > 0 && <span className="mx-or">或</span>}
                    <button
                      type="button"
                      className={`mx-cond-chip ${editing?.step === step.id && editing.index === ci ? 'active' : ''}`}
                      onClick={() => setEditing(editing?.step === step.id && editing.index === ci ? null : { step: step.id, index: ci })}
                    >
                      {'metric' in c && c.metric !== ALL_METRICS && <i style={{ background: colorOf(c.metric) }} />}
                      <span>{describeCondition(c, nameOf, unitOf)}</span>
                    </button>
                  </React.Fragment>
                ))}
                <TypeMenu open={adding === step.id} onOpen={() => setAdding(adding === step.id ? null : step.id)} onPick={t => addCondition(step.id, t)} label="或" />
              </div>
              {editing?.step === step.id && step.conditions[editing.index] && (
                <ConditionEditor
                  condition={step.conditions[editing.index]}
                  ids={ids}
                  nameOf={nameOf}
                  unitOf={unitOf}
                  widgetsById={widgetsById}
                  aggregated={aggregated}
                  onChange={c => patchCondition(step.id, editing.index, c)}
                  onRemove={() => removeCondition(step.id, editing.index)}
                  onDone={() => setEditing(null)}
                />
              )}
            </div>
            <div className="mx-step-side">
              <span className="mx-step-count" title={`${before.toLocaleString('zh-CN')} → ${after.toLocaleString('zh-CN')}`}>
                <b>{after.toLocaleString('zh-CN')}</b>
                <em>−{(before - after).toLocaleString('zh-CN')}</em>
              </span>
              <button type="button" className={`mx-icon-btn ${step.exclude ? 'on' : ''}`} title={step.exclude ? '改为保留匹配项' : '改为排除匹配项'} aria-pressed={!!step.exclude} onClick={() => onChange(steps.map(s => (s.id === step.id ? { ...s, exclude: !s.exclude } : s)))}>
                <EyeOff size={13} />
              </button>
              <button type="button" className="mx-icon-btn" title="上移" disabled={si === 0} onClick={() => moveStep(si, -1)}>
                <ChevronDown size={13} style={{ transform: 'rotate(180deg)' }} />
              </button>
              <button type="button" className="mx-icon-btn" title="删除步骤" onClick={() => onChange(steps.filter(s => s.id !== step.id))}>
                <Trash2 size={13} />
              </button>
            </div>
          </div>
        )
      })}

      <div className="mx-add-step">
        <TypeMenu open={adding === 'new'} onOpen={() => setAdding(adding === 'new' ? null : 'new')} onPick={addStep} label={steps.length ? '添加下一步筛选' : '添加筛选步骤'} wide />
        {steps.length === 0 && (
          <div className="mx-quick">
            <span>快速筛选：</span>
            <button type="button" className="mx-chip-btn" onClick={() => addStep('status')}>
              只看告警
            </button>
            <button type="button" className="mx-chip-btn" onClick={() => addStep('change')}>
              突变点
            </button>
            <button type="button" className="mx-chip-btn" onClick={() => onChange([{ id: newId(), conditions: [{ type: 'time', from: '22:00', to: '07:00' }] }])}>
              夜间
            </button>
            <button type="button" className="mx-chip-btn" onClick={() => addStep('weekday')}>
              工作日
            </button>
          </div>
        )}
      </div>
    </section>
  )
}

function TypeMenu({ open, onOpen, onPick, label, wide }: { open: boolean; onOpen: () => void; onPick: (t: ConditionType) => void; label: string; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onOpen()
    }
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onOpen()
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', esc)
    }
  }, [open])
  return (
    <div className="mx-type-menu-wrap" ref={ref}>
      <button type="button" className={wide ? 'mx-add-btn' : 'mx-cond-add'} onClick={onOpen} aria-expanded={open} aria-haspopup="menu">
        <Plus size={13} />
        <span>{label}</span>
      </button>
      {open && (
        <div className="mx-type-menu" role="menu">
          {(Object.keys(CONDITION_LABELS) as ConditionType[]).map(t => (
            <button key={t} type="button" role="menuitem" onClick={() => onPick(t)}>
              {CONDITION_LABELS[t]}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function NumberInput({ value, onChange, label }: { value: number; onChange: (v: number) => void; label: string }) {
  const [text, setText] = useState(String(value))
  useEffect(() => {
    if (Number(text) !== value) setText(String(value))
  }, [value])
  return (
    <input
      type="number"
      aria-label={label}
      value={text}
      step="any"
      onChange={e => {
        setText(e.target.value)
        const n = Number(e.target.value)
        if (e.target.value.trim() !== '' && Number.isFinite(n)) onChange(n)
      }}
    />
  )
}

function ConditionEditor({
  condition: c,
  ids,
  nameOf,
  unitOf,
  widgetsById,
  aggregated,
  onChange,
  onRemove,
  onDone
}: {
  condition: Condition
  ids: string[]
  nameOf: (id: string) => string
  unitOf: (id: string) => string
  widgetsById: Record<string, MonitorWidget>
  aggregated: boolean
  onChange: (c: Condition) => void
  onRemove: () => void
  onDone: () => void
}) {
  const metricSelect = 'metric' in c && (
    <label className="mx-field">
      <span>作用于</span>
      <select value={c.metric} onChange={e => onChange({ ...c, metric: e.target.value } as Condition)}>
        <option value={ALL_METRICS}>{ids.length > 1 ? '每个指标各自判断' : '当前指标'}</option>
        {ids.length > 1 &&
          ids.map(id => (
            <option key={id} value={id}>
              当 {nameOf(id)} 满足时（全部指标同时刻）
            </option>
          ))}
      </select>
    </label>
  )
  const unit = 'metric' in c && c.metric !== ALL_METRICS ? unitOf(c.metric) : ids.length === 1 ? unitOf(ids[0]) : ''
  const thresholdWidget = 'metric' in c ? widgetsById[c.metric === ALL_METRICS ? ids[0] : c.metric] : undefined

  return (
    <div className="mx-editor" onKeyDown={e => e.key === 'Escape' && onDone()}>
      <div className="mx-editor-type">{CONDITION_LABELS[c.type]}</div>
      <div className="mx-editor-fields">
        {metricSelect}
        {c.type === 'status' && (
          <div className="mx-toggle-group" role="group" aria-label="状态">
            {(Object.keys(STATUS_LABELS) as SampleStatus[]).map(s => (
              <button
                key={s}
                type="button"
                className={`mx-toggle ${s} ${c.values.includes(s) ? 'on' : ''}`}
                aria-pressed={c.values.includes(s)}
                onClick={() => onChange({ ...c, values: c.values.includes(s) ? c.values.filter(x => x !== s) : [...c.values, s] })}
              >
                {STATUS_LABELS[s]}
              </button>
            ))}
          </div>
        )}
        {c.type === 'value' && (
          <>
            {aggregated && (
              <label className="mx-field">
                <span>取值</span>
                <select value={c.field || 'v'} onChange={e => onChange({ ...c, field: e.target.value as 'v' | 'lo' | 'hi' })}>
                  {(['v', 'hi', 'lo'] as const).map(f => (
                    <option key={f} value={f}>
                      区间{FIELD_LABELS[f]}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="mx-field">
              <span>条件</span>
              <select value={c.op} onChange={e => onChange({ ...c, op: e.target.value as ValueOp, b: c.b ?? c.a })}>
                {(Object.keys(OP_LABELS) as ValueOp[]).map(op => (
                  <option key={op} value={op}>
                    {OP_LABELS[op]}
                  </option>
                ))}
              </select>
            </label>
            <label className="mx-field num">
              <span>{c.op === 'between' || c.op === 'outside' ? '从' : '数值'}</span>
              <NumberInput label="数值" value={c.a} onChange={a => onChange({ ...c, a })} />
              {unit && <em>{unit}</em>}
            </label>
            {(c.op === 'between' || c.op === 'outside') && (
              <label className="mx-field num">
                <span>到</span>
                <NumberInput label="上限" value={c.b ?? c.a} onChange={b => onChange({ ...c, b })} />
                {unit && <em>{unit}</em>}
              </label>
            )}
            {thresholdWidget?.warnAbove !== undefined && (
              <button type="button" className="mx-chip-btn" onClick={() => onChange({ ...c, op: 'gte', a: thresholdWidget.warnAbove! })}>
                ≥ 预警阈值 {thresholdWidget.warnAbove}
              </button>
            )}
            {thresholdWidget?.warnBelow !== undefined && (
              <button type="button" className="mx-chip-btn" onClick={() => onChange({ ...c, op: 'lte', a: thresholdWidget.warnBelow! })}>
                ≤ 下限阈值 {thresholdWidget.warnBelow}
              </button>
            )}
          </>
        )}
        {c.type === 'change' && (
          <>
            <label className="mx-field">
              <span>方向</span>
              <select value={c.dir} onChange={e => onChange({ ...c, dir: e.target.value as 'any' | 'up' | 'down' })}>
                <option value="any">上升或下降</option>
                <option value="up">上升</option>
                <option value="down">下降</option>
              </select>
            </label>
            <label className="mx-field num">
              <span>幅度 ≥</span>
              <NumberInput label="幅度" value={c.amount} onChange={amount => onChange({ ...c, amount: Math.abs(amount) })} />
            </label>
            <label className="mx-field">
              <span>单位</span>
              <select value={c.mode} onChange={e => onChange({ ...c, mode: e.target.value as 'abs' | 'pct' })}>
                <option value="pct">百分比 %</option>
                <option value="abs">绝对值{unit ? ` ${unit}` : ''}</option>
              </select>
            </label>
          </>
        )}
        {c.type === 'time' && (
          <>
            <label className="mx-field">
              <span>从</span>
              <input type="time" value={c.from} onChange={e => onChange({ ...c, from: e.target.value || '00:00' })} />
            </label>
            <label className="mx-field">
              <span>到</span>
              <input type="time" value={c.to} onChange={e => onChange({ ...c, to: e.target.value || '00:00' })} />
            </label>
            <em className="mx-field-note">结束早于开始时跨越午夜</em>
          </>
        )}
        {c.type === 'weekday' && (
          <div className="mx-toggle-group" role="group" aria-label="星期">
            {[1, 2, 3, 4, 5, 6, 0].map(d => (
              <button key={d} type="button" className={`mx-toggle ${c.days.includes(d) ? 'on' : ''}`} aria-pressed={c.days.includes(d)} onClick={() => onChange({ ...c, days: c.days.includes(d) ? c.days.filter(x => x !== d) : [...c.days, d] })}>
                {WEEKDAY_LABELS[d]}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="mx-editor-actions">
        <button type="button" className="mx-text-btn danger" onClick={onRemove}>
          删除条件
        </button>
        <button type="button" className="mx-done" onClick={onDone}>
          完成
        </button>
      </div>
    </div>
  )
}

// ======================================================================
// Chart
// ======================================================================

type Run = number[]

/** Splits kept, valued points into connected runs and reduces each pixel column to first/min/max/last. */
function buildRuns(points: SeriesPoint[], mask: boolean[] | undefined, xOf: (t: number) => number, gapMs: number): Run[] {
  const runs: Run[] = []
  let current: Run = []
  let column = NaN
  let colIdx: number[] = []
  let prev = -1
  let lastValuedRank = -1
  let rank = -1
  const flushColumn = () => {
    if (!colIdx.length) return
    let lo = colIdx[0]
    let hi = colIdx[0]
    for (const i of colIdx) {
      if (points[i].v < points[lo].v) lo = i
      if (points[i].v > points[hi].v) hi = i
    }
    const picked = Array.from(new Set([colIdx[0], lo, hi, colIdx[colIdx.length - 1]])).sort((a, b) => a - b)
    current.push(...picked)
    colIdx = []
  }
  const flushRun = () => {
    flushColumn()
    if (current.length) runs.push(current)
    current = []
    column = NaN
  }
  for (let i = 0; i < points.length; i++) {
    const p = points[i]
    if (p.n === 0) continue
    rank++
    if (mask && !mask[i]) continue
    if (prev >= 0 && (rank - lastValuedRank > 1 || p.t - points[prev].t > gapMs)) flushRun()
    const col = Math.floor(xOf(p.t))
    if (col !== column) {
      flushColumn()
      column = col
    }
    colIdx.push(i)
    prev = i
    lastValuedRank = rank
  }
  flushRun()
  return runs
}

function ExplorerChart({
  ids,
  series,
  masks,
  filtered,
  from,
  to,
  colorOf,
  widgetsById,
  scale,
  onZoom
}: {
  ids: string[]
  series: Record<string, SeriesPoint[]>
  masks: Record<string, boolean[]>
  filtered: boolean
  from: number
  to: number
  colorOf: (id: string) => string
  widgetsById: Record<string, MonitorWidget>
  scale: ExplorerState['scale']
  onZoom: (from: number, to: number) => void
}) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(900)
  const [hoverT, setHoverT] = useState<number | null>(null)
  const [drag, setDrag] = useState<{ x0: number; x1: number } | null>(null)
  const height = 320
  const pad = { top: 18, right: 20, bottom: 30, left: 58 }

  useLayoutEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver(entries => setWidth(Math.max(320, Math.floor(entries[0].contentRect.width))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const plotW = width - pad.left - pad.right
  const plotH = height - pad.top - pad.bottom
  const span = Math.max(1, to - from)
  const xOf = (t: number) => pad.left + ((t - from) / span) * plotW
  const tOf = (x: number) => from + ((x - pad.left) / plotW) * span

  const units = new Set(ids.map(id => widgetsById[id]?.unit || ''))
  const normalized = ids.length > 1 && (scale === 'normalized' || (scale === 'auto' && units.size > 1))

  const domains = useMemo(() => {
    const out: Record<string, { min: number; max: number }> = {}
    let gMin = Infinity
    let gMax = -Infinity
    for (const id of ids) {
      let min = Infinity
      let max = -Infinity
      for (const p of series[id] || []) {
        if (p.n === 0) continue
        if (p.lo < min) min = p.lo
        if (p.hi > max) max = p.hi
      }
      if (ids.length === 1) {
        const w = widgetsById[id]
        if (w?.warnAbove !== undefined && Number.isFinite(max)) max = Math.max(max, w.warnAbove)
        if (w?.warnBelow !== undefined && Number.isFinite(min)) min = Math.min(min, w.warnBelow)
      }
      if (!Number.isFinite(min)) {
        min = 0
        max = 1
      }
      out[id] = { min, max }
      gMin = Math.min(gMin, min)
      gMax = Math.max(gMax, max)
    }
    const expand = (d: { min: number; max: number }) => {
      if (d.min === d.max) return { min: d.min - 1, max: d.max + 1 }
      const p = (d.max - d.min) * 0.1
      return { min: d.min - p, max: d.max + p }
    }
    const shared = expand({ min: Number.isFinite(gMin) ? gMin : 0, max: Number.isFinite(gMax) ? gMax : 1 })
    for (const id of ids) out[id] = normalized ? expand(out[id]) : shared
    return { per: out, shared }
  }, [series, ids.join(','), normalized, widgetsById])

  const yOf = (id: string, v: number) => {
    const d = domains.per[id] || domains.shared
    return pad.top + (1 - (v - d.min) / (d.max - d.min)) * plotH
  }

  const paths = useMemo(() => {
    return ids.map(id => {
      const pts = series[id] || []
      const gap = medianInterval(pts) * 3.5
      const colGap = (span / plotW) * 3
      const gapMs = Math.max(gap, colGap)
      const toPath = (runs: Run[], key: 'v' | 'lo' | 'hi' = 'v') =>
        runs
          .filter(r => r.length > 1)
          .map(r => r.map((i, k) => `${k ? 'L' : 'M'}${xOf(pts[i].t).toFixed(1)},${yOf(id, pts[i][key]).toFixed(1)}`).join(''))
          .join('')
      const baseRuns = buildRuns(pts, undefined, xOf, gapMs)
      const keptRuns = filtered ? buildRuns(pts, masks[id], xOf, gapMs) : baseRuns
      const aggregated = pts.some(p => p.n > 1)
      let band = ''
      if (aggregated && ids.length <= 3) {
        band = baseRuns
          .filter(r => r.length > 1)
          .map(r => {
            const top = r.map((i, k) => `${k ? 'L' : 'M'}${xOf(pts[i].t).toFixed(1)},${yOf(id, pts[i].hi).toFixed(1)}`).join('')
            const bottom = [...r].reverse().map(i => `L${xOf(pts[i].t).toFixed(1)},${yOf(id, pts[i].lo).toFixed(1)}`).join('')
            return top + bottom + 'Z'
          })
          .join('')
      }
      const dots = keptRuns.filter(r => r.length === 1).slice(0, 4000).map(r => pts[r[0]])
      const errors = pts.filter((p, i) => p.n === 0 && (!filtered || masks[id]?.[i]))
      return { id, base: toPath(baseRuns), kept: toPath(keptRuns), band, dots, errors }
    })
  }, [series, masks, filtered, ids.join(','), width, from, to, domains])

  const yTicks = useMemo(() => {
    if (normalized) return []
    const d = domains.shared
    return Array.from({ length: 5 }, (_, i) => {
      const v = d.min + ((d.max - d.min) * i) / 4
      return { y: pad.top + (1 - i / 4) * plotH, label: formatValue(v, ids.length ? widgetsById[ids[0]]?.unit || '' : '') }
    })
  }, [domains, normalized, plotH])

  const xTicks = useMemo(() => {
    const count = Math.max(2, Math.min(8, Math.floor(plotW / 110)))
    return Array.from({ length: count + 1 }, (_, i) => {
      const t = from + (span * i) / count
      return { x: xOf(t), label: formatAxisTime(t, span) }
    })
  }, [from, to, plotW])

  const hover = useMemo(() => {
    if (hoverT === null) return null
    const rows = ids
      .map(id => {
        const pts = series[id] || []
        if (!pts.length) return null
        let lo = 0
        let hi = pts.length - 1
        while (lo < hi) {
          const mid = (lo + hi) >> 1
          if (pts[mid].t < hoverT) lo = mid + 1
          else hi = mid
        }
        if (lo > 0 && Math.abs(pts[lo - 1].t - hoverT) < Math.abs(pts[lo].t - hoverT)) lo--
        const p = pts[lo]
        if (Math.abs(p.t - hoverT) > Math.max(medianInterval(pts) * 2, (span / plotW) * 6)) return null
        return { id, p, kept: !filtered || !!masks[id]?.[lo] }
      })
      .filter(Boolean) as { id: string; p: SeriesPoint; kept: boolean }[]
    return rows.length ? rows : null
  }, [hoverT, series, masks, filtered, ids.join(',')])

  const warn = ids.length === 1 ? widgetsById[ids[0]] : undefined
  const pointerX = (e: React.PointerEvent) => {
    const rect = (e.currentTarget as Element).getBoundingClientRect()
    return Math.max(pad.left, Math.min(pad.left + plotW, ((e.clientX - rect.left) / rect.width) * width))
  }

  const empty = ids.every(id => !(series[id] || []).length)

  return (
    <div className="mx-chart" ref={wrapRef}>
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="指标趋势图"
        onPointerMove={e => {
          const x = pointerX(e)
          setHoverT(tOf(x))
          if (drag) setDrag({ ...drag, x1: x })
        }}
        onPointerLeave={() => {
          setHoverT(null)
        }}
        onPointerDown={e => {
          if (e.button !== 0) return
          ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
          const x = pointerX(e)
          setDrag({ x0: x, x1: x })
        }}
        onPointerUp={() => {
          if (drag && Math.abs(drag.x1 - drag.x0) > 8) {
            const a = tOf(Math.min(drag.x0, drag.x1))
            const b = tOf(Math.max(drag.x0, drag.x1))
            if (b - a > 60_000) onZoom(a, b)
          }
          setDrag(null)
        }}
      >
        {yTicks.map((t, i) => (
          <g key={i}>
            <line className="mx-grid" x1={pad.left} x2={pad.left + plotW} y1={t.y} y2={t.y} />
            <text className="mx-axis" x={pad.left - 8} y={t.y + 4} textAnchor="end">
              {t.label}
            </text>
          </g>
        ))}
        {normalized && [0, 0.5, 1].map(r => <line key={r} className="mx-grid" x1={pad.left} x2={pad.left + plotW} y1={pad.top + r * plotH} y2={pad.top + r * plotH} />)}
        {xTicks.map((t, i) => (
          <text key={i} className="mx-axis" x={t.x} y={height - 8} textAnchor={i === 0 ? 'start' : i === xTicks.length - 1 ? 'end' : 'middle'}>
            {t.label}
          </text>
        ))}
        {warn?.warnAbove !== undefined && (
          <g>
            <line className="mx-warn-line" x1={pad.left} x2={pad.left + plotW} y1={yOf(warn.id, warn.warnAbove)} y2={yOf(warn.id, warn.warnAbove)} />
            <text className="mx-warn-text" x={pad.left + plotW - 4} y={yOf(warn.id, warn.warnAbove) - 5} textAnchor="end">
              预警 ≥ {warn.warnAbove} {warn.unit}
            </text>
          </g>
        )}
        {warn?.warnBelow !== undefined && (
          <g>
            <line className="mx-warn-line" x1={pad.left} x2={pad.left + plotW} y1={yOf(warn.id, warn.warnBelow)} y2={yOf(warn.id, warn.warnBelow)} />
            <text className="mx-warn-text" x={pad.left + plotW - 4} y={yOf(warn.id, warn.warnBelow) + 13} textAnchor="end">
              下限 ≤ {warn.warnBelow} {warn.unit}
            </text>
          </g>
        )}
        {paths.map(p => (
          <g key={p.id}>
            {p.band && <path d={p.band} fill={colorOf(p.id)} opacity={filtered ? 0.06 : 0.12} />}
            {filtered && <path d={p.base} fill="none" stroke={colorOf(p.id)} strokeWidth={1.2} opacity={0.22} />}
            <path d={p.kept} fill="none" stroke={colorOf(p.id)} strokeWidth={filtered ? 2.2 : 1.8} strokeLinejoin="round" strokeLinecap="round" />
            {p.dots.map((d, i) => (
              <circle key={i} cx={xOf(d.t)} cy={yOf(p.id, d.v)} r={filtered ? 2.6 : 1.8} fill={colorOf(p.id)} />
            ))}
            {p.errors.map((d, i) => (
              <rect key={'e' + i} className="mx-error-tick" x={xOf(d.t) - 1} y={pad.top + plotH - 6} width={2} height={6} />
            ))}
          </g>
        ))}
        {drag && Math.abs(drag.x1 - drag.x0) > 2 && <rect className="mx-brush" x={Math.min(drag.x0, drag.x1)} y={pad.top} width={Math.abs(drag.x1 - drag.x0)} height={plotH} />}
        {hover && !drag && (
          <g>
            <line className="mx-crosshair" x1={xOf(hover[0].p.t)} x2={xOf(hover[0].p.t)} y1={pad.top} y2={pad.top + plotH} />
            {hover.filter(h => h.p.n > 0).map(h => (
              <circle key={h.id} cx={xOf(h.p.t)} cy={yOf(h.id, h.p.v)} r={4} fill={colorOf(h.id)} className="mx-hover-dot" opacity={h.kept ? 1 : 0.4} />
            ))}
          </g>
        )}
        {empty && (
          <text className="mx-empty-text" x={width / 2} y={height / 2} textAnchor="middle">
            该时间范围内暂无采样数据
          </text>
        )}
      </svg>
      {hover && !drag && (
        <div className="mx-tooltip" style={{ left: Math.min(width - 230, Math.max(0, xOf(hover[0].p.t) + 12)), top: pad.top }}>
          <div className="mx-tooltip-time">{formatTime(hover[0].p.t, hover[0].p.n <= 1)}</div>
          {hover.map(h => {
            const unit = widgetsById[h.id]?.unit || ''
            return (
              <div key={h.id} className={`mx-tooltip-row ${h.kept ? '' : 'dim'}`}>
                <i style={{ background: colorOf(h.id) }} />
                <span className="mx-tooltip-name">{widgetsById[h.id]?.name || h.id}</span>
                <b>{h.p.n ? `${formatValue(h.p.v, unit)} ${unit}` : '采集失败'}</b>
                {h.p.n > 1 && (
                  <em>
                    {formatValue(h.p.lo, unit)}–{formatValue(h.p.hi, unit)}
                  </em>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

// ======================================================================
// Statistics
// ======================================================================

function StatsPanel({
  ids,
  stats,
  series,
  nameOf,
  unitOf,
  colorOf
}: {
  ids: string[]
  stats: Record<string, SeriesStats>
  series: Record<string, SeriesPoint[]>
  nameOf: (id: string) => string
  unitOf: (id: string) => string
  colorOf: (id: string) => string
}) {
  if (!ids.length) return null
  if (ids.length === 1) {
    const id = ids[0]
    const s = stats[id]
    const u = unitOf(id)
    const cards: { label: string; value: string; sub?: string }[] = [
      { label: '最新值', value: `${formatValue(s.current, u)} ${u}`, sub: s.currentT ? formatTime(s.currentT) : undefined },
      { label: '最高', value: `${formatValue(s.max, u)} ${u}`, sub: s.maxT ? formatTime(s.maxT) : undefined },
      { label: '最低', value: `${formatValue(s.min, u)} ${u}`, sub: s.minT ? formatTime(s.minT) : undefined },
      { label: '均值', value: `${formatValue(s.avg, u)} ${u}`, sub: `P95 ${formatValue(s.p95, u)}` },
      { label: '告警占比', value: `${(s.alertRatio * 100).toFixed(1)}%`, sub: `采集失败 ${s.errors} 次` },
      { label: '数据点', value: s.count.toLocaleString('zh-CN'), sub: `共 ${(series[id] || []).length.toLocaleString('zh-CN')} 点` }
    ]
    return (
      <section className="mx-stats-grid" aria-label="统计">
        {cards.map(c => (
          <div key={c.label} className="mx-stat">
            <span>{c.label}</span>
            <b>{c.value}</b>
            {c.sub && <em>{c.sub}</em>}
          </div>
        ))}
      </section>
    )
  }
  return (
    <section className="mx-card mx-stats-table-card" aria-label="多指标统计">
      <table className="mx-stats-table">
        <thead>
          <tr>
            <th>指标</th>
            <th>最新</th>
            <th>最高</th>
            <th>最低</th>
            <th>均值</th>
            <th>P95</th>
            <th>告警占比</th>
            <th>数据点</th>
          </tr>
        </thead>
        <tbody>
          {ids.map(id => {
            const s = stats[id]
            const u = unitOf(id)
            return (
              <tr key={id}>
                <td>
                  <i style={{ background: colorOf(id) }} />
                  {nameOf(id)}
                </td>
                <td>
                  {formatValue(s.current, u)} <em>{u}</em>
                </td>
                <td title={s.maxT ? formatTime(s.maxT) : ''}>{formatValue(s.max, u)}</td>
                <td title={s.minT ? formatTime(s.minT) : ''}>{formatValue(s.min, u)}</td>
                <td>{formatValue(s.avg, u)}</td>
                <td>{formatValue(s.p95, u)}</td>
                <td>{(s.alertRatio * 100).toFixed(1)}%</td>
                <td>
                  {s.count.toLocaleString('zh-CN')} <em>/ {(series[id] || []).length.toLocaleString('zh-CN')}</em>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </section>
  )
}

// ======================================================================
// Sample table (virtualised)
// ======================================================================

type SortKey = 't' | 'v' | 'diff'
const ROW_H = 34

function SampleTable({
  ids,
  series,
  masks,
  nameOf,
  unitOf,
  colorOf,
  aggregated
}: {
  ids: string[]
  series: Record<string, SeriesPoint[]>
  masks: Record<string, boolean[]>
  nameOf: (id: string) => string
  unitOf: (id: string) => string
  colorOf: (id: string) => string
  aggregated: boolean
}) {
  const [tab, setTab] = useState(ids[0] || '')
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 't', desc: true })
  const [scrollTop, setScrollTop] = useState(0)
  const [open, setOpen] = useState(true)
  const active = ids.includes(tab) ? tab : ids[0]
  const unit = unitOf(active)

  const rows = useMemo(() => {
    const pts = series[active] || []
    const mask = masks[active]
    const kept = pts.filter((_, i) => mask?.[i] ?? true)
    const val = (p: SeriesPoint) => (sort.key === 't' ? p.t : sort.key === 'v' ? (p.n ? p.v : -Infinity) : p.diff ?? -Infinity)
    return kept.sort((a, b) => (sort.desc ? val(b) - val(a) : val(a) - val(b)))
  }, [series, masks, active, sort])

  if (!ids.length) return null
  const viewH = 380
  const start = Math.max(0, Math.floor(scrollTop / ROW_H) - 5)
  const end = Math.min(rows.length, start + Math.ceil(viewH / ROW_H) + 10)
  const header = (key: SortKey, label: string) => (
    <button type="button" className={`mx-th-btn ${sort.key === key ? 'on' : ''}`} onClick={() => setSort(s => ({ key, desc: s.key === key ? !s.desc : true }))}>
      {label}
      {sort.key === key && <ChevronDown size={12} style={{ transform: sort.desc ? undefined : 'rotate(180deg)' }} />}
    </button>
  )

  return (
    <section className="mx-card mx-table-card" aria-label="数据明细">
      <div className="mx-table-head">
        <button type="button" className="mx-text-btn strong" onClick={() => setOpen(!open)} aria-expanded={open}>
          <ChevronDown size={14} style={{ transform: open ? undefined : 'rotate(-90deg)' }} />
          数据明细 <em>{rows.length.toLocaleString('zh-CN')} 条</em>
        </button>
        {ids.length > 1 && (
          <div className="mx-segmented small" role="tablist">
            {ids.map(id => (
              <button key={id} type="button" role="tab" aria-selected={id === active} className={id === active ? 'active' : ''} onClick={() => { setTab(id); setScrollTop(0) }}>
                <i style={{ background: colorOf(id) }} />
                {nameOf(id)}
              </button>
            ))}
          </div>
        )}
      </div>
      {open && (
        <div className="mx-table">
          <div className="mx-tr mx-thead">
            <span>{header('t', '时间')}</span>
            <span>{header('v', aggregated ? '均值' : '数值')}</span>
            {aggregated && <span>区间</span>}
            <span>{header('diff', '较前一点')}</span>
            <span>状态</span>
            {aggregated && <span>样本</span>}
          </div>
          <div className="mx-tbody" style={{ height: Math.min(viewH, Math.max(ROW_H * 2, rows.length * ROW_H)) }} onScroll={e => setScrollTop(e.currentTarget.scrollTop)}>
            {rows.length === 0 ? (
              <div className="mx-table-empty">没有符合条件的数据</div>
            ) : (
              <div style={{ height: rows.length * ROW_H, position: 'relative' }}>
                {rows.slice(start, end).map((p, k) => (
                  <div key={p.t} className="mx-tr" style={{ position: 'absolute', top: (start + k) * ROW_H, left: 0, right: 0 }}>
                    <span className="mono">{formatTime(p.t, !aggregated)}</span>
                    <span className="mono strong">{p.n ? `${formatValue(p.v, unit)} ${unit}` : '—'}</span>
                    {aggregated && <span className="mono dim">{p.n ? `${formatValue(p.lo, unit)} – ${formatValue(p.hi, unit)}` : '—'}</span>}
                    <span className={`mono ${p.diff === null ? 'dim' : p.diff > 0 ? 'up' : p.diff < 0 ? 'down' : 'dim'}`}>
                      {p.diff === null ? '—' : `${p.diff > 0 ? '+' : ''}${formatValue(p.diff, unit)}${p.pct !== null ? ` (${p.pct > 0 ? '+' : ''}${p.pct.toFixed(1)}%)` : ''}`}
                    </span>
                    <span>
                      <span className={`mx-status ${p.s}`}>{STATUS_LABELS[p.s]}</span>
                    </span>
                    {aggregated && <span className="mono dim">{p.n}</span>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  )
}

// ======================================================================
// Saved views
// ======================================================================

function SavedViews({ currentQuery, onLoad }: { currentQuery: string; onLoad: (v: SavedView) => void }) {
  const [open, setOpen] = useState(false)
  const [views, setViews] = useState<SavedView[]>([])
  const [name, setName] = useState('')
  const [err, setErr] = useState('')
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    request<SavedView[]>('monitor/views').then(setViews).catch(() => {})
  }, [])
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', esc)
    }
  }, [open])

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    try {
      setViews(await request<SavedView[]>('monitor/views', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: name.trim(), query: currentQuery }) }))
      setName('')
      setErr('')
    } catch (x) {
      setErr((x as Error).message)
    }
  }
  const remove = async (id: string) => {
    try {
      setViews(await request<SavedView[]>('monitor/views/' + id, { method: 'DELETE' }))
    } catch (x) {
      setErr((x as Error).message)
    }
  }

  return (
    <div className="mx-views" ref={ref}>
      <button type="button" className="monitor-btn" onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="dialog">
        <Bookmark size={14} />
        <span>视图{views.length ? ` · ${views.length}` : ''}</span>
        <ChevronDown size={13} />
      </button>
      {open && (
        <div className="mx-views-pop" role="dialog" aria-label="保存的视图">
          <form className="mx-views-save" onSubmit={save}>
            <input value={name} onChange={e => setName(e.target.value)} placeholder="为当前筛选命名" maxLength={40} aria-label="视图名称" autoFocus />
            <button type="submit" disabled={!name.trim()}>
              保存
            </button>
          </form>
          {err && <div className="mx-views-err">{err}</div>}
          <div className="mx-views-list">
            {views.length === 0 && <div className="mx-views-empty">还没有保存的视图</div>}
            {views.map(v => (
              <div key={v.id} className={`mx-views-item ${v.query === currentQuery ? 'on' : ''}`}>
                <button type="button" onClick={() => { onLoad(v); setOpen(false) }}>
                  {v.name}
                </button>
                <button type="button" className="mx-icon-btn" title="删除视图" aria-label={`删除视图 ${v.name}`} onClick={() => remove(v.id)}>
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
