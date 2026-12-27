import { useEffect, useState } from 'react'
import { Hourglass, Loader2 } from 'lucide-react'
import type { Agent, AgentActivityRow, AgentChannel, AgentQueuedJob } from '../agentWorkspaceApi'
import { needsYou, related, type Bots } from './api'

// Upstream src/shared/bot-avatar.ts. Keep the short IDs in the workstation's existing icon field.
export const mascots = [
  'A1',
  'B1',
  'D1',
  'E1',
  'F1',
  'G1',
  'H1',
  'H2',
  'I1',
  'J1',
  'K2',
  'L2',
  'M1',
  'N1',
  'O1',
  'P3',
  'Q1',
  'R3',
  'S2',
  'T1',
]
export const mascotChoices = mascots.filter((id) => id !== 'S2')
const legacy: Record<string, string> = {
  '🤖': 'H2',
  '🐱': 'H2',
  '🦉': 'B1',
  '🐧': 'P3',
  '🐳': 'E1',
  '🦊': 'F1',
  '🐼': 'K2',
  '🧭': 'L2',
  '📚': 'T1',
  '🪐': 'M1',
  '🌤️': 'O1',
  '🚀': 'D1',
}
export function mascotId(icon?: string) {
  const id = icon?.replace(/^mascot:/, '')
  return id && mascots.includes(id) ? id : legacy[icon || '🤖'] || ''
}

// Upstream BotAvatarTileFrame. Never treat a value from an imported bot as a URL.
export function BotIcon({ value, large = false }: { value?: string; large?: boolean }) {
  const id = mascotId(value)
  return (
    <span aria-hidden className={'bt-avatar' + (large ? ' bt-large' : '') + (id ? ' bt-mascot' : '')}>
      {id ? <img src={'/bots/' + id + '.webp'} alt="" decoding="async" draggable={false} /> : value}
    </span>
  )
}
export function WorkingMark() {
  return (
    <span className="bt-working-mark" aria-hidden="true">
      <span />
    </span>
  )
}
export function LoadingSpinner() {
  return (
    <span className="bt-loading-spinner" aria-hidden="true">
      <span>
        <Loader2 />
      </span>
      <Hourglass />
    </span>
  )
}
export function clockText(value?: string) {
  if (!value) return ''
  const d = new Date(value)
  return isFinite(+d) ? d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0') : ''
}
function age(created?: string) {
  if (!created) return ''
  const minutes = Math.floor((Date.now() - Date.parse(created)) / 60000)
  if (!isFinite(minutes)) return ''
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return minutes + '分钟'
  if (minutes < 1440) return Math.floor(minutes / 60) + '小时'
  return Math.floor(minutes / 1440) + '天'
}
export function duration(milliseconds: number) {
  const s = Math.max(0, Math.floor(milliseconds / 1000))
  if (s < 60) return s + ' 秒'
  const m = Math.floor(s / 60)
  if (m < 60) return m + ' 分 ' + (s % 60) + ' 秒'
  return Math.floor(m / 60) + ' 小时 ' + (m % 60) + ' 分'
}

export function useElapsed(job: AgentQueuedJob) {
  const start = Date.parse(job.startedAt || job.queuedAt || '')
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!job.started || !isFinite(start)) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [start, job.started])
  return isFinite(start) ? duration(now - start) : ''
}

export type BotActivity = Map<string, AgentActivityRow>
export function recentChats(rows?: AgentActivityRow[]) {
  const lookup: BotActivity = new Map()
  for (const row of rows || []) {
    if (!['dm', 'channel', 'thread'].includes(row.kind)) continue
    const previous = lookup.get(row.channel)
    if (!previous || previous.created < row.created) lookup.set(row.channel, row)
  }
  return lookup
}
export function chatAge(ch: AgentChannel, activity: BotActivity) {
  return age(activity.get(ch.id)?.created || ch.created)
}
export function botLine(bot: Agent, ws: Bots, activity: BotActivity) {
  const job = ws.pendingJobs?.find((j) => j.agent === bot.id && j.started)
  const busy = !!job || bot.status === 'working'
  const paused = !bot.enabled || ws.bots.disabled || bot.status === 'stopped'
  const asks = ws.tasks.filter((t) => needsYou(t) && related(t, bot.id)).length
  // agec selects the latest activity across a bot's own chats and threads.
  let last: AgentActivityRow | undefined
  for (const chat of ws.channels) {
    if (chat.archived || chat.dmAgent !== bot.id) continue
    const entry = activity.get(chat.id)
    if (entry && (!last || last.created < entry.created)) last = entry
  }
  const summary = (last?.snippet || bot.specialty || '')
    .replace(/\s+/g, ' ')
    .replace(/[*#`>~]+/g, '')
    .trim()
  const text = paused
    ? '已暂停'
    : asks
      ? '需要你'
      : busy
        ? '正在回复'
        : bot.status === 'error'
          ? '运行出错'
          : bot.status === 'offline'
            ? '离线'
            : bot.queue
              ? '排队中'
              : summary
  return { text, paused, busy, asks, age: busy ? '' : age(last?.created || bot.lastActive || bot.created) }
}
