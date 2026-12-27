import type { HumanMember, Invitation, InviteLink } from './MembersView'

export type AgentMemory = { id: string; content: string; source: 'agent' | 'human' | 'feedback'; created: string }
export type Agent = {
 workerId?: string
 workerState?: string
 avatarStyle?: string
 avatarUrl?: string
 runtimeCommand?: string
 reasoning?: string
 fastMode?: boolean
 env?: Record<string, string>
 creator?: string
  id: string
  name: string
  handle: string
  color: string
  runtime: string
  model?: string
  role?: 'Member' | 'Admin'
  computer?: string
  command: string
  specialty: string
  persona: string
  memory: AgentMemory[]
  memoryMd?: string
  notes?: Record<string, string>
  enabled: boolean
  archived?: boolean
  status: 'idle' | 'working' | 'error' | 'stopped' | 'offline' | 'disconnected'
  lastError?: string
  activity?: string
  activeThread?: string
  lastActive?: string
  created?: string
  runs: number
  queue: number
}
export type AgentChannel = {
  botWorker?:{source:string;base:string;removed?:boolean}
  people?:string[]
  allowMentions?:boolean
  managers?:string[]
  wakeMode?:'selective'|'all'|'mentions'
  id: string
  name: string
  topic: string
  workspacePath?: string
  archived?: boolean
  left?: boolean
  notification?: string
  collapseLong?: boolean
  visibility?: 'public' | 'private'
  pinned?: boolean
  isDm?: boolean
  dmAgent?: string
  dmHidden?: boolean
  dmSection?: string
  section?: string
  unread?: number
  latestId?: string
  dmUnread?: number
  alertUnread?: number
  dmLatest?: string
  members: string[]
  created: string
}
export type AgentAttachment = { id: string; name: string; type: string; size: number }
export type ReviewPoint = {kind:'text'|'rows'|'lines'|'page'|'file'|'region'|'time'|'element';quote?:string;start?:number;end?:number;page?:number;sheet?:number;seconds?:number;region?:number[]}
export type FileReference = {message:string;file:string;label:string;point:ReviewPoint}
export type AgentMessage = {
  botExternal?: boolean
  appCard?:{id:string;agent:string;tool:string;name:string;state:string}
  reference?: FileReference
  notifyOnce?:string[]
  id: string
  channel: string
  thread?: string
  quoteId?: string
  timeline?: boolean
  replyTo?: string
  readers?: string[]
  followers?: string[]
  following?: boolean
  discussion?: boolean
  forwardedBy?: string
  handoffReason?: string
  changesRequested?: boolean
  returnToSender?: boolean
  handedBack?: boolean
  author: string
  kind: 'message' | 'system' | 'handoff' | 'approval' | 'error'
  content: string
  attachments?: AgentAttachment[]
  mentions?: string[]
  taskId?: string
  artifactId?: string
  reactions?: Record<string, string[]>
  saved?: boolean
  pinned?: boolean
  recalled?: string
  created: string
}
export type TaskStatus = 'todo' | 'in_progress' | 'waiting' | 'paused' | 'blocked' | 'in_review' | 'done' | 'closed'
export type CreateAgentTask = {
  requestId: string
  channel: string
  title: string
  description: string
  status: 'todo' | 'in_progress' | 'paused'
  assignee: string
  requireApproval: boolean
}
export type AgentTask = {
  separate?: boolean
  followers?: string[]
  id: string
  number: number
  parentTaskId?: string
  pausedBy?: string
  requestedAgent?: string
  lockAssignee?: boolean
  result?: string
  revision?: number
  takeover?: { agent: string; reason: string; revision: number; requested: string }
  channel: string
  thread: string
  title: string
  description: string
  status: TaskStatus
  assignee: string
  createdBy: string
  source: string
  requireApproval: boolean
  followed?: boolean
  approval?: { question?:boolean; choices?:string[]; requester?: string; state: 'pending' | 'approved' | 'rejected' | 'answered'; reason: string; note?: string; requested: string; decided?: string }
  hops: number
  handoffs: string[]
  created: string
  updated: string
}
export type ArtifactComment = {
  attachments?:AgentAttachment[]
  parent?:string;version?:number;point?:ReviewPoint;messageId?:string;resolved?:string;resolver?:string
  id: string
  author: string
  anchor?: string
  content: string
  created: string
}
export type AgentArtifact = {
  final?:boolean;followed?:boolean;pinned?:boolean;shared?:boolean;scope?:'channel'|'workspace';readVersion?:number;unseen?:boolean;noticedAt?:string
  id: string
  channel: string
  thread?: string
  messageId?: string
  title: string
  kind: 'html' | 'markdown' | 'text' | 'code' | 'csv'
  summary: string
  content: string
  version: number
  author: string
  comments: ArtifactComment[]
  created: string
  updated: string
}
export type AgentReminder = {
  nextAt?:string
  repeat?:boolean
  anchor?:string
  discussion?:string
  id: string
  agentId: string
  channel: string
  thread?: string
  note: string
  schedule: string
  status: 'active' | 'fired' | 'canceled' | 'invalid'
  created: string
}
export type AgentTrace = {
  thread?: string
  discussion?: boolean
  execution?: 'cli' | 'custom' | 'mock'
  imageCount?: number
  triggerId?: string
  runtime?: string
  model?: string
  reasoning?: string
  id: string
  taskId?: string
  messageId?: string
  channel?: string
  actor: string
  action: string
  input?: string
  output?: string
  reason?: string
  error?: string
  durationMs?: number
  created: string
}
export type InboxItem = {
  id: string
  source: 'doc_comment' | 'monitor_alert' | 'document' | 'manual'
  title: string
  body: string
  ref?: string
  category: string
  suggestedAgent: string
  reason: string
  status: 'new' | 'routed' | 'dismissed'
  taskId?: string
  created: string
}
export type RuntimeProbe = {
  id: string
  name: string
  command: string
  installed: boolean
  path?: string
}
export type ComputerInfo = {
  id: string
  name: string
  slug: string
  description?: string
  diskUsedPercent?: number
  memoryUsedPercent?: number
  hostname?: string
  os: string
  version: string
  status: string
  workdir: string
  created: string
  detectedRuntimes: RuntimeProbe[]
}
export type AgentQueuedJob = {
  contextTask?: string
  id: string
  agent: string
  channel: string
  thread: string
  taskId?: string
  trigger?: string
  request: string
  started: boolean
  queuedAt?: string
  startedAt?: string
}
export type AgentRun = { job: AgentQueuedJob; agent: Agent }
export type NotificationPrefs = {level?:'all'|'mentions'|'none'; paused?:boolean; quiet?:boolean; from?:string; to?:string; timezone?:string; hidePreview?:boolean; sound?:boolean}
export type WorkspacePreferences = {greeter?:string;introduce?:boolean;allowContext?:boolean;name?:string; avatar?:string; notifications?:NotificationPrefs; hideAll?:boolean; welcome?:string; agreement?:string}
export type AgentWorkspace = {
 bots?:import('./bots/api').BotSpace
 activityDone?:Record<string,string>
 preferences?:WorkspacePreferences
 formerAgents?: { id: string; name: string; handle: string; color: string }[]
 pendingJobs?: AgentQueuedJob[]
 humans: HumanMember[]
 invitations: Invitation[]
 inviteLink?: InviteLink
  nextTaskNum?: number
  agents: Agent[]
  channels: AgentChannel[]
  messages: AgentMessage[]
  tasks: AgentTask[]
  artifacts?: AgentArtifact[]
  reminders?: AgentReminder[]
  traces: AgentTrace[]
  inbox: InboxItem[]
}

