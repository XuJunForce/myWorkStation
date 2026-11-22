// Pure data model for the metric explorer: multi-step filters, URL state and statistics.
// Steps are combined with AND (a funnel); conditions inside one step are combined with OR.

export type SampleStatus = 'normal' | 'warning' | 'critical' | 'error'
export type Bucket = 'auto' | 'raw' | '5m' | '1h'
export type RangeKey = '1h' | '6h' | '24h' | '7d' | '30d' | '90d' | '1y' | 'custom'

export type ApiPoint = { t: number; v: number; lo: number; hi: number; n: number; w?: number; c?: number; e?: number; s: SampleStatus }
export type SeriesPoint = ApiPoint & { i: number; diff: number | null; pct: number | null }

export type ValueOp = 'gt' | 'gte' | 'lt' | 'lte' | 'between' | 'outside'
export type ValueField = 'v' | 'lo' | 'hi'

export type Condition =
  | { type: 'status'; metric: string; values: SampleStatus[] }
  | { type: 'value'; metric: string; op: ValueOp; a: number; b?: number; field?: ValueField }
  | { type: 'change'; metric: string; mode: 'abs' | 'pct'; dir: 'any' | 'up' | 'down'; amount: number }
  | { type: 'time'; from: string; to: string }
  | { type: 'weekday'; days: number[] }

export type ConditionType = Condition['type']
export type FilterStep = { id: string; exclude?: boolean; conditions: Condition[] }

export type ExplorerState = {
  ids: string[]
  range: RangeKey
  from?: number
  to?: number
  bucket: Bucket
  steps: FilterStep[]
  scale: 'auto' | 'shared' | 'normalized'
}

export const RANGE_PRESETS: { key: RangeKey; label: string; ms: number }[] = [
  { key: '1h', label: '1 小时', ms: 3_600_000 },
  { key: '6h', label: '6 小时', ms: 6 * 3_600_000 },
  { key: '24h', label: '24 小时', ms: 24 * 3_600_000 },
  { key: '7d', label: '7 天', ms: 7 * 86_400_000 },
  { key: '30d', label: '30 天', ms: 30 * 86_400_000 },
  { key: '90d', label: '90 天', ms: 90 * 86_400_000 },
  { key: '1y', label: '1 年', ms: 365 * 86_400_000 }
]

export const BUCKET_LABELS: Record<Bucket, string> = { auto: '自动', raw: '原始采样', '5m': '5 分钟', '1h': '1 小时' }
export const STATUS_LABELS: Record<SampleStatus, string> = { normal: '正常', warning: '预警', critical: '告警', error: '采集失败' }
export const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
export const OP_LABELS: Record<ValueOp, string> = { gt: '>', gte: '≥', lt: '<', lte: '≤', between: '介于', outside: '不在' }
export const FIELD_LABELS: Record<ValueField, string> = { v: '均值', lo: '最低', hi: '最高' }
export const CONDITION_LABELS: Record<ConditionType, string> = {
  status: '状态',
  value: '数值',
  change: '变化幅度',
  time: '时段',
  weekday: '星期'
}

export const ALL_METRICS = '*'

let seq = 0
export const newId = () => `s${Date.now().toString(36)}${(seq++).toString(36)}`

export function defaultCondition(type: ConditionType, metric = ALL_METRICS, warnAbove?: number): Condition {
  switch (type) {
    case 'status':
      return { type, metric, values: ['warning', 'critical'] }
    case 'value':
      return { type, metric, op: 'gt', a: warnAbove ?? 0, field: 'v' }
    case 'change':
      return { type, metric, mode: 'pct', dir: 'any', amount: 10 }
    case 'time':
      return { type, from: '09:00', to: '18:00' }
    case 'weekday':
      return { type, days: [1, 2, 3, 4, 5] }
  }
}

export function resolveRange(state: Pick<ExplorerState, 'range' | 'from' | 'to'>, now = Date.now()) {
  if (state.range === 'custom' && state.from && state.to && state.from < state.to) return { from: state.from, to: state.to }
  const preset = RANGE_PRESETS.find(r => r.key === state.range) || RANGE_PRESETS[2]
  return { from: now - preset.ms, to: now }
}

