import {WorkbenchButton} from './Workbench'
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { type MonitorBoard } from './MonitorView'
import { AgentMessageMarkdown } from './AgentMessageMarkdown'
import { WorkspaceSettings } from './AgentWorkspaceSettings'
import { ChannelDetails } from './ChannelDetails'
import { ComputersView } from './ComputersView'
import { NotificationCenter,NotificationBanner,usePageAlerts } from './NotificationCenter'
import { AgentActivity, activityFilterFromURL, formatActivityDateGroup, matchesActivityMessage } from './AgentActivity'
import { useAgentSync } from './useAgentSync'
import { Inbox, ShieldCheck, ListTodo, Hash, Lock, Plus, X, MessageSquare, KanbanSquare, ScrollText, CircleAlert, Search, Settings, Bell, Bookmark, Monitor, Users, Activity, ExternalLink, CheckSquare, Paperclip } from 'lucide-react'
import { agentApi, sendAgentMessage, AgentRequestError, type Agent, type AgentArtifact, type AgentChannel, type AgentMessage, type AgentMutationResult, type AgentRun, type AgentTask, type AgentWorkspace, type AgentSearchMessage, type CreateAgentTask } from './agentWorkspaceApi'
import { MembersView, MemberModal } from './MembersView'
import { STATUS_LABEL, hhmm, dayTime, shortSpecialty, modelLabel } from './agentWorkspaceLabels'
import { PixelAvatar, MessageQuote, MessageRow, Composer, AgentHistoryControls, usePinnedChatResize } from './AgentConversation'
import { paneLayout, PaneSeparator, usePaneWidth, useScrollThumbs } from './AgentPaneLayout'
import { Maximize2, Minimize2, ChevronLeft, Quote } from 'lucide-react'
import { TaskBoard, TraceList, InboxView } from './AgentTasks'
import { AgentRunCards, WorkingAgents } from './AgentRunStatus'
import { agentPresence, jobsByAgent } from './agentPresence'
import { ThreadPane } from './AgentThread'
import { ConversationTaskCard } from './ConversationTask'
import { ApprovalView } from './AgentApprovalView'
import { SearchModal } from './AgentSearch'
import { CreateChannelModal, DeleteChannelModal, RecallMessageDialog } from './AgentChannelModals'
import { AgentDetailContent, AgentProfileModal, CreateAgentModal } from './AgentMemberPanels'
import { DirectMessages, DMAvatar, DMDetails, dmSections, type DMPatch } from './DirectMessages'
import { MessageAttachments, ConversationFiles } from './AgentAttachments'
import { useAgentDrafts, getDraft, updateDraft, clearSentDraft } from './agentDrafts'
import './agentWorkspace.css'
import './directMessages.css'
import { RaftNavigator, DraftsView } from './RaftNavigator'
import { AgentApplications, RailMore, RailSettings, type AppearanceControl } from './RaftRailTools'
import type { ProfileTab } from './AgentProfileDrawer'
import { FileViewerContext, FileReview, type FileTarget } from './FileReview'
import { ArtifactPanel, ArtifactLibrary } from './ArtifactReview'
import { ReplyPreview, ChannelTasks, Dock, WorkspaceMenu, ForwardDialog, chatPath, messageLink, type DockKey } from './RaftPanels'
import { PanelLeftClose, PanelLeftOpen, Forward, ListChecks, Files, PlusSquare, FileCode2, Phone } from 'lucide-react'
import './raftCompact.css'
import './raftPanels.css'
import './collaboration.css'
export { fetchAgents, ingestToAgentInbox } from './agentWorkspaceApi'
export type { Agent, AgentChannel, AgentWorkspace, ComputerInfo } from './agentWorkspaceApi'

type RailMode = 'chat' | 'activity' | 'tasks' | 'agents' | 'computers'

type Nav =
  | { kind: 'channel'; id: string }
  | { kind: 'dm'; agentId: string }
  | { kind: 'saved' }
  | { kind: 'drafts' }
  | { kind: 'inbox' }
  | { kind: 'approvals' }
  | { kind: 'tasks'; channelId?: string; discussionId?: string }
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

function parseNav(raw: string | null): Nav | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && typeof parsed.kind === 'string') {
      const validKinds = ['channel', 'dm', 'saved', 'drafts', 'inbox', 'approvals', 'tasks', 'activity', 'agents', 'computers']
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
        if (['saved', 'drafts', 'inbox', 'approvals', 'tasks', 'computers'].includes(parsed.kind)) {
          return { kind: parsed.kind } as Nav
        }
      }
    }
  } catch {}
  return null
}

function chatFromPath(): Extract<Nav, {kind:'dm'|'channel'}> | null {
  const match = location.pathname.match(/^\/agents\/(dm|channel)\/([^/]+)\/?$/)
  if (!match) return null
  try {
    const id = decodeURIComponent(match[2])
    return match[1]==='dm' ? {kind:'dm',agentId:id} : {kind:'channel',id}
  } catch { return null }
}

type DockState = { channel: string; tabs: DockKey[]; active?: DockKey; focus?: string; before?: string }
const emptyDock: DockState = {channel:'',tabs:[]}

function initialChatView() {
  const chat = chatFromPath()
  const params = new URLSearchParams(location.search)
  const id = chat?.kind==='dm' ? 'dm:'+chat.agentId : chat?.id ||
    (location.pathname.endsWith('/activity') ? parseActivityChannelId(params.get('open') || '') :
     location.pathname.endsWith('/tasks') ? params.get('channel') || '' : '')
  const raw = params.get('thread')
  const thread = id && raw?.startsWith(id+':') ? raw.slice(id.length+1) : null
  const task = id && params.get('task')
  const msg = id && params.get('msg') || undefined
  const key: DockKey | undefined = task ? 'task:'+task as DockKey : undefined
  const dock: DockState = key ? {channel:id,active:key,tabs:[key],focus:msg} : emptyDock
  return { thread, dock, profile:params.get('profile'), channelCursor: msg && !thread && !key ? {channel:id,focus:msg} : undefined,
    threadCursor: thread && msg && !key ? {thread,focus:msg} : undefined }
}

