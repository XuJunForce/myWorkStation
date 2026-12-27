import { useState } from 'react'
import { Check, ShieldCheck } from 'lucide-react'
import type { Agent, AgentMessage, AgentTask } from './agentWorkspaceApi'

export function ApprovalView({
  tasks,
  messages,
  agents,
  onOpen,
  onAct
}: {
  tasks: AgentTask[]
  messages: AgentMessage[]
  agents: Agent[]
  onOpen: (t: AgentTask) => void
  onAct: (tid: string, body: unknown) => Promise<boolean>
}) {
  const [notes, setNotes] = useState<Record<string, string>>({})
  const byId = new Map(agents.map(a => [a.id, a]))
  const pending = tasks.filter(t => t.status === 'in_review' && t.approval?.state === 'pending')

  return (
    <>
      <div className="aw-channel-head raft-panel-header">
        <div>
          <h2>
            <ShieldCheck size={16} /> 人工审批队列 (In Review)
          </h2>
          <p>Agent 完成任务或请求确认后在此暂停；驳回意见会自动沉淀为该 Agent 的长期记忆并触发重做。</p>
        </div>
      </div>
      <div className="aw-list">
        {pending.length === 0 && <div className="aw-empty-inline">当前没有待人工审批的任务。</div>}
        {pending.map(t => {
          const submitter=t.approval?.requester || t.assignee
          const a = byId.get(submitter)
          const last = [...messages].reverse().find(m => m.thread === t.thread && m.author === submitter && (!m.taskId || m.taskId===t.id) && m.kind === 'message')
          return (
            <div key={t.id} className="aw-card">
              <div className="aw-card-top">
                <span className="aw-badge in_review">#{t.number} · 待审核</span>
                <strong>{t.title}</strong>
                <span className="aw-muted">
                  负责人 @{a?.handle} · {t.approval?.reason}
                </span>
              </div>
              {last && <pre className="aw-result">{last.content}</pre>}
              <div className="aw-card-bar">
                <input
                  aria-label={`审批意见 ${t.title}`}
                  placeholder="审批备注或驳回修改意见（驳回时必填，将记入 Agent 长期记忆）"
                  value={notes[t.id] || ''}
                  onChange={e => setNotes({ ...notes, [t.id]: e.target.value })}
                />
                <button
                  type="button"
                  className="aw-approve"
                  onClick={() => void onAct(t.id, { action: 'approve', note: notes[t.id] || '' })}
                >
                  <Check size={13} /> 通过
                </button>
                <button
                  type="button"
                  className="aw-reject"
                  onClick={() => void onAct(t.id, { action: 'reject', note: notes[t.id] || '' })}
                >
                  驳回重做
                </button>
                <button type="button" onClick={() => onOpen(t)}>
                  {t.separate ? "打开任务讨论" : "打开线程"}
                </button>
              </div>
            </div>
          )
        })}
      </div>
    </>
  )
}