export type AgentMutationResult = { link?:string; artifact?:AgentArtifact; task?: AgentTask; credential?: string; agent?: Agent; channel?: AgentChannel; message?: AgentMessage }
export type AgentMessagePage = { messages?: AgentMessage[] | null; before?: string }
export type AgentReplyPreview = { count: number; messages: AgentMessage[] }
export type AgentSearchMessage = AgentMessage & { archived?: boolean; hasReplies?: boolean }
export type AgentSearchResult = { messages: AgentSearchMessage[]; total: number }
export type AgentActivityRow = {
  kind:'channel'|'dm'|'thread'|'task'|'artifact'
  artifactId?:string
  channel:string
  thread?:string
  taskId?:string
  title:string
  message:string
  author:string
  snippet:string
  created:string
  unread?:boolean
}
export type AgentView = {
  activity: AgentActivityRow[]
  workspace: AgentWorkspace
  agents: Agent[]
  tasks: AgentTask[] | null
  queue: AgentQueuedJob[] | null
  artifacts: AgentArtifact[] | null
  reminders: AgentReminder[] | null
  computer: ComputerInfo
  status: { busy: boolean; savePending: boolean }
  counts: { discussion?: Record<string, number>; inbox: number; saved: number; channel: Record<string, number>; latest: Record<string, string> }
  channel: AgentMessagePage
  files: AgentMessage[] | null
  pins: AgentMessage[] | null
  quotes: Record<string, AgentMessage>
  previews: Record<string, AgentReplyPreview>
  discussion: { root?: AgentMessage; page?: AgentMessagePage; count?: number }
  thread: { root?: AgentMessage; page?: AgentMessagePage; count?: number }
  traces: AgentTrace[] | null
  inbox: InboxItem[] | null
  messages: AgentMessage[] | null
  jobs: AgentMessage[] | null
}
export type AgentSections = { [K in keyof AgentView]?: { key: string; data: AgentView[K] } }

