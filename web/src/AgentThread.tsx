import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRightLeft, Bell, Check, CheckSquare, Clock, ExternalLink, Pencil, Play, ShieldCheck, Square, Terminal, Trash2, Undo2, X } from 'lucide-react'
import type { Agent, AgentChannel, AgentMessage, AgentRun, AgentTask, AgentTrace, TaskStatus } from './agentWorkspaceApi'
import { ACTION_LABEL, STATUS_EN, STATUS_LABEL, dayTime, hhmm } from './agentWorkspaceLabels'
import { AgentHistoryControls, Composer, MessageRow } from './AgentConversation'
import { AgentRunCards } from './AgentRunStatus'
import { TaskDeleteDialog } from './AgentTasks'

export function ThreadPane({
  channel,
  root,
  runs,
  reconnecting,
  replies,
  replyCount,
  loading,
  historyBefore,
  historyFocus,
  olderPage,
  onOlder,
  onLatest,
  task,
  agents,
  traces,
  author,
  onClose,
  onOpenSource,
  onReply,
  onConvertToTask,
  onTask,
  onStop,
  onRecall
}: {
  channel: AgentChannel
  root?: AgentMessage
  runs: AgentRun[]
  reconnecting: boolean
  replies: AgentMessage[]
  replyCount: number
  loading: boolean
  historyBefore?: string
  historyFocus?: string
  olderPage: boolean
  onOlder: (before: string) => void
  onLatest: () => void
  task?: AgentTask
  agents: Agent[]
  traces: AgentTrace[]
  author: (id: string) => { name: string; color: string; handle: string; isAgent?: boolean; status?: 'idle' | 'working' | 'error' | 'stopped' }
  onClose: () => void
  onOpenSource?: () => void
  onReply: (c: string, onSuccess: () => void) => Promise<boolean>
  onConvertToTask: () => Promise<boolean>
  onTask: (tid: string, body: unknown) => Promise<boolean>
  onStop: (id: string) => Promise<boolean>
  onRecall: (message: AgentMessage) => void
}) {
  const [text, setText] = useState('')
  const [note, setNote] = useState('')
  const [sending, setSending] = useState(false)
  const [showTraces, setShowTraces] = useState(false)
  const [draft, setDraft] = useState<{ title: string; description: string } | null>(null)
  const [taskSaving, setTaskSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const paused = task?.status === 'paused'
  const end = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!olderPage || historyFocus) end.current?.scrollIntoView({ block: 'end' })
  }, [root?.id, replies.at(-1)?.id, runs.length, olderPage, historyFocus])

  const threadTraces = useMemo(
    () => (task ? traces.filter(t => t.taskId === task.id) : []),
    [traces, task]
  )

  if (!root) return (
    <aside className="aw-thread raft-thread-pane" aria-label="线程">
      <div className="aw-thread-head raft-panel-header">
        <span role="status">{loading ? '正在查找讨论…' : '这条讨论已不可用。'}</span>
        <button type="button" aria-label="关闭线程" onClick={onClose}><X size={16} /></button>
      </div>
    </aside>
  )

  return (
    <aside className="aw-thread raft-thread-pane" aria-label="线程">
      <div className="aw-thread-head raft-panel-header">
        <div className="raft-thread-head-main">
          <div className="raft-thread-head-title-row">
            <strong>{task ? `任务讨论 · #${task.number}` : '话题讨论'}</strong>
            <span className="raft-thread-channel-badge">
              {channel.isDm ? `@${channel.name}` : `#${channel.name}`}
            </span>
          </div>
          <span className="raft-thread-head-sub">
            {replyCount > 0 ? `共 ${replyCount} 条回复` : '暂无回复'}
          </span>
        </div>
        <div className="raft-thread-head-actions">
          {!task && !root.recalled && (
            <button
              type="button"
              className="raft-convert-btn-sm"
              title="将此消息转为任务"
              onClick={() => void onConvertToTask()}
            >
              <CheckSquare size={12} /> 转为任务
            </button>
          )}
          <button type="button" className="widget-icon-btn" aria-label="关闭线程" onClick={onClose}>
            <X size={15} />
          </button>
        </div>
      </div>

      {task && (
        <div className={`aw-thread-task raft-thread-task-card ${task.status}${onOpenSource ? ' is-task-details' : ''}`}>
          {onOpenSource && (
            <div className="aw-task-detail">
              {draft ? (
                <form onSubmit={async event => {
                  event.preventDefault()
                  if (!draft.title.trim() || taskSaving) return
                  setTaskSaving(true)
                  try {
                    if (await onTask(task.id, { action: 'edit', ...draft })) setDraft(null)
                  } finally {
                    setTaskSaving(false)
                  }
                }}>
                  <label>标题<input aria-label="编辑任务标题" autoFocus maxLength={160} value={draft.title} disabled={taskSaving}
                    onChange={event => setDraft({ ...draft, title: event.target.value })} /></label>
                  <label>描述<textarea rows={3} aria-label="编辑任务描述" maxLength={20000} value={draft.description} disabled={taskSaving}
                    onChange={event => setDraft({ ...draft, description: event.target.value })} /></label>
                  <div>
                    <button type="button" disabled={taskSaving} onClick={() => setDraft(null)}>取消</button>
                    <button type="submit" disabled={taskSaving || !draft.title.trim()}>保存编辑</button>
                  </div>
                </form>
              ) : (
                <>
                  <h3>{task.title}</h3>
                  {task.description && task.description !== task.title && <p>{task.description}</p>}
                </>
              )}
              <small>{task.createdBy ? author(task.createdBy).name : '—'} · {dayTime(task.created)}</small>
              <div className="aw-task-detail-actions">
                <button type="button" onClick={onOpenSource}><ExternalLink size={13} /> 打开来源消息</button>
                {!draft && <button type="button" onClick={() => setDraft({ title: task.title, description: task.description === task.title ? '' : task.description })}><Pencil size={13} /> 编辑任务</button>}
                <button type="button" aria-pressed={Boolean(task.followed)} disabled={taskSaving} onClick={async () => {
                  setTaskSaving(true)
                  try {
                    await onTask(task.id, { action: 'follow', followed: !task.followed })
                  } finally {
                    setTaskSaving(false)
                  }
                }}><Bell size={13} /> {task.followed ? '取消关注' : '关注任务'}</button>
                <button type="button" onClick={() => setConfirmDelete(true)}><Trash2 size={13} /> 删除任务</button>
              </div>
            </div>
          )}
          <div className="aw-thread-task-row">
            <span className={`aw-badge ${task.status}`}>
              #{task.number} · {STATUS_LABEL[task.status]} ({STATUS_EN[task.status]})
            </span>
            {task.hops > 0 && (
              <span className="aw-hops">
                <ArrowRightLeft size={11} /> 交接 {task.hops} 次：{task.handoffs.join(' → ')}
              </span>
            )}
          </div>
          {!root.recalled && <div className="aw-thread-controls">
            <label>
              状态
              <select
                aria-label="任务状态"
                value={task.status}
                disabled={paused}
                onChange={e => void onTask(task.id, { action: 'status', status: e.target.value })}
              >
                {(Object.keys(STATUS_LABEL) as TaskStatus[]).map(s => (
                  <option key={s} value={s} disabled={s === 'paused'}>
                    {STATUS_LABEL[s]} ({STATUS_EN[s]})
                  </option>
                ))}
              </select>
            </label>
            <label>
              负责人
              <select
                aria-label="指派 Agent"
                value={task.assignee}
                disabled={paused}
                onChange={e => void onTask(task.id, { action: 'assign', agent: e.target.value })}
              >
                <option value="">未指派 (Unassigned)</option>
                <option value="user">{author('user').name} (我)</option>
                {agents
                  .filter(a => a.enabled)
                  .map(a => (
                    <option key={a.id} value={a.id}>
                      @{a.handle} · {a.name}
                    </option>
                  ))}
              </select>
            </label>
            {paused && (!task.pausedBy || task.pausedBy === task.id) && (
              <button type="button" onClick={() => void onTask(task.id, { action: 'resume' })}><Play size={13} /> 继续任务</button>
            )}
            {paused && task.pausedBy && task.pausedBy !== task.id && <span>随上级任务暂停</span>}
            {!runs.some(({ job }) => job.taskId === task.id) && ['in_progress', 'waiting'].includes(task.status) && (
              <button type="button" onClick={() => void onTask(task.id, { action: 'pause' })}><Square size={12} /> 暂停任务</button>
            )}
            {!paused && task.status !== 'in_progress' && task.status !== 'done' && task.status !== 'closed' && (
              <button
                type="button"
                className="raft-claim-btn"
                onClick={() => void onTask(task.id, { action: 'claim', agent: task.assignee || 'user' })}
              >
                认领 (Claim)
              </button>
            )}
            {task.status === 'done' || task.status === 'closed' ? (
              <button type="button" onClick={() => void onTask(task.id, { action: 'reopen' })}>
                <Undo2 size={12} /> 重新打开
              </button>
            ) : (
              <button type="button" onClick={() => void onTask(task.id, { action: 'close' })}>
                关闭任务
              </button>
            )}
          </div>}

          {!root.recalled && task.status === 'in_review' && task.approval?.state === 'pending' && (
            <div className="aw-approval-box">
              <p>
                <ShieldCheck size={13} /> 待人工确认：{task.approval.reason}
              </p>
              <input
                aria-label="审批反馈"
                placeholder="审批意见（驳回时必填，将写入该 Agent 的长期记忆）"
                value={note}
                onChange={e => setNote(e.target.value)}
              />
              <div>
                <button
                  type="button"
                  className="aw-approve"
                  onClick={async () => {
                    if (await onTask(task.id, { action: 'approve', note })) setNote('')
                  }}
                >
                  <Check size={13} /> 通过
                </button>
                <button
                  type="button"
                  className="aw-reject"
                  onClick={async () => {
                    if (await onTask(task.id, { action: 'reject', note })) setNote('')
                  }}
                >
                  驳回重做
                </button>
              </div>
            </div>
          )}

          {threadTraces.length > 0 && (
            <div className="raft-thread-trace-toggle">
              <button type="button" aria-expanded={showTraces} onClick={() => setShowTraces(v => !v)}>
                <Terminal size={11} /> {showTraces ? '收起历史' : `任务历史 · ${threadTraces.length} 条记录`}
              </button>
              {showTraces && (
                <div className="raft-mini-traces">
                  {threadTraces.map(tr => (
                    <div key={tr.id} className="raft-mini-trace-row">
                      <b>{ACTION_LABEL[tr.action] || tr.action}</b>
                      <span>{dayTime(tr.created)} · {tr.reason || tr.output}</span>
                      {tr.durationMs ? <em>{tr.durationMs}ms</em> : null}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <div className="aw-thread-list">
        <div className="raft-thread-root-card">
          <MessageRow m={root} author={author(root.author)} hasTask={Boolean(task)} onRecall={() => onRecall(root)} />
        </div>
        <div className="raft-thread-sep">
          <span>{replies.length > 0 ? `${replies.length} 条回复` : '开始回复'}</span>
        </div>
        <AgentHistoryControls before={historyBefore} olderPage={olderPage} onOlder={onOlder} onLatest={onLatest} />
        {replies.map(r => (
          <MessageRow key={r.id} m={r} author={author(r.author)} hasTask onRecall={() => onRecall(r)} />
        ))}
        <AgentRunCards runs={runs} reconnecting={reconnecting} onStop={onStop} />
        <div ref={end} />
      </div>

      {!root.recalled && <Composer currentUser={author('user')}
        agents={agents.filter(a => channel.members.includes(a.id))}
        value={text}
        onChange={setText}
        onSubmit={async e => {
          e?.preventDefault()
          if (!text.trim() || sending) return
          const v = text.trim()
          setSending(true)
          await onReply(v, () => setText(current => current.trim() === v ? '' : current))
          setSending(false)
        }}
        label="线程回复输入框"
        placeholder={paused ? '补充更正，继续任务后生效…' : '继续追问或 @其他 Agent 协作接力…'}
      />}
      {confirmDelete && task && <TaskDeleteDialog count={1} onClose={() => setConfirmDelete(false)} onDelete={async () => {
        if (await onTask(task.id, { action: 'delete' })) onClose()
      }} />}
    </aside>
  )
}
