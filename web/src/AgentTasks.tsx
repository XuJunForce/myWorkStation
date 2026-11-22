import { useMemo, useState } from 'react'
import { Inbox, ShieldCheck, KanbanSquare, Check, Square, Play, Activity, LayoutList } from 'lucide-react'
import { type Agent, type AgentChannel, type AgentMessage, type AgentRun, type AgentTask, type AgentTrace, type InboxItem, type TaskStatus } from './agentWorkspaceApi'
import { STATUS_LABEL, STATUS_EN, SOURCE_LABEL, ACTION_LABEL, dayTime } from './agentWorkspaceLabels'
import { PixelAvatar } from './AgentConversation'
import { AgentRunStatus } from './AgentRunStatus'

const BOARD_COLUMNS: TaskStatus[] = ['todo', 'in_progress', 'waiting', 'paused', 'blocked', 'in_review', 'done', 'closed']

export function TaskBoard({
  tasks,
  agents,
  channels,
  runs,
  channelById,
  messageById,
  reconnecting,
  onOpen,
  onStop,
  onAct
}: {
  tasks: AgentTask[]
  agents: Agent[]
  channels?: AgentChannel[]
  runs: AgentRun[]
  channelById: Map<string, AgentChannel>
  messageById: Map<string, AgentMessage>
  reconnecting: boolean
  onOpen: (t: Pick<AgentTask, 'channel' | 'thread'>) => void
  onStop: (id: string) => Promise<boolean>
  onAct: (tid: string, body: unknown) => Promise<boolean>
}) {
  const [viewMode, setViewMode] = useState<'board' | 'list'>('board')
  const [channelFilter, setChannelFilter] = useState<string>('all')
  const [assigneeFilter, setAssigneeFilter] = useState<string>('all')
  const [search, setSearch] = useState('')

  const byId = new Map(agents.map(a => [a.id, a]))
  const tasksById = new Map(tasks.map(t => [t.id, t]))
  const channelLabel = (id: string) => {
    const channel = channelById.get(id)
    return `${channel?.isDm ? '@' : '#'}${channel?.name || id}`
  }
  const query = search.trim().toLowerCase()
  const runRows = runs.flatMap(({ job, agent }) => {
    if (channelFilter !== 'all' && job.channel !== channelFilter) return []
    if (assigneeFilter !== 'all' && agent.id !== assigneeFilter) return []
    const task = job.taskId ? tasksById.get(job.taskId) : undefined
    const message = messageById.get(job.trigger || '') || messageById.get(job.thread)
    const title = task?.title || message?.content || 'Agent 回复'
    if (query && !title.toLowerCase().includes(query) && !task?.description.toLowerCase().includes(query)
      && !(task && `#${task.number}`.includes(query))) return []
    return [{ job, agent, title, task }]
  })

  const filtered = useMemo(() => {
    return tasks.filter(t => {
      if (channelFilter !== 'all' && t.channel !== channelFilter) return false
      if (assigneeFilter === 'unassigned' && t.assignee !== '') return false
      if (assigneeFilter === 'me' && t.assignee !== 'user') return false
      if (assigneeFilter !== 'all' && assigneeFilter !== 'unassigned' && assigneeFilter !== 'me' && t.assignee !== assigneeFilter)
        return false
      if (query) {
        if (!t.title.toLowerCase().includes(query) && !`#${t.number}`.includes(query) && !t.description.toLowerCase().includes(query))
          return false
      }
      return true
    })
  }, [tasks, channelFilter, assigneeFilter, query])

  return (
    <section data-slot="tasks-panel-root" data-testid="channel-task-panel" className="raft-tasks-container">
      {/* 1:1 Raft Task Filter Bar: # Channel | Assignee | Board / List */}
      <div data-slot="tasks-panel-toolbar" className="raft-task-toolbar">
        <div className="raft-task-filters">
          {channels && (
            <select
              className="raft-filter-pill"
              aria-label="按频道筛选任务"
              data-slot="picker-trigger-button"
              value={channelFilter}
              onChange={e => setChannelFilter(e.target.value)}
            >
              <option value="all"># 全部频道 (Channel)</option>
              {channels.map(c => (
                <option key={c.id} value={c.id}>
                  {channelLabel(c.id)}
                </option>
              ))}
            </select>
          )}
          <select
            className="raft-filter-pill"
            aria-label="按负责人筛选任务"
            data-slot="picker-trigger-button"
            value={assigneeFilter}
            onChange={e => setAssigneeFilter(e.target.value)}
          >
            <option value="all">👤 全部负责人 (Assignee)</option>
            <option value="me">指派给我 (Assigned to me)</option>
            <option value="unassigned">未指派 (Unassigned)</option>
            {agents.map(a => (
              <option key={a.id} value={a.id}>
                @{a.handle} · {a.name}
              </option>
            ))}
          </select>
          <input
            className="raft-task-search"
            placeholder="搜索 #编号 或任务标题…"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </div>

        <div className="raft-view-toggle" role="group" aria-label="任务视图切换">
          <button
            type="button"
            data-slot="segmented-control-item"
            data-testid="channel-task-view-board"
            aria-label="Board (看板)"
            title="看板"
            className={viewMode === 'board' ? 'active' : ''}
            onClick={() => setViewMode('board')}
          >
            <KanbanSquare size={13} /> <span data-slot="segmented-control-label">看板</span>
          </button>
          <button
            type="button"
            data-slot="segmented-control-item"
            data-testid="channel-task-view-list"
            aria-label="List (列表)"
            title="列表"
            className={viewMode === 'list' ? 'active' : ''}
            onClick={() => setViewMode('list')}
          >
            <LayoutList size={13} /> <span data-slot="segmented-control-label">列表</span>
          </button>
        </div>
      </div>

      {runRows.length > 0 && (
        <section className="raft-task-runs" aria-label="Agent 执行">
          <h3><Activity size={14} aria-hidden="true" /> Agent 执行</h3>
          <ul>
            {runRows.map(({ job, agent, title, task }) => (
              <li key={job.id} className="raft-task-run">
                <button type="button" className="raft-task-run-link" onClick={() => onOpen(job)}>
                  <strong>{task && `#${task.number} `}{title}</strong>
                  <small>{channelLabel(job.channel)} · {agent.name}</small>
                </button>
                <AgentRunStatus job={job} reconnecting={reconnecting} />
                <button type="button" className="raft-run-stop" onClick={() => void onStop(job.id)}>
                  <Square size={12} /> {job.taskId ? '暂停任务' : '停止本轮回复'}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {viewMode === 'board' ? (
        <div className="aw-board raft-five-col-board">
          {BOARD_COLUMNS.map(col => {
            const list = filtered.filter(t => t.status === col)
            return (
              <div key={col} data-slot="task-section" className="aw-col raft-board-col">
                <header data-slot="task-section-trigger">
                  <span data-slot="task-section-heading" className={`aw-badge ${col}`}>
                    <i className={`raft-task-sq ${col}`} /> {STATUS_LABEL[col]} ({STATUS_EN[col]})
                  </span>
                  <b data-slot="task-section-count">{list.length}</b>
                </header>
                <div data-slot="task-section-panel" className="aw-col-list">
                  {list.length === 0 && <div data-slot="task-section-empty" className="aw-empty-col">没有{STATUS_LABEL[col]}的任务</div>}
                  {list.map(t => {
                    const a = byId.get(t.assignee)
                    return (
                      <article key={t.id} data-slot="task-card" className="aw-task-card raft-board-card">
                        <div data-slot="task-card-row" className="raft-card-eyebrow">
                          <span>{channelLabel(t.channel)}</span>
                          <strong data-slot="task-card-number">#{t.number}</strong>
                        </div>
                        <button type="button" data-slot="task-card-title" className="aw-task-title" onClick={() => onOpen(t)}>
                          {t.title}
                        </button>
                        <div className="aw-task-meta raft-card-footer">
                          <select
                            className={`raft-status-select ${t.status}`}
                            aria-label={`任务 #${t.number} 状态`}
                            value={t.status}
                            disabled={t.status === 'paused'}
                            onChange={e => void onAct(t.id, { action: 'status', status: e.target.value })}
                          >
                            {BOARD_COLUMNS.map(s => (
                              <option key={s} value={s} disabled={s === 'paused'}>
                                {STATUS_LABEL[s]}
                              </option>
                            ))}
                          </select>
                          <div data-slot="task-status-badge" className="raft-task-status-tag" hidden>
                            {STATUS_LABEL[t.status]}
                          </div>
                          {a ? (
                            <span className="raft-card-assignee">
                              <PixelAvatar color={a.color} name={a.name} isAgent small /> @{a.handle}
                            </span>
                          ) : t.assignee === 'user' ? (
                            <span className="raft-card-assignee">@TestOwner (我)</span>
                          ) : (
                            <button
                              type="button"
                              className="raft-card-claim"
                              onClick={() => void onAct(t.id, { action: 'claim', agent: 'user' })}
                            >
                              认领 (Claim)
                            </button>
                          )}
                        </div>
                        {t.status === 'in_review' && (
                          <div className="aw-task-actions">
                            <button
                              type="button"
                              className="aw-approve"
                              onClick={() => void onAct(t.id, { action: 'approve' })}
                            >
                              <Check size={12} /> 通过
                            </button>
                            <button type="button" onClick={() => onOpen(t)}>
                              审阅线程
                            </button>
                          </div>
                        )}
                      </article>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        <div className="aw-traces raft-task-list-view">
          <table className="aw-trace-table">
            <thead>
              <tr>
                <th>编号</th>
                <th>任务标题</th>
                <th>频道</th>
                <th>状态</th>
                <th>负责人</th>
                <th>交接</th>
                <th>更新时间</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(t => {
                const a = byId.get(t.assignee)
                return (
                  <tr key={t.id} data-slot="list-row">
                    <td>
                      <strong>#{t.number}</strong>
                    </td>
                    <td>
                      <button type="button" className="raft-list-title-btn" onClick={() => onOpen(t)}>
                        {t.title}
                      </button>
                    </td>
                    <td>{channelLabel(t.channel)}</td>
                    <td>
                      <select
                        className={`raft-status-select ${t.status}`}
                        value={t.status}
                        disabled={t.status === 'paused'}
                        onChange={e => void onAct(t.id, { action: 'status', status: e.target.value })}
                      >
                        {BOARD_COLUMNS.map(s => (
                          <option key={s} value={s} disabled={s === 'paused'}>
                            {STATUS_LABEL[s]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>{a ? `@${a.handle}` : t.assignee === 'user' ? 'TestOwner (我)' : '未指派'}</td>
                    <td>{t.handoffs.join(' → ') || '—'}</td>
                    <td>{dayTime(t.updated)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

export function TraceList({
  traces,
  tasks,
  author
}: {
  traces: AgentTrace[]
  tasks: AgentTask[]
  author: (id: string) => { name: string }
}) {
  const taskById = new Map(tasks.map(t => [t.id, t]))
  const list = [...traces].reverse()
  return (
    <div className="aw-traces">
      {list.length === 0 ? (
        <div className="aw-empty-inline">暂无决策轨迹。派发任务或分拣收件箱后，每一步都会记录在此。</div>
      ) : (
        <table className="aw-trace-table" aria-label="决策轨迹">
          <thead>
            <tr>
              <th>时间</th>
              <th>执行体</th>
              <th>动作</th>
              <th>关联任务</th>
              <th>依据 / 输出摘要</th>
              <th>耗时</th>
            </tr>
          </thead>
          <tbody>
            {list.map(t => {
              const task = t.taskId ? taskById.get(t.taskId) : undefined
              return (
                <tr key={t.id} className={t.error ? 'error' : ''}>
                  <td>{dayTime(t.created)}</td>
                  <td>{t.actor === 'router' ? '智能路由器' : author(t.actor).name}</td>
                  <td>
                    <span className={`aw-act ${t.action}`}>{ACTION_LABEL[t.action] || t.action}</span>
                  </td>
                  <td>{task ? `#${task.number} ${task.title}` : '—'}</td>
                  <td>
                    {t.reason && <div>{t.reason}</div>}
                    {t.output && <div className="aw-trace-out">{t.output}</div>}
                    {t.error && <div className="aw-trace-err">{t.error}</div>}
                  </td>
                  <td>{t.durationMs ? `${t.durationMs} ms` : '—'}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </div>
  )
}

export function InboxView({
  items,
  agents,
  tasks,
  onIngest,
  onAction,
  onOpenTask
}: {
  items: InboxItem[]
  agents: Agent[]
  tasks: AgentTask[]
  onIngest: (body: unknown) => Promise<boolean>
  onAction: (id: string, body: unknown) => Promise<boolean>
  onOpenTask: (t: AgentTask) => void
}) {
  const [source, setSource] = useState<InboxItem['source']>('doc_comment')
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [autoRoute, setAutoRoute] = useState(true)
  const [pick, setPick] = useState<Record<string, string>>({})
  const byId = new Map(agents.map(a => [a.id, a]))
  const taskById = new Map(tasks.map(t => [t.id, t]))

  return (
    <>
      <div className="aw-channel-head raft-panel-header">
        <div>
          <h2>
            <Inbox size={16} /> 智能收件箱
          </h2>
          <p>自动对进入的文档、评论和监控告警分类，匹配最合适的 Agent 并在 #收件箱任务 中创建编号任务。</p>
        </div>
      </div>
      <form
        className="aw-ingest-form"
        onSubmit={async e => {
          e.preventDefault()
          if (!body.trim()) return
          if (await onIngest({ source, title: title.trim(), body: body.trim(), autoRoute })) {
            setTitle('')
            setBody('')
          }
        }}
      >
        <div className="aw-ingest-row">
          <select aria-label="收件来源" value={source} onChange={e => setSource(e.target.value as InboxItem['source'])}>
            <option value="doc_comment">文档评论</option>
            <option value="document">文档片段</option>
            <option value="monitor_alert">监控告警</option>
            <option value="manual">手动投递</option>
          </select>
          <input aria-label="收件标题" placeholder="标题或位置（可选）" value={title} onChange={e => setTitle(e.target.value)} />
          <label className="aw-check">
            <input type="checkbox" checked={autoRoute} onChange={e => setAutoRoute(e.target.checked)} />
            分拣后自动派发给建议 Agent
          </label>
          <button type="submit" className="aw-primary" disabled={!body.trim()}>
            投递并分类
          </button>
        </div>
        <textarea
          rows={2}
          aria-label="收件内容"
          placeholder="粘贴评论、文档段落或告警内容；包含关键词（温度/代码/测试/润色…）或 @Agent 会自动分拣…"
          value={body}
          onChange={e => setBody(e.target.value)}
        />
      </form>
      <div className="aw-list">
        {items.length === 0 && <div className="aw-empty-inline">收件箱为空。可从上方投递，或在文档批注抽屉中一键送入收件箱。</div>}
        {[...items].reverse().map(it => {
          const sug = byId.get(it.suggestedAgent)
          const task = it.taskId ? taskById.get(it.taskId) : undefined
          return (
            <div key={it.id} className={`aw-card ${it.status}`}>
              <div className="aw-card-top">
                <span className="aw-tag">{SOURCE_LABEL[it.source]}</span>
                <span className="aw-tag cat">{it.category}</span>
                <strong>{it.title}</strong>
                <span className="aw-muted">
                  建议 @{sug?.handle}（{it.reason}）· {dayTime(it.created)}
                </span>
              </div>
              <p>{it.body}</p>
              <div className="aw-card-bar">
                {it.status === 'new' ? (
                  <>
                    <select
                      aria-label="选择处理 Agent"
                      value={pick[it.id] || it.suggestedAgent}
                      onChange={e => setPick({ ...pick, [it.id]: e.target.value })}
                    >
                      {agents
                        .filter(a => a.enabled)
                        .map(a => (
                          <option key={a.id} value={a.id}>
                            @{a.handle} · {a.name}
                          </option>
                        ))}
                    </select>
                    <button
                      type="button"
                      className="aw-primary"
                      onClick={() => void onAction(it.id, { action: 'route', agent: pick[it.id] || it.suggestedAgent })}
                    >
                      派发任务
                    </button>
                    <button type="button" onClick={() => void onAction(it.id, { action: 'dismiss' })}>
                      忽略
                    </button>
                  </>
                ) : task ? (
                  <button type="button" className="aw-primary" onClick={() => onOpenTask(task)}>
                    查看任务 #{task.number}（{STATUS_LABEL[task.status]}）
                  </button>
                ) : (
                  <span className="aw-muted">已忽略</span>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </>
  )
}
