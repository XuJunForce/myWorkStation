import { useEffect, useId, useRef, useState } from 'react'
import { CircleAlert, Clock, Loader2, Square } from 'lucide-react'
import { PixelAvatar } from './AgentConversation'
import { agentPresence } from './agentPresence'
import type { Agent, AgentQueuedJob, AgentRun } from './agentWorkspaceApi'

function AgentRunElapsed({ since }: { since: string }) {
  const [clock, setClock] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const seconds = Math.max(0, Math.floor((clock - Date.parse(since)) / 1000))
  const elapsed = [Math.floor(seconds / 60), seconds % 60]
    .map(n => String(n).padStart(2, '0'))
    .join(':')
  return <span className="raft-run-elapsed">已用时 {elapsed}</span>
}

export function AgentRunStatus({ agent, job, reconnecting, inChat = false }: {
  agent: Agent; job: AgentQueuedJob; reconnecting: boolean; inChat?: boolean
}) {
  const offline = agent.status === 'disconnected'
  const uncertain = reconnecting || (offline && job.started)
  const since = job.started ? job.startedAt : job.queuedAt
  return (
    <span className="raft-run-status">
      <span className="raft-answering-pill" role="status">
        {uncertain ? <CircleAlert size={12} aria-hidden="true" /> : job.started ? (
          <Loader2 size={12} className="raft-run-spinner" aria-hidden="true" />
        ) : <Clock size={12} aria-hidden="true" />}
        {uncertain ? '状态待确认' : offline ? '等待设备' : job.started ? (inChat ? '正在回答…' : '执行中') : '排队中'}
      </span>
      {!reconnecting && !offline && since && <AgentRunElapsed key={since} since={since} />}
    </span>
  )
}

type RunDetailsProps = {
  runs: AgentRun[]
  reconnecting: boolean
  onStop: (id: string) => Promise<boolean>
  onNavigate?: (job: AgentQueuedJob) => void
  channelName?: (channel: string) => string
}

// The summary counts people, while the actions below each row apply to one
// job only. Keeping the disclosure keyed by person also survives queue updates.
function WorkingAgent({ agent, ...details }: RunDetailsProps & { agent: Agent }) {
  const [expanded, setExpanded] = useState(false)
  const id = useId()
  const job = details.runs.find(run => run.job.started)?.job || details.runs[0]?.job
  const status = agentPresence(agent, job, details.reconnecting)
  return <>
    <button type="button" className="rc-working-person" aria-expanded={expanded}
      aria-controls={expanded ? id : undefined} onClick={() => setExpanded(v => !v)}
      title={expanded ? '收起运行详情' : '查看运行详情'}>
      <PixelAvatar {...agent} isAgent status={status.state}/>
      <span><strong>{agent.name}</strong><small>{status.text}</small></span>
    </button>
    {expanded && <div id={id} className="rc-person-runs" role="region" aria-label={agent.name + ' 的运行详情'}>
      <AgentRunCards {...details} grouped/>
    </div>}
  </>
}

export function WorkingAgents({ agents, onNavigate, ...details }: RunDetailsProps & { agents: Agent[] }) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const panelId = useId()
  function dismiss() {
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
  }
  useEffect(() => {
    if (!open) return
    const outside = (event: Event) => {
      const target = event.target
      if (target instanceof Node && !panel.current?.contains(target) && !trigger.current?.contains(target)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      dismiss()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside, true)
    window.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside, true)
      window.removeEventListener('keydown', escape, true)
    }
  }, [open])
  const byAgent = new Map<string, AgentRun[]>()
  if (open) for (const run of details.runs) {
    const list = byAgent.get(run.agent.id)
    if (list) list.push(run)
    else byAgent.set(run.agent.id, [run])
  }
  const waiting = agents.filter(a => a.status === 'disconnected').length
  const heading = !waiting ? '工作中' : waiting === agents.length ? '等待设备' : '工作中与等待设备'
  const label = waiting && waiting < agents.length
    ? `${agents.length - waiting} 个 Agent 工作中，${waiting} 个等待设备`
    : `${agents.length} 个 Agent ${heading}`
  return <div className="rc-presence-anchor">
    <button ref={trigger} type="button" className="rc-presence" title={waiting ? '查看工作和设备状态' : '查看正在工作的 Agent'}
      data-testid="working-now-summary" aria-haspopup="dialog"
      aria-label={label} aria-expanded={open}
      aria-controls={open ? panelId : undefined} onClick={() => setOpen(v => !v)}>
      <span className="rc-agent-stack" aria-hidden="true">
        {agents.slice(0, 3).map(agent => <PixelAvatar key={agent.id} {...agent} isAgent small status={undefined}/>)}
      </span>
      {agents.length}
    </button>
    {open && <div ref={panel} id={panelId} className="rc-running rc-global-runs" role="dialog" aria-label={heading}>
      <header>{heading}</header>
      {agents.map(agent => <WorkingAgent key={agent.id} {...details} agent={agent}
        runs={byAgent.get(agent.id) || []} onNavigate={job => { setOpen(false); onNavigate?.(job) }}/>)}
    </div>}
  </div>
}

export function AgentRunCards({ runs, reconnecting, onStop, onNavigate, channelName, grouped }: RunDetailsProps & { grouped?: boolean }) {
  if (!runs.length) return null
  return (
    <div className="raft-agent-answering-list">
      {runs.map(({ agent, job }) => (
        <div key={job.id} className="raft-agent-answering-card">
          {!grouped && <PixelAvatar {...agent} isAgent status={agent.status === 'disconnected' ? agent.status : job.started && !reconnecting ? 'working' : undefined} small />}
          <div className="raft-answering-head">
            {!grouped && <strong className="raft-inline-author">{agent.name}</strong>}
            <span className="raft-inline-agent-tag">{channelName ? channelName(job.channel) : '@'+agent.handle} · {agent.model || agent.runtime}</span>
            <AgentRunStatus agent={agent} job={job} reconnecting={reconnecting} inChat />
            {onNavigate && <button type="button" className="rc-run-open" onClick={() => onNavigate(job)}>
              {job.taskId ? '查看任务' : '查看消息'}
            </button>}
            <button type="button" className="raft-run-stop" disabled={reconnecting} onClick={e => {
              e.stopPropagation()
              void onStop(job.id)
            }}>
              <Square size={12} /> {job.taskId ? '暂停任务' : '停止本轮回复'}
            </button>
          </div>
        </div>
      ))}
    </div>
  )
}
