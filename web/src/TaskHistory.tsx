import { useState, type ReactNode } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import type { Agent, AgentTask, AgentTrace, TaskStatus } from './agentWorkspaceApi'
import { ACTION_LABEL, STATUS_LABEL, executionLabel, hhmm } from './agentWorkspaceLabels'
import { stateLabel } from './taskStatus'

type Event = {
  id: string
  at: string
  actor: string
  title: string
  state?: TaskStatus
  children?: ReactNode
}
type HistoryProps = {
  task: AgentTask
  traces: AgentTrace[]
  agents: Agent[]
  author: (id: string) => { name: string; handle?: string }
  returned: Set<string>
}

const destinations: Partial<Record<string, TaskStatus>> = {
  complete: 'done', approve: 'done', close: 'closed', reopen: 'todo', reject: 'todo',
  pause_task: 'paused', resume_task: 'todo', request_approval: 'in_review', claim: 'in_progress',
  wait_children: 'waiting', resume_parent: 'todo'
}

function statusOf(value?: string) {
  return value && Object.hasOwn(STATUS_LABEL, value) ? value as TaskStatus : undefined
}

function Mark({ status }: { status: TaskStatus }) {
  return <span className={'rc-task-state '+status}><i aria-hidden="true"/>{stateLabel(status)}</span>
}

function when(stamp: string) {
  const time = new Date(stamp)
  return `${time.getMonth()+1}月${time.getDate()}日 ${hhmm(stamp)}`
}

// The server returns traces in insertion order. A worker's automatic claim
// belongs to execution, not a user-driven change of the board column.
function historyEvents({ task, traces, agents, author, returned }: HistoryProps): Event[] {
  const creation = traces.find(t => t.action === 'create_task')
  const firstMove = traces.find(t => t.action === 'status' || t.action in destinations)
  let state = statusOf(creation?.input) || (task.source === 'message' ? 'todo' :
    firstMove ? statusOf(firstMove.input) : task.status)
  const creator = author(task.createdBy || 'user')
  const events: Event[] = [{
    id: 'created', at: task.created, title: '创建任务', actor: creator.handle || creator.name, state,
    children: <p>任务号：{task.number}{state && ' · 状态：'+stateLabel(state)}</p>
  }]
  for (const trace of traces) {
    const { action, created, id, actor, reason, output } = trace
    if (['run', 'silent', 'create_task', 'convert_to_task'].includes(action) ||
        (action === 'assign' && actor === 'router' && trace.messageId === task.thread) ||
        (action === 'claim' && actor !== 'user')) continue
    const event = { id, at: created, actor: actor === 'router' ? '工作区' : author(actor).name }
    if (action === 'assign' || action === 'handoff') {
      const who = (output || '').replace(/^@/, '')
      const name = agents.find(a => a.handle === who || a.id === who)?.name || who || '未指派'
      const back = action === 'handoff' && trace.messageId && returned.has(trace.messageId)
      events.push({ ...event, title: '变更负责人', children: <>
        <p>负责人：{name}{back && ' · 已交回'}</p>{reason && <p>{reason}</p>}
      </> })
      continue
    }
    const next = action === 'status' || action === 'resume_task' ? statusOf(output) || destinations[action] : destinations[action]
    if (next) {
      const prev = statusOf(trace.input) || state
      events.push({ ...event, title: '变更状态', state: next, children: <>
        <p className="rc-transition">{prev && prev !== next && <><Mark status={prev}/> → </>}<Mark status={next}/></p>
        {['reject', 'approve', 'request_approval', 'close', 'reopen'].includes(action) && reason && <p>{reason}</p>}
      </> })
      state = next
      continue
    }
    events.push({ ...event, title: ACTION_LABEL[action] || action, children: reason && <p>{reason}</p> })
  }
  return events
}

export function TaskExecutions({traces,author}:Pick<HistoryProps,'traces'|'author'>) {
  const runs=traces.filter(t=>t.action==='run'||t.action==='silent')
  return <div className="rc-model-runs">
    {runs.map(t=><div key={t.id}>
      <b>{author(t.actor).name}</b>
      {(t.model || t.execution) && <span>{executionLabel(t)}</span>}
      <time>{hhmm(t.created)} · {t.durationMs!==undefined ? (t.durationMs/1000).toFixed(1)+' 秒' : '—'}</time>
      <p>{t.error || t.reason}</p>
    </div>)}
  </div>
}

export function TaskHistory(props: HistoryProps) {
  const [open, setOpen] = useState(false)
  const events = historyEvents(props)
  return (
    <div className="rc-task-history">
      <button type="button" aria-expanded={open} aria-label={open ? '收起任务历史' : '任务历史 · '+events.length+' 条记录'}
        onClick={() => setOpen(!open)}>
        历史{open ? <ChevronDown size={14}/> : <ChevronRight size={14}/>}
      </button>
      {open && <>
        <ol aria-label="任务变更记录">
          {events.map(event => <li key={event.id}>
            <i aria-hidden="true" className={'rc-mark '+(event.state || '')}/>
            <div>
              <div className="rc-history-heading">
                <strong>{event.title}</strong>
                <time dateTime={event.at} title={new Date(event.at).toLocaleString('zh-CN')}>
                  {event.actor} · {when(event.at)}
                </time>
              </div>
              {event.children}
            </div>
          </li>)}
        </ol>
      </>}
    </div>
  )
}
