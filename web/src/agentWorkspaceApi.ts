import type { HumanMember, Invitation, InviteLink } from './MembersView'

export type AgentMemory = { id: string; content: string; source: 'agent' | 'human' | 'feedback'; created: string }
export type Agent = {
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
  status: 'idle' | 'working' | 'error' | 'stopped'
  activity?: string
  activeThread?: string
  lastActive?: string
  created?: string
  runs: number
  queue: number
}
export type AgentChannel = {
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
  members: string[]
  created: string
}
export type AgentMessage = {
  id: string
  channel: string
  thread?: string
  author: string
  kind: 'message' | 'system' | 'handoff' | 'approval' | 'error'
  content: string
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
  approval?: { state: 'pending' | 'approved' | 'rejected'; reason: string; note?: string; requested: string; decided?: string }
  hops: number
  handoffs: string[]
  created: string
  updated: string
}
export type ArtifactComment = {
  id: string
  author: string
  anchor?: string
  content: string
  created: string
}
export type AgentArtifact = {
  id: string
  channel: string
  thread?: string
  messageId?: string
  title: string
  kind: 'html' | 'markdown'
  summary: string
  content: string
  version: number
  author: string
  comments: ArtifactComment[]
  created: string
  updated: string
}
export type AgentReminder = {
  id: string
  agentId: string
  channel: string
  thread?: string
  note: string
  schedule: string
  status: 'active' | 'fired' | 'canceled'
  created: string
}
export type AgentTrace = {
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
export type AgentWorkspace = {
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

export type AgentMutationResult = { credential?: string; agent?: Agent; channel?: AgentChannel; message?: AgentMessage }
export type AgentMessagePage = { messages?: AgentMessage[] | null; before?: string }
export type AgentReplyPreview = { count: number; messages: AgentMessage[] }
export type AgentSearchMessage = AgentMessage & { archived?: boolean; hasReplies?: boolean }
export type AgentSearchResult = { messages: AgentSearchMessage[]; total: number }
export type AgentView = {
  workspace: AgentWorkspace
  agents: Agent[]
  tasks: AgentTask[] | null
  queue: AgentQueuedJob[] | null
  artifacts: AgentArtifact[] | null
  reminders: AgentReminder[] | null
  computer: ComputerInfo
  status: { busy: boolean; savePending: boolean }
  counts: { inbox: number; saved: number; channel: Record<string, number>; latest: Record<string, string> }
  channel: AgentMessagePage
  previews: Record<string, AgentReplyPreview>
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

export async function agentApi(path: string, body?: unknown, method?: string): Promise<AgentMutationResult> {
  const response = await fetch('/api/agents' + path, {
    method: method || 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Agent-View': 'compact' },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  return readAgentResponse(response)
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
