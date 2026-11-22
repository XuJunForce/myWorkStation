import { useEffect, useState } from 'react'
import { CircleAlert, Clock, Loader2, Square } from 'lucide-react'
import { PixelAvatar } from './AgentConversation'
import type { AgentQueuedJob, AgentRun } from './agentWorkspaceApi'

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

export function AgentRunStatus({ job, reconnecting, inChat = false }: { job: AgentQueuedJob; reconnecting: boolean; inChat?: boolean }) {
  const since = job.started ? job.startedAt : job.queuedAt
  return (
    <span className="raft-run-status">
      <span className="raft-answering-pill" role="status">
        {reconnecting ? <CircleAlert size={12} aria-hidden="true" /> : job.started ? (
          <Loader2 size={12} className="raft-run-spinner" aria-hidden="true" />
        ) : <Clock size={12} aria-hidden="true" />}
        {reconnecting ? '状态待确认' : job.started ? (inChat ? '正在回答…' : '执行中') : '排队中'}
      </span>
      {!reconnecting && since && <AgentRunElapsed key={since} since={since} />}
    </span>
  )
}

export function AgentRunCards({ runs, reconnecting, onStop }: {
  runs: AgentRun[]
  reconnecting: boolean
  onStop: (id: string) => Promise<boolean>
}) {
  if (!runs.length) return null
  return (
    <div className="raft-agent-answering-list">
      {runs.map(({ agent, job }) => (
        <div key={job.id} className="raft-agent-answering-card">
          <PixelAvatar color={agent.color} name={agent.name} isAgent status={job.started && !reconnecting ? 'working' : undefined} small />
          <div className="raft-answering-head">
            <strong className="raft-inline-author">{agent.name}</strong>
            <span className="raft-inline-agent-tag">@{agent.handle} · {agent.model || agent.runtime}</span>
            <AgentRunStatus job={job} reconnecting={reconnecting} inChat />
            <button type="button" className="raft-run-stop" onClick={e => {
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
