import { useRef, useState } from 'react'
import {
  readAgentResponse,
  type Agent,
  type AgentChannel,
  type AgentMutationResult,
  type AgentTask,
  type AgentWorkspace,
} from '../agentWorkspaceApi'

export const root = '/api/bots'
export const providers = {
  webhook: 'Webhook',
  github: 'GitHub',
  slack: 'Slack',
  linear: 'Linear',
  telegram: 'Telegram',
  feishu: '飞书',
  lark: 'Lark',
}
export type Provider = keyof typeof providers
export type BotRule = {
  routine?: 'look' | 'memory'
  id: string
  name: string
  kind: 'schedule' | Provider
  channel: string
  prompt: string
  schedule?: string
  timezone?: string
  enabled: boolean
  connected?: boolean
  reply?: boolean
  event?: string
  repository?: string
  allowed?: string[]
  filter?: string
  nextAt?: string
  lastAt?: string
  error?: string
}
export type BotRun = {
  id: string
  name: string
  kind: string
  rule: string
  channel: string
  created: string
  finished?: string
  status: string
  error?: string
  reply?: string
  delivery?: string
}
export type BotSpace = { disabled?: boolean; folders?: string[]; profiles: Record<string, BotProfile> }
export type BotSuggestion = { id: string; title: string; description: string; created: string }
export type BotProfile = {
  suggestions?: BotSuggestion[]
  memoryDraft?: { id: string; content: string; created: string }
  icon?: string
  folder?: string
  pinned?: boolean
  template?: string
  canUndo?: boolean
  rules?: BotRule[]
  runs?: BotRun[]
}
export type Bots = AgentWorkspace & { bots: BotSpace }
export type BotResult = AgentMutationResult & { rule?: BotRule; run?: BotRun; times?: string[] }
export type Tab = 'home' | 'rules' | 'connectors' | 'chats' | 'people' | 'files'
export type Navigation = {
  draft?: string
  bot?: string
  chat?: string
  tab?: Tab
  item?: string
  focus?: string
  page?: 'gallery' | 'needs' | 'automations' | 'archive'
}
export type Navigate = (nav: Navigation, replace?: boolean) => void
export type BotContext = {
  ws: Bots
  bot: Agent
  profile: BotProfile
  chat: AgentChannel
  go: Navigate
  refresh: () => void
}
export const home = (id: string) => 'dm:' + id
export function chatName(ch?: AgentChannel) {
  if (!ch) return '会话不可用'
  return ch.id.startsWith('dm:') ? '主聊天' : ch.name
}
export const runtimeNames: Record<string, string> = {
  codex: 'Codex CLI',
  claude: 'Claude Code',
  deepseek: 'DeepSeek Harness',
  doubao: 'Doubao CLI',
  hermes: 'Hermes Agent',
}
export const currentTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai'
export function formatDate(value?: string, full = false) {
  if (!value) return ''
  const date = new Date(value)
  if (!isFinite(date.getTime())) return ''
  return new Intl.DateTimeFormat('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    ...(full ? { year: 'numeric' } : {}),
  }).format(date)
}
export function related(t: AgentTask, id: string) {
  return [t.assignee, t.requestedAgent, t.createdBy, t.approval?.requester].includes(id) || t.channel === home(id)
}
export function needsYou(t: AgentTask) {
  return t.status === 'in_review' && t.approval?.state === 'pending'
}
export function owner(ws: Bots, ch?: AgentChannel, prefer?: string) {
  if (ch?.dmAgent) return ch.dmAgent
  const active = (id: string) => ws.agents.some((a) => a.id === id && !a.archived)
  return (
    (prefer && ch?.members?.includes(prefer) && active(prefer) ? prefer : ch?.members?.find(active)) || ch?.members?.[0]
  )
}

export async function botApi<T = BotResult>(path: string, body?: unknown, method = 'POST', signal?: AbortSignal) {
  const binary = body instanceof FormData || body instanceof File
  const response = await fetch(root + path, {
    signal,
    method,
    cache: 'no-store',
    headers: binary ? { 'X-Agent-View': 'compact' } : { 'Content-Type': 'application/json', 'X-Agent-View': 'compact' },
    body: binary ? body : body === undefined ? undefined : JSON.stringify(body),
  })
  return readAgentResponse<T>(response)
}

export function useBotAction(refresh: () => void) {
  const lock = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function run(path: string, body?: unknown, method?: string) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      const res = await botApi(path, body, method)
      refresh()
      return res
    } catch (err) {
      setError((err as Error).message)
      refresh()
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  return { busy, error, setError, run }
}
export function createMessage(body: object, files: File[]) {
  if (!files.length) return body
  const data = new FormData()
  data.append('message', JSON.stringify(body))
  for (const file of files) data.append('file', file, file.name || '附件')
  return data
}
export function attachmentURL(message: string, file: string) {
  return root + '/messages/' + encodeURIComponent(message) + '/attachments/' + encodeURIComponent(file)
}
export const memberPath = (id: string) => '/members/' + encodeURIComponent(id)
export function downloadText(text: string, name: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export const activityLabels: Record<string, string> = {
  run: '运行',
  silent: '无需回复',
  bot_ask: '提问',
  bot_answer: '已回答',
  receive: '收到消息',
  complete: '已完成',
  create_task: '创建任务',
  edit_task: '编辑任务',
  claim: '认领',
  assign: '指派',
  handoff: '转交',
  status: '状态更新',
  wait_children: '等待子任务',
  request_approval: '等待确认',
  approve: '通过',
  reject: '要求修改',
  bot_trigger: '触发自动化',
  bot_rule: '管理自动化',
  bot_file: '更新文件',
  memory: '更新记忆',
  interrupted: '运行中断',
  stop_run: '停止运行',
  stale_job: '跳过旧任务',
  stale_result: '跳过旧结果',
  dispatch_rejected: '未执行',
}

export const taskLabels = {
  todo: '计划中',
  in_progress: '进行中',
  waiting: '等待中',
  paused: '已暂停',
  blocked: '受阻',
  in_review: '需要你',
  done: '已完成',
  closed: '已关闭',
}
export const taskTitle = (t: AgentTask) => t.title || t.description.slice(0, 60) || '任务 #' + t.number
