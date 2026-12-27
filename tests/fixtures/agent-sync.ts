import type { Route } from '@playwright/test'

type Message = { id: string; channel: string; thread?: string; created: string; saved?: boolean }
type Workspace = {
  agents: unknown[]
  channels: unknown[]
  messages: Message[]
  pendingJobs?: unknown[]
  tasks: unknown[]
  traces: unknown[]
  inbox: unknown[]
}

export function fulfillAgentSync(route: Route, snapshot: { workspace: Workspace; computer?: unknown; busy: boolean }) {
  const { workspace, computer, busy } = snapshot
  const params = new URL(route.request().url()).searchParams
  const channel = params.get('channel')
  const thread = params.get('thread')
  const roots = workspace.messages.filter(m => m.channel === channel && !m.thread)
  const previews = Object.fromEntries(roots.map(root => {
    const messages = workspace.messages.filter(m => m.thread === root.id)
    return [root.id, { count: messages.length, messages: messages.slice(-3) }]
  }))
  const replies = workspace.messages.filter(m => m.channel === channel && m.thread === thread)
  const mode = params.get('mode')
  const filter = params.get('filter')
  const activityMessages = mode === 'activity'
    ? workspace.messages.filter((m: any) => {
        if (filter === 'mentions') return (m.mentions && m.mentions.length > 0) || (typeof m.content === 'string' && m.content.includes('@'))
        if (filter === 'pinned') return Boolean(m.pinned)
        if (filter === 'saved') return Boolean(m.saved)
        if (filter === 'artifacts') return Boolean(m.artifactId)
        if (filter === 'unread') return Boolean(m.taskId || m.kind === 'approval' || m.kind === 'handoff' || m.author !== 'user')
        return true
      })
    : mode === 'saved'
      ? workspace.messages.filter(m => m.saved)
      : undefined
  const activity = mode === 'activity' ? workspace.channels.flatMap((ch: any) => {
    const latest: any = activityMessages?.findLast(m => m.channel === ch.id && !m.thread)
    return latest ? [{
      kind: ch.isDm ? 'dm' : 'channel', channel: ch.id, title: ch.name,
      message: latest.id, author: latest.author, snippet: latest.content, created: latest.created
    }] : []
  }) : undefined
  const values = {
    workspace,
    agents: workspace.agents,
    tasks: workspace.tasks,
    queue: workspace.pendingJobs,
    computer,
    status: { busy, savePending: false },
    counts: { inbox: 0, saved: 0, channel: {}, latest: {} },
    channel: { messages: roots },
    previews,
    thread: thread ? { root: roots.find(m => m.id === thread), count: replies.length, page: { messages: replies } } : {},
    traces: workspace.traces,
    jobs: workspace.messages,
    ...(activity ? { activity } : activityMessages ? { messages: activityMessages } : {})
  }
  return route.fulfill({ json: Object.fromEntries(Object.entries(values).map(([name, data]) => [name, { key: name, data }])) })
}