// ---------- URL state ----------

const RANGE_KEYS = new Set<string>([...RANGE_PRESETS.map(r => r.key), 'custom'])

export function encodeState(s: ExplorerState): string {
  const p = new URLSearchParams()
  if (s.ids.length) p.set('ids', s.ids.join(','))
  p.set('range', s.range)
  if (s.range === 'custom' && s.from && s.to) {
    p.set('from', String(s.from))
    p.set('to', String(s.to))
  }
  if (s.bucket !== 'auto') p.set('bucket', s.bucket)
  if (s.scale !== 'auto') p.set('scale', s.scale)
  if (s.steps.length) p.set('f', JSON.stringify(s.steps.map(({ id: _id, ...rest }) => rest)))
  return p.toString()
}

export function decodeState(search: string, fallbackIds: string[] = []): ExplorerState {
  const p = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  const ids = (p.get('ids') || '').split(',').map(x => x.trim()).filter(Boolean)
  const range = (RANGE_KEYS.has(p.get('range') || '') ? p.get('range') : '24h') as RangeKey
  const bucket = (['raw', '5m', '1h'].includes(p.get('bucket') || '') ? p.get('bucket') : 'auto') as Bucket
  const scale = (['shared', 'normalized'].includes(p.get('scale') || '') ? p.get('scale') : 'auto') as ExplorerState['scale']
  let steps: FilterStep[] = []
  try {
    const raw = JSON.parse(p.get('f') || '[]')
    if (Array.isArray(raw)) {
      steps = raw
        .filter(x => x && Array.isArray(x.conditions))
        .map(x => ({ id: newId(), exclude: !!x.exclude, conditions: x.conditions.filter(isCondition) }))
        .filter(x => x.conditions.length > 0)
    }
  } catch {
    steps = []
  }
  const from = Number(p.get('from')) || undefined
  const to = Number(p.get('to')) || undefined
  return { ids: ids.length ? ids.slice(0, 12) : fallbackIds, range, from, to, bucket, steps, scale }
}

function isCondition(c: unknown): c is Condition {
  if (!c || typeof c !== 'object') return false
  const x = c as Record<string, unknown>
  switch (x.type) {
    case 'status':
      return Array.isArray(x.values) && typeof x.metric === 'string'
    case 'value':
      return typeof x.a === 'number' && typeof x.op === 'string' && typeof x.metric === 'string'
    case 'change':
      return typeof x.amount === 'number' && typeof x.metric === 'string'
    case 'time':
      return typeof x.from === 'string' && typeof x.to === 'string'
    case 'weekday':
      return Array.isArray(x.days)
  }
  return false
}

// ---------- Series preparation ----------

export function prepareSeries(points: ApiPoint[]): SeriesPoint[] {
  let prev: number | null = null
  return points.map((p, i) => {
    let diff: number | null = null
    let pct: number | null = null
    if (p.n > 0) {
      if (prev !== null) {
        diff = p.v - prev
        pct = prev !== 0 ? (diff / Math.abs(prev)) * 100 : null
      }
      prev = p.v
    }
    return { ...p, i, diff, pct }
  })
}

export function medianInterval(points: { t: number }[]): number {
  if (points.length < 2) return 60_000
  const gaps: number[] = []
  const stride = Math.max(1, Math.floor(points.length / 400))
  for (let i = stride; i < points.length; i += stride) gaps.push((points[i].t - points[i - stride].t) / stride)
  gaps.sort((a, b) => a - b)
  return Math.max(1000, gaps[Math.floor(gaps.length / 2)] || 60_000)
}

// ---------- Evaluation ----------

const minutesOf = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return (h || 0) * 60 + (m || 0)
}