function getInitialNav(): Nav {
  if (typeof window === 'undefined') return { kind: 'channel', id: 'general' }
  const dm = chatFromPath()
  if (dm) return dm
  if (location.pathname.endsWith('/tasks')) return { kind: 'tasks', channelId: new URLSearchParams(location.search).get('channel') || undefined }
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
  if (initialNav.kind === 'dm' || initialNav.kind==='channel') return 'chat'
  if (location.pathname.endsWith('/tasks')) return 'tasks'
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
  appearance,
  onAppearance,
  sidebar,
  onToggleSidebar,
  board,
  onOpenMonitor,
  initialPrompt,
  onClearInitialPrompt
}: AppearanceControl & {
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
  const [activityFilter,setActivityFilter] = useState(activityFilterFromURL)
  const routeReady = useRef(false)
  const [compactLayout, setCompact] = useState(() => localStorage.getItem('mws-agent-layout')!=='classic')
  const tasksMode = nav.kind === 'tasks'
  const compact = compactLayout || activityMode || tasksMode
  const onScrollCapture = useScrollThumbs()
  const voiceTrigger = useRef<HTMLButtonElement>(null)
  const [focusMode, setFocusMode] = useState(() => localStorage.getItem('mws-agent-focus') === '1')
  const toggleFocus = () => {
    try { localStorage.setItem('mws-agent-focus', focusMode ? '0' : '1') } catch {}
    setFocusMode(!focusMode)
  }
  const [navWidth, setNavWidth] = useState(() => Math.min(420,Math.max(192,Number(localStorage.getItem('mws-raft-sidebar-width')) || 240)))
  const [smallScreen, setSmallScreen] = useState(() => matchMedia('(max-width:780px)').matches)
  const [drawer, setDrawer] = useState(false)
  const narrow = compact && smallScreen
  const showSidebar = !tasksMode && !activityMode && (narrow ? drawer : sidebar)
  useEffect(() => {
    const media = matchMedia('(max-width:780px)')
    const change = () => { setSmallScreen(media.matches); setDrawer(false) }
    media.addEventListener('change',change)
    return () => media.removeEventListener('change',change)
  },[])
  useEffect(() => {
    if (!drawer) return
    const escape = (e:KeyboardEvent) => { if (e.key==='Escape' && !document.querySelector('dialog[open],.dm-menu')) setDrawer(false) }
    window.addEventListener('keydown',escape)
    return () => window.removeEventListener('keydown',escape)
  },[drawer])
  const [start] = useState(initialChatView)
  const [thread,setThread] = useState<string | null>(start.thread)
  const [channelCursor,setChannelCursor] = useState<{channel:string; before?:string; focus?:string} | undefined>(start.channelCursor)
  const [threadCursor,setThreadCursor] = useState<{thread:string; before?:string; focus?:string} | undefined>(start.threadCursor)
  const [dock,setDock] = useState<DockState>(start.dock)
  const [maximized,setMaximized] = useState<'thread'|'dock'|'profile'|'chat'|null>(null)
  const [profile, changeProfile] = useState<string | null>(start.profile)
  const [profileTab, selectProfileTab] = useState<ProfileTab>('profile')
  const setProfile = (id:string|null, target:ProfileTab='profile') => {
    changeProfile(id)
    selectProfileTab(target)
    setMaximized(null)
  }
  const [selection,setSelection] = useState<AgentMessage[]>([])
  const [forward,setForward] = useState<AgentMessage[]>([])
  const [searchScope, setSearchScope] = useState<{ thread?: string; discussion?: string }>({})
  const conversation = nav.kind==='dm'?'dm:'+nav.agentId:nav.kind==='channel'?nav.id:
    nav.kind==='activity'?parseActivityChannelId(nav.open):nav.kind==='tasks'?nav.channelId || '':''
  const dockKey = dock.channel && dock.channel===conversation ? dock.active : undefined
  const discussion = dockKey?.startsWith('task:') ? dockKey.slice(5) : ''
  const activeFocus = discussion ? dock.focus : thread ? threadCursor?.focus : channelCursor?.channel===conversation ? channelCursor.focus : undefined
  const [fileTarget,setFileTarget]=useState<FileTarget>()
  const [activeArtifactId, setActiveArtifactId] = useState<string | null>(()=>new URLSearchParams(location.search).get("artifact"))
  const keepChatPath = compact || !!chatFromPath()
  useEffect(() => {
    setDrawer(false)
    setSelection([])
    setForward([])
    setMaximized(null)
  }, [conversation])
  useEffect(() => {
    if (!thread && maximized==='thread' || !dockKey && maximized==='dock' || !profile && maximized==='profile' ||
        !thread && !dockKey && !profile && maximized==='chat') setMaximized(null)
  },[thread,dockKey,profile,maximized])
  useEffect(() => {
    let target = '/agents'
    const search = new URLSearchParams()
    if (nav.kind==='activity') {
      target='/agents/activity'
      if(nav.open) search.set('open',nav.open)
      if (activityFilter!=='all') search.set('filter',activityFilter)
    } else if (nav.kind==='tasks') {
      target='/agents/tasks'
      if (conversation && dockKey) search.set('channel',conversation)
    } else if (conversation && (keepChatPath || nav.kind==='dm' || discussion)) target=chatPath(conversation)
    else if (nav.kind==='computers') target='/agents/computers'
    else if (nav.kind==='agents') target='/agents/members'
    if (conversation && target!=='/agents') {
      if (thread) search.set('thread',conversation+':'+thread)
      if (discussion) search.set('task',discussion)
      if (activeFocus) search.set('msg',activeFocus)
    }
    if (activeArtifactId&&conversation) search.set('artifact',activeArtifactId)
    if (profile) search.set('profile',profile)
    if (search.size) target += '?'+search.toString()
    const state = { ...history.state, agentNav: nav, agentRail: rail }
    if (routeReady.current && location.pathname + location.search !== target) {
      history.pushState(state, '', target)
    } else {
      history.replaceState(state, '', target)
    }
    routeReady.current = true
  }, [nav,thread,dockKey,discussion,activeFocus,compact,profile,activityFilter,activeArtifactId])
  const [tab, setTab] = useState<'messages' | 'board' | 'files' | 'traces'>(() => compact || chatFromPath() ? 'messages' : getInitialTab())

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
  useAgentDrafts()
  const [sending, setSending] = useState<Set<string>>(() => new Set())
  useEffect(() => {
    const restore = () => {
      if (location.hash || (location.pathname !== '/agents' && !location.pathname.startsWith('/agents/'))) return
      const next = location.pathname==='/agents' ? parseNav(JSON.stringify(history.state?.agentNav)) || getInitialNav() : getInitialNav()
      routeReady.current = false
      setNav(next)
      setActivityFilter(activityFilterFromURL())
      setRail(next.kind === 'dm' ? 'chat' : history.state?.agentRail || getInitialRail(next))
      setTab('messages')
      const entry = initialChatView()
      setThread(entry.thread)
      setDock(entry.dock)
      setChannelCursor(entry.channelCursor)
      setThreadCursor(entry.threadCursor)
      setActiveArtifactId(new URLSearchParams(location.search).get('artifact'))
      setProfile(entry.profile)
      setSearchOpen(false)
    }
    window.addEventListener('popstate', restore)
    return () => window.removeEventListener('popstate', restore)
  }, [])
  const [newChannelModal, setNewChannelModal] = useState(false)
  const [newChannelInline, setNewChannelInline] = useState<string | null>(null)
  const [createAgentModal, setCreateAgentModal] = useState(false)
  const [deleteChannel, setDeleteChannel] = useState<AgentChannel | null>(null)
  const [newSibling,setNewSibling] = useState<{source:AgentMessage;title:string;agent:string;requestId:string}>()
  const conversions=useRef(new Set<string>())
  const [recallMessage, setRecallMessage] = useState<AgentMessage | null>(null)
  const [detailsOpen, setDetailsOpen] = useState(false)
  useEffect(() => { setDetailsOpen(false) }, [nav])
  const [hasUnreadBanner, setHasUnreadBanner] = useState(false)
  const [settingsRoom,showSettings]=useState<string>()
  const [notifications,setNotifications]=useState<'center'|'settings'|undefined>(()=>new URLSearchParams(location.search).get('notifications')==='settings'?'settings':undefined)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchChannelFilter, setSearchChannelFilter] = useState('all')
  const [searchAuthorFilter, setSearchAuthorFilter] = useState('all')
  const [searchTimeFilter, setSearchTimeFilter] = useState<'any' | 'today' | '7d' | '30d'>('any')
  const [searchSort, setSearchSort] = useState<'relevant' | 'recent'>('relevant')

  const [activityPanelWidth, setActivityPanelWidth] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem(ACTIVITY_WIDTH_KEY))
      if (Number.isInteger(saved) && saved > 0 && saved <= 540) return saved
    } catch {
      // The preferred width can still be used for this session.
    }
    return ACTIVITY_DEFAULT_WIDTH
  })
  const [gridWidth, setGridWidth] = useState<number | null>(null)
  const [isResizingActivity, setIsResizingActivity] = useState(false)
  const activityResizeRef = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(null)
  const activitySpace = Math.max(0, (gridWidth ?? 1440) - 49)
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

  const [manualDock,updateDockWidth] = usePaneWidth('mws-agent-dock-width',840)
  const [manualProfile,updateProfileWidth] = usePaneWidth('mws-agent-profile-width',840)
  const [manualRight,updateRightPaneWidth] = usePaneWidth('mws-agent-right-pane-width',960)
  const gridRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (initialPrompt) {
      updateDraft(initialPrompt.includes('诊断') ? 'ops' : 'general', { text: initialPrompt })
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
        setSearchScope({})
        setSearchChannelFilter('all')
        setSearchOpen(v => !v)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const activeChannelId = conversation
  const channelBefore = channelCursor?.channel === activeChannelId ? channelCursor.before : undefined
  const channelFocus = channelCursor?.channel === activeChannelId ? channelCursor.focus : undefined
  const threadBefore = threadCursor?.thread === thread ? threadCursor.before : undefined
  const threadFocus = threadCursor?.thread === thread ? threadCursor.focus : undefined
  const channelScope = activeChannelId
  const boardDiscussion = nav.kind==='tasks' && thread ? nav.discussionId : undefined
  const threadScope = activeChannelId && thread ? activeChannelId + '/' + (boardDiscussion ? 'task:'+boardDiscussion : thread) : ''
  const discussionScope = discussion ? activeChannelId+'/task:'+discussion : ''
  const discussionQuote = getDraft(discussionScope).quoteId
  const draftQuote = getDraft(activeChannelId).quoteId
  const threadQuote = getDraft(threadScope).quoteId
  const viewParams = new URLSearchParams()
  if (draftQuote) viewParams.set('draftQuote', draftQuote)
  if (threadQuote) viewParams.set('threadQuote', threadQuote)
  if (activeChannelId) viewParams.set('channel', activeChannelId)
  if (channelBefore) viewParams.set('before', channelBefore)
  if (channelFocus) viewParams.set('focus', channelFocus)
  if (threadScope && thread) viewParams.set('thread', thread)
  if (threadBefore) viewParams.set('threadBefore', threadBefore)
  if (threadFocus) viewParams.set('threadFocus', threadFocus)
  if (nav.kind==='tasks' && thread) viewParams.set('taskView',boardDiscussion||'1')
  if (discussion) {
    viewParams.set('discussion',discussion)
    if (discussionQuote) viewParams.set('discussionQuote',discussionQuote)
    if (dock.before) viewParams.set('discussionBefore',dock.before)
    if (dock.focus) viewParams.set('discussionFocus',dock.focus)
  }
  if ((tab === 'files' || dockKey==='files') && activeChannelId) viewParams.set('files', '1')
  if (detailsOpen && activeChannelId) viewParams.set('pins', '1')
  if ((tab === 'traces' || dockKey==='traces') && activeChannelId) viewParams.set('traces', '1')
  if (profile || (nav.kind === 'agents' && nav.agentId)) viewParams.set('agent', profile || (nav.kind === 'agents' ? nav.agentId || '' : ''))
  if (nav.kind === 'activity') {
    viewParams.set('mode', 'activity')
    if (matchesActivityMessage(activityFilter)) viewParams.set('filter', activityFilter)
  } else if (!activeChannelId) {
    viewParams.set('mode', nav.kind)
  }

  const { view, syncError, refresh, synced } = useAgentSync(viewParams.toString(), channelScope, threadScope)
  const { workspace: ws, computer, status, counts } = view
  usePageAlerts(ws)
  const dockTask = discussion ? ws?.tasks.find(t => t.channel===activeChannelId && t.id===discussion) : undefined
  const navSpace = activityMode ? (narrow ? (conversation ? 0 : (gridWidth??window.innerWidth)-49) : visibleActivityWidth) : showSidebar && !narrow ? navWidth : 0
  const paneSpace = (gridWidth??window.innerWidth)-49-navSpace
  const openDock = (key: DockKey, id = conversation, focus?: string) => {
    setDetailsOpen(false)
    setActiveArtifactId(null)
    setMaximized(null)
    if (profile && paneLayout(paneSpace,thread?manualRight:null,manualProfile,manualDock,narrow).overlayProfile) setProfile(null)
    setDock(prev => {
      const tabs = id===prev.channel ? prev.tabs : []
      return {channel:id,active:key,tabs:tabs.includes(key)?tabs:[...tabs,key],focus}
    })
  }
  const closeDock = (key: DockKey) => setDock(prev => {
    const tabs = prev.tabs.filter(t => t!==key)
    return prev.active===key ? {channel:prev.channel,tabs,active:tabs.at(-1)} : {...prev,tabs}
  })
  useEffect(() => {
    if (discussion && dockKey && !dockTask && synced && ws) closeDock(dockKey)
  }, [discussion,dockKey,!!dockTask,synced,!!ws])
  const gridReady = Boolean(ws)
  useLayoutEffect(() => {
    const grid = gridRef.current
    if (!gridReady || !grid) return
    const measure = () => setGridWidth(grid.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(grid)
    return () => observer.disconnect()
  }, [gridReady])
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
    await agentApi('/tasks', { ...body, timeline: compact })
    refresh()
  }

  const agentById = useMemo(() => new Map((ws?.agents || []).map(a => [a.id, a])), [ws?.agents])
  useEffect(()=>{
    if (profile && ws && synced && !agentById.has(profile)) changeProfile(null)
  },[profile,ws,agentById,synced])
  const channelById = useMemo(() => new Map((ws?.channels || []).map(c => [c.id, c])), [ws?.channels])
  const messageById = useMemo(() => new Map((view.jobs || []).map(m => [m.id, m])), [view.jobs])

  const currentUser = ws?.humans?.find(h => h.id === 'user') ?? { name: '我', handle: 'user', color: '#0198a7' }
  const author = useCallback(
    (id: string) => {
      if (id === 'user') return { ...currentUser, isAgent: false, runtime: '' }
      if (id === 'system') return { name: '系统', color: '#8a8f98', handle: 'System', isAgent: false, runtime: '' }
      if (id === 'inbox') return { name: '收件箱路由', color: '#0ea5e9', handle: 'Router', isAgent: false, runtime: '' }
      const member=ws?.humans?.find(v=>v.id===id)
      if(member)return {...member,isAgent:false,runtime:'',handle:member.removed?'已离开':member.role==='Guest'?'访客':member.role==='Server'?'外部服务器':'@'+member.handle}
      const a = agentById.get(id)
      return a
        ? {
            name: a.name,
            color: a.color,
            handle: [(compact ? modelLabel(a.model) : a.model) || a.runtime, compact ? a.specialty : shortSpecialty(a.specialty)].filter(Boolean).join(compact?' ':' · '),
            avatarUrl: a.avatarUrl,
            avatarStyle: a.avatarStyle,
            shortHandle: '@' + a.handle,
            isAgent: true,
            runtime: a.runtime,
            status: agentPresence(a).state
          }
        : { name: ws?.formerAgents?.find(fa => fa.id === id)?.name || id, color: ws?.formerAgents?.find(fa => fa.id === id)?.color || '#8a8f98', handle: ws?.formerAgents?.some(fa => fa.id === id) ? '已删除的 Agent' : '', isAgent: !!ws?.formerAgents?.some(fa => fa.id === id), runtime: '' }
    },
    [agentById, ws?.humans, ws?.formerAgents, currentUser, compact]
  )
  const activeRuns = useMemo(() => {
    const runs: AgentRun[] = []
    for (const job of ws?.pendingJobs || []) {
      const agent = agentById.get(job.agent)
      if (agent) runs.push({ job, agent })
    }
    return runs
  }, [ws?.pendingJobs, agentById])
  const activeJobs = useMemo(() => jobsByAgent(activeRuns), [activeRuns])
  const runsByThread = useMemo(() => {
    const byThread = new Map<string, AgentRun[]>()
    for (const run of activeRuns) {
      const runs = byThread.get(run.job.thread) || []
      runs.push(run)
      byThread.set(run.job.thread, runs)
    }
    return byThread
  }, [activeRuns])

  const channel = useMemo(() => {
    if (!ws) return undefined
    if (nav.kind === 'channel') return ws.channels.find(c => c.id === nav.id)
    if (nav.kind === 'tasks') return ws.channels.find(c => c.id === activeChannelId)
    if (nav.kind === 'dm') {
      const existing = ws.channels.find(c => c.id === 'dm:' + nav.agentId)
      if (existing) return existing
      const ag = agentById.get(nav.agentId)
      const former = ws.formerAgents?.find(a => a.id === nav.agentId)
      if (!ag && former) {
        return { id: 'dm:' + former.id, name: former.name, topic: '', visibility: 'private' as const, isDm: true,
          dmAgent: former.id, members: [], archived: true, created: '' }
      }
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
    if (nav.kind === 'activity') return ws.channels.find(c => c.id === activeChannelId)
    return undefined
  }, [ws, nav, agentById, activeChannelId])

  useEffect(() => {
    if (!ws || !synced || channel || (nav.kind !== 'channel' && nav.kind !== 'dm')) return
    const fallback = ws.channels.find(c => c.id === 'general') || ws.channels.find(c => !c.isDm)
    if (fallback) {
      routeReady.current = false
      setNav({ kind: 'channel', id: fallback.id })
      setThread(null)
      setTab('messages')
    }
  }, [synced, ws, channel, nav.kind])

  const dmAgent = channel?.dmAgent ? agentById.get(channel.dmAgent) : undefined
  const presence = dmAgent && agentPresence(dmAgent, activeJobs.get(dmAgent.id), !!syncError)
  const readOnlyDM = !!channel?.isDm && (!dmAgent || !!dmAgent.archived)
  // Reopening a DM is a navigation decision. Persist it before the message
  // page loads, independently of scrolling, visibility and read receipts.
  const enteredDM = useRef('')
  useEffect(() => {
    if (nav.kind !== 'dm' || !channel?.isDm) {
      enteredDM.current = ''
      return
    }
    if (enteredDM.current === channel.id) return
    enteredDM.current = channel.id
    if (!channel.dmHidden) return
    void agentApi('/channels/' + encodeURIComponent(channel.id), { dmHidden: false }, 'PUT', { keepalive: true })
      .then(refresh).catch(e => {
        if (enteredDM.current === channel.id) enteredDM.current = ''
        setError((e as Error).message)
      })
  }, [nav.kind, channel, refresh])

  const readMarker = useRef('')
  useEffect(() => {
    if (!channel || tasksMode || !conversation || tab !== 'messages') {
      readMarker.current = ''
      return
    }
    if (!synced) return
    const stream = scrollRef.current
    const markRead = () => {
      const latestPage = !channelBefore && !channelFocus
      const latest = channel.dmLatest || channel.latestId || ''
      const marker = channel.id + '/' + (latestPage ? latest : 'history')
      if (document.hidden || marker === readMarker.current || (stream && stream.scrollHeight-stream.clientHeight-stream.scrollTop >= 48)) return
      readMarker.current = marker
      if (!latestPage || !(channel.dmUnread || channel.unread)) return
      void agentApi('/channels/' + encodeURIComponent(channel.id), { readThrough: latest }, 'PUT')
        .then(refresh).catch(e => { readMarker.current = ''; setError((e as Error).message) })
    }
    const frame = requestAnimationFrame(markRead)
    stream?.addEventListener('scroll',markRead,{passive:true})
    document.addEventListener('visibilitychange', markRead)
    return () => {
      cancelAnimationFrame(frame)
      stream?.removeEventListener('scroll',markRead)
      document.removeEventListener('visibilitychange', markRead)
    }
  }, [channel, synced, nav, tab, channelBefore, channelFocus, refresh, conversation, tasksMode])

  const topLevel = view.channel?.messages || []
  const previews = view.previews || {}
  const savedMessages = (ws?.messages || []).filter(m => m.saved)
  const pending = (ws?.tasks || []).filter(t => t.status === 'in_review' && t.approval?.state === 'pending')
  const newInboxCount = counts?.inbox || 0
  const notificationCount = pending.length + newInboxCount + (ws?.channels || []).reduce(
    (n,c) => n + (c.archived || c.left || c.dmHidden || (c.notification||ws?.preferences?.notifications?.level) === 'none' ? 0 : c.alertUnread || 0), 0
  )
  const openTasks = (ws?.tasks || []).filter(t => t.status !== 'done' && t.status !== 'closed')
  const followMessages = useRef(true)
  const { isPinnedScroll, scrollToEnd } = usePinnedChatResize(scrollRef, followMessages, compact && synced && tab==='messages' && !channelBefore && !channelFocus)
  const lastPage = useRef('')
  const pageKey = JSON.stringify([activeChannelId, channelBefore, channelFocus, tab])
  useEffect(() => {
    if (!synced || tab !== 'messages') return
    const element = scrollRef.current
    if (!element) return
    const changedPage = lastPage.current !== pageKey
    lastPage.current = pageKey
    if (changedPage) {
      setHasUnreadBanner(false)
      followMessages.current = !channelBefore && !channelFocus
      if (channelFocus) {
        const target = Array.from(element.querySelectorAll<HTMLElement>('[data-msg-id]')).find(el => el.dataset.msgId === channelFocus)
        target?.scrollIntoView({ block: 'center' })
        target?.classList.add('raft-msg-highlight')
        if (target) setTimeout(() => target.classList.remove('raft-msg-highlight'), 2500)
      } else if (channelBefore) {
        element.scrollTop = 0
      } else {
        scrollToEnd()
      }
    } else if (followMessages.current) {
      scrollToEnd()
    } else if (!channelBefore && !channelFocus && (channel?.unread || channel?.dmUnread)) {
      setHasUnreadBanner(true)
    }
  }, [tab, pageKey, channelBefore, channelFocus, synced, topLevel.at(-1)?.id, view.previews, channel?.unread, channel?.dmUnread])

  const draftScope = channel?.id || ''
  const draft = getDraft(draftScope)
  const send = async (replyTo?: string, panelTask?: AgentTask, direct?:string, notifyOnce?:string[]) => {
    const channelId=direct || channel?.id
    if (!channelId || retrying || (!direct && readOnlyDM)) return
    const scope = panelTask ? discussionScope : replyTo ? threadScope : channelId
    const sent = getDraft(scope)
    const text = sent.text.trim()
    if ((!text && !sent.files.length) || sending.has(scope)) return
    const asTask = !replyTo && sent.asTask
    setSending(prev => new Set(prev).add(scope))
    await act(() => sendAgentMessage({
      channel: channelId, thread: replyTo, timeline:compact, notifyOnce, content: text, asTask, quoteId: sent.quoteId || undefined,
      discussion: direct ? undefined : panelTask?.separate ? panelTask.id : boardDiscussion,
      requireApproval: asTask && sent.requireApproval
    }, sent.files), () => {
      clearSentDraft(scope, sent)
      if (panelTask) setDock(old => old.active==='task:'+panelTask.id ? {...old,focus:undefined,before:undefined}:old)
      else if (replyTo) setThreadCursor(prev => prev?.thread === replyTo ? undefined : prev)
      else if (channel?.id===channelId) {
        followMessages.current = true
        setChannelCursor(prev => prev?.channel === channelId ? undefined : prev)
      }
    })
    setSending(prev => { const next = new Set(prev); next.delete(scope); return next })
  }

  const openHubPage = (kind:'activity'|'tasks') => {
    setRail(kind)
    setNav({kind})
    setTab('messages')
    setThread(null)
    setDock(emptyDock)
    setProfile(null)
    setActiveArtifactId(null)
    setChannelCursor(undefined)
    setThreadCursor(undefined)
    setDrawer(false)
  }
  const openChat = (next: Extract<Nav, { kind: 'channel' | 'dm' }>) => {
    enteredDM.current = ''
    readMarker.current = ''
    setDrawer(false)
    setDock(emptyDock)
    setRail('chat')
    setNav(next)
    setTab('messages')
    setProfile(null)
    setSearchOpen(false)
    setThread(null)
    setDetailsOpen(false)
    setActiveArtifactId(null)
    setChannelCursor(undefined)
    setThreadCursor(undefined)
  }
  const openConversation = (id:string) => openChat(id.startsWith('dm:') ? {kind:'dm',agentId:id.slice(3)} : {kind:'channel',id})
  const openDM = (agentId: string) => openChat({ kind: 'dm', agentId })
  const openArtifacts = () => {
    const last = getLastChatNav()
    const lastId = last?.kind === 'channel' ? last.id : last?.kind === 'dm' ? 'dm:' + last.agentId : ''
    const id = conversation || (channelById.has(lastId) ? lastId : 'general')
    if (nav.kind!=='dm'&&nav.kind!=='channel') openConversation(id)
    openDock('artifacts',id)
  }
  const updateDM = (id: string, patch: DMPatch) => act(
    () => agentApi('/channels/' + encodeURIComponent('dm:' + id), patch, 'PUT'),
    () => {
      if (patch.dmHidden && nav.kind === 'dm' && nav.agentId === id) openChat({ kind: 'channel', id: 'general' })
    }
  )
  const openLatestReplies = (root: string) => {
    const joining = paneLayout(paneSpace,manualRight,profile?manualProfile:null,dockKey?manualDock:null,narrow)
    if (joining.foldThread || !compact) setDock(emptyDock)
    if (joining.overlayProfile || !compact) setProfile(null)
    setMaximized(null)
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

  const searchInConversation = (channelId:string, scope: {thread?: string; discussion?: string}) => {
    setSearchScope(scope)
    setSearchQuery('')
    setSearchAuthorFilter('all')
    setSearchTimeFilter('any')
    setSearchChannelFilter(channelId)
    setSearchOpen(true)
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
    if (!m.discussion) setDock(emptyDock)
    if (m.discussion && m.taskId) {
      openDock(`task:${m.taskId}`,m.channel,m.id)
    } else if (m.thread || m.hasReplies || previews[m.id]?.count || m.taskId) {
      setThread(m.thread || m.id)
    }
  }

  const renderQuote = (id?: string, scope?: string) => {
    if (!id) return null
    const source = view.quotes?.[id]
    return <MessageQuote source={source} name={source && author(source.author).name} loading={!synced}
      onJump={openMessageInChannel} onCancel={scope ? () => updateDraft(scope, { quoteId: '' }) : undefined} />
  }
  const openTask = (t:AgentTask, focus?:string) => {
    if (compact || t.separate) {
      if (nav.kind==='tasks') {
        setNav({kind:'tasks',channelId:t.channel})
        setThread(null)
        setChannelCursor(undefined)
      } else if (conversation!==t.channel) openConversation(t.channel)
      openDock(`task:${t.id}`,t.channel,focus)
    } else {
      openThread(t)
      if (focus) setThreadCursor({thread:t.thread,focus})
    }
  }
  const memberReads = (m:AgentMessage) => (m.readers || []).map(id => agentById.get(id)?.handle || id).join(' ')
  const toggleSelected = (m: AgentMessage) => setSelection(prev => prev.some(item => item.id===m.id) ? prev.filter(item => item.id!==m.id) : [...prev,m])
  const messageActions = (message: AgentMessage, scope: string) => ({
    compact, readers:compact ? memberReads(message) : undefined, dmRead: compact && Boolean(channel?.dmAgent && message.author==='user' && message.readers?.includes(channel.dmAgent)),
    onProfile: agentById.has(message.author) ? () => setProfile(message.author) : undefined,
    onMention: (handle:string) => { const a = ws?.agents.find(a => a.handle.toLowerCase()===handle.toLowerCase()); if(a) setProfile(a.id) },
    onForward: message.kind==='message' ? () => setForward([message]) : undefined,
    onCopyLink: () => navigator.clipboard.writeText(messageLink(message)).catch(() => setError('无法复制消息链接')),
    onSelectMessage: message.kind==='message' ? () => toggleSelected(message) : undefined,
    selected:selection.some(item => item.id===message.id), selecting:selection.length>0,
    onReact: (emoji:string) => void act(() => agentApi('/messages/'+message.id,{action:'react',emoji})),
    quote: renderQuote(message.quoteId),
    onQuote: readOnlyDM ? undefined : () => updateDraft(scope, { quoteId: message.id }),
    onToggleSave: () => void act(() => agentApi('/messages/' + message.id, { action: 'save' })),
    onTogglePin: () => void act(() => agentApi('/messages/' + message.id, { action: 'pin' }))
  })

  if (!ws) {
    return (
      <div className="agent-hub-page" data-testid="agent-hub-view">
        <WorkbenchButton />
        <div className="aw-empty" role="status">{syncError ? `连接失败，正在重试：${syncError}` : '正在连接 Raft Agent 工作区…'}</div>
      </div>
    )
  }

  const regularChannels = ws.channels.filter(c => !c.isDm && !c.archived && !c.left && (c.id!=='general'||!ws.preferences?.hideAll))
  const pinnedChannels = regularChannels.filter(c => c.pinned)
  const activeArtifact = (ws.artifacts || []).find(a => a.id === activeArtifactId && a.channel === channel?.id) || null
  const showDetails = detailsOpen && channel && (nav.kind === 'channel' || nav.kind === 'dm' || nav.kind === 'activity')
  const showThread = thread && channel && (nav.kind === 'channel' || nav.kind === 'dm' || nav.kind === 'tasks' || activityMode)
  const hasRightPane = Boolean(showDetails || showThread || activeArtifact)
  const showDock = !!dockKey && !!channel
  const hasProfile = !!profile && agentById.has(profile) && nav.kind!=='agents' && nav.kind!=='computers'
  const layout = paneLayout(paneSpace,hasRightPane?manualRight:null,hasProfile?manualProfile:null,showDock?manualDock:null,narrow)
  const profileWidth = compact ? layout.profileWidth : manualProfile || 432
  const rightPaneWidth = compact ? layout.rightWidth : manualRight || 390
  const dockWidth = compact ? layout.dockWidth : manualDock || 432
  const runDiscussion = (job:AgentRun['job']) => {
    const root = messageById.get(job.thread)
    const trigger = messageById.get(job.trigger || '')
    const id=job.taskId || job.contextTask || (trigger?.discussion ? trigger.taskId : job.thread===job.trigger ? root?.taskId : undefined)
    return id && ws.tasks.some(t=>t.separate&&t.id===id) ? id : undefined
  }
  const jumpToRun = (job: AgentRun['job']) => {
    const id = runDiscussion(job) || job.taskId
    const task = id && ws.tasks.find(t => t.id === id)
    if (task) {
      openTask(task)
      return
    }
    openConversation(job.channel)
    setChannelCursor({ channel: job.channel, focus: job.thread })
    if (!compact || (job.trigger && job.trigger !== job.thread)) openLatestReplies(job.thread)
  }
  const switchLayout = () => {
    try { localStorage.setItem('mws-agent-layout', compactLayout?'classic':'compact') } catch {}
    setCompact(!compactLayout)
    setTab('messages')
    setDock(emptyDock)
    setThread(null)
  }
  const startTask = () => {
    if (!channel) return
    updateDraft(channel.id,{asTask:true})
    setMaximized(null)
    if ((gridRef.current?.clientWidth || 0)<1000) setDock(emptyDock)
    requestAnimationFrame(() => gridRef.current?.querySelector<HTMLTextAreaElement>('.raft-conversation-panel-footer textarea')?.focus())
  }
  const tasksBySource = new Map<string,AgentTask[]>()
  for(const t of ws.tasks){
    const same=tasksBySource.get(t.thread)
    if(same)same.push(t)
    else tasksBySource.set(t.thread,[t])
  }
  const convertTask = (m: AgentMessage, draft?:typeof newSibling) => {
    const key=m.id
    if(conversions.current.has(key))return Promise.resolve(false)
    const requestId=draft?.requestId || crypto.randomUUID()
    if(!draft && tasksBySource.has(m.id)){
      setNewSibling({source:m,title:'',agent:channelById.get(m.channel)?.dmAgent||'user',requestId})
      return Promise.resolve(false)
    }
    conversions.current.add(key)
    return act(async () => {
      const s=await agentApi('/messages/'+m.id,{action:'convert_to_task',timeline:compact,requestId,title:draft?.title,agent:draft?.agent})
      if(s.task && (compact || s.task.separate)) openTask(s.task)
      else openLatestReplies(m.id)
      setNewSibling(undefined)
      return s
    }).finally(()=>conversions.current.delete(key))
  }
  const titlePage = (kind:'inbox'|'approvals') => {setRail('chat');setNav({kind})}


  return (
    <div className={`agent-hub-page raft-shell ${focusMode?'raft-focus':''} ${compact?'raft-compact':'raft-classic'} ${nav.kind === 'agents' ? 'members-mode' : nav.kind === 'computers' ? 'computers-mode' : ''}`} data-testid="agent-hub-view">
      <FileViewerContext.Provider value={setFileTarget}>
      {/* 1:1 Raft Yellow Top Title Bar */}
      <header className="raft-topbar">
        <div className="raft-topbar-left"><WorkbenchButton /><WorkspaceMenu title={ws.preferences?.name||'myWorkStation'} icon={ws.preferences?.avatar} manage={()=>showSettings('')} focusMode={focusMode} toggleFocus={toggleFocus} compact={compactLayout} change={switchLayout} agents={ws.agents} showProfile={setProfile}
          openInbox={() => titlePage('inbox')} openApprovals={() => titlePage('approvals')}/></div>

        <div className="raft-topbar-center">
          <button
            type="button"
            className="raft-search-trigger"
            data-testid="sidebar-search-button"
            onClick={() => {setSearchScope({});setSearchChannelFilter('all');setSearchOpen(true)}}
            aria-label="打开全局搜索"
          >
            <Search size={14} />
            <span>{searchQuery || (compact || nav.kind==='agents'?'搜索':'Search messages, tasks, channels or @agents…')}</span>
            <kbd>⌘K</kbd>
          </button>
        </div>

        <div className="raft-topbar-right">
          {activeRuns.length > 0 && <WorkingAgents key={conversation} runs={activeRuns}
            agents={ws.agents.filter(a => activeJobs.has(a.id))} reconnecting={!!syncError}
            onStop={stopRun} onNavigate={jumpToRun} channelName={id => {
              const c = channelById.get(id)
              return c ? (c.isDm ? '@' : '#') + c.name : id.startsWith('dm:') ? '私信' : '频道'
            }}/>}
          <button
            type="button"
            className={`raft-bell-btn ${notificationCount > 0 ? 'has-unread' : ''}`}
            onClick={()=>setNotifications('center')}
            aria-haspopup="dialog" aria-expanded={!!notifications}
            aria-label={notificationCount?'查看动态与通知，'+notificationCount+' 项':'查看动态与通知'}
            title="查看动态与通知"
          >
            <Bell size={16} />
            {notificationCount > 0 && <b>{notificationCount}</b>}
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
          {retryAction && !status?.savePending && <button type="button" disabled={retrying || !!sending.size} onClick={async () => {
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
        onScrollCapture={onScrollCapture}
        className={`raft-workspace-grid ${tasksMode?'tasks-mode':''} ${hasProfile?'has-profile':''} ${layout.overlay?'rc-overlay':''} ${layout.foldThread?'rc-fold-thread':''} ${layout.overlayProfile?'rc-float-profile':''} ${conversation?'is-open':''} ${showDock?'has-dock':''} ${maximized?'wide-'+maximized:''} ${hasRightPane ? 'with-thread' : ''} ${activityMode ? 'activity-mode' : showSidebar ? '' : 'sidebar-collapsed'} ${isResizingActivity ? 'is-resizing-pane' : ''}`}
        style={{
          '--rc-nav-width': (narrow && !activityMode ? navWidth : navSpace)+'px',
          '--rc-profile': (layout.overlayProfile ? 0 : profileWidth)+'px',
          '--rc-profile-width':profileWidth+'px',
          '--rc-thread': (layout.overlay?0:rightPaneWidth)+'px',
          '--rc-dock': (layout.overlay?0:dockWidth)+'px',
          '--rc-dock-width': dockWidth+'px',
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
                  openChat(lastChat?.kind==='dm'||lastChat?.kind==='channel'?lastChat:{ kind: 'channel', id: 'general' })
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
                openHubPage('activity')
              }}
            >
              <Activity size={18} />
              {notificationCount > 0 && <i className="raft-rail-dot" />}
            </button>
            <button
              type="button"
              data-testid="left-rail-tab-tasks"
              className={`raft-rail-icon ${rail === 'tasks' || nav.kind === 'tasks' ? 'active' : ''}`}
              title="全服任务看板 (Tasks)"
              onClick={() => {
                openHubPage('tasks')
              }}
            >
              {compact?<ListChecks size={18}/>:<CheckSquare size={18} />}
              {openTasks.length > 0 && <span className="raft-rail-count">{openTasks.length}</span>}
            </button>
            {compact && <button type="button" className="raft-rail-icon" title="Artifacts" aria-label="Artifacts"
              aria-pressed={dockKey==='artifacts'} onClick={openArtifacts}><FileCode2 size={18}/></button>}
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
            {compact && <>
              <AgentApplications agents={ws.agents} show={id => setProfile(id, 'apps')} create={() => setCreateAgentModal(true)}/>
              <RailMore create={() => setCreateAgentModal(true)} inbox={() => titlePage('inbox')} approvals={() => titlePage('approvals')}/>
            </>}
          </div>
          <div className="raft-rail-bottom">
            {compact && !tasksMode && !activityMode && nav.kind!=='computers' && nav.kind!=='agents' && <button className="raft-rail-icon" title={showSidebar?'收起会话侧栏':'展开会话侧栏'} aria-label={showSidebar?'收起会话侧栏':'展开会话侧栏'} aria-expanded={showSidebar}
              onClick={() => narrow?setDrawer(prev => !prev):onToggleSidebar()}>
              {showSidebar?<PanelLeftClose size={18}/>:<PanelLeftOpen size={18}/>}
            </button>}
            {(!compact || !focusMode) && <button
              type="button"
              className="raft-rail-icon"
              title="新建 Agent 队友"
              aria-label="新建 Agent 队友"
              onClick={() => setCreateAgentModal(true)}
            >
              <Plus size={18} />
            </button>}
            {compact && <RailSettings manage={()=>showSettings('')} appearance={appearance} onAppearance={onAppearance}
              focusMode={focusMode} toggleFocus={toggleFocus} notifications={()=>setNotifications('settings')}/>}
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
            <AgentActivity done={ws.activityDone} onApply={body=>act(()=>agentApi('/activity',body))} rows={view.activity} channelById={channelById} tasks={ws.tasks} author={author}
              filter={activityFilter} onFilter={setActivityFilter}
              active={activeArtifactId?'artifact:'+activeArtifactId:discussion?'task:'+discussion:thread?'thread:'+thread:conversation}
              onOpen={row=>{
                const open=row.channel.startsWith('dm:')?row.channel:'channel:'+row.channel
                setNav({kind:'activity',open})
                setProfile(null)
                setTab('messages')
                setDetailsOpen(false)
                setActiveArtifactId(row.artifactId||null)
                const match = matchesActivityMessage(activityFilter) ? row.message : undefined
                const reply = row.kind==='thread' ? row.thread : undefined
                setChannelCursor(match && !reply && !row.taskId ? {channel:row.channel,focus:match} : undefined)
                setThreadCursor(match && reply ? {thread:reply,focus:match} : undefined)
                setThread(reply||null)
                if (row.taskId) openDock(`task:${row.taskId}`,row.channel,match!==row.thread ? match : undefined)
                else setDock(emptyDock)
              }}/>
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
        ) : nav.kind === 'agents' || nav.kind === 'computers' || tasksMode ? null : compact ? (
          <RaftNavigator ws={ws} activeJobs={activeJobs} reconnecting={!!syncError} counts={counts} active={conversation || nav.kind} onOpen={openConversation}
            onProfile={setProfile} onChannel={() => setNewChannelModal(true)} onCreate={() => setCreateAgentModal(true)}
            onPage={kind => {setDrawer(false);setRail('chat');setNav({kind});setThread(null);setDock(emptyDock)}}
            onUpdate={(id,patch) => act(() => agentApi('/channels/'+encodeURIComponent(id),patch,'PUT'),() => {
              if (conversation===id && (patch.dmHidden||patch.archived||patch.left)) openConversation('general')
            })}
            width={navWidth} onWidth={value => {const width = Math.round(Math.min(420,Math.max(192,value)));setNavWidth(width)
              try {localStorage.setItem('mws-raft-sidebar-width',String(width))} catch {}}} onError={setError}/>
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
              className="aw-nav"
              onClick={() => {
                openHubPage('tasks')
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
                      openChat({ kind: 'channel', id: c.id })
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
                  openChat({ kind: 'channel', id: c.id })
                }}
              >
                {c.visibility === 'private' ? <Lock size={13} /> : <Hash size={14} />}
                <span>{c.name}</span>
                {reviewCount > 0 && <b className="mention">@</b>}
                {!!count && <b className="pink">{count}</b>}
              </button>
            )
          })}

          <DirectMessages agents={ws.agents} channels={ws.channels} counts={counts} computer={computer}
            active={nav.kind === 'dm' ? nav.agentId : undefined} onProfile={setProfile}
            onOpen={openDM} onChange={updateDM} onCreate={() => setCreateAgentModal(true)} />
        </aside>
        )}

        {narrow && drawer && !activityMode && <button className="rc-nav-scrim" aria-label="关闭会话侧栏" onClick={()=>setDrawer(false)}/>}
        {/* 1:1 Main Content Surface */}
        <section className={"aw-main raft-paper " + (channel?.isDm ? "dm-conversation " : "") + (channel?.collapseLong ? "collapse-long-messages" : "")}>
          {(nav.kind === 'channel' || nav.kind === 'dm' || nav.kind === 'activity') && channel && (
            <>
              <div className="aw-channel-head raft-panel-header">
                <div className="raft-channel-title-group">
                  {narrow && activityMode && <button type="button" className="raft-tool-btn" aria-label="返回动态" onClick={()=>openHubPage('activity')}><ChevronLeft size={16}/></button>}
                  {channel.isDm ? (
                    dmAgent ? <button type="button" className="dm-profile" aria-label={`打开 ${dmAgent.name} 的资料`} onClick={() => setProfile(dmAgent.id)}>
                      <DMAvatar agent={dmAgent} badge={false} />
                    </button> : <PixelAvatar color="#8a8f98" name={channel.name} isAgent />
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
                          if (dmAgent) {
                            setProfile(dmAgent.id)
                          } else {
                            setDetailsOpen(v => !v)
                            setThread(null)
                            setActiveArtifactId(null)
                          }
                        }}
                      >
                        {channel.name}
                      </button>
                      {channel.isDm && <span className="raft-dm-tag" role="status"
                        title={dmAgent ? `@${dmAgent.handle} · ${dmAgent.model || dmAgent.runtime} · ${presence?.text}` : undefined}>
                        <i className={'rc-presence-square ' + (presence?.state || 'stopped')} aria-hidden="true"/>
                        <span>{presence?.text || '已删除的 Agent'}</span>
                      </span>}
                    </h2>
                    {!channel.isDm && channel.topic && <p>{channel.topic}</p>}
                  </div>
                </div>
                <div className="raft-header-right-tools">
                  <button
                    type="button"
                    className="raft-tool-btn"
                    data-testid="channel-topbar-search"
                    aria-label={channel.isDm ? "搜索此对话" : "搜索此频道"}
                    title={channel.isDm ? "搜索此对话" : "搜索此频道"}
                    onClick={() => {
                      setSearchScope({})
                      setSearchChannelFilter(channel.id)
                      setSearchTimeFilter('any')
                      setSearchAuthorFilter('all')
                      setSearchQuery('')
                      setSearchOpen(true)
                    }}
                  >
                    <Search size={18} />
                  </button>
                  {compact && channel.isDm && !readOnlyDM && !channel.archived && !channel.left &&
                    <button type="button" className="raft-tool-btn rc-voice-shortcut" aria-label="语音消息"
                      title="语音消息（本机听写或录制附件）" onClick={() => voiceTrigger.current?.click()}>
                      <Phone size={18}/>
                    </button>}
                  <button
                    type="button"
                    className={`raft-tool-btn ${tab === 'board' || dockKey==='board' ? 'active' : ''}`}
                    title={channel.isDm ? "打开任务面板" : "频道任务看板"}
                    aria-label={channel.isDm ? "打开任务面板" : "频道任务看板"}
                    onClick={() => compact && conversation ? openDock('board') : setTab(tab === 'board' ? 'messages' : 'board')}
                  >
                    {compact?<ListChecks size={18}/>:<CheckSquare size={18}/>}
                  </button>
                  <button
                    type="button"
                    className={`raft-tool-btn ${tab === 'files' || dockKey==='files' ? 'active' : ''}`}
                    title={channel.isDm ? "打开文件" : "频道文件与 Artifacts"}
                    aria-label={channel.isDm ? "打开文件" : "频道文件与 Artifacts"}
                    onClick={() => compact && conversation ? openDock('files') : setTab(tab === 'files' ? 'messages' : 'files')}
                  >
                    <Paperclip size={18} />
                  </button>
                    <button
                      type="button"
                      className={`raft-tool-btn ${detailsOpen ? 'active' : ''}`}
                      data-testid="channel-overflow-trigger"
                      data-slot="panel-toggle-action"
                      title={channel.isDm ? "详情与设置" : "频道详情与设置"}
                      aria-label={channel.isDm ? "详情与设置" : "频道详情与设置"}
                      aria-pressed={detailsOpen}
                      onClick={() => {
                        setDetailsOpen(v => !v)
                        setThread(null)
                        setActiveArtifactId(null)
                      }}
                    >
                      <Settings size={18} />
                    </button>
                  {compact && (showDock||hasProfile||hasRightPane) && <button type="button" className="raft-tool-btn"
                    aria-label={maximized==='chat'?'还原对话':'展开对话'} onClick={()=>setMaximized(v=>v==='chat'?null:'chat')}>
                    {maximized==='chat'?<Minimize2 size={18}/>:<Maximize2 size={18}/>}
                  </button>}
                </div>
              </div>

              {/* 1:1 Raft Channel Sub-Header Tabs: 聊天 | 任务 | 文件 */}
              {(!compact && nav.kind !== 'dm' || tab !== 'messages') && <div className="raft-subtabs" role="tablist" aria-label={channel.isDm ? '私信视图' : '频道视图'}>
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
              </div>}

              {tab === 'messages' && (
                <>
                  <div role="log" aria-label="消息" className="aw-messages raft-message-stream" ref={scrollRef} onScroll={e => {
                    const box = e.currentTarget
                    followMessages.current = isPinnedScroll() || box.scrollHeight - box.clientHeight - box.scrollTop < 48
                    if (followMessages.current) setHasUnreadBanner(false)
                    else if (compact && !channelBefore && !channelFocus) setHasUnreadBanner(true)
                  }}>
                    <AgentHistoryControls
                      before={synced ? view.channel?.before : undefined}
                      olderPage={Boolean(channelBefore || channelFocus)}
                      onOlder={before => setChannelCursor({ channel: activeChannelId, before })}
                      onLatest={() => setChannelCursor(undefined)}
                    />
                    {synced && !view.channel?.before && !!topLevel.length && <div className="raft-stream-origin">{compact?'消息的开头':'消息起点'}</div>}
                    {synced && !topLevel.length && dmAgent && <div className="dm-welcome">
                      <DMAvatar agent={dmAgent} large />
                      <h3>{dmAgent.name}</h3>
                      <span>@{dmAgent.handle} · {dmAgent.model || dmAgent.runtime}</span>
                      <p>{dmAgent.specialty || '直接发消息即可开始对话，无需 @ 提及。'}</p>
                    </div>}
                    {topLevel.map((m, index) => {
                      const date = formatActivityDateGroup(m.created)
                      const newDay = !index || date !== formatActivityDateGroup(topLevel[index - 1].created)
                      const replies = previews[m.id]?.messages || []
                      const replyCount = previews[m.id]?.count || 0
                      const sourceTasks=tasksBySource.get(m.id)||[]
                      const task=sourceTasks[0]
                      const artifact = m.artifactId ? (ws.artifacts || []).find(a => a.id === m.artifactId) : undefined
                      const runs = runsByThread.get(m.id) || []
                      return (
                        <React.Fragment key={m.id}>
                        {newDay && <div className="raft-date-divider"><span>{date}</span></div>}
                        <MessageRow
                          m={m}
                          {...messageActions(m, draftScope)}
                          author={author(m.author)}
                          grouped={compact && !newDay && m.kind==='message' && topLevel[index-1]?.kind==='message' && topLevel[index-1]?.author===m.author &&
                            !previews[topLevel[index-1].id] && !topLevel[index-1].taskId && Date.parse(m.created)-Date.parse(topLevel[index-1].created)<120000}
                          active={thread === m.id}
                          hasTask={Boolean(task)}
                          onReplyInThread={() => openLatestReplies(m.id)}
                          onConvertToTask={readOnlyDM ? undefined : () => void convertTask(m)}
                          onRecall={() => setRecallMessage(m)}
                        >
                          {compact && sourceTasks.map(t=><ConversationTaskCard key={t.id} task={t} count={counts?.discussion?.[t.id]} author={author} open={() => openTask(t)}/>)}
                          {!compact && sourceTasks.map(task => (
                            <button
                              type="button"
                              key={task.id} className={`aw-task-chip raft-task-pill ${task.status}`}
                              onClick={() => openTask(task)}
                            >
                              <span className={`raft-task-sq ${task.status}`} />
                              <strong>#{task.number}</strong>
                              <span>{task.title}</span>
                              {!!counts?.discussion?.[task.id] && <small aria-label={'任务里有 '+counts.discussion[task.id]+' 条讨论'}><MessageSquare size={12}/> {counts.discussion[task.id]}</small>}
                              <em>{STATUS_LABEL[task.status]}</em>
                              {task.assignee && (
                                <span className="raft-task-owner">
                                  {task.assignee === 'user' ? '@' + currentUser.handle : `@${agentById.get(task.assignee)?.handle || task.assignee}`}
                                </span>
                              )}
                            </button>
                          ))}

                          {/* 1:1 Raft Artifact Inline Card (03-artifact-beside-chat.png) */}
                          {artifact && (
                            <div className="raft-artifact-card" role="button" tabIndex={0}
                             onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();e.currentTarget.click()}}}
                             onClick={() => {if(channel.id!==artifact.channel)openConversation(artifact.channel);setActiveArtifactId(artifact.id)}}>
                              <div className="raft-artifact-preview">
                                <div className="raft-artifact-mini-sheet">
                                  <small>MYWORKSTATION · ARTIFACT</small>
                                  <strong>{artifact.title}</strong>
                                  <p>{artifact.summary}</p>
                                </div>
                              </div>
                              <div className="raft-artifact-footer">
                                <span className="raft-art-type-icon">{artifact.kind==='markdown'?'MD':artifact.kind.toUpperCase()}</span>
                                <div className="raft-art-meta">
                                  <strong>{artifact.title}</strong>
                                  <p>{artifact.summary}</p>
                                  <div className="raft-art-tags">
                                    <span className="raft-art-ch">{channel.id===artifact.channel?(channel.isDm?'@':'#')+channel.name:'来自其他会话'}</span>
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

                          {compact && replyCount>0 && <ReplyPreview preview={previews[m.id]} author={author} open={() => openLatestReplies(m.id)}/>}
                          {!compact && ((replies.length > 0 && m.kind === 'message') || runs.length > 0) && (
                            <div
                              className={`raft-thread-preview-box raft-inline-responses ${runs.length > 0 ? 'is-answering' : ''} ${replies.length === 0 && runs.length > 0 ? 'is-only-answering' : ''}`}
                              onClick={e => {
                                if (e.target instanceof Element && e.target.closest('a[href], button')) return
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
                                          <PixelAvatar color={ra.color} name={ra.name} avatarUrl={ag?.avatarUrl} avatarStyle={ag?.avatarStyle} isAgent={ra.isAgent} status={ra.status} small />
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
                                            {!r.recalled && !readOnlyDM && <button type="button" className="raft-hover-btn raft-quote-inline"
                                              title="引用回复" aria-label={`引用 ${ra.name} 的回复`}
                                              onClick={() => updateDraft(draftScope, { quoteId: r.id })}><Quote size={13} /></button>}
                                          </div>
                                          {!r.recalled && renderQuote(r.quoteId)}
                                          {r.recalled ? <span className="raft-recalled-message">消息已撤回</span> : r.content && <AgentMessageMarkdown content={r.content} inline />}
                                          <MessageAttachments message={r} />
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
                        </React.Fragment>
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
                          scrollToEnd()
                          setHasUnreadBanner(false)
                        }}
                      >
                        <span data-slot="message-list-jump-pill-content">↓  回到最新消息</span>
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

                  {/* Selection and permissions belong here. Run progress stays in the top bar. */}
                  <div data-slot="conversation-panel-footer" className="raft-conversation-panel-footer">
                    {!!selection.length && <div className="rc-selection"><strong>已选 {selection.length} 条消息</strong>
                      <button onClick={() => setForward(selection)}><Forward size={16}/>转发</button>
                      <button onClick={() => setSelection([])}>取消</button></div>}
                    <div data-testid="composer-notices" data-composer-notices="" className="composer-notices">
                      {compact&&<NotificationBanner open={()=>setNotifications('settings')}/>}
                    </div>
                    {readOnlyDM ? <div className="channel-readonly">此成员已{dmAgent ? '归档' : '删除'}，私信记录仍可查看。</div> : channel.archived || channel.left ? <div className="channel-readonly"><span>{channel.archived ? '此频道已归档，聊天记录仍可查看。' : '你已离开此频道。'}</span><button onClick={() => void act(() => agentApi('/channels/' + channel.id, channel.archived ? {archived:false} : {left:false}, 'PUT'))}>{channel.archived ? '取消归档' : '重新加入频道'}</button></div> : <Composer
                      key={draftScope}
                      voiceTrigger={voiceTrigger}
                      compact={compact}
                      agents={dmAgent ? [dmAgent] : ws.agents}
                      channelMembers={channel.isDm ? undefined : channel.members || []}
                      onInvite={channel.isDm ? undefined : id => act(() => agentApi('/channels/'+encodeURIComponent(channel.id),{addMember:id},'PUT'))}
                      value={draft.text}
                      quote={renderQuote(draft.quoteId, draftScope)}
                      files={draft.files}
                      onFilesChange={files => updateDraft(draftScope, { files })}
                      onChange={text => updateDraft(draftScope, { text })}
                      onSubmit={once => void send(undefined,undefined,undefined,once)}
                      notifyOnce={draft.notifyOnce}
                      onNotifyOnce={!channel.isDm && channel.visibility!=='private' ? notifyOnce=>updateDraft(draftScope,{notifyOnce}) : undefined}
                      sending={sending.has(draftScope) || retrying}
                      label={channel.isDm ? `发送消息至 @${channel.name}` : '多 Agent 群聊输入框'}
                      placeholder={`${draft.asTask ? (compact ? "作为任务发送至" : "作为任务发送消息至") : "发送消息至"} ${channel.isDm ? '@' : '#'}${channel.name}`}
                      asTask={draft.asTask}
                      onToggleAsTask={asTask => updateDraft(draftScope, { asTask })}
                      requireApproval={draft.requireApproval}
                      onToggleRequireApproval={requireApproval => updateDraft(draftScope, { requireApproval })}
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
                  key={channel.id}
                  files={view.files || []}
                  readOnly={readOnlyDM}
                  onJump={openMessageInChannel}
                  artifacts={(ws.artifacts || []).filter(a => a.channel === channel.id)}
                  channelName={(channel.isDm ? '@' : '#') + channel.name}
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

          {nav.kind==='drafts' && <DraftsView ws={ws} open={scope => {
            const [id,key] = scope.split('/')
            openConversation(id)
            if (key?.startsWith('task:')) openDock(key as DockKey,id)
            else if (key) openLatestReplies(key)
          }}/>}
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
                      <span className="aw-tag">{m.channel.startsWith('dm:') ? '@' : '#'}{channelById.get(m.channel)?.name || m.channel}</span>
                      <strong>{author(m.author).name}</strong>
                      <span className="aw-muted">{dayTime(m.created)}</span>
                    </div>
                    <p>{m.content}</p>
                    <MessageAttachments message={m} />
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
              <TaskBoard
                tasks={ws.tasks} counts={counts?.discussion}
                agents={ws.agents}
                channels={ws.channels.filter(c => !c.archived && !c.left)}
                runs={activeRuns}
                channelById={channelById}
                messageById={messageById}
                reconnecting={Boolean(syncError)}
                onOpen={openTask}
                onOpenRun={openThread}
                onStop={stopRun}
                onAct={(tid, body) => act(() => agentApi('/tasks/' + tid, body))}
                onCreate={createTask}
                author={author}
              />
          )}

          {nav.kind === 'activity' && !channel && (
            <div className="aw-empty rc-no-conversation" role="status"><MessageSquare size={30}/>没有打开的对话</div>
          )}

          {nav.kind === 'inbox' && (
            <InboxView
              items={ws.inbox}
              agents={ws.agents}
              tasks={ws.tasks}
              onIngest={body => act(() => agentApi('/inbox', body))}
              onAction={(id, body) => act(() => agentApi('/inbox/' + id, body))}
              onOpenTask={openTask}
            />
          )}

          {nav.kind === 'approvals' && (
            <ApprovalView
              tasks={ws.tasks}
              messages={ws.messages}
              agents={ws.agents}
              onOpen={openTask}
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
              onDM={openDM}
              mutate={mutate}
              renderDetail={agent => <AgentDetailContent ownerName={currentUser.name} key={agent.id}
                agent={agent} computer={computer}
                reminders={(ws.reminders||[]).filter(r=>r.agentId===agent.id)}
                traces={ws.traces.filter(t=>t.actor===agent.id)}
                onOpenDM={() => openDM(agent.id)}
                onSave={body=>act(()=>agentApi('/members/'+agent.id,body,'PUT'))}
                onLifecycle={body=>act(()=>agentApi('/members/'+agent.id+'/lifecycle',body))}
                onAddMemory={content=>act(()=>agentApi('/members/'+agent.id+'/memory',{content}))}
                onDeleteMemory={mid=>act(()=>agentApi('/members/'+agent.id+'/memory/'+mid,undefined,'DELETE'))}
                channelNames={channelById}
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
            <PaneSeparator width={rightPaneWidth} resize={updateRightPaneWidth} max={960} className="raft-pane-resizer"
              label="拖动调整右侧面板宽度" testId="right-pane-resizer"/>
            {showDetails && channel.isDm && channel.dmAgent ? (
              <DMDetails channel={channel} agent={dmAgent} sections={dmSections(ws.channels)} pins={view.pins || []}
                onClose={() => setDetailsOpen(false)} onJump={openMessageInChannel}
                onChange={patch => updateDM(channel.dmAgent!, patch)}
                onProfile={() => setProfile(channel.dmAgent!)}
                onTraces={() => { setDetailsOpen(false); if (compact) openDock('traces'); else setTab('traces') }} />
            ) : showDetails ? (
              <ChannelDetails manage={()=>showSettings(channel.id)} owner={currentUser} sections={dmSections(ws.channels)} pins={view.pins||[]} onJump={openMessageInChannel}
                onTraces={() => {setDetailsOpen(false);if (compact && conversation) openDock('traces');else setTab('traces')}}
                key={channel.id}
                channel={channel}
                agents={ws.agents}
                onClose={() => setDetailsOpen(false)}
                onSave={patch => act(() => agentApi('/channels/' + channel.id, patch, 'PUT'))}
                onDelete={() => setDeleteChannel(channel)}
                onOpenAgent={setProfile}
              />
            ) : activeArtifact ? (
              <ArtifactPanel key={activeArtifact.id} artifact={activeArtifact} ws={ws} author={author} refresh={refresh}
                onClose={()=>setActiveArtifactId(null)} jump={()=>{
                  openConversation(activeArtifact.channel)
                  if(activeArtifact.messageId)setChannelCursor({channel:activeArtifact.channel,focus:activeArtifact.thread||activeArtifact.messageId})
                  if(activeArtifact.thread){
                    setThread(activeArtifact.thread)
                    setThreadCursor({thread:activeArtifact.thread,focus:activeArtifact.messageId})
                  }
                }}/>
            ) : (
              showThread && (
                <ThreadPane
                  key={threadScope}
                  channel={channel}
                  root={view.thread?.root}
                  runs={(runsByThread.get(thread) || []).filter(r=>boardDiscussion?runDiscussion(r.job)===boardDiscussion:!runDiscussion(r.job))}
                  reconnecting={Boolean(syncError)}
                  replies={view.thread?.page?.messages || []}
                  replyCount={boardDiscussion ? counts?.discussion?.[boardDiscussion] || 0 : view.thread?.count || 0}
                  loading={!synced}
                  historyBefore={synced ? view.thread?.page?.before : undefined}
                  historyFocus={threadFocus}
                  olderPage={Boolean(threadBefore || threadFocus)}
                  onOlder={before => setThreadCursor({ thread, before })}
                  onLatest={() => setThreadCursor(undefined)}
                  task={ws.tasks.find(t => t.thread === thread && (boardDiscussion?t.id===boardDiscussion:nav.kind==='tasks'||!t.separate))}
                  compact={compact}
                  onSearch={() => {
                    searchInConversation(channel.id, boardDiscussion ? {discussion:boardDiscussion} : {thread})
                  }}
                  onAgent={setProfile}
                  linkedTask={ws.tasks.find(t=>t.id===view.thread?.root?.taskId)}
                  linkedCount={counts?.discussion?.[view.thread?.root?.taskId || '']}
                  onThreadAction={(action,agent) => act(() => agentApi('/messages/'+thread,{action,agent}))}
                  onExpand={() => setMaximized(maximized==='thread'?null:'thread')} expanded={maximized==='thread'}
                  onLocate={() => {setChannelCursor({channel:channel.id,focus:thread});setThread(null)}}
                  onLinkedTask={view.thread?.root?.taskId ? () => {
                    const t=ws.tasks.find(t => t.id===view.thread?.root?.taskId)
                    if(t) openTask(t)
                  } : undefined}
                  agents={ws.agents}
                  traces={ws.traces}
                  author={author}
                  onClose={() => setThread(null)}
                  onOpenSource={nav.kind === 'tasks' ? () => openThread({ channel: channel.id, thread }) : undefined}
                  readOnly={readOnlyDM || !!channel.left || !!channel.archived}
                  draft={getDraft(threadScope)}
                  quote={renderQuote(threadQuote, threadScope)}
                  messageActions={message => messageActions(message, threadScope)}
                  onDraft={patch => updateDraft(threadScope, patch)}
                  sending={sending.has(threadScope) || retrying}
                  onReply={() => void send(thread)}
                  onConvertToTask={() => view.thread?.root ? convertTask(view.thread.root):Promise.resolve(false)}
                  onTask={(tid, body) => act(() => agentApi('/tasks/' + tid, body))}
                  onStop={stopRun}
                  onRecall={setRecallMessage}
                />
              )
            )}
          </div>
        )}
      {profile && agentById.get(profile) && (
        <AgentProfileModal key={profile} ownerName={currentUser.name}
          panel={{tab:profileTab, select:selectProfileTab}}
          drawer={hasProfile ? {
            width:profileWidth,resize:updateProfileWidth,user:currentUser,channels:channelById,author,
            expanded:maximized==='profile',expand:()=>setMaximized(v=>v==='profile'?null:'profile'),close:()=>setProfile(null),
            sendDM:id=>send(undefined,undefined,id),sending:sending.has('dm:'+profile)||retrying,
            openTrace:trace=>{
              if(!trace.channel)return
              const task=trace.taskId && ws.tasks.find(t=>t.id===trace.taskId)
              setProfile(null)
              if (task && (!trace.thread || trace.discussion || !task.separate)) {
                openTask(task,trace.thread===task.thread ? trace.messageId : undefined)
                return
              }
              openConversation(trace.channel)
              if (trace.thread && trace.messageId) {
                setChannelCursor({channel:trace.channel,focus:trace.thread})
                setThread(trace.thread)
                setThreadCursor({thread:trace.thread,focus:trace.messageId})
              } else if (trace.messageId) {
                setChannelCursor({channel:trace.channel,focus:trace.messageId})
              }
            }
          } : undefined}
          agent={agentById.get(profile)!}
          computer={computer}
          reminders={(ws.reminders || []).filter(r => r.agentId === profile)}
          traces={ws.traces.filter(t => t.actor === profile || (
            (t.action==='handoff'||t.action==='assign') &&
            [profile,agentById.get(profile)!.handle].includes((t.output||'').replace(/^@/,''))
          ))}
          onClose={() => setProfile(null)}
          onOpenDM={() => openDM(profile)}
          onSave={body => act(() => agentApi('/members/' + profile, body, 'PUT'))}
          onLifecycle={body => act(() => agentApi('/members/' + profile + '/lifecycle', body))}
          onAddMemory={content => act(() => agentApi('/members/' + profile + '/memory', { content }))}
          onDeleteMemory={mid => act(() => agentApi('/members/' + profile + '/memory/' + mid, undefined, 'DELETE'))}
          channelNames={channelById}
          onDelete={w => act(() => agentApi('/members/' + profile + (w==='remove'?'?mode=delete':'?workspace=' + w), undefined, 'DELETE'))}
        />
      )}

        {showDock && dockKey && channel && <Dock width={dockWidth} resize={updateDockWidth} active={dockKey} tabs={dock.tabs} tasks={ws.tasks} open={key => openDock(key)} close={closeDock}
          expanded={maximized==='dock'} expand={() => setMaximized(maximized==='dock'?null:'dock')}>
          {dockKey==='board' && <ChannelTasks tasks={ws.tasks} channel={channel} author={author} open={openTask} create={startTask}
            readOnly={readOnlyDM || !!channel.archived || !!channel.left}/>}
          {dockKey==='traces' && <TraceList traces={ws.traces.filter(t => t.channel===channel.id)} tasks={ws.tasks} author={author}/>}
          {dockKey==='artifacts' && <ArtifactLibrary ws={ws} author={author} files={()=>openDock('files')}
            open={art=>{openConversation(art.channel);setActiveArtifactId(art.id)}}/>}
          {dockKey==='files' && <ChannelFilesView key={channel.id} files={view.files||[]} readOnly={readOnlyDM || !!channel.archived || !!channel.left}
            onJump={m=>{setDock(emptyDock);openMessageInChannel(m)}} artifacts={(ws.artifacts||[]).filter(a => a.channel===channel.id)}
            channelName={(channel.isDm?'@':'#')+channel.name} author={author}
            onOpenArtifact={id => {setActiveArtifactId(id);setMaximized(null);setDock(emptyDock)}}
            onCreateArtifact={body => act(() => agentApi('/artifacts',{...body,channel:channel.id}))}/>}
          {dockTask && <ThreadPane key={discussionScope} channel={channel} root={view.discussion?.root} compact={compact}
            runs={activeRuns.filter(r => (runDiscussion(r.job) || r.job.taskId)===dockTask.id)}
            reconnecting={!!syncError} replies={view.discussion?.page?.messages || []} replyCount={counts?.discussion?.[dockTask.id] ?? (dockTask.separate ? 0 : view.discussion?.count || 0)} loading={!synced}
            historyBefore={synced?view.discussion?.page?.before:undefined} historyFocus={dock.focus} olderPage={!!(dock.before||dock.focus)}
            onOlder={before => setDock(old=>({...old,before,focus:undefined}))} onLatest={() => setDock(old=>({...old,before:undefined,focus:undefined}))}
            onSearch={() => searchInConversation(channel.id, dockTask.separate ? {discussion:dockTask.id} : {thread:dockTask.thread})}
            onAgent={setProfile}
            task={dockTask} agents={ws.agents} traces={ws.traces} author={author} onClose={() => closeDock(dockKey)}
            onOpenSource={() => {
              setMaximized(null)
              if (tasksMode) openConversation(channel.id)
              setChannelCursor({channel:channel.id,focus:dockTask.thread})
              if (window.innerWidth<=1060) {
                setDock(emptyDock)
                setThread(null)
              }
            }}
            readOnly={readOnlyDM||!!channel.left||!!channel.archived} draft={getDraft(discussionScope)} quote={renderQuote(discussionQuote,discussionScope)}
            messageActions={m=>messageActions(m,discussionScope)} onDraft={patch=>updateDraft(discussionScope,patch)}
            sending={sending.has(discussionScope)||retrying} onReply={() => void send(dockTask.thread,dockTask)}
            onConvertToTask={() => Promise.resolve(false)} onTask={(tid,body)=>act(()=>agentApi('/tasks/'+tid,body))} onStop={stopRun} onRecall={setRecallMessage}/>}
        </Dock>}
      </div>
      {!!forward.length && <ForwardDialog ws={ws} author={author} messages={forward} close={() => setForward([])}
        onSend={(targets,note)=>act(()=>agentApi('/forward',{messages:forward.map(m=>m.id),targets,note}),()=>{setSelection([]);setForward([])})}/>}

      {/* 1:1 Raft Create Channel Dialog (02-create-channel-dialog.png) */}
      {newChannelModal && (
        <CreateChannelModal compact={compact} sections={dmSections(ws.channels)}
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
              openConversation(latest.channel.id)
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

      {newSibling&&<MemberModal title="从同一条消息再创建任务" onClose={()=>setNewSibling(undefined)}>
        <form className="rc-settings-form" onSubmit={ev=>{ev.preventDefault(); if(newSibling.title.trim())void convertTask(newSibling.source,newSibling)}}>
          <blockquote>{newSibling.source.content.slice(0,200)}</blockquote>
          <label>任务标题<input required autoFocus maxLength={160} placeholder="需要单独跟进的工作" value={newSibling.title}
            onChange={ev=>setNewSibling({...newSibling,title:ev.target.value})}/></label>
          <label>负责人<select value={newSibling.agent} onChange={ev=>setNewSibling({...newSibling,agent:ev.target.value})}>
            {!channelById.get(newSibling.source.channel)?.isDm&&<option value="user">我</option>}
            {ws.agents.filter(a=>!a.archived&&a.enabled&&channelById.get(newSibling.source.channel)?.members.includes(a.id)).map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
          </select></label>
          <small>新任务会有独立的讨论区，创建后可在任务里继续安排。</small>
          {error&&<p role="alert">{error}</p>}
          <footer><button type="button" onClick={()=>setNewSibling(undefined)}>取消</button><button className="aw-primary" disabled={!newSibling.title.trim()}>创建任务</button></footer>
        </form>
      </MemberModal>}
      {settingsRoom!==undefined&&<WorkspaceSettings ws={ws} initial={settingsRoom} close={()=>showSettings(undefined)} refresh={refresh}
        notifications={()=>{showSettings(undefined);setNotifications('settings')}}/>}
      {notifications&&<NotificationCenter ws={ws} settings={notifications==='settings'} close={()=>setNotifications(undefined)}
        save={body=>act(()=>agentApi('/notifications',body,'PUT'))}
        readAll={()=>act(()=>agentApi('/activity',{action:'read_all',through:Object.fromEntries([...ws.channels.map(c=>[c.id,(c.isDm?c.dmLatest:c.latestId)||'']),...(ws.artifacts||[]).filter(a=>a.unseen).map(a=>['artifact:'+a.id,a.noticedAt||a.updated])])}))}
        open={v=>{setNotifications(undefined);if(v==='activity')openHubPage(v);else titlePage(v)}}/>}
      {recallMessage && (
        <RecallMessageDialog
          root={!recallMessage.thread}
          onClose={() => setRecallMessage(null)}
          onConfirm={() => act(() => agentApi('/messages/' + recallMessage.id, { action: 'recall' }), () => setRecallMessage(null))}
        />
      )}

      {/* 1:1 Raft Global Search Overlay (10-search-results.png) */}
      {searchOpen && (
        <SearchModal threadFilter={searchScope.thread} discussionFilter={searchScope.discussion}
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
          onSelectChannel={c => openChat({ kind: 'channel', id: c.id })}
          onSelectAgent={a => openDM(a.id)}
          onSelectMessage={m => {
            if (m.discussion && m.taskId && searchScope.discussion === m.taskId && discussion === m.taskId) {
              setSearchOpen(false)
              setDock(prev => ({...prev, before:undefined, focus:m.id}))
            } else if (thread && searchScope.thread===thread && m.thread===thread) {
              setSearchOpen(false)
              setThreadCursor({thread,focus:m.id})
            } else openMessageInChannel(m)
          }}
          onSelectArtifact={a=>{setSearchOpen(false);openConversation(a.channel);setActiveArtifactId(a.id)}}
          onSelectTask={t => {
            setSearchOpen(false)
            openTask(t)
          }}
          onClose={() => {setSearchScope({});setSearchOpen(false)}}
        />
      )}
      {fileTarget&&<FileReview target={fileTarget} close={()=>setFileTarget(undefined)} open={m=>{
        refresh()
        openMessageInChannel(m)
      }}/>}
      </FileViewerContext.Provider>
    </div>
  )
}

function ChannelFilesView({
  files,
  readOnly,
  onJump,
  artifacts,
  channelName,
  author,
  onOpenArtifact,
  onCreateArtifact
}: {
  files: AgentMessage[]
  readOnly: boolean
  onJump: (message: AgentMessage) => void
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
        <ConversationFiles messages={files} author={author} onJump={onJump} />
        <div className="raft-files-bar">
          <span>{channelName} 中的交互式报告与版本化文件 ({artifacts.length})</span>
          {!readOnly && <button type="button" className="aw-primary" onClick={() => setCreating(v => !v)}>
            <Plus size={13} /> 发布新 Artifact
          </button>}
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
            <p data-slot="empty-state-title">{files.length ? '暂无 Artifact' : channelName.startsWith('@') ? '当前私信暂无文件' : '当前频道暂无文件'}</p>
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
