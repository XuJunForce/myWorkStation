import type { Agent, AgentQueuedJob, AgentRun } from './agentWorkspaceApi'
import { dayTime } from './agentWorkspaceLabels'

// One badge per person. Their running turn takes precedence over later
// messages in their queue, but the detail popover keeps every job accessible.
export function jobsByAgent(runs: AgentRun[]) {
  const jobs = new Map<string, AgentQueuedJob>()
  for (const { agent, job } of runs) {
    if (!jobs.has(agent.id) || job.started) jobs.set(agent.id, job)
  }
  return jobs
}

// The external polling endpoint updates lastActive. A gap is a connectivity
// state and must never turn a stopped agent into a failed one.
const contactWindow = 5 * 60_000
export function displayPresence(agent:Agent,now=Date.now()):Agent {
  if (agent.archived || !agent.enabled || agent.status === 'stopped') return agent
  // A paired computer being off is distinct from an overdue external heartbeat.
  if (agent.workerId && agent.workerState && agent.workerState !== 'online') {
    return { ...agent, status: 'disconnected' }
  }
  if (agent.runtime !== 'external' || agent.status !== 'idle' || !agent.lastActive) return agent
  const seen = Date.parse(agent.lastActive)
  return Number.isFinite(seen) && now - seen < contactWindow ? agent : { ...agent, status: 'offline' }
}
type Presence = {
  state: Agent['status']
  text: string
}

export function agentPresence(agent: Agent, job?: AgentQueuedJob, reconnecting = false): Presence {
  if (agent.archived) return { state: 'stopped', text: '已归档' }
  if (!agent.enabled || agent.status === 'stopped') return { state: 'stopped', text: '已停止' }
  if (reconnecting) return { state: 'stopped', text: '状态待确认' }
  const current = displayPresence(agent)
  if (current.status === 'disconnected') {
    const text=agent.workerState==='unavailable'?'设备缺少 Codex CLI':'配对设备离线'
    const pending=job||agent.queue>0
    return {state:'disconnected',text:text+(pending?(job?.started?' · 等待确认':' · 已排队'):'')}
  }
  if (job || agent.status === 'working' || agent.queue > 0) {
    // A direct text message has been accepted by the service. Only show
    // that acknowledgement for its own conversation, never for a task or
    // for work in another channel. The run details distinguish queue/start.
    const direct = job && job.channel === 'dm:' + agent.id && !job.taskId &&
      (!job.trigger || job.trigger === job.thread)
    return { state: 'working', text: direct ? 'Message received' :
      (job ? job.started : agent.status === 'working') ? '工作中…' : '排队中' }
  }
  if (agent.status === 'error') return { state: 'error', text: agent.lastError||'上次运行异常' }
  if (current.status === 'offline') return {state:'offline',text:'久未联系'+(agent.lastActive?' · '+dayTime(agent.lastActive):'')}
  if (agent.runtime === 'external') return agent.lastActive
    ? { state: 'idle', text: '最近活跃 ' + dayTime(agent.lastActive) }
    : { state: 'stopped', text: '等待连接' }
  return { state: 'idle', text: '在线' }
}
