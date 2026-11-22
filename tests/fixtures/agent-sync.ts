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
    jobs: workspace.messages
  }
  return route.fulfill({ json: Object.fromEntries(Object.entries(values).map(([name, data]) => [name, { key: name, data }])) })
}