export class AgentRequestError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message)
  }
}

export async function readAgentResponse<T>(response: Response): Promise<T> {
  let data: unknown
  try {
    data = await response.json()
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    throw new AgentRequestError(`服务响应格式异常 (HTTP ${response.status})`)
  }
  if (!response.ok || !data) {
    const failure = data as { error?: string; code?: string } | null
    throw new AgentRequestError(failure?.error || '请求失败', failure?.code)
  }
  return data as T
}

export async function agentApi(path: string, body?: unknown, method?: string, options?: Pick<RequestInit, 'keepalive'>): Promise<AgentMutationResult> {
  const response = await fetch('/api/agents' + path, {
    method: method || 'POST',
    keepalive: options?.keepalive,
    headers: { 'Content-Type': 'application/json', 'X-Agent-View': 'compact' },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  return readAgentResponse(response)
}

export async function sendAgentMessage(message: {
  channel: string; content: string; reference?:FileReference; notifyOnce?: string[]; thread?: string; timeline?: boolean; discussion?: string; quoteId?: string; asTask?: boolean; requireApproval?: boolean
}, files: File[]) {
  if (!files.length) return agentApi('/messages', message)
  const body = new FormData()
  body.append('message', JSON.stringify(message))
  for (const file of files) body.append('file', file, file.name || '附件')
  const response = await fetch('/api/agents/messages', {
    method: 'POST', headers: { 'X-Agent-View': 'compact' }, body
  })
  return readAgentResponse<AgentMutationResult>(response)
}

export async function ingestToAgentInbox(item: { source: InboxItem['source']; title: string; body: string; ref?: string; autoRoute?: boolean }) {
  return agentApi('/inbox', item)
}

export async function fetchAgents(): Promise<Agent[]> {
  const response = await fetch('/api/agents/sync?directory=1', { cache: 'no-store' })
  const sections = await readAgentResponse<AgentSections>(response)
  return sections.agents?.data || []
}

export async function searchAgentHistory(params: URLSearchParams, signal: AbortSignal): Promise<AgentSearchResult> {
  const response = await fetch('/api/agents/search?' + params.toString(), { cache: 'no-store', signal })
  return readAgentResponse(response)
}
