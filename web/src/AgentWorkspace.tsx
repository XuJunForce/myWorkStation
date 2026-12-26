import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { type MonitorBoard } from './MonitorView'
import { AgentMessageMarkdown } from './AgentMessageMarkdown'
import { ChannelDetails } from './ChannelDetails'
import { ComputersView } from './ComputersView'
import { useAgentSync } from './useAgentSync'
import { Inbox, ShieldCheck, ListTodo, Hash, Lock, Plus, X, MessageSquare, KanbanSquare, ScrollText, CircleAlert, Search, Settings, Bell, Bookmark, Monitor, Users, Activity, ExternalLink, CheckSquare, Paperclip, ListFilter, MessageSquareDot, AtSign, FileCode2, Check, ChevronDown, Pin } from 'lucide-react'
import { agentApi, AgentRequestError, type Agent, type AgentArtifact, type AgentChannel, type AgentMessage, type AgentMutationResult, type AgentRun, type AgentTask, type AgentWorkspace, type AgentSearchMessage, type CreateAgentTask } from './agentWorkspaceApi'
import { MembersView } from './MembersView'
import { STATUS_LABEL, hhmm, dayTime } from './agentWorkspaceLabels'
import { PixelAvatar, MessageRow, Composer, AgentHistoryControls } from './AgentConversation'
import { TaskBoard, TraceList, InboxView } from './AgentTasks'
import { AgentRunCards } from './AgentRunStatus'
import { ThreadPane } from './AgentThread'
import { ApprovalView } from './AgentApprovalView'
import { SearchModal } from './AgentSearch'
import { CreateChannelModal, DeleteChannelModal, RecallMessageDialog } from './AgentChannelModals'
import { AgentDetailContent, AgentProfileModal, CreateAgentModal } from './AgentMemberPanels'
import './agentWorkspace.css'
export { fetchAgents, ingestToAgentInbox } from './agentWorkspaceApi'
export type { Agent, AgentChannel, AgentWorkspace, ComputerInfo } from './agentWorkspaceApi'

type RailMode = 'chat' | 'activity' | 'tasks' | 'agents' | 'computers'

type Nav =
  | { kind: 'channel'; id: string }
  | { kind: 'dm'; agentId: string }
  | { kind: 'saved' }
  | { kind: 'inbox' }
  | { kind: 'approvals' }
  | { kind: 'tasks' }
  | { kind: 'activity'; open?: string; msg?: string }
  | { kind: 'agents'; agentId?: string }
  | { kind: 'computers' }

const LAST_NAV_KEY = 'mws-agent-last-nav'
const LAST_RAIL_KEY = 'mws-agent-last-rail'
const LAST_TAB_KEY = 'mws-agent-last-tab'
const LAST_CHAT_NAV_KEY = 'mws-agent-last-chat-nav'
const ACTIVITY_WIDTH_KEY = 'mws-agent-activity-width'
const ACTIVITY_DEFAULT_WIDTH = 380

function parseActivityChannelId(open?: string): string {
  if (!open) return ''
  if (open.startsWith('channel:')) return open.slice(8)
  if (open.startsWith('dm:')) return open
  return open
}

function cleanActivitySnippet(content?: string): string {
  if (!content) return ''
  return content
    .replace(/```[\s\S]*?```/g, ' [代码] ')
    .replace(/\|[^\n]+\|/g, ' ')
    .replace(/[#*`_~>[\]()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function formatActivityDateGroup(dateStr: string): string {
  const d = new Date(dateStr)
  if (isNaN(d.getTime())) return '较早'
  const now = new Date()
  const isToday = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()
  if (isToday) return '今天'

  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  const isYesterday = d.getFullYear() === yesterday.getFullYear() && d.getMonth() === yesterday.getMonth() && d.getDate() === yesterday.getDate()
  if (isYesterday) return '昨天'

  const days = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']
  const dayOfWeek = days[d.getDay()]
  return `${d.getMonth() + 1}月${d.getDate()}日${dayOfWeek}`
}

function formatActivityTimeLabel(dateStr: string): string {
  const d = new Date(dateStr)
  if (isNaN(d.getTime())) return ''
  const now = new Date()
  const diffMs = now.getTime() - d.getTime()
  const diffMin = Math.floor(diffMs / 60000)
  const diffHours = Math.floor(diffMin / 60)

  if (diffMin < 1) return '刚刚'
  if (diffMin < 60) return `${diffMin} 分钟`
  if (diffHours < 24 && d.getDate() === now.getDate()) return `${diffHours} 小时`
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function parseNav(raw: string | null): Nav | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && typeof parsed.kind === 'string') {
      const validKinds = ['channel', 'dm', 'saved', 'inbox', 'approvals', 'tasks', 'activity', 'agents', 'computers']
      if (validKinds.includes(parsed.kind)) {
        if (parsed.kind === 'channel' && typeof parsed.id === 'string' && parsed.id.trim()) {
          return { kind: 'channel', id: parsed.id.trim() }
        }
        if (parsed.kind === 'dm' && typeof parsed.agentId === 'string' && parsed.agentId.trim()) {
          return { kind: 'dm', agentId: parsed.agentId.trim() }
        }
        if (parsed.kind === 'agents') {
          return { kind: 'agents', agentId: typeof parsed.agentId === 'string' ? parsed.agentId : undefined }
        }
        if (parsed.kind === 'activity') {
          return {
            kind: 'activity',
            open: typeof parsed.open === 'string' ? parsed.open : undefined,
            msg: typeof parsed.msg === 'string' ? parsed.msg : undefined
          }
        }
        if (['saved', 'inbox', 'approvals', 'tasks', 'computers'].includes(parsed.kind)) {
          return { kind: parsed.kind } as Nav
        }
      }
    }
  } catch {}
  return null
}

function getInitialNav(): Nav {
  if (typeof window === 'undefined') return { kind: 'channel', id: 'general' }
  if (location.pathname.endsWith('/computers')) return { kind: 'computers' }
  if (location.pathname.endsWith('/members')) return { kind: 'agents' }
  if (location.pathname.endsWith('/activity')) {
    const q = new URLSearchParams(location.search)
    return {
      kind: 'activity',
      open: q.get('open') || undefined,
      msg: q.get('msg') || undefined
    }
  }

  const saved = parseNav(window.localStorage.getItem(LAST_NAV_KEY))
  if (saved) return saved
  return { kind: 'channel', id: 'general' }
}

function getInitialRail(initialNav: Nav): RailMode {
  if (typeof window === 'undefined') return 'chat'
  if (location.pathname.endsWith('/computers')) return 'computers'
  if (location.pathname.endsWith('/members')) return 'agents'
  if (location.pathname.endsWith('/activity')) return 'activity'

  try {
    const saved = window.localStorage.getItem(LAST_RAIL_KEY)
    const validRails: RailMode[] = ['chat', 'activity', 'tasks', 'agents', 'computers']
    if (saved && validRails.includes(saved as RailMode)) {
      return saved as RailMode
    }
  } catch {}

  if (initialNav.kind === 'computers') return 'computers'
  if (initialNav.kind === 'agents') return 'agents'
  if (initialNav.kind === 'tasks') return 'tasks'
  if (initialNav.kind === 'activity' || initialNav.kind === 'inbox' || initialNav.kind === 'approvals') return 'activity'
  return 'chat'
}

function getInitialTab(): 'messages' | 'board' | 'files' | 'traces' {
  if (typeof window === 'undefined') return 'messages'
  try {
    const saved = window.localStorage.getItem(LAST_TAB_KEY)
    if (saved && ['messages', 'board', 'files', 'traces'].includes(saved)) {
      return saved as 'messages' | 'board' | 'files' | 'traces'
    }
  } catch {}
  return 'messages'
}

function getLastChatNav(): Nav | null {
  if (typeof window === 'undefined') return null
  const saved = parseNav(window.localStorage.getItem(LAST_CHAT_NAV_KEY))
  if (saved && (saved.kind === 'channel' || saved.kind === 'dm')) return saved
  return null
}