function pointMatches(c: Condition, p: SeriesPoint): boolean {
  switch (c.type) {
    case 'status':
      return c.values.includes(p.s)
    case 'value': {
      if (p.n === 0) return false
      const v = p[c.field || 'v']
      const b = c.b ?? c.a
      const lo = Math.min(c.a, b)
      const hi = Math.max(c.a, b)
      switch (c.op) {
        case 'gt':
          return v > c.a
        case 'gte':
          return v >= c.a
        case 'lt':
          return v < c.a
        case 'lte':
          return v <= c.a
        case 'between':
          return v >= lo && v <= hi
        case 'outside':
          return v < lo || v > hi
      }
      return false
    }
    case 'change': {
      const d = c.mode === 'pct' ? p.pct : p.diff
      if (d === null) return false
      if (c.dir === 'up') return d >= c.amount
      if (c.dir === 'down') return d <= -c.amount
      return Math.abs(d) >= c.amount
    }
    case 'time': {
      const d = new Date(p.t)
      const m = d.getHours() * 60 + d.getMinutes()
      const a = minutesOf(c.from)
      const b = minutesOf(c.to)
      return a <= b ? m >= a && m < b : m >= a || m < b
    }
    case 'weekday':
      return c.days.includes(new Date(p.t).getDay())
  }
}

function nearestIndex(points: SeriesPoint[], t: number): number {
  let lo = 0
  let hi = points.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (points[mid].t < t) lo = mid + 1
    else hi = mid
  }
  if (lo > 0 && Math.abs(points[lo - 1].t - t) <= Math.abs(points[lo].t - t)) return lo - 1
  return lo
}

type SeriesMap = Record<string, SeriesPoint[]>

/** Evaluates one condition for every point of `target`, resolving cross-metric conditions by time alignment. */
function conditionMask(c: Condition, targetId: string, series: SeriesMap, tolerance: Record<string, number>): boolean[] {
  const target = series[targetId] || []
  const metric = 'metric' in c ? c.metric : ALL_METRICS
  if (metric === ALL_METRICS || metric === targetId) return target.map(p => pointMatches(c, p))
  const source = series[metric]
  if (!source || source.length === 0) return target.map(() => false)
  const tol = Math.max(tolerance[metric] || 0, tolerance[targetId] || 0)
  return target.map(p => {
    const q = source[nearestIndex(source, p.t)]
    return Math.abs(q.t - p.t) <= tol && pointMatches(c, q)
  })
}

export type FilterResult = {
  masks: Record<string, boolean[]>
  /** counts[0] is total, counts[k] is the remaining total after step k. */
  counts: number[]
  perSeries: Record<string, number[]>
}

export function applyFilters(series: SeriesMap, ids: string[], steps: FilterStep[]): FilterResult {
  const tolerance: Record<string, number> = {}
  for (const id of ids) tolerance[id] = medianInterval(series[id] || []) * 0.75
  const masks: Record<string, boolean[]> = {}
  const perSeries: Record<string, number[]> = {}
  for (const id of ids) {
    masks[id] = (series[id] || []).map(() => true)
    perSeries[id] = [masks[id].length]
  }
  const counts = [ids.reduce((sum, id) => sum + masks[id].length, 0)]
  for (const step of steps) {
    let total = 0
    for (const id of ids) {
      const keep = masks[id]
      const stepMask = keep.map(() => false)
      for (const c of step.conditions) {
        const m = conditionMask(c, id, series, tolerance)
        for (let i = 0; i < m.length; i++) if (m[i]) stepMask[i] = true
      }
      let n = 0
      for (let i = 0; i < keep.length; i++) {
        keep[i] = keep[i] && (step.exclude ? !stepMask[i] : stepMask[i])
        if (keep[i]) n++
      }
      perSeries[id].push(n)
      total += n
    }
    counts.push(total)
  }
  return { masks, counts, perSeries }
}

// ---------- Statistics ----------

export type SeriesStats = {
  count: number
  valued: number
  current: number | null
  currentT: number | null
  max: number | null
  maxT: number | null
  min: number | null
  minT: number | null
  avg: number | null
  p95: number | null
  alertRatio: number
  errors: number
}