export function AgentHubView({
  sidebar,
  onToggleSidebar,
  board,
  onOpenMonitor,
  initialPrompt,
  onClearInitialPrompt
}: {
  sidebar: boolean
  onToggleSidebar: () => void
  board: MonitorBoard | null
  onOpenMonitor: (group?: string) => void
  initialPrompt: string
  onClearInitialPrompt: () => void
}) {
  const [error, setError] = useState('')
  const [retryAction, setRetryAction] = useState<(() => Promise<boolean>) | null>(null)
  const [retrying, setRetrying] = useState(false)
  const [initialNavState] = useState<Nav>(getInitialNav)
  const [rail, setRail] = useState<RailMode>(() => getInitialRail(initialNavState))
  const [nav, setNav] = useState<Nav>(initialNavState)
  const activityMode = nav.kind === 'activity'
  useEffect(() => {
    let target = '/agents'
    if (nav.kind === 'computers') {
      target = '/agents/computers'
    } else if (nav.kind === 'agents') {
      target = '/agents/members'
    } else if (nav.kind === 'activity') {
      const q = new URLSearchParams()
      if (nav.open) q.set('open', nav.open)
      if (nav.msg) q.set('msg', nav.msg)
      const qs = q.toString()
      target = `/agents/activity${qs ? `?${qs}` : ''}`
    }
    if (location.pathname + location.search !== target) {
      history.replaceState(history.state, '', target)
    }
  }, [nav])
  const [tab, setTab] = useState<'messages' | 'board' | 'files' | 'traces'>(getInitialTab)

  useEffect(() => {
    try {
      window.localStorage.setItem(LAST_NAV_KEY, JSON.stringify(nav))
      if (nav.kind === 'channel' || nav.kind === 'dm') {
        window.localStorage.setItem(LAST_CHAT_NAV_KEY, JSON.stringify(nav))
      }
    } catch {}
  }, [nav])

  useEffect(() => {
    try {
      window.localStorage.setItem(LAST_RAIL_KEY, rail)
    } catch {}
  }, [rail])

  useEffect(() => {
    try {
      window.localStorage.setItem(LAST_TAB_KEY, tab)
    } catch {}
  }, [tab])
  const [thread, setThread] = useState<string | null>(null)
  const [activeArtifactId, setActiveArtifactId] = useState<string | null>(null)
  const [profile, setProfile] = useState<string | null>(null)
  const [input, setInput] = useState(initialPrompt || '')
  const [asTask, setAsTask] = useState(false)
  const [requireApproval, setRequireApproval] = useState(false)
  const [sending, setSending] = useState(false)
  const [newChannelModal, setNewChannelModal] = useState(false)
  const [newChannelInline, setNewChannelInline] = useState<string | null>(null)
  const [createAgentModal, setCreateAgentModal] = useState(false)
  const [deleteChannel, setDeleteChannel] = useState<AgentChannel | null>(null)
  const [recallMessage, setRecallMessage] = useState<AgentMessage | null>(null)
  const [detailsOpen, setDetailsOpen] = useState(false)
  useEffect(() => { setDetailsOpen(false) }, [nav])
  const [hasUnreadBanner, setHasUnreadBanner] = useState(false)
  const [noticeBannerVisible, setNoticeBannerVisible] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchChannelFilter, setSearchChannelFilter] = useState('all')
  const [searchAuthorFilter, setSearchAuthorFilter] = useState('all')
  const [searchTimeFilter, setSearchTimeFilter] = useState<'any' | 'today' | '7d' | '30d'>('any')
  const [searchSort, setSearchSort] = useState<'relevant' | 'recent'>('relevant')

  // Activity Sidebar State
  const [activityDoneIds, setActivityDoneIds] = useState<string[]>(() => {
    try {
      const saved = window.localStorage.getItem('mws-agent-activity-done')
      return saved ? JSON.parse(saved) : []
    } catch {
      return []
    }
  })

  const toggleActivityDone = (channelId: string) => {
    setActivityDoneIds(prev => {
      const next = prev.includes(channelId) ? prev.filter(id => id !== channelId) : [...prev, channelId]
      try {
        window.localStorage.setItem('mws-agent-activity-done', JSON.stringify(next))
      } catch {}
      return next
    })
  }

  const [activityFilter, setActivityFilter] = useState<'all' | 'unread' | 'mentions' | 'pinned' | 'saved' | 'artifacts'>('all')
  const [activityFilterOpen, setActivityFilterOpen] = useState(false)
  const activityFilterRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (activityFilterRef.current && !activityFilterRef.current.contains(e.target as Node)) {
        setActivityFilterOpen(false)
      }
    }
    document.addEventListener('mousedown', onDocClick)
    return () => document.removeEventListener('mousedown', onDocClick)
  }, [])

  const [activityPanelWidth, setActivityPanelWidth] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem(ACTIVITY_WIDTH_KEY))
      if (Number.isInteger(saved) && saved > 0 && saved <= 540) return saved
    } catch {
      // The preferred width can still be used for this session.
    }
    return ACTIVITY_DEFAULT_WIDTH
  })
  const [activityGridWidth, setActivityGridWidth] = useState<number | null>(null)
  const [isResizingActivity, setIsResizingActivity] = useState(false)
  const activityResizeRef = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(null)
  const activitySpace = Math.max(0, (activityGridWidth ?? 1440) - 46)
  const minActivityWidth = Math.min(260, Math.floor(activitySpace * 0.30))
  const maxActivityWidth = Math.min(540, Math.floor(activitySpace * 0.45))
  const visibleActivityWidth = Math.min(maxActivityWidth, Math.max(minActivityWidth, activityPanelWidth))

  const saveActivityWidth = (width: number) => {
    setActivityPanelWidth(width)
    try { window.localStorage.setItem(ACTIVITY_WIDTH_KEY, String(width)) } catch {}
  }

  const resizeActivity = (targetWidth: number) => {
    const width = Math.round(Math.min(maxActivityWidth, Math.max(minActivityWidth, targetWidth)))
    if (width !== visibleActivityWidth) saveActivityWidth(width)
  }

  const endActivityResize = () => {
    activityResizeRef.current = null
    setIsResizingActivity(false)
  }

  const [rightPaneWidth, setRightPaneWidth] = useState<number>(() => {
    const saved = typeof window !== 'undefined' ? Number(window.localStorage.getItem('mws-agent-right-pane-width')) : 0
    return Number.isFinite(saved) && saved >= 320 && saved <= 1200 ? saved : 390
  })
  const [isResizingPane, setIsResizingPane] = useState(false)
  const gridRef = useRef<HTMLDivElement>(null)
  const resizeDragRef = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  const clampRightPaneWidth = useCallback(
    (targetWidth: number) => {
      const gridWidth = gridRef.current?.getBoundingClientRect().width || (typeof window !== 'undefined' ? window.innerWidth : 1440)
      const leftChrome = 46 + (sidebar ? 242 : 0)
      const minCenter = 320
      const maxWidth = Math.max(360, Math.min(960, gridWidth - leftChrome - minCenter))
      return Math.round(Math.min(maxWidth, Math.max(320, targetWidth)))
    },
    [sidebar]
  )

  const updateRightPaneWidth = useCallback(
    (next: number) => {
      const clamped = clampRightPaneWidth(next)
      setRightPaneWidth(clamped)
      try {
        window.localStorage.setItem('mws-agent-right-pane-width', String(clamped))
      } catch {}
    },
    [clampRightPaneWidth]
  )

  useEffect(() => {
    if (initialPrompt) {
      setInput(initialPrompt)
      setRail('chat')
      setNav({ kind: 'channel', id: initialPrompt.includes('诊断') ? 'ops' : 'general' })
      setTab('messages')
      onClearInitialPrompt()
    }
  }, [initialPrompt, onClearInitialPrompt])

  // Global Cmd+K / Ctrl+K shortcut for Raft Search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setSearchChannelFilter('all')
        setSearchOpen(v => !v)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const activityOpenChannelId = useMemo(() => {
    if (nav.kind !== 'activity') return ''
    if (nav.open) return parseActivityChannelId(nav.open)
    return ''
  }, [nav])

  const activeChannelId =
    nav.kind === 'channel'
      ? nav.id
      : nav.kind === 'dm'
        ? 'dm:' + nav.agentId
        : nav.kind === 'activity'
          ? activityOpenChannelId || 'general'
          : ''
  const [channelCursor, setChannelCursor] = useState<{ channel: string; before?: string; focus?: string }>()
  const [threadCursor, setThreadCursor] = useState<{ thread: string; before?: string; focus?: string }>()

  useEffect(() => {
    if (nav.kind === 'activity' && nav.msg) {
      setChannelCursor({ channel: activeChannelId, focus: nav.msg })
      const targetMsg = nav.msg
      const scrollToEl = () => {
        const el = document.querySelector(`[data-msg-id="${targetMsg}"]`) || document.getElementById(`msg-${targetMsg}`) || document.querySelector(`[data-message-id="${targetMsg}"]`)
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' })
          el.classList.add('raft-msg-highlight')
          setTimeout(() => el.classList.remove('raft-msg-highlight'), 3000)
          return true
        }
        return false
      }
      if (!scrollToEl()) {
        const timer = setTimeout(scrollToEl, 200)
        return () => clearTimeout(timer)
      }
    }
  }, [nav, activeChannelId])
  const channelBefore = channelCursor?.channel === activeChannelId ? channelCursor.before : undefined
  const channelFocus = channelCursor?.channel === activeChannelId ? channelCursor.focus : undefined
  const threadBefore = threadCursor?.thread === thread ? threadCursor.before : undefined
  const threadFocus = threadCursor?.thread === thread ? threadCursor.focus : undefined
  const channelScope = activeChannelId
  const threadScope = activeChannelId && thread ? activeChannelId + '/' + thread : ''
  const viewParams = new URLSearchParams()
  if (activeChannelId) viewParams.set('channel', activeChannelId)
  if (channelBefore) viewParams.set('before', channelBefore)
  if (channelFocus) viewParams.set('focus', channelFocus)
  if (threadScope && thread) viewParams.set('thread', thread)
  if (threadBefore) viewParams.set('threadBefore', threadBefore)
  if (threadFocus) viewParams.set('threadFocus', threadFocus)
  if (tab === 'traces' && activeChannelId) viewParams.set('traces', '1')
  if (profile || (nav.kind === 'agents' && nav.agentId)) viewParams.set('agent', profile || (nav.kind === 'agents' ? nav.agentId || '' : ''))
  if (nav.kind === 'activity') {
    viewParams.set('mode', 'activity')
    viewParams.set('filter', activityFilter)
  } else if (!activeChannelId) {
    viewParams.set('mode', nav.kind)
  }

  const { view, syncError, refresh, synced } = useAgentSync(viewParams.toString(), channelScope, threadScope)
  const { workspace: ws, computer, status, counts } = view
  const activityGridReady = activityMode && Boolean(ws)
  useLayoutEffect(() => {
    const grid = gridRef.current
    if (!activityGridReady || !grid) return
    const measure = () => setActivityGridWidth(grid.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(grid)
    return () => observer.disconnect()
  }, [activityGridReady])
  const mutate = async (path: string, body?: unknown, method?: string) => {
    const result = await agentApi(path, body, method)
    refresh()
    return result
  }
  const act = async (fn: () => Promise<AgentMutationResult>, onSuccess?: () => void): Promise<boolean> => {
    try {
      await fn()
      refresh()
      setError('')
      setRetryAction(null)
      onSuccess?.()
      return true
    } catch (e) {
      setError((e as Error).message)
      setRetryAction(e instanceof AgentRequestError && e.code === 'agent_save_failed' ? () => () => act(fn, onSuccess) : null)
      if (e instanceof AgentRequestError && e.code === 'agent_save_pending') refresh()
      return false
    }
  }
  const stopRun = (id: string) => act(() => agentApi(`/runs/${id}/stop`))
  const createTask = async (body: CreateAgentTask) => {
    await agentApi('/tasks', body)
    refresh()
  }

  const agentById = useMemo(() => new Map((ws?.agents || []).map(a => [a.id, a])), [ws?.agents])
  const channelById = useMemo(() => new Map((ws?.channels || []).map(c => [c.id, c])), [ws?.channels])
  const messageById = useMemo(() => new Map((view.jobs || []).map(m => [m.id, m])), [view.jobs])

  const currentUser = ws?.humans?.find(h => h.id === 'user') ?? { name: '我', handle: 'user', color: '#0198a7' }
  const author = useCallback(
    (id: string) => {
      if (id === 'user') return { ...currentUser, isAgent: false, runtime: '' }
      if (id === 'system') return { name: '系统', color: '#8a8f98', handle: 'System', isAgent: false, runtime: '' }
      if (id === 'inbox') return { name: '收件箱路由', color: '#0ea5e9', handle: 'Router', isAgent: false, runtime: '' }
      const a = agentById.get(id)
      return a
        ? {
            name: a.name,
            color: a.color,
            handle: `${a.model || a.runtime} · ${a.specialty.slice(0, 18)}`,
            shortHandle: '@' + a.handle,
            isAgent: true,
            runtime: a.runtime,
            status: a.enabled ? a.status : ('stopped' as const)
          }
        : { name: ws?.formerAgents?.find(fa => fa.id === id)?.name || id, color: ws?.formerAgents?.find(fa => fa.id === id)?.color || '#8a8f98', handle: ws?.formerAgents?.some(fa => fa.id === id) ? '已删除的 Agent' : '', isAgent: !!ws?.formerAgents?.some(fa => fa.id === id), runtime: '' }
    },
    [agentById, ws?.formerAgents, currentUser]
  )
  const activeRuns = useMemo(() => {
    const runs: AgentRun[] = []
    for (const job of ws?.pendingJobs || []) {
      const agent = agentById.get(job.agent)
      if (agent) runs.push({ job, agent })
    }
    return runs
  }, [ws?.pendingJobs, agentById])
  const runsByThread = useMemo(() => {
    const byThread = new Map<string, AgentRun[]>()
    for (const run of activeRuns) {
      const runs = byThread.get(run.job.thread) || []
      runs.push(run)
      byThread.set(run.job.thread, runs)
    }
    return byThread
  }, [activeRuns])

  type ActivityItem = {
    key: string
    channelId: string
    openParam: string
    isDm: boolean
    dmAgentId?: string
    title: string
    avatarColor?: string
    latestMsg: AgentMessage
    senderName: string
    senderAgent?: Agent
    previewText: string
    timeLabel: string
    dateGroup: string
    timestamp: number
    unread: boolean
    done: boolean
  }

  const activityItems = useMemo<ActivityItem[]>(() => {
    if (!ws) return []
    const items: ActivityItem[] = []
    const allMsgs = ws.messages || []

    // 1. Regular channels
    for (const c of ws.channels || []) {
      if (c.archived || c.left || c.isDm || c.id.startsWith('dm:')) continue
      const cMsgs = allMsgs.filter(m => m.channel === c.id)
      const latest = cMsgs.length > 0 ? cMsgs[cMsgs.length - 1] : undefined
      const createdStr = latest?.created || c.created || new Date().toISOString()
      const ts = Date.parse(createdStr) || Date.now()
      const authorInfo = latest ? author(latest.author) : null
      const senderAgent = latest && latest.author !== 'user' && latest.author !== 'system' ? agentById.get(latest.author) : undefined
      const isDone = activityDoneIds.includes(c.id)
      const hasUnread = Boolean(cMsgs.some(m => m.taskId || m.kind === 'approval' || m.kind === 'handoff'))
      const hasMentions = Boolean(cMsgs.some(m => (m.mentions && m.mentions.length > 0) || (typeof m.content === 'string' && m.content.includes('@'))))
      const hasSaved = Boolean(cMsgs.some(m => m.saved))
      const hasArtifacts = Boolean((ws.artifacts || []).some(a => a.channel === c.id))

      if (activityFilter === 'unread' && !hasUnread) continue
      if (activityFilter === 'mentions' && !hasMentions) continue
      if (activityFilter === 'pinned' && !c.pinned) continue
      if (activityFilter === 'saved' && !hasSaved) continue
      if (activityFilter === 'artifacts' && !hasArtifacts) continue
      if (activityFilter === 'all' && isDone) continue

      items.push({
        key: `channel-${c.id}`,
        channelId: c.id,
        openParam: `channel:${c.id}`,
        isDm: false,
        title: c.name,
        latestMsg: latest || {
          id: `virtual-${c.id}`,
          channel: c.id,
          author: 'system',
          kind: 'message',
          content: c.topic || '暂无新消息',
          created: createdStr
        },
        senderName: authorInfo?.name || '系统',
        senderAgent,
        previewText: cleanActivitySnippet(latest?.content || c.topic || '暂无新消息'),
        timeLabel: formatActivityTimeLabel(createdStr),
        dateGroup: formatActivityDateGroup(createdStr),
        timestamp: ts,
        unread: hasUnread,
        done: isDone
      })
    }

    // 2. DM channels / Agents
    for (const ag of ws.agents || []) {
      if (ag.archived) continue
      const dmChannelId = 'dm:' + ag.id
      const dmMsgs = allMsgs.filter(m => m.channel === dmChannelId)
      const latest = dmMsgs.length > 0 ? dmMsgs[dmMsgs.length - 1] : undefined
      const createdStr = latest?.created || ag.created || new Date().toISOString()
      const ts = Date.parse(createdStr) || Date.now()
      const authorInfo = latest ? author(latest.author) : null
      const isDone = activityDoneIds.includes(dmChannelId)
      const hasUnread = Boolean(dmMsgs.some(m => m.taskId || m.kind === 'approval' || m.kind === 'handoff'))
      const hasMentions = Boolean(dmMsgs.some(m => (m.mentions && m.mentions.length > 0) || (typeof m.content === 'string' && m.content.includes('@'))))
      const hasSaved = Boolean(dmMsgs.some(m => m.saved))
      const hasArtifacts = Boolean((ws.artifacts || []).some(a => a.channel === dmChannelId))

      if (activityFilter === 'unread' && !hasUnread) continue
      if (activityFilter === 'mentions' && !hasMentions) continue
      if (activityFilter === 'pinned') continue
      if (activityFilter === 'saved' && !hasSaved) continue
      if (activityFilter === 'artifacts' && !hasArtifacts) continue
      if (activityFilter === 'all' && isDone) continue

      items.push({
        key: `dm-${ag.id}`,
        channelId: dmChannelId,
        openParam: `dm:${ag.id}`,
        isDm: true,
        dmAgentId: ag.id,
        title: ag.name,
        avatarColor: ag.color,
        latestMsg: latest || {
          id: `virtual-dm-${ag.id}`,
          channel: dmChannelId,
          author: ag.id,
          kind: 'message',
          content: ag.specialty || '私信对话',
          created: createdStr
        },
        senderName: authorInfo?.name || ag.name,
        senderAgent: ag,
        previewText: cleanActivitySnippet(latest?.content || ag.specialty || '私信对话'),
        timeLabel: formatActivityTimeLabel(createdStr),
        dateGroup: formatActivityDateGroup(createdStr),
        timestamp: ts,
        unread: hasUnread,
        done: isDone
      })
    }

    items.sort((a, b) => b.timestamp - a.timestamp)
    return items
  }, [ws, activityFilter, activityDoneIds, agentById])

  const activityGroups = useMemo(() => {
    const map = new Map<string, ActivityItem[]>()
    for (const item of activityItems) {
      const g = item.dateGroup
      if (!map.has(g)) map.set(g, [])
      map.get(g)!.push(item)
    }
    return Array.from(map.entries()).map(([label, items]) => ({ label, items }))
  }, [activityItems])

  const channel = useMemo(() => {
    if (!ws) return undefined
    if (nav.kind === 'channel') return ws.channels.find(c => c.id === nav.id)
    if (nav.kind === 'dm') {
      const existing = ws.channels.find(c => c.id === 'dm:' + nav.agentId)
      if (existing) return existing
      const ag = agentById.get(nav.agentId)
      if (ag) {
        return {
          id: 'dm:' + ag.id,
          name: ag.name,
          topic: ag.specialty,
          visibility: 'private' as const,
          isDm: true,
          dmAgent: ag.id,
          members: [ag.id],
          created: ''
        }
      }
    }
    if (nav.kind === 'activity') {
      const openId = activityOpenChannelId
      if (openId) {
        if (openId.startsWith('dm:')) {
          const aid = openId.slice(3)
          const existing = ws.channels.find(c => c.id === openId)
          if (existing) return existing
          const ag = agentById.get(aid)
          if (ag) {
            return {
              id: openId,
              name: ag.name,
              topic: ag.specialty,
              visibility: 'private' as const,
              isDm: true,
              dmAgent: ag.id,
              members: [ag.id],
              created: ''
            }
          }
        } else {
          const found = ws.channels.find(c => c.id === openId)
          if (found) return found
        }
      }
      if (activityItems.length > 0) {
        const first = activityItems[0]
        const found = ws.channels.find(c => c.id === first.channelId)
        if (found) return found
        if (first.isDm && first.dmAgentId) {
          const ag = agentById.get(first.dmAgentId)
          if (ag) {
            return {
              id: first.channelId,
              name: ag.name,
              topic: ag.specialty,
              visibility: 'private' as const,
              isDm: true,
              dmAgent: ag.id,
              members: [ag.id],
              created: ''
            }
          }
        }
      }
      return ws.channels[0]
    }
    return undefined
  }, [ws, nav, agentById, activityOpenChannelId, activityItems])

  const reconciledInitialNav = useRef(false)
  useEffect(() => {
    if (!ws || reconciledInitialNav.current) return
    reconciledInitialNav.current = true
    if (nav.kind === 'channel') {
      if (ws.channels && ws.channels.length > 0) {
        const exists = ws.channels.some(c => c.id === nav.id)
        if (!exists) {
          const fallbackId = ws.channels.some(c => c.id === 'general') ? 'general' : ws.channels[0].id
          setNav({ kind: 'channel', id: fallbackId })
        }
      }
    } else if (nav.kind === 'dm') {
      if (ws.agents && ws.agents.length > 0) {
        const exists = ws.agents.some(a => a.id === nav.agentId)
        if (!exists) {
          const fallbackId = ws.channels?.some(c => c.id === 'general') ? 'general' : (ws.channels?.[0]?.id || 'general')
          setNav({ kind: 'channel', id: fallbackId })
        }
      }
    }
  }, [ws?.channels, ws?.agents, nav])

  const topLevel = view.channel?.messages || []
  const previews = view.previews || {}
  const savedMessages = (ws?.messages || []).filter(m => m.saved)
  const pending = (ws?.tasks || []).filter(t => t.status === 'in_review' && t.approval?.state === 'pending')
  const newInboxCount = counts?.inbox || 0
  const openTasks = (ws?.tasks || []).filter(t => t.status !== 'done' && t.status !== 'closed')
  const working = (ws?.agents || []).filter(a => a.status === 'working').length
  const followMessages = useRef(true)
  const lastPage = useRef('')
  const pageKey = JSON.stringify([activeChannelId, channelBefore, channelFocus, tab])
  useEffect(() => {
    if (!synced || tab !== 'messages') return
    const element = scrollRef.current
    if (!element) return
    const changedPage = lastPage.current !== pageKey
    lastPage.current = pageKey
    if (changedPage) {
      followMessages.current = !channelBefore && !channelFocus
      if (!channelFocus) {
        element.scrollTop = channelBefore ? 0 : element.scrollHeight
      }
    } else if (followMessages.current) {
      element.scrollTop = element.scrollHeight
    }
  }, [tab, pageKey, channelBefore, channelFocus, synced, topLevel.at(-1)?.id])

  const send = async (e?: React.FormEvent) => {
    e?.preventDefault()
    const text = input.trim()
    if (!text || !channel || sending || retrying) return
    setSending(true)
    await act(() => agentApi('/messages', {
      channel: channel.id,
      content: text,
      asTask,
      requireApproval: asTask && requireApproval
    }), () => {
      setInput(value => value.trim() === text ? '' : value)
      setChannelCursor(undefined)
      setAsTask(false)
      setRequireApproval(false)
    })
    setSending(false)
  }

  const openLatestReplies = (root: string) => {
    setDetailsOpen(false)
    setActiveArtifactId(null)
    setThreadCursor(undefined)
    setThread(root)
  }

  const openThread = (task: Pick<AgentTask, 'channel' | 'thread'>) => {
    if (task.channel.startsWith('dm:')) {
      setRail('chat')
      setNav({ kind: 'dm', agentId: task.channel.slice(3) })
    } else {
      setRail('chat')
      setNav({ kind: 'channel', id: task.channel })
    }
    setTab('messages')
    setChannelCursor({ channel: task.channel, focus: task.thread })
    openLatestReplies(task.thread)
  }

  const openMessageInChannel = (m: AgentSearchMessage) => {
    setDetailsOpen(false)
    setThread(null)
    setSearchOpen(false)
    if (m.channel.startsWith('dm:')) {
      setRail('chat')
      setNav({ kind: 'dm', agentId: m.channel.slice(3) })
    } else {
      setRail('chat')
      setNav({ kind: 'channel', id: m.channel })
    }
    setTab('messages')
    setActiveArtifactId(null)
    setChannelCursor({ channel: m.channel, focus: m.thread || m.id })
    setThreadCursor(m.thread ? { thread: m.thread, focus: m.id } : undefined)
    if (m.thread || m.hasReplies || previews[m.id]?.count || m.taskId) {
      setThread(m.thread || m.id)
    }
  }

  if (!ws) {
    return (
      <div className="agent-hub-page" data-testid="agent-hub-view">
        <div className="aw-empty" role="status">{syncError ? `连接失败，正在重试：${syncError}` : '正在连接 Raft Agent 工作区…'}</div>
      </div>
    )
  }

  const regularChannels = ws.channels.filter(c => !c.isDm && !c.archived && !c.left)
  const runningCount = activeRuns.filter(({ job }) => job.started).length
  const pinnedChannels = regularChannels.filter(c => c.pinned)
  const activeArtifact = nav.kind === 'computers' ? null : (ws.artifacts || []).find(a => a.id === activeArtifactId) || null
  const showDetails = detailsOpen && channel && nav.kind === 'channel'
  const hasRightPane = Boolean(showDetails || (thread && (nav.kind === 'channel' || nav.kind === 'dm')) || activeArtifact)

  return (
    <div className={`agent-hub-page raft-shell ${nav.kind === 'agents' ? 'members-mode' : nav.kind === 'computers' ? 'computers-mode' : ''}`} data-testid="agent-hub-view">
      {/* 1:1 Raft Yellow Top Title Bar */}
      <header className="raft-topbar">
        <div className="raft-topbar-left" />

        <div className="raft-topbar-center">
          <button
            type="button"
            className="raft-search-trigger"
            data-testid="sidebar-search-button"
            onClick={() => {setSearchChannelFilter('all');setSearchOpen(true)}}
            aria-label="打开全局搜索"
          >
            <Search size={14} />
            <span>{searchQuery || (nav.kind==='agents'?'搜索':'Search messages, tasks, channels or @agents…')}</span>
            <kbd>⌘K</kbd>
          </button>
        </div>

        <div className="raft-topbar-right">
          <button
            type="button"
            className={`raft-bell-btn ${pending.length + newInboxCount > 0 ? 'has-unread' : ''}`}
            onClick={() => {
              setRail('activity')
              setNav({ kind: 'activity' })
            }}
            title="查看动态与通知"
          >
            <Bell size={16} />
            {pending.length + newInboxCount > 0 && <b>{pending.length + newInboxCount}</b>}
          </button>
        </div>
      </header>

      {status?.savePending && (
        <div className="aw-error" role="alert">
          <CircleAlert size={14} />
          <span>Agent 后台结果尚未保存。</span>
          <button type="button" disabled={retrying} onClick={async () => {
            setRetrying(true)
            await act(() => agentApi('/retry-save'))
            setRetrying(false)
          }}>重试保存结果</button>
        </div>
      )}
      {error && (
        <div className="aw-error" role="alert">
          <CircleAlert size={14} />
          <span>{error}</span>
          {retryAction && !status?.savePending && <button type="button" disabled={retrying || sending} onClick={async () => {
            setRetrying(true)
            await retryAction()
            setRetrying(false)
          }}>重试操作</button>}
          <button type="button" aria-label="关闭错误提示" onClick={() => { setError(''); setRetryAction(null) }}>
            <X size={13} />
          </button>
        </div>
      )}
      {syncError && (
        <div className="aw-error" role="status">
          <CircleAlert size={14} aria-hidden="true" />
          <span>Agent 状态暂时无法更新，正在重新连接。</span>
        </div>
      )}

      <div
        ref={gridRef}
        className={`raft-workspace-grid ${hasRightPane ? 'with-thread' : ''} ${activityMode ? 'activity-mode' : sidebar ? '' : 'sidebar-collapsed'} ${isResizingPane || isResizingActivity ? 'is-resizing-pane' : ''}`}
        style={{
          '--raft-activity-width': activityMode ? `${visibleActivityWidth}px` : undefined,
          '--raft-right-pane-width': hasRightPane ? `${rightPaneWidth}px` : undefined,
        } as React.CSSProperties}
      >
        {/* 1:1 Left Icon Rail (Raft Yellow) */}
        <nav className="raft-icon-rail" aria-label="Raft 主模式栏">
          <div className="raft-rail-top">
            <button
              type="button"
              data-testid="left-rail-tab-chat"
              className={`raft-rail-icon ${rail === 'chat' ? 'active' : ''}`}
              title="频道与私信 (Conversations)"
              onClick={() => {
                setRail('chat')
                if (nav.kind !== 'channel' && nav.kind !== 'dm') {
                  const lastChat = getLastChatNav()
                  setNav(lastChat || { kind: 'channel', id: 'general' })
                }
              }}
            >
              <MessageSquare size={18} />
            </button>
            <button
              type="button"
              data-testid="left-rail-tab-activity"
              className={`raft-rail-icon ${rail === 'activity' || nav.kind === 'activity' || nav.kind === 'inbox' || nav.kind === 'approvals' ? 'active' : ''}`}
              title="动态与收件箱 (Activity & Inbox)"
              onClick={() => {
                setRail('activity')
                const firstOpen = activityItems[0]?.openParam || (ws?.channels[0]?.id ? 'channel:' + ws.channels[0].id : undefined)
                setNav({ kind: 'activity', open: firstOpen })
              }}
            >
              <Activity size={18} />
              {(newInboxCount > 0 || pending.length > 0) && <i className="raft-rail-dot" />}
            </button>
            <button
              type="button"
              data-testid="left-rail-tab-tasks"
              className={`raft-rail-icon ${rail === 'tasks' || nav.kind === 'tasks' ? 'active' : ''}`}
              title="全服任务看板 (Tasks)"
              onClick={() => {
                setRail('tasks')
                setNav({ kind: 'tasks' })
              }}
            >
              <CheckSquare size={18} />
              {openTasks.length > 0 && <span className="raft-rail-count">{openTasks.length}</span>}
            </button>
            <button
              type="button"
              data-testid="left-rail-tab-members"
              className={`raft-rail-icon ${rail === 'agents' ? 'active' : ''}`}
              title="Agent 团队与成员 (Agents & Members)"
              onClick={() => {
                setRail('agents')
                setNav({ kind: 'agents' })
              }}
            >
              <Users size={18} />
            </button>
            <button
              type="button"
              data-testid="left-rail-tab-computers"
              className={`raft-rail-icon ${rail === 'computers' ? 'active' : ''}`}
              title="连接的计算机与运行时 (Computers)"
              onClick={() => {
                setRail('computers')
                setNav({ kind: 'computers' })
              }}
            >
              <Monitor size={18} />
            </button>
          </div>
          <div className="raft-rail-bottom">
            <button
              type="button"
              className="raft-rail-icon"
              title="新建 Agent 队友"
              aria-label="新建 Agent 队友"
              onClick={() => setCreateAgentModal(true)}
            >
              <Plus size={18} />
            </button>
          </div>
        </nav>

        {/* 1:1 Secondary Sidebar: Activity Column when in activity mode, else Cream Sidebar */}
        {activityMode ? (
          <aside
            className="raft-activity-sidebar"
            aria-label="动态列表"
            id="raft-activity-sidebar"
            data-testid="activity-sidebar"
          >
            <div className="raft-activity-sidebar-inner">
              <div
                className="raft-activity-sidebar-header"
                title="双击跳转到下一条未读项"
                onDoubleClick={() => {
                  if (activityItems.length > 0) {
                    const nextIdx =
                      (activityItems.findIndex(
                        i => i.openParam === nav.open || i.channelId === activeChannelId
                      ) +
                        1) %
                      activityItems.length
                    const next = activityItems[nextIdx]
                    if (next) setNav({ kind: 'activity', open: next.openParam, msg: next.latestMsg.id })
                  }
                }}
              >
                <div className="raft-activity-header-titles">
                  <h2>动态</h2>
                  <p>
                    <span className="font-mono">{activityItems.length}</span> 条进行中 · <span className="font-mono">{pending.length + newInboxCount}</span> 条未读
                  </p>
                </div>
              </div>

              <div className="raft-activity-filter-bar">
                <div className="raft-activity-filter-wrap" ref={activityFilterRef}>
                  <button
                    type="button"
                    data-slot="picker-trigger-button"
                    data-testid="activity-filter-trigger"
                    className={`raft-activity-filter-btn ${activityFilter !== 'all' ? 'has-value' : ''} ${activityFilterOpen ? 'open' : ''}`}
                    aria-haspopup="menu"
                    aria-expanded={activityFilterOpen}
                    onClick={() => setActivityFilterOpen(v => !v)}
                  >
                    <ListFilter size={14} />
                    <span>
                      {activityFilter === 'all'
                        ? '筛选'
                        : activityFilter === 'unread'
                          ? '未读'
                          : activityFilter === 'mentions'
                            ? '提及'
                            : activityFilter === 'pinned'
                              ? '已置顶'
                              : activityFilter === 'saved'
                                ? '已保存'
                                : 'Artifacts'}
                    </span>
                    <ChevronDown size={14} className="raft-picker-chevron" />
                  </button>

                  {activityFilterOpen && (
                    <div
                      role="menu"
                      data-slot="dropdown-menu-content"
                      data-testid="activity-filter-menu"
                      className="raft-activity-filter-menu"
                    >
                      <div role="group" data-slot="dropdown-menu-radio-group">
                        {(
                          [
                            { id: 'all', label: '全部', icon: <Inbox size={16} /> },
                            { id: 'unread', label: '未读', icon: <MessageSquareDot size={16} /> },
                            { id: 'mentions', label: '提及', icon: <AtSign size={16} /> },
                            { id: 'sep' },
                            { id: 'pinned', label: '已置顶', icon: <Pin size={16} /> },
                            { id: 'saved', label: '已保存', icon: <Bookmark size={16} /> },
                            { id: 'artifacts', label: 'Artifacts', icon: <FileCode2 size={16} /> }
                          ] as const
                        ).map((opt, idx) => {
                          if ('id' in opt && opt.id === 'sep') {
                            return <div key={`sep-${idx}`} className="raft-menu-separator" role="separator" />
                          }
                          const isSel = activityFilter === opt.id
                          return (
                            <div
                              key={opt.id}
                              role="menuitemradio"
                              aria-checked={isSel}
                              tabIndex={0}
                              className={`raft-menu-item ${isSel ? 'selected' : ''}`}
                              onClick={() => {
                                setActivityFilter(opt.id as any)
                                setActivityFilterOpen(false)
                              }}
                            >
                              <span className="raft-menu-item-icon">{opt.icon}</span>
                              <span className="raft-menu-item-label">{opt.label}</span>
                              {isSel && <Check size={14} className="raft-menu-check" />}
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="raft-activity-list-viewport">
                <div className="raft-activity-list-content">
                  {activityGroups.length === 0 ? (
                    <div className="raft-activity-empty" data-slot="empty-state">
                      <p>暂无动态</p>
                    </div>
                  ) : (
                    activityGroups.map(group => (
                      <div key={group.label} className="raft-activity-date-group">
                        <h3 className="raft-activity-date-heading">{group.label}</h3>
                        {group.items.map(item => {
                          const isActive = item.openParam === nav.open || item.channelId === activeChannelId
                          return (
                            <div
                              key={item.key}
                              data-slot="inbox-item"
                              data-active={isActive ? 'true' : undefined}
                              data-testid={`activity-item-${item.channelId}`}
                              className={`list-cell raft-inbox-item ${isActive ? 'active' : ''}`}
                              onClick={() => {
                                setNav({ kind: 'activity', open: item.openParam, msg: item.latestMsg?.id })
                              }}
                            >
                              <div data-slot="inbox-item-leading" className="raft-inbox-item-leading">
                                {item.isDm ? (
                                  <PixelAvatar color={item.avatarColor || '#4f6bed'} name={item.title} isAgent small />
                                ) : (
                                  <div className="raft-inbox-icon-tile">
                                    <Hash size={16} />
                                  </div>
                                )}
                              </div>
                              <div data-slot="inbox-item-content" className="raft-inbox-item-content">
                                <div data-slot="inbox-item-header" className="raft-inbox-item-header">
                                  <span data-slot="inbox-item-title" className="raft-inbox-item-title">
                                    {item.title}
                                  </span>
                                </div>
                                <div data-slot="inbox-item-line" className="raft-inbox-item-line">
                                  <p data-slot="inbox-item-body" className="raft-inbox-item-body">
                                    {!item.isDm && (
                                      <>
                                        <span className="raft-inbox-sender-avatar">
                                          <PixelAvatar
                                            color={item.senderAgent?.color || '#e8a33d'}
                                            name={item.senderName}
                                            handle={item.senderAgent?.handle}
                                            isAgent={item.latestMsg.author !== 'user'}
                                            small
                                          />
                                        </span>
                                        <span data-slot="inbox-item-sender" className="raft-inbox-item-sender">
                                          {item.senderName}:{' '}
                                        </span>
                                      </>
                                    )}
                                    <span className="raft-inbox-preview-text">{item.previewText}</span>
                                  </p>
                                </div>
                              </div>
                              <div data-slot="inbox-item-actions" className="raft-inbox-item-actions">
                                <span data-slot="inbox-item-timestamp" className="raft-inbox-item-timestamp">
                                  {item.timeLabel}
                                </span>
                                <button
                                  type="button"
                                  data-slot="button"
                                  className="raft-inbox-done-btn"
                                  aria-label={`将 ${item.isDm ? '@' + item.title : '#' + item.title} 标记为完成`}
                                  title={`将 ${item.isDm ? '@' + item.title : '#' + item.title} 标记为完成`}
                                  onClick={e => {
                                    e.stopPropagation()
                                    toggleActivityDone(item.channelId)
                                  }}
                                >
                                  <Check size={16} aria-hidden="true" />
                                </button>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
            <div
              role="separator"
              aria-label="调整列表宽度"
              aria-orientation="vertical"
              aria-controls="raft-activity-sidebar"
              aria-valuemin={minActivityWidth}
              aria-valuemax={maxActivityWidth}
              aria-valuenow={visibleActivityWidth}
              tabIndex={0}
              className={`raft-activity-resizer ${isResizingActivity ? 'is-dragging' : ''}`}
              onDoubleClick={() => saveActivityWidth(ACTIVITY_DEFAULT_WIDTH)}
              onPointerDown={e => {
                if (e.button !== 0) return
                e.preventDefault()
                e.currentTarget.setPointerCapture(e.pointerId)
                activityResizeRef.current = { pointerId: e.pointerId, startX: e.clientX, startWidth: visibleActivityWidth }
                setIsResizingActivity(true)
              }}
              onPointerMove={e => {
                const drag = activityResizeRef.current
                if (!drag || drag.pointerId !== e.pointerId) return
                resizeActivity(drag.startWidth + e.clientX - drag.startX)
              }}
              onPointerUp={e => {
                if (activityResizeRef.current?.pointerId === e.pointerId) endActivityResize()
              }}
              onLostPointerCapture={endActivityResize}
              onKeyDown={e => {
                if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                  e.preventDefault()
                  const step = e.shiftKey ? 48 : 20
                  resizeActivity(visibleActivityWidth + (e.key === 'ArrowLeft' ? -step : step))
                } else if (e.key === 'Home') {
                  e.preventDefault()
                  resizeActivity(minActivityWidth)
                } else if (e.key === 'End') {
                  e.preventDefault()
                  resizeActivity(maxActivityWidth)
                }
              }}
            />
          </aside>
        ) : (
          <aside className="aw-rail raft-sidebar" aria-label="Agent 工作区导航">
          {/* Quick Triage & Governance Links (always accessible & E2E compatible) */}
          <div className="raft-sidebar-top-links">
            <button
              type="button"
              className={`aw-nav ${nav.kind === 'saved' ? 'active' : ''}`}
              onClick={() => {
                setRail('chat')
                setNav({ kind: 'saved' })
              }}
            >
              <Bookmark size={14} />
              <span>已保存 (Saved)</span>
              {!!counts?.saved && <b>{counts.saved}</b>}
            </button>
            <button
              type="button"
              className={`aw-nav ${nav.kind === 'inbox' ? 'active' : ''}`}
              onClick={() => setNav({ kind: 'inbox' })}
            >
              <Inbox size={14} />
              <span>收件箱</span>
              {!!newInboxCount && <b className="pink">{newInboxCount}</b>}
            </button>
            <button
              type="button"
              className={`aw-nav ${nav.kind === 'approvals' ? 'active' : ''}`}
              onClick={() => setNav({ kind: 'approvals' })}
            >
              <ShieldCheck size={14} />
              <span>待审批</span>
              {!!pending.length && <b className="alert">{pending.length}</b>}
            </button>
            <button
              type="button"
              className={`aw-nav ${nav.kind === 'tasks' ? 'active' : ''}`}
              onClick={() => {
                setRail('tasks')
                setNav({ kind: 'tasks' })
              }}
            >
              <ListTodo size={14} />
              <span>全部任务</span>
              {!!openTasks.length && <b>{openTasks.length}</b>}
            </button>
          </div>

          {/* Pinned Section */}
          {pinnedChannels.length > 0 && (
            <>
              <div className="aw-rail-head">
                <span>▾ 置顶 (Pinned) {pinnedChannels.length}</span>
              </div>
              {pinnedChannels.map(c => {
                const count = ws.tasks.filter(t => t.channel === c.id && t.status !== 'done' && t.status !== 'closed').length
                return (
                  <button
                    key={'pin-' + c.id}
                    type="button"
                    className={`aw-nav ${nav.kind === 'channel' && nav.id === c.id ? 'active' : ''}`}
                    onClick={() => {
                      setRail('chat')
                      setNav({ kind: 'channel', id: c.id })
                      setThread(null)
                    }}
                  >
                    {c.visibility === 'private' ? <Lock size={13} /> : <Hash size={14} />}
                    <span>{c.name}</span>
                    {!!count && <b className="pink">{count}</b>}
                  </button>
                )
              })}
            </>
          )}

          {/* Channels Section */}
          <div className="aw-rail-head">
            <span>▾ 频道 (Channels) {regularChannels.length}</span>
            <div className="aw-rail-head-actions">
              <button
                type="button"
                data-testid="sidebar-create-channel-button"
                aria-label="新建频道"
                title="新建频道"
                onClick={() => {
                  setNewChannelInline('')
                  setNewChannelModal(true)
                }}
              >
                <Plus size={13} />
              </button>
            </div>
          </div>
          {newChannelInline !== null && !newChannelModal && (
            <form
              className="aw-inline-form"
              onSubmit={async e => {
                e.preventDefault()
                if (!newChannelInline.trim()) return setNewChannelInline(null)
                const name = newChannelInline.trim()
                await act(async () => {
                  const result = await agentApi('/channels', { name })
                  setNewChannelInline(null)
                  if (result.channel) setNav({ kind: 'channel', id: result.channel.id })
                  return result
                })
              }}
            >
              <input
                autoFocus
                aria-label="频道名称"
                placeholder="频道名称，回车创建"
                value={newChannelInline}
                onChange={e => setNewChannelInline(e.target.value)}
                onKeyDown={e => e.key === 'Escape' && setNewChannelInline(null)}
              />
            </form>
          )}
          {regularChannels.map(c => {
            const count = ws.tasks.filter(t => t.channel === c.id && t.status !== 'done' && t.status !== 'closed').length
            const reviewCount = ws.tasks.filter(t => t.channel === c.id && t.status === 'in_review').length
            return (
              <button
                key={c.id}
                type="button"
                className={`aw-nav ${nav.kind === 'channel' && nav.id === c.id ? 'active' : ''}`}
                onClick={() => {
                  setRail('chat')
                  setNav({ kind: 'channel', id: c.id })
                  setThread(null)
                }}
              >
                {c.visibility === 'private' ? <Lock size={13} /> : <Hash size={14} />}
                <span>{c.name}</span>
                {reviewCount > 0 && <b className="mention">@</b>}
                {!!count && <b className="pink">{count}</b>}
              </button>
            )
          })}

          {/* Direct Messages & Agent Teammates Section */}
          <div className="aw-rail-head">
            <span>▾ 私信与 Agent 成员 ({ws.agents.length})</span>
            <button type="button" title="创建新 Agent" onClick={() => setCreateAgentModal(true)}>
              <Plus size={13} />
            </button>
          </div>
          <div className="raft-computer-group-label">
            <Monitor size={11} />
            <span>{computer?.name || '本机'} · {ws.agents.length}</span>
          </div>
          {ws.agents.map(a => {
            const dmMsgCount = counts?.channel['dm:' + a.id] || 0
            const isDmActive = nav.kind === 'dm' && nav.agentId === a.id
            return (
              <div key={a.id} className={`aw-member-row ${isDmActive || profile === a.id ? 'active' : ''} ${a.archived ? 'archived' : a.enabled ? '' : 'disabled'}`}>
                <button
                  type="button"
                  className="aw-member"
                  onClick={() => setProfile(a.id)}
                  aria-label={`查看 ${a.name} 档案`}
                >
                  <PixelAvatar color={a.color} name={a.name} isAgent status={a.archived || !a.enabled ? 'stopped' : a.status} />
                  <span className="aw-member-text">
                    <strong>{a.name}</strong>
                    <small>
                      {a.archived
                        ? '已归档 (Archived)'
                        : !a.enabled
                          ? '已停止 (Stopped)'
                          : a.status === 'working'
                            ? `执行中：${a.activity || ''}`
                            : a.status === 'error'
                              ? '上次运行异常'
                              : a.queue
                                ? `排队 ${a.queue}`
                                : `${a.model || a.runtime} · @${a.handle}`}
                    </small>
                  </span>
                </button>
                <button
                  type="button"
                  className={`raft-dm-jump ${isDmActive ? 'active' : ''}`}
                  title={`与 ${a.name} 私信 (Direct Message)`}
                  onClick={() => {
                    setRail('chat')
                    setNav({ kind: 'dm', agentId: a.id })
                    setTab('messages')
                    setThread(null)
                  }}
                >
                  <MessageSquare size={12} />
                  {dmMsgCount > 0 && <span>{dmMsgCount}</span>}
                </button>
              </div>
            )
          })}
        </aside>
        )}

        {/* 1:1 Main Content Surface */}
        <section className={"aw-main raft-paper " + (channel?.collapseLong ? "collapse-long-messages" : "")}>
          {(nav.kind === 'channel' || nav.kind === 'dm' || nav.kind === 'activity') && channel && (
            <>
              <div className="aw-channel-head raft-panel-header">
                <div className="raft-channel-title-group">
                  {channel.isDm && channel.dmAgent ? (
                    <PixelAvatar
                      color={agentById.get(channel.dmAgent)?.color || '#4f6bed'}
                      name={channel.name}
                      isAgent
                      status={agentById.get(channel.dmAgent)?.enabled ? agentById.get(channel.dmAgent)?.status : 'stopped'}
                    />
                  ) : (
                    <span data-slot="panel-header-icon" className="raft-hash-badge">
                      {channel.visibility === 'private' ? <Lock size={14} /> : <Hash size={14} />}
                    </span>
                  )}
                  <div>
                    <h2>
                      <button
                        type="button"
                        className="raft-channel-title-btn"
                        data-testid="channel-header-title-button"
                        onClick={() => {
                          if (!channel.isDm) {
                            setDetailsOpen(v => !v)
                            setThread(null)
                            setActiveArtifactId(null)
                          }
                        }}
                      >
                        {channel.name}
                      </button>
                      {channel.isDm && channel.dmAgent && (
                        <span className="raft-dm-tag">@{agentById.get(channel.dmAgent)?.handle} · 私信</span>
                      )}
                    </h2>
                    {channel.topic && <p>{channel.topic}</p>}
                  </div>
                </div>
                <div className="raft-header-right-tools">
                  <button
                    type="button"
                    className="raft-tool-btn"
                    data-testid="channel-topbar-search"
                    aria-label="搜索此频道"
                    title="搜索此频道"
                    onClick={() => {
                      setSearchChannelFilter(channel.id)
                      setSearchQuery('')
                      setSearchOpen(true)
                    }}
                  >
                    <Search size={18} />
                  </button>
                  <button
                    type="button"
                    className={`raft-tool-btn ${tab === 'board' ? 'active' : ''}`}
                    title="频道任务看板"
                    aria-label="频道任务看板"
                    onClick={() => setTab(tab === 'board' ? 'messages' : 'board')}
                  >
                    <CheckSquare size={18} />
                  </button>
                  <button
                    type="button"
                    className={`raft-tool-btn ${tab === 'files' ? 'active' : ''}`}
                    title="频道文件与 Artifacts"
                    aria-label="频道文件与 Artifacts"
                    onClick={() => setTab(tab === 'files' ? 'messages' : 'files')}
                  >
                    <Paperclip size={18} />
                  </button>
                  {!channel.isDm && (
                    <button
                      type="button"
                      className={`raft-tool-btn ${detailsOpen ? 'active' : ''}`}
                      data-testid="channel-overflow-trigger"
                      data-slot="panel-toggle-action"
                      title="频道详情与设置"
                      aria-label="频道详情与设置"
                      aria-pressed={detailsOpen}
                      onClick={() => {
                        setDetailsOpen(v => !v)
                        setThread(null)
                        setActiveArtifactId(null)
                      }}
                    >
                      <Settings size={18} />
                    </button>
                  )}
                </div>
              </div>

              {/* 1:1 Raft Channel Sub-Header Tabs: 聊天 | 任务 | 文件 */}
              <div className="raft-subtabs" role="tablist" aria-label="频道视图">
                <button
                  type="button"
                  role="tab"
                  data-testid="panel-tab-chat"
                  aria-label="聊天 消息 (Chat)"
                  aria-selected={tab === 'messages'}
                  className={`raft-subtab ${tab === 'messages' ? 'active' : ''}`}
                  onClick={() => setTab('messages')}
                >
                  <MessageSquare size={13} /> 聊天
                </button>
                <button
                  type="button"
                  role="tab"
                  data-testid="panel-tab-tasks"
                  aria-label="任务 任务看板 (Tasks)"
                  aria-selected={tab === 'board'}
                  className={`raft-subtab ${tab === 'board' ? 'active' : ''}`}
                  onClick={() => setTab('board')}
                >
                  <KanbanSquare size={13} /> 任务
                  {ws.tasks.filter(t => t.channel === channel.id && t.status !== 'done' && t.status !== 'closed').length > 0 && (
                    <span className="raft-tab-pill">
                      {ws.tasks.filter(t => t.channel === channel.id && t.status !== 'done' && t.status !== 'closed').length}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  role="tab"
                  data-testid="panel-tab-files"
                  aria-label="文件 文件与报告 (Files)"
                  aria-selected={tab === 'files'}
                  className={`raft-subtab ${tab === 'files' ? 'active' : ''}`}
                  onClick={() => setTab('files')}
                >
                  <Paperclip size={13} /> 文件
                  {(ws.artifacts || []).filter(a => a.channel === channel.id).length > 0 && (
                    <span className="raft-tab-pill">{(ws.artifacts || []).filter(a => a.channel === channel.id).length}</span>
                  )}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'traces'}
                  className={`raft-subtab ${tab === 'traces' ? 'active' : ''}`}
                  onClick={() => setTab('traces')}
                >
                  <ScrollText size={13} /> 决策轨迹
                </button>
              </div>

              {tab === 'messages' && (
                <>
                  <div className="aw-messages raft-message-stream" ref={scrollRef} onScroll={e => {
                    const box = e.currentTarget
                    followMessages.current = box.scrollHeight - box.clientHeight - box.scrollTop < 48
                  }}>
                    <AgentHistoryControls
                      before={synced ? view.channel?.before : undefined}
                      olderPage={Boolean(channelBefore || channelFocus)}
                      onOlder={before => setChannelCursor({ channel: activeChannelId, before })}
                      onLatest={() => setChannelCursor(undefined)}
                    />
                    {synced && !view.channel?.before && <div className="raft-stream-origin">Beginning of messages</div>}
                    <div className="raft-date-divider">
                      <span>Today</span>
                    </div>
                    {topLevel.map(m => {
                      const replies = previews[m.id]?.messages || []
                      const replyCount = previews[m.id]?.count || 0
                      const task = m.taskId ? ws.tasks.find(t => t.id === m.taskId) : undefined
                      const artifact = m.artifactId ? (ws.artifacts || []).find(a => a.id === m.artifactId) : undefined
                      const runs = runsByThread.get(m.id) || []
                      return (
                        <MessageRow
                          key={m.id}
                          m={m}
                          author={author(m.author)}
                          active={thread === m.id}
                          hasTask={Boolean(task)}
                          onReplyInThread={() => openLatestReplies(m.id)}
                          onConvertToTask={() =>
                            void act(async () => {
                              const s = await agentApi('/messages/' + m.id, { action: 'convert_to_task' })
                              openLatestReplies(m.id)
                              return s
                            })
                          }
                          onReact={emoji => void act(() => agentApi('/messages/' + m.id, { action: 'react', emoji }))}
                          onToggleSave={() => void act(() => agentApi('/messages/' + m.id, { action: 'save' }))}
                          onTogglePin={() => void act(() => agentApi('/messages/' + m.id, { action: 'pin' }))}
                          onRecall={() => setRecallMessage(m)}
                        >
                          {/* 1:1 Raft Task Badge Pill (#1, #2 @Agent) */}
                          {task && (
                            <button
                              type="button"
                              className={`aw-task-chip raft-task-pill ${task.status}`}
                              onClick={() => openLatestReplies(m.id)}
                            >
                              <span className={`raft-task-sq ${task.status}`} />
                              <strong>#{task.number}</strong>
                              <span>{task.title}</span>
                              <em>{STATUS_LABEL[task.status]}</em>
                              {task.assignee && (
                                <span className="raft-task-owner">
                                  {task.assignee === 'user' ? '@' + currentUser.handle : `@${agentById.get(task.assignee)?.handle || task.assignee}`}
                                </span>
                              )}
                            </button>
                          )}

                          {/* 1:1 Raft Artifact Inline Card (03-artifact-beside-chat.png) */}
                          {artifact && (
                            <div className="raft-artifact-card" onClick={() => setActiveArtifactId(artifact.id)}>
                              <div className="raft-artifact-preview">
                                <div className="raft-artifact-mini-sheet">
                                  <small>MYWORKSTATION · ARTIFACT</small>
                                  <strong>{artifact.title}</strong>
                                  <p>{artifact.summary}</p>
                                </div>
                              </div>
                              <div className="raft-artifact-footer">
                                <span className="raft-art-type-icon">{artifact.kind === 'html' ? 'HTML' : 'MD'}</span>
                                <div className="raft-art-meta">
                                  <strong>{artifact.title}</strong>
                                  <p>{artifact.summary}</p>
                                  <div className="raft-art-tags">
                                    <span className="raft-art-ch">#{channel.name}</span>
                                    <span>{author(artifact.author).name} 更新</span>
                                    {artifact.comments.length > 0 && <span>💬 {artifact.comments.length}</span>}
                                  </div>
                                </div>
                                <span className="raft-art-ver">v{artifact.version}</span>
                                <span className="raft-art-open" title="在右侧并排打开 Artifact">
                                  <ExternalLink size={13} />
                                </span>
                              </div>
                            </div>
                          )}

                          {/* Saved & Emoji Reaction Pills */}
                          {(m.saved || (m.reactions && Object.keys(m.reactions).length > 0)) && (
                            <div className="raft-msg-pills">
                              {m.saved && (
                                <button
                                  type="button"
                                  className="raft-reaction-pill saved"
                                  onClick={() => void act(() => agentApi('/messages/' + m.id, { action: 'save' }))}
                                >
                                  <Bookmark size={11} /> Saved
                                </button>
                              )}
                              {Object.entries(m.reactions || {}).map(([emoji, users]) => (
                                <button
                                  key={emoji}
                                  type="button"
                                  className="raft-reaction-pill active"
                                  onClick={() => void act(() => agentApi('/messages/' + m.id, { action: 'react', emoji }))}
                                >
                                  <span>{emoji}</span>
                                  <b>{users.length}</b>
                                </button>
                              ))}
                            </div>
                          )}

                          {/* Inline Agent Responses & Live Answering Presence Card */}
                          {((replies.length > 0 && m.kind === 'message') || runs.length > 0) && (
                            <div
                              className={`raft-thread-preview-box raft-inline-responses ${runs.length > 0 ? 'is-answering' : ''} ${replies.length === 0 && runs.length > 0 ? 'is-only-answering' : ''}`}
                              onClick={e => {
                                if (e.target instanceof Element && e.target.closest('a[href]')) return
                                const selection = window.getSelection()
                                if (selection?.anchorNode && !selection.isCollapsed && e.currentTarget.contains(selection.anchorNode)) return
                                openLatestReplies(m.id)
                              }}
                            >
                              {replies.length > 0 && (
                                <div className="raft-inline-reply-list">
                                  {replies.map(r => {
                                    const ra = author(r.author)
                                    const ag = agentById.get(r.author)
                                    return (
                                      <div
                                        key={r.id}
                                        id={`msg-${r.id}`}
                                        data-msg-id={r.id}
                                        data-message-id={r.id}
                                        className={`raft-thread-inline-row raft-inline-reply-card ${r.kind}`}
                                      >
                                        <div className="raft-inline-reply-avatar">
                                          <PixelAvatar color={ra.color} name={ra.name} isAgent={ra.isAgent} status={ra.status} small />
                                        </div>
                                        <div className="raft-inline-reply-main">
                                          <div className="raft-inline-reply-meta">
                                            <strong className="raft-inline-author">{ra.name}</strong>
                                            {ag ? (
                                              <span className="raft-inline-agent-tag">
                                                @{ag.handle} · {ag.model || ag.runtime}
                                              </span>
                                            ) : (
                                              ra.handle && <span className="raft-inline-agent-tag">{ra.handle}</span>
                                            )}
                                            <time>{hhmm(r.created)}</time>
                                          </div>
                                          {r.recalled ? <span className="raft-recalled-message">消息已撤回</span> : <AgentMessageMarkdown content={r.content} inline />}
                                        </div>
                                      </div>
                                    )
                                  })}
                                </div>
                              )}

                              <AgentRunCards runs={runs} reconnecting={Boolean(syncError)} onStop={stopRun} />

                              {(replies.length > 0 || runs.length > 0) && (
                                <div className="raft-thread-preview-head raft-inline-footer">
                                  <button
                                    type="button"
                                    className="aw-thread-link"
                                    onClick={e => {
                                      e.stopPropagation()
                                      openLatestReplies(m.id)
                                    }}
                                  >
                                    <MessageSquare size={12} />
                                    <strong>{replies.length ? `${replyCount} 条回复 · 继续追问` : '查看讨论'}</strong>
                                    {replies.length > 0 && (
                                      <span className="raft-thread-last">最后更新 {hhmm(replies[replies.length - 1].created)}</span>
                                    )}
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </MessageRow>
                      )
                    })}
                  </div>

                  {/* 1:1 Raft Jump to unread controls */}
                  <div
                    data-slot="message-list-jump-controls"
                    data-side="bottom"
                    data-testid="chat-bottom-controls"
                    className="raft-chat-bottom-controls"
                    hidden={!hasUnreadBanner}
                  >
                    <div data-slot="bottom-jump-controls-main" className="bottom-jump-controls-main">
                      <button
                        type="button"
                        data-slot="message-list-jump-pill"
                        className="raft-jump-pill"
                        onClick={() => {
                          scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
                          setHasUnreadBanner(false)
                        }}
                      >
                        <span data-slot="message-list-jump-pill-content">最早的未读消息列</span>
                      </button>
                      <button
                        type="button"
                        data-slot="message-list-jump-pill-dismiss"
                        aria-label="关闭"
                        className="raft-jump-dismiss"
                        onClick={() => setHasUnreadBanner(false)}
                      >
                        ✕
                      </button>
                    </div>
                  </div>

                  {/* 1:1 Raft Composer with Notice Banner */}
                  <div data-slot="conversation-panel-footer" className="raft-conversation-panel-footer">
                    <div data-testid="composer-notices" data-composer-notices="" className="composer-notices">
                      {noticeBannerVisible && (
                        <div
                          data-slot="banner"
                          data-size="sm"
                          data-status="info"
                          role="status"
                          data-testid="notification-activation-banner-desktop"
                          className="raft-notice-banner"
                        >
                          <div className="banner-content">
                            <strong>离开后，你的 Agent 仍会继续工作。</strong>
                            <p>开启通知，不错过它们完成或需要你处理的时刻。</p>
                          </div>
                          <div data-slot="banner-action" className="banner-action">
                            <button type="button" onClick={() => setNoticeBannerVisible(false)}>
                              关闭
                            </button>
                            <button
                              type="button"
                              className="btn-primary"
                              onClick={() => setNoticeBannerVisible(false)}
                            >
                              开启通知
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                    {channel.archived || channel.left ? <div className="channel-readonly"><span>{channel.archived ? '此频道已归档，聊天记录仍可查看。' : '你已离开此频道。'}</span><button onClick={() => void act(() => agentApi('/channels/' + channel.id, channel.archived ? {archived:false} : {left:false}, 'PUT'))}>{channel.archived ? '取消归档' : '重新加入频道'}</button></div> : <Composer
                      agents={ws.agents}
                      channelMembers={channel.members}
                      value={input}
                      onChange={setInput}
                      onSubmit={send}
                      sending={sending}
                      label="多 Agent 群聊输入框"
                      placeholder={
                        channel.isDm
                          ? `发送消息至 @${channel.name}`
                          : `发送消息至 #${channel.name}`
                      }
                      asTask={asTask}
                      onToggleAsTask={setAsTask}
                      requireApproval={requireApproval}
                      onToggleRequireApproval={setRequireApproval}
                      currentUser={currentUser}
                    />}
                  </div>
                </>
              )}

              {tab === 'board' && (
                <TaskBoard
                  key={channel.id}
                  tasks={ws.tasks.filter(t => t.channel === channel.id)}
                  agents={ws.agents}
                  channels={[channel]}
                  scopedChannel={channel}
                  runs={activeRuns.filter(({ job }) => job.channel === channel.id)}
                  channelById={channelById}
                  messageById={messageById}
                  reconnecting={Boolean(syncError)}
                  onOpen={openThread}
                  onOpenRun={openThread}
                  onStop={stopRun}
                  onAct={(tid, body) => act(() => agentApi('/tasks/' + tid, body))}
                  onCreate={createTask}
                  author={author}
                />
              )}

              {tab === 'files' && (
                <ChannelFilesView
                  artifacts={(ws.artifacts || []).filter(a => a.channel === channel.id)}
                  channelName={channel.name}
                  author={author}
                  onOpenArtifact={id => setActiveArtifactId(id)}
                  onCreateArtifact={body => act(() => agentApi('/artifacts', { ...body, channel: channel.id }))}
                />
              )}

              {tab === 'traces' && (
                <TraceList traces={ws.traces.filter(t => t.channel === channel.id)} tasks={ws.tasks} author={author} />
              )}
            </>
          )}

          {nav.kind === 'saved' && (
            <>
              <div className="aw-channel-head raft-panel-header">
                <div className="raft-channel-title-group">
                  <span className="raft-hash-badge">
                    <Bookmark size={14} />
                  </span>
                  <div>
                    <h2>已保存的消息 (Saved Messages)</h2>
                    <p>在任意消息菜单中点击「保存」即可固定在此处随时查阅。</p>
                  </div>
                </div>
              </div>
              <div className="aw-list">
                {savedMessages.length === 0 && <div className="aw-empty-inline">暂无已保存的消息。悬停任意消息点击书签图标即可收藏。</div>}
                {savedMessages.map(m => (
                  <div key={m.id} className="aw-card">
                    <div className="aw-card-top">
                      <span className="aw-tag">#{ws.channels.find(c => c.id === m.channel)?.name || m.channel}</span>
                      <strong>{author(m.author).name}</strong>
                      <span className="aw-muted">{dayTime(m.created)}</span>
                    </div>
                    <p>{m.content}</p>
                    <div className="aw-card-bar">
                      <button type="button" className="aw-primary" onClick={() => openMessageInChannel(m)}>
                        跳转到原对话
                      </button>
                      <button
                        type="button"
                        onClick={() => void act(() => agentApi('/messages/' + m.id, { action: 'save' }))}
                      >
                        取消保存
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          {nav.kind === 'tasks' && (
            <>
              <div className="aw-channel-head raft-panel-header">
                <div className="raft-channel-title-group">
                  <span className="raft-hash-badge">
                    <CheckSquare size={15} />
                  </span>
                  <div>
                    <h2>全部任务 (Tasks)</h2>
                    <p>{ws.tasks.length} 个跨频道任务 · {syncError ? 'Agent 状态待确认' : `${runningCount} 个执行中 · ${activeRuns.length - runningCount} 个排队中`}</p>
                  </div>
                </div>
              </div>
              <TaskBoard
                tasks={ws.tasks}
                agents={ws.agents}
                channels={ws.channels.filter(c => !c.archived && !c.left)}
                runs={activeRuns}
                channelById={channelById}
                messageById={messageById}
                reconnecting={Boolean(syncError)}
                onOpen={openThread}
                onOpenRun={openThread}
                onStop={stopRun}
                onAct={(tid, body) => act(() => agentApi('/tasks/' + tid, body))}
                onCreate={createTask}
                author={author}
              />
            </>
          )}

          {nav.kind === 'activity' && !channel && (
            <div className="aw-empty" role="status">请在左侧动态列表中选择一个对话项。</div>
          )}

          {nav.kind === 'inbox' && (
            <InboxView
              items={ws.inbox}
              agents={ws.agents}
              tasks={ws.tasks}
              onIngest={body => act(() => agentApi('/inbox', body))}
              onAction={(id, body) => act(() => agentApi('/inbox/' + id, body))}
              onOpenTask={openThread}
            />
          )}

          {nav.kind === 'approvals' && (
            <ApprovalView
              tasks={ws.tasks}
              messages={ws.messages}
              agents={ws.agents}
              onOpen={openThread}
              onAct={(tid, body) => act(() => agentApi('/tasks/' + tid, body))}
            />
          )}

          {nav.kind === 'agents' && (
            <MembersView
              workspace={ws}
              selectedId={nav.agentId}
              computer={computer}
              onSelect={id => setNav({kind: 'agents', agentId:id})}
              onCreate={() => setCreateAgentModal(true)}
              onDM={id => {setRail('chat');setNav({kind:'dm',agentId:id})}}
              mutate={mutate}
              renderDetail={agent => <AgentDetailContent ownerName={currentUser.name} key={agent.id}
                agent={agent} computer={computer}
                reminders={(ws.reminders||[]).filter(r=>r.agentId===agent.id)}
                traces={ws.traces.filter(t=>t.actor===agent.id)}
                onOpenDM={()=>{setRail('chat');setNav({kind:'dm',agentId:agent.id})}}
                onSave={body=>act(()=>agentApi('/members/'+agent.id,body,'PUT'))}
                onLifecycle={body=>act(()=>agentApi('/members/'+agent.id+'/lifecycle',body))}
                onAddMemory={content=>act(()=>agentApi('/members/'+agent.id+'/memory',{content}))}
                onDeleteMemory={mid=>act(()=>agentApi('/members/'+agent.id+'/memory/'+mid,undefined,'DELETE'))}
                onCreateReminder={body=>act(()=>agentApi('/reminders',body))}
                onDeleteReminder={id=>act(()=>agentApi('/reminders/'+id,undefined,'DELETE'))}
                onDelete={async workspace=>{const ok=await act(()=>agentApi('/members/'+agent.id+(workspace==='remove'?'?mode=delete':'?workspace='+workspace),undefined,'DELETE'));if(ok)setNav({kind:'agents'});return ok}}
              />}
            />
          )}

          {nav.kind === 'computers' && (
            <ComputersView
              computer={computer}
              agents={ws.agents}
              onSave={body => act(() => agentApi('/computer', body, 'PUT'))}
              onOpenAgent={id => {
                setRail('agents')
                setNav({ kind: 'agents', agentId: id })
              }}
              onCreateAgent={() => setCreateAgentModal(true)}
            />
          )}
        </section>

        {/* Right-Hand Split Pane: Thread Panel OR Artifact Viewer Panel */}
        {hasRightPane && (
          <div className="raft-right-pane-shell">
            <button
              type="button"
              role="separator"
              aria-orientation="vertical"
              aria-label="拖动调整右侧面板宽度"
              aria-valuemin={320}
              aria-valuemax={960}
              aria-valuenow={rightPaneWidth}
              data-testid="right-pane-resizer"
              title="左右拖动调整宽度（双击恢复默认宽度）"
              className={`raft-pane-resizer ${isResizingPane ? 'is-dragging' : ''}`}
              onDoubleClick={() => updateRightPaneWidth(390)}
              onPointerDown={e => {
                if (e.button !== 0) return
                e.preventDefault()
                e.currentTarget.setPointerCapture(e.pointerId)
                resizeDragRef.current = { pointerId: e.pointerId, startX: e.clientX, startWidth: rightPaneWidth }
                setIsResizingPane(true)
              }}
              onPointerMove={e => {
                const drag = resizeDragRef.current
                if (!drag || drag.pointerId !== e.pointerId) return
                const delta = drag.startX - e.clientX
                updateRightPaneWidth(drag.startWidth + delta)
              }}
              onPointerUp={e => {
                const drag = resizeDragRef.current
                if (!drag || drag.pointerId !== e.pointerId) return
                resizeDragRef.current = null
                setIsResizingPane(false)
              }}
              onPointerCancel={() => {
                resizeDragRef.current = null
                setIsResizingPane(false)
              }}
              onLostPointerCapture={() => {
                resizeDragRef.current = null
                setIsResizingPane(false)
              }}
              onKeyDown={e => {
                if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                  e.preventDefault()
                  const step = e.shiftKey ? 48 : 20
                  updateRightPaneWidth(rightPaneWidth + (e.key === 'ArrowLeft' ? step : -step))
                } else if (e.key === 'Home') {
                  e.preventDefault()
                  updateRightPaneWidth(390)
                }
              }}
            >
              <i aria-hidden="true" />
            </button>
            {showDetails ? (
              <ChannelDetails owner={currentUser}
                key={channel.id}
                channel={channel}
                agents={ws.agents}
                onClose={() => setDetailsOpen(false)}
                onSave={patch => act(() => agentApi('/channels/' + channel.id, patch, 'PUT'))}
                onDelete={() => setDeleteChannel(channel)}
                onOpenAgent={setProfile}
              />
            ) : activeArtifact ? (
              <ArtifactPanel
                artifact={activeArtifact}
                author={author}
                onClose={() => setActiveArtifactId(null)}
                onAddComment={(anchor, content) =>
                  act(() => agentApi('/artifacts/' + activeArtifact.id + '/comments', { anchor, content }))
                }
              />
            ) : (
              thread &&
              (nav.kind === 'channel' || nav.kind === 'dm') &&
              channel && (
                <ThreadPane
                  key={threadScope}
                  channel={channel}
                  root={view.thread?.root}
                  runs={runsByThread.get(thread) || []}
                  reconnecting={Boolean(syncError)}
                  replies={view.thread?.page?.messages || []}
                  replyCount={view.thread?.count || 0}
                  loading={!synced}
                  historyBefore={synced ? view.thread?.page?.before : undefined}
                  historyFocus={threadFocus}
                  olderPage={Boolean(threadBefore || threadFocus)}
                  onOlder={before => setThreadCursor({ thread, before })}
                  onLatest={() => setThreadCursor(undefined)}
                  task={ws.tasks.find(t => t.thread === thread)}
                  agents={ws.agents}
                  traces={ws.traces}
                  author={author}
                  onClose={() => setThread(null)}
                  onReply={(content, onSuccess) => act(() => agentApi('/messages', { channel: channel.id, thread, content }), () => {
                    setThreadCursor(undefined)
                    onSuccess()
                  })}
                  onConvertToTask={() => act(() => agentApi('/messages/' + thread, { action: 'convert_to_task' }))}
                  onTask={(tid, body) => act(() => agentApi('/tasks/' + tid, body))}
                  onStop={stopRun}
                  onRecall={setRecallMessage}
                />
              )
            )}
          </div>
        )}
      </div>

      {/* Agent Profile Modal (100% compatible with E2E dialog contract + full Raft tabs) */}
      {profile && agentById.get(profile) && (
        <AgentProfileModal ownerName={currentUser.name}
          agent={agentById.get(profile)!}
          computer={computer}
          reminders={(ws.reminders || []).filter(r => r.agentId === profile)}
          traces={ws.traces.filter(t => t.actor === profile || t.output?.includes(agentById.get(profile)!.handle))}
          onClose={() => setProfile(null)}
          onOpenDM={() => {
            const id = profile
            setProfile(null)
            setRail('chat')
            setNav({ kind: 'dm', agentId: id })
          }}
          onSave={body => act(() => agentApi('/members/' + profile, body, 'PUT'))}
          onLifecycle={body => act(() => agentApi('/members/' + profile + '/lifecycle', body))}
          onAddMemory={content => act(() => agentApi('/members/' + profile + '/memory', { content }))}
          onDeleteMemory={mid => act(() => agentApi('/members/' + profile + '/memory/' + mid, undefined, 'DELETE'))}
          onCreateReminder={body => act(() => agentApi('/reminders', body))}
          onDeleteReminder={id => act(() => agentApi('/reminders/' + id, undefined, 'DELETE'))}
          onDelete={w => act(() => agentApi('/members/' + profile + (w==='remove'?'?mode=delete':'?workspace=' + w), undefined, 'DELETE'))}
        />
      )}

      {/* 1:1 Raft Create Channel Dialog (02-create-channel-dialog.png) */}
      {newChannelModal && (
        <CreateChannelModal
          agents={ws.agents}
          onClose={() => {
            setNewChannelModal(false)
            setNewChannelInline(null)
          }}
          onCreate={async body => {
            const latest = await mutate('/channels', body)
            setError('')
            setNewChannelModal(false)
            setNewChannelInline(null)
            if (latest.channel) {
              setRail('chat')
              setNav({ kind: 'channel', id: latest.channel.id })
            }
          }}
        />
      )}

      {/* 1:1 Raft Create Agent Dialog (01-agent-basics-create-agent-dialog.png) */}
      {createAgentModal && (
        <CreateAgentModal
          computer={computer}
          onClose={() => setCreateAgentModal(false)}
          onCreate={async (body: any) => {
            await mutate('/members', body)
            setCreateAgentModal(false)
          }}
        />
      )}

      {/* 1:1 Raft Delete Channel Dialog */}
      {deleteChannel && (
        <DeleteChannelModal
          channel={deleteChannel}
          onClose={() => setDeleteChannel(null)}
          onConfirm={async () => {
            await act(() => agentApi('/channels/' + deleteChannel.id, undefined, 'DELETE'), () => {
              setDeleteChannel(null)
              setRail('chat')
              setNav({ kind: 'channel', id: 'general' })
              setTab('messages')
              setThread(null)
            })
          }}
        />
      )}

      {recallMessage && (
        <RecallMessageDialog
          root={!recallMessage.thread}
          onClose={() => setRecallMessage(null)}
          onConfirm={() => act(() => agentApi('/messages/' + recallMessage.id, { action: 'recall' }), () => setRecallMessage(null))}
        />
      )}

      {/* 1:1 Raft Global Search Overlay (10-search-results.png) */}
      {searchOpen && (
        <SearchModal
          ws={ws}
          latest={counts?.latest}
          query={searchQuery}
          onQueryChange={setSearchQuery}
          channelFilter={searchChannelFilter}
          onChannelFilterChange={setSearchChannelFilter}
          authorFilter={searchAuthorFilter}
          onAuthorFilterChange={setSearchAuthorFilter}
          timeFilter={searchTimeFilter}
          onTimeFilterChange={setSearchTimeFilter}
          sortMode={searchSort}
          onSortModeChange={setSearchSort}
          author={author}
          onSelectChannel={c => { setSearchOpen(false); setNav({kind:'channel', id:c.id}); setThread(null); setRail('chat') }}
          onSelectAgent={a => { setSearchOpen(false); setNav({kind:'dm', agentId:a.id}); setThread(null); setRail('chat') }}
          onSelectMessage={openMessageInChannel}
          onSelectTask={t => {
            setSearchOpen(false)
            openThread(t)
          }}
          onClose={() => setSearchOpen(false)}
        />
      )}
    </div>
  )
}

function ArtifactPanel({
  artifact,
  author,
  onClose,
  onAddComment
}: {
  artifact: AgentArtifact
  author: (id: string) => { name: string; color: string; handle: string; isAgent?: boolean }
  onClose: () => void
  onAddComment: (anchor: string, content: string) => Promise<boolean>
}) {
  const [anchor, setAnchor] = useState('')
  const [comment, setComment] = useState('')

  return (
    <aside className="aw-thread raft-artifact-pane" aria-label="Artifact 审阅面板">
      <div className="aw-thread-head raft-panel-header">
        <div className="raft-art-pane-head">
          <strong>{artifact.title}</strong>
          <span className="raft-art-ver">v{artifact.version}</span>
          <span className="raft-art-author">{author(artifact.author).name}</span>
        </div>
        <button type="button" className="widget-icon-btn" aria-label="关闭 Artifact" onClick={onClose}>
          <X size={15} />
        </button>
      </div>

      <div className="raft-art-pane-body">
        {artifact.kind === 'html' ? (
          <div className="raft-art-rendered" dangerouslySetInnerHTML={{ __html: artifact.content }} />
        ) : (
          <pre className="raft-art-markdown">{artifact.content}</pre>
        )}

        <div className="raft-art-comments-sec">
          <h4>页内批注与审阅评论 ({artifact.comments.length})</h4>
          {artifact.comments.map(c => (
            <div key={c.id} className="raft-art-comment-item">
              <div className="raft-art-comment-head">
                <strong>{author(c.author).name}</strong>
                <time>{dayTime(c.created)}</time>
              </div>
              {c.anchor && <blockquote className="raft-art-anchor">“{c.anchor}”</blockquote>}
              <p>{c.content}</p>
            </div>
          ))}

          <form
            className="raft-art-comment-form"
            onSubmit={async e => {
              e.preventDefault()
              if (!comment.trim()) return
              if (await onAddComment(anchor.trim(), comment.trim())) {
                setAnchor('')
                setComment('')
              }
            }}
          >
            <input
              placeholder="引用原文片段（可选）"
              value={anchor}
              onChange={e => setAnchor(e.target.value)}
            />
            <div className="raft-art-comment-row">
              <input
                placeholder="添加审阅批注（将自动同步到对话线程）…"
                value={comment}
                onChange={e => setComment(e.target.value)}
              />
              <button type="submit" className="aw-primary" disabled={!comment.trim()}>
                批注
              </button>
            </div>
          </form>
        </div>
      </div>
    </aside>
  )
}

function ChannelFilesView({
  artifacts,
  channelName,
  author,
  onOpenArtifact,
  onCreateArtifact
}: {
  artifacts: AgentArtifact[]
  channelName: string
  author: (id: string) => { name: string }
  onOpenArtifact: (id: string) => void
  onCreateArtifact: (body: { title: string; kind: string; summary: string; content: string }) => Promise<boolean>
}) {
  const [creating, setCreating] = useState(false)
  const [title, setTitle] = useState('')
  const [summary, setSummary] = useState('')
  const [content, setContent] = useState('')
  const [kind, setKind] = useState<'markdown' | 'html'>('markdown')

  return (
    <section data-slot="files-panel" className="aw-list raft-files-panel">
      <div data-slot="files-viewport" className="raft-files-viewport">
        <div className="raft-files-bar">
          <span>#{channelName} 中的交互式报告与版本化文件 ({artifacts.length})</span>
          <button type="button" className="aw-primary" onClick={() => setCreating(v => !v)}>
            <Plus size={13} /> 发布新 Artifact
          </button>
        </div>

        {creating && (
          <form
            className="aw-ingest-form"
            onSubmit={async e => {
              e.preventDefault()
              if (!title.trim() || !content.trim()) return
              if (await onCreateArtifact({ title, kind, summary: summary || title, content })) {
                setTitle('')
                setSummary('')
                setContent('')
                setKind('markdown')
                setCreating(false)
              }
            }}
          >
            <div className="aw-ingest-row">
              <input placeholder="Artifact 标题（如：Q4 架构演进方案）" value={title} onChange={e => setTitle(e.target.value)} style={{ flex: 1 }} />
              <select aria-label="Artifact 格式" value={kind} onChange={e => setKind(e.target.value as 'markdown' | 'html')}>
                <option value="markdown">Markdown (MD)</option>
                <option value="html">HTML 交互报告</option>
              </select>
            </div>
            <input placeholder="一句话摘要" value={summary} onChange={e => setSummary(e.target.value)} />
            <textarea rows={4} placeholder="Markdown 或 HTML 内容…" value={content} onChange={e => setContent(e.target.value)} />
            <div className="aw-ingest-row">
              <button type="button" onClick={() => setCreating(false)}>
                取消
              </button>
              <button type="submit" className="aw-primary">
                发布 Artifact
              </button>
            </div>
          </form>
        )}

        {artifacts.length === 0 ? (
          <div data-slot="empty-state" className="raft-files-empty">
            <p data-slot="empty-state-title">当前频道暂无文件</p>
          </div>
        ) : (
          artifacts.map(art => (
            <div key={art.id} className="aw-card raft-file-row" onClick={() => onOpenArtifact(art.id)}>
              <div className="aw-card-top">
                <span className="raft-art-type-icon">{art.kind === 'html' ? 'HTML' : 'MD'}</span>
                <strong>{art.title}</strong>
                <span className="raft-art-ver">v{art.version}</span>
                <span className="aw-muted">由 {author(art.author).name} 更新于 {dayTime(art.updated)}</span>
              </div>
              <p>{art.summary}</p>
            </div>
          ))
        )}
      </div>
    </section>
  )
}

function ActivityView({
  ws,
  newInboxCount,
  filter,
  onFilterChange,
  author,
  onOpenMessage,
  onOpenTask,
  onSwitchInbox,
  onSwitchApprovals
}: {
  ws: AgentWorkspace
  newInboxCount: number
  filter: 'all' | 'unread' | 'mentions' | 'approvals' | 'inbox' | 'pinned'
  onFilterChange: (f: 'all' | 'unread' | 'mentions' | 'approvals' | 'inbox' | 'pinned') => void
  author: (id: string) => { name: string; color: string; handle: string }
  onOpenMessage: (m: AgentMessage) => void
  onOpenTask: (t: AgentTask) => void
  onSwitchInbox: () => void
  onSwitchApprovals: () => void
}) {
  const openTasks = ws.tasks.filter(t => t.status !== 'done' && t.status !== 'closed')
  const pendingApprovals = ws.tasks.filter(t => t.status === 'in_review')

  const feedMessages = useMemo(() => {
    const list = [...ws.messages].reverse()
    if (filter === 'mentions') return list.filter(m => (m.mentions && m.mentions.length > 0) || m.content.includes('@'))
    if (filter === 'pinned') return list.filter(m => m.pinned || m.saved)
    if (filter === 'unread') return list.filter(m => m.taskId || m.kind === 'approval' || m.kind === 'handoff')
    return list
  }, [ws.messages, filter])

  return (
    <div className="raft-activity-page">
      <div className="aw-channel-head raft-panel-header">
        <div>
          <h2>Activity · 动态</h2>
          <p>
            {openTasks.length} in progress · {pendingApprovals.length} 待确认 · {newInboxCount} 收件箱待分拣
          </p>
        </div>
        <div className="raft-activity-quick">
          <button type="button" className="raft-filter-pill" onClick={onSwitchInbox}>
            📥 收件箱 ({newInboxCount})
          </button>
          <button type="button" className="raft-filter-pill" onClick={onSwitchApprovals}>
            🛡 待审批 ({pendingApprovals.length})
          </button>
        </div>
      </div>

      <div className="raft-activity-pills">
        {(['all', 'unread', 'mentions', 'pinned'] as const).map(k => (
          <button
            key={k}
            type="button"
            className={`raft-act-pill ${filter === k ? 'active' : ''}`}
            onClick={() => onFilterChange(k)}
          >
            {k === 'all' ? 'All (全部)' : k === 'unread' ? 'Unread (进行中)' : k === 'mentions' ? 'Mentions (@提及)' : 'Pinned (已置顶)'}
          </button>
        ))}
      </div>

      <div className="aw-list">
        {feedMessages.map(m => {
          const ch = ws.channels.find(c => c.id === m.channel)
          const task = m.taskId ? ws.tasks.find(t => t.id === m.taskId) : undefined
          return (
            <div key={m.id} className="raft-activity-item" onClick={() => (task ? onOpenTask(task) : onOpenMessage(m))}>
              <div className="raft-activity-item-top">
                <span className="raft-act-ch">#{ch?.name || m.channel}</span>
                <time>{dayTime(m.created)}</time>
              </div>
              {task && (
                <div className="raft-act-task-title">
                  <MessageSquare size={13} /> <strong>{task.title}</strong>
                </div>
              )}
              <p className="raft-act-body">
                <strong>{author(m.author).name}:</strong> {m.content}
              </p>
              <div className="raft-act-badges">
                {task && (
                  <span className={`aw-task-chip raft-task-pill ${task.status}`}>
                    <span className={`raft-task-sq ${task.status}`} /> #{task.number} {STATUS_LABEL[task.status]}
                  </span>
                )}
                {m.mentions && m.mentions.length > 0 && <span className="raft-badge-you">@ mention</span>}
                {task?.status === 'in_review' && <span className="raft-badge-new">待审核</span>}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