export function computeStats(points: SeriesPoint[], mask?: boolean[]): SeriesStats {
  let count = 0
  let valued = 0
  let sum = 0
  let weight = 0
  let max = -Infinity
  let min = Infinity
  let maxT: number | null = null
  let minT: number | null = null
  let current: number | null = null
  let currentT: number | null = null
  let alerts = 0
  let errors = 0
  const values: number[] = []
  for (let i = 0; i < points.length; i++) {
    if (mask && !mask[i]) continue
    const p = points[i]
    count++
    if (p.s === 'warning' || p.s === 'critical') alerts++
    if (p.n === 0) {
      errors++
      continue
    }
    valued++
    sum += p.v * p.n
    weight += p.n
    values.push(p.v)
    if (p.hi > max) {
      max = p.hi
      maxT = p.t
    }
    if (p.lo < min) {
      min = p.lo
      minT = p.t
    }
    current = p.v
    currentT = p.t
  }
  values.sort((a, b) => a - b)
  return {
    count,
    valued,
    current,
    currentT,
    max: valued ? max : null,
    maxT,
    min: valued ? min : null,
    minT,
    avg: weight ? sum / weight : null,
    p95: values.length ? values[Math.min(values.length - 1, Math.floor(values.length * 0.95))] : null,
    alertRatio: count ? alerts / count : 0,
    errors
  }
}

// ---------- Formatting ----------

export function formatValue(v: number | null | undefined, unit: string): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—'
  if (unit === 'RPM') return Math.round(v).toLocaleString('zh-CN')
  if (unit === '¥' || unit === '$') return v.toFixed(2)
  if (Math.abs(v) >= 1000) return Math.round(v).toLocaleString('zh-CN')
  return v.toFixed(1)
}

const pad = (n: number) => String(n).padStart(2, '0')

export function formatTime(t: number, withSeconds = false): string {
  const d = new Date(t)
  const base = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
  return withSeconds ? `${base}:${pad(d.getSeconds())}` : base
}

export function formatAxisTime(t: number, spanMs: number): string {
  const d = new Date(t)
  if (spanMs <= 36 * 3_600_000) return `${pad(d.getHours())}:${pad(d.getMinutes())}`
  if (spanMs <= 120 * 86_400_000) return `${d.getMonth() + 1}/${d.getDate()}${spanMs <= 10 * 86_400_000 ? ` ${pad(d.getHours())}时` : ''}`
  return `${d.getFullYear() % 100}/${d.getMonth() + 1}`
}

export function describeCondition(c: Condition, metricName: (id: string) => string, unitOf: (id: string) => string): string {
  const target = 'metric' in c ? (c.metric === ALL_METRICS ? '' : `${metricName(c.metric)} `) : ''
  switch (c.type) {
    case 'status':
      return `${target}状态是 ${c.values.map(v => STATUS_LABELS[v]).join('/') || '（未选）'}`
    case 'value': {
      const unit = c.metric === ALL_METRICS ? '' : ` ${unitOf(c.metric)}`
      const field = c.field && c.field !== 'v' ? FIELD_LABELS[c.field] : ''
      if (c.op === 'between' || c.op === 'outside') return `${target}${field}${OP_LABELS[c.op]} ${c.a}–${c.b ?? c.a}${unit}`
      return `${target}${field || '数值'} ${OP_LABELS[c.op]} ${c.a}${unit}`
    }
    case 'change': {
      const dir = c.dir === 'up' ? '上升' : c.dir === 'down' ? '下降' : '变化'
      return `${target}单步${dir} ≥ ${c.amount}${c.mode === 'pct' ? '%' : ''}`
    }
    case 'time':
      return `时段 ${c.from}–${c.to}`
    case 'weekday':
      return c.days.length === 7 ? '每天' : [...c.days].sort().map(d => WEEKDAY_LABELS[d]).join('、')
  }
}

export function describeSteps(steps: FilterStep[], metricName: (id: string) => string, unitOf: (id: string) => string): string {
  return steps
    .map((s, i) => `步骤 ${i + 1}${s.exclude ? '（排除）' : ''}：${s.conditions.map(c => describeCondition(c, metricName, unitOf)).join(' 或 ')}`)
    .join('；')
}
