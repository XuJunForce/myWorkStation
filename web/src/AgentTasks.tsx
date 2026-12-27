import { useLayoutEffect, useRef, useState } from 'react'
import { Activity, ArrowUpDown, Hash, ListFilter, MessagesSquare, UserRound, UserRoundCheck, Bell, Check, ChevronDown, CircleCheck, Columns3, Inbox, LayoutList, Plus, Search, ShieldCheck, Square, Trash2, X } from 'lucide-react'
import { type Agent, type AgentChannel, type AgentMessage, type AgentRun, type AgentTask, type AgentTrace, type CreateAgentTask, type InboxItem, type TaskStatus } from './agentWorkspaceApi'
import { STATUS_LABEL, SOURCE_LABEL, ACTION_LABEL, dayTime, executionLabel } from './agentWorkspaceLabels'
import { PixelAvatar } from './AgentConversation'
import { taskSummary } from './ConversationTask'
import { AgentRunStatus } from './AgentRunStatus'

import { TaskStatusControl, TaskStatusMenu } from './TaskStatusMenu'
import { BOARD_COLUMNS, BOARD_STATUS_LABEL, TASK_STATUSES, canMoveTask, taskStatusAction, type BoardStatus } from './taskStatus'

const TASK_SORTS = [
  ['updated', '最近更新'],
  ['stale', '最久没更新'],
  ['created', '最近创建'],
  ['status', '状态顺序']
] as const
type TaskSort = typeof TASK_SORTS[number][0]
const ALL = 'all'
const TASK_DRAG_TYPE = 'application/x-mws-task'

function compareTasks(sort: TaskSort, a: AgentTask, b: AgentTask) {
  if (sort === 'status') {
    const difference = TASK_STATUSES.indexOf(a.status) - TASK_STATUSES.indexOf(b.status)
    if (difference !== 0) return difference
  }
  if (sort === 'created') return Date.parse(b.created) - Date.parse(a.created) || b.number - a.number
  if (sort === 'stale') return Date.parse(a.updated) - Date.parse(b.updated) || a.number - b.number
  return Date.parse(b.updated) - Date.parse(a.updated) || b.number - a.number
}

function updatedLabel(stamp: string) {
  const time = Date.parse(stamp)
  if (!Number.isFinite(time)) return '—'
  const hours = Math.max(0, Math.floor((Date.now() - time) / 3_600_000))
  if (hours < 1) {
    const minutes = Math.floor((Date.now() - time) / 60000)
    return minutes > 0 ? minutes+' 分钟前' : '刚刚'
  }
  if (hours < 24) return `${hours} 小时前`
  return `${Math.floor(hours / 24)} 天前`
}

export function TaskDeleteDialog({ count, onClose, onDelete }: { count: number; onClose: () => void; onDelete: () => Promise<void> }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [busy, setBusy] = useState(false)
  useLayoutEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])
  return (
    <dialog ref={ref} className="aw-task-dialog" aria-labelledby="agent-delete-task-heading" onCancel={event => {
      event.preventDefault()
      if (!busy) onClose()
    }}>
      <h2 id="agent-delete-task-heading">删除{count === 1 ? '任务' : ` ${count} 个任务`}</h2>
      <p>所选任务和关联子任务将永久删除，频道原消息和讨论会保留。</p>
      <footer>
        <button type="button" className="aw-task-control" disabled={busy} onClick={onClose}>取消</button>
        <button type="button" className="aw-task-create aw-task-delete" disabled={busy} onClick={async () => {
          setBusy(true)
          try {
            await onDelete()
          } finally {
            onClose()
          }
        }}>{busy ? '正在删除…' : '确认删除'}</button>
      </footer>
    </dialog>
  )
}

function TaskCreateDialog({
  channels, initialChannel, fixedChannel, agents, channelLabel, onClose, onCreate
}: {
  channels: AgentChannel[]
  initialChannel: string
  fixedChannel: boolean
  agents: Agent[]
  channelLabel: (id: string) => string
  onClose: () => void
  onCreate: (body: CreateAgentTask) => Promise<unknown>
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleRef = useRef<HTMLInputElement>(null)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [channel, setChannel] = useState(initialChannel)
  const [status, setStatus] = useState<CreateAgentTask['status']>('todo')
  const [assignee, setAssignee] = useState('')
  const [requireApproval, setRequireApproval] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const lastRequest = useRef<{ key: string; id: string } | null>(null)
  const selected = channels.find(item => item.id === channel)
  const eligible = agents.filter(agent => !agent.archived && (
    selected?.isDm ? agent.id === selected.dmAgent : selected?.members?.includes(agent.id)
  ))
  const selectedAssignee = assignee === 'user' || eligible.some(agent => agent.id === assignee) ? assignee : ''

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    dialog.showModal()
    titleRef.current?.focus()
    return () => dialog.close()
  }, [])

  return (
    <dialog ref={dialogRef} className="aw-task-dialog" aria-labelledby="agent-new-task-heading" onCancel={event => {
      event.preventDefault()
      if (!busy) onClose()
    }}>
      <header className="aw-task-dialog-head">
        <h2 id="agent-new-task-heading">新建任务</h2>
        <button type="button" className="aw-task-control" aria-label="关闭新建任务" disabled={busy} onClick={onClose}><X size={17} /></button>
      </header>
      <form onSubmit={async event => {
        event.preventDefault()
        if (!title.trim() || !selected || busy) return
        setBusy(true)
        setError('')
        try {
          const draft = { channel, title: title.trim(), description: description.trim(), status, assignee: selectedAssignee, requireApproval }
          const key = JSON.stringify(draft)
          if (lastRequest.current?.key !== key) {
            const bytes = crypto.getRandomValues(new Uint8Array(16))
            lastRequest.current = { key, id: Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('') }
          }
          await onCreate({ ...draft, requestId: lastRequest.current.id })
          onClose()
        } catch (error) {
          setError((error as Error).message)
          setBusy(false)
        }
      }}>
        <fieldset disabled={busy}>
          <label>标题<input ref={titleRef} value={title} onChange={event => setTitle(event.target.value)} required maxLength={160} /></label>
          <label>描述<textarea rows={4} value={description} onChange={event => setDescription(event.target.value)} maxLength={10000} placeholder="补充任务背景或验收要求（可选）" /></label>
          <div className="aw-task-dialog-fields">
            <label>频道
              <select value={channel} disabled={fixedChannel} onChange={event => {
                setChannel(event.target.value)
                setAssignee(current => current === 'user' ? current : '')
              }}>
                {channels.map(item => <option key={item.id} value={item.id}>{channelLabel(item.id)}</option>)}
              </select>
            </label>
            <label>初始状态
              <TaskStatusMenu value={status} label="初始状态" initialOnly disabled={busy}
                onSelect={s => { if (s !== 'done' && s !== 'closed') setStatus(s) }}/>
            </label>
            <label>负责人
              <select value={selectedAssignee} onChange={event => setAssignee(event.target.value)}>
                <option value="">未指派</option>
                <option value="user">我</option>
                {eligible.map(agent => <option key={agent.id} value={agent.id}>{agent.name} · @{agent.handle}</option>)}
              </select>
            </label>
          </div>
          <label className="aw-task-approval">
            <input type="checkbox" checked={requireApproval} onChange={event => setRequireApproval(event.target.checked)} />
            Agent 提交结果后需要审核
          </label>
        </fieldset>
        {(error || !selected) && <p className="aw-task-form-error" role="alert">{error || '当前频道无法创建任务，请重新选择。'}</p>}
        <footer>
          <button type="button" className="aw-task-control" disabled={busy} onClick={onClose}>取消</button>
          <button type="submit" className="aw-task-create" disabled={busy || !title.trim() || !selected}>{busy ? '正在创建…' : '创建任务'}</button>
        </footer>
      </form>
    </dialog>
  )
}

export function TaskBoard({
  tasks, agents, channels, scopedChannel, counts, runs, channelById, messageById, reconnecting, onOpen, onOpenRun, onStop, onAct, onCreate, author
}: {
  tasks: AgentTask[]
  agents: Agent[]
  channels: AgentChannel[]
  counts?: Record<string,number>
  scopedChannel?: AgentChannel
  runs: AgentRun[]
  channelById: Map<string, AgentChannel>
  messageById: Map<string, AgentMessage>
  reconnecting: boolean
  onOpen: (t: AgentTask) => void
  onOpenRun: (t: Pick<AgentTask, 'channel' | 'thread'>) => void
  onStop: (id: string) => Promise<boolean>
  onAct: (tid: string, body: unknown) => Promise<boolean>
  onCreate: (body: CreateAgentTask) => Promise<unknown>
  author: (id: string) => React.ComponentProps<typeof PixelAvatar>
}) {
  const [viewMode, setView] = useState<'board' | 'list'>(() =>
    !scopedChannel && localStorage.getItem('mws-raft-tasks-view')==='list' ? 'list' : 'board')
  const setViewMode = (mode:'board'|'list') => {
    if (!scopedChannel) try {localStorage.setItem('mws-raft-tasks-view',mode)} catch {}
    setView(mode)
  }
  const [scope, setScope] = useState<'all' | 'mine'>(scopedChannel ? 'all' : 'mine')
  const [channelFilter, setChannelFilter] = useState(ALL)
  const [statusFilter, setStatusFilter] = useState(ALL)
  const [creatorFilter, setCreatorFilter] = useState(ALL)
  const [assigneeFilter, setAssigneeFilter] = useState(ALL)
  const [sort, setSort] = useState<TaskSort>('updated')
  const [search, setSearch] = useState('')
  const [collapsed, setCollapsed] = useState<Set<TaskStatus>>(() => new Set(['closed']))
  const board = useRef<HTMLDivElement>(null)
  const [createChannel, setCreateChannel] = useState<string | null>(null)
  const [dragging, setDragging] = useState<AgentTask | null>(null)
  const [dropColumn, setDropColumn] = useState<TaskStatus | null>(null)
  const [pending, setPending] = useState<Set<string>>(() => new Set())
  const pendingRef = useRef(new Set<string>())
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [bulkBusy, setBulkBusy] = useState(false)
  const [bulkMessage, setBulkMessage] = useState('')
  const [deleteTasks, setDeleteTasks] = useState<AgentTask[] | null>(null)

  const channelLabel = (id: string) => {
    const channel = scopedChannel?.id === id ? scopedChannel : channelById.get(id)
    return `${channel?.isDm ? '@' : '#'}${channel?.name || id}`
  }
  const personLabel = (id: string) => id === 'user' ? '我' : id ? author(id).name : '未指派'
  const createChannels = (scopedChannel ? [scopedChannel] : channels).filter(channel => !channel.archived && !channel.left)
  const defaultChannel = createChannels.find(channel => channel.id === channelFilter)
    || createChannels.find(channel => channel.id === 'general') || createChannels[0]
  const filterChannels = [...new Set([...channels.map(channel => channel.id), ...tasks.map(task => task.channel)])]
  const creatorIds = [...new Set(['user', ...tasks.map(task => task.createdBy).filter(Boolean)])]
  const assigneeIds = [...new Set(['user', '', ...agents.map(agent => agent.id), ...tasks.map(task => task.assignee)])]
  const query = search.trim().toLowerCase()
  const filteredStates = BOARD_COLUMNS.find(column => column.status === statusFilter)?.states
  const isMine = (task: AgentTask) => task.createdBy === 'user' || task.assignee === 'user'
  const matchesTask = (task: AgentTask) => (
    (scope === 'all' || isMine(task))
    && (channelFilter === ALL || task.channel === channelFilter)
    && (statusFilter === ALL || (filteredStates ? filteredStates.includes(task.status) : task.status === statusFilter))
    && (creatorFilter === ALL || task.createdBy === creatorFilter)
    && (assigneeFilter === ALL || task.assignee === assigneeFilter)
    && (!query || [task.title, task.description, `#${task.number}`].some(value => value.toLowerCase().includes(query)))
  )
  const filtered = tasks.filter(matchesTask).sort((a, b) => compareTasks(sort, a, b))
  // On phones the first occupied column can be several screenfuls to the
  // right. Reveal a matching card on entry or filter change, never on sync.
  const hasResults = filtered.length > 0
  useLayoutEffect(() => {
    const el = board.current
    if (!el || el.scrollWidth <= el.clientWidth || !hasResults) return
    const column = el.querySelector<HTMLElement>('.raft-board-col:has(.aw-task-lane-cards:not([hidden]) article)')
    if (column) el.scrollLeft = Math.max(0, column.getBoundingClientRect().left - el.getBoundingClientRect().left + el.scrollLeft - 16)
  }, [viewMode, hasResults, scope, query, channelFilter, statusFilter, creatorFilter, assigneeFilter])

  const selected = filtered.filter(task => selectedIds.has(task.id))
  const listSections = scope === 'mine'
    ? [
      { label: '分配给你', rows: filtered.filter(task => task.assignee === 'user') },
      { label: '你发起的', rows: filtered.filter(task => task.assignee !== 'user') }
    ]
    : [{ label: '', rows: filtered }]
  const tasksById = new Map(tasks.map(task => [task.id, task]))
  const runRows = runs.flatMap(({ job, agent }) => {
    const task = job.taskId ? tasksById.get(job.taskId) : undefined
    const root = messageById.get(job.thread)
    const message = messageById.get(job.trigger || '') || root
    const creator = root?.author || message?.author
    const title = task?.title || message?.content || 'Agent 回复'
    if (task) {
      if (!matchesTask(task)) return []
    } else if (
      (scope === 'mine' && creator !== 'user')
      || (channelFilter !== ALL && job.channel !== channelFilter)
      || statusFilter !== ALL
      || (creatorFilter !== ALL && creator !== creatorFilter)
      || (assigneeFilter !== ALL && agent.id !== assigneeFilter)
      || (query && !title.toLowerCase().includes(query))
    ) return []
    return [{ job, agent, title, task }]
  })

  const actOnTask = async (id: string, body: unknown) => {
    if (pendingRef.current.has(id)) return false
    pendingRef.current.add(id)
    setPending(new Set(pendingRef.current))
    try {
      return await onAct(id, body)
    } finally {
      pendingRef.current.delete(id)
      setPending(new Set(pendingRef.current))
    }
  }

  const changeStatus = (task: AgentTask, status: BoardStatus) => {
    if (canMoveTask(task, status)) return actOnTask(task.id, taskStatusAction(task, status))
  }

  const toggleSelection = (id: string) => setSelectedIds(current => {
    const next = new Set(current)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  const applyBulk = async (targets: AgentTask[], action: (task: AgentTask) => unknown) => {
    setBulkBusy(true)
    setBulkMessage('')
    const failed = new Set<string>()
    try {
      for (const task of targets) {
        if (!await actOnTask(task.id, action(task))) failed.add(task.id)
      }
      setSelectedIds(failed)
      setBulkMessage(failed.size > 0 ? `有 ${failed.size} 个任务处理失败` : `已更新 ${targets.length} 个任务`)
    } finally {
      setBulkBusy(false)
    }
  }

  const openFromCard = (event: React.MouseEvent, task: AgentTask) => {
    if ((event.target as Element).closest('button,input,label,select,a') || !window.getSelection()?.isCollapsed) return
    onOpen(task)
  }
  const renderOwner = (task: AgentTask) => <span className="aw-task-assignee" title={personLabel(task.assignee)}>
    {task.assignee && <PixelAvatar {...author(task.assignee)} small/>}<span>{personLabel(task.assignee)}</span>
  </span>
  const replyCount = (task: AgentTask) => counts?.[task.id] ?
    <span className="rc-reply-count" title={'任务里有 '+counts[task.id]+' 条讨论'}><MessagesSquare size={13}/>{counts[task.id]}</span> : null
  const renderStatus = (task: AgentTask) => (
    <TaskStatusControl task={task} label={`任务 #${task.number} 状态`} className="aw-task-status"
      disabled={pending.has(task.id) || bulkBusy} onTask={actOnTask}/>
  )

  const clearDrag = () => {
    setDragging(null)
    setDropColumn(null)
  }

  return (
    <section data-slot="tasks-panel-root" data-testid="channel-task-panel" className="aw-task-panel rc-tasks">
      <header className="aw-task-heading">
        <h2>{scopedChannel?.isDm ? '私信任务' : scopedChannel ? '频道任务' : '任务'} <span>{filtered.length}</span></h2>
        {reconnecting && <small role="status">正在重新连接</small>}
      </header>
      <div data-slot="tasks-panel-toolbar" className="aw-task-toolbar">
          <div className="aw-task-segments" role="group" aria-label="任务范围">
            <button type="button" aria-pressed={scope === 'mine'} onClick={() => setScope('mine')}>我的 <span>{tasks.filter(isMine).length}</span></button>
            <button type="button" aria-pressed={scope === 'all'} onClick={() => setScope('all')}>全部 <span>{tasks.length}</span></button>
          </div>
          <label className="aw-task-search">
            <Search size={16} aria-hidden="true" />
            <input type="search" aria-label="搜索任务" placeholder="搜索任务" value={search} onChange={event => setSearch(event.target.value)} />
          </label>
          <div className="aw-task-filters">
          {!scopedChannel && <label className="rc-filter rc-filter-channel"><Hash size={15}/><select aria-label="按频道筛选任务" value={channelFilter} onChange={event => setChannelFilter(event.target.value)}>
            <option value={ALL}>频道和私信</option>
            {filterChannels.map(id => <option key={id} value={id}>{channelLabel(id)}</option>)}
          </select><ChevronDown size={13}/></label>}
          <label className="rc-filter rc-filter-status"><ListFilter size={15}/><select aria-label="按状态筛选任务" value={statusFilter} onChange={event => setStatusFilter(event.target.value)}>
            <option value={ALL}>状态</option>
            {BOARD_COLUMNS.map(column => <option key={column.status} value={column.status}>{column.label}</option>)}
            <optgroup label="细分状态">
              <option value="waiting">等待协作</option><option value="blocked">受阻</option><option value="in_review">等你确认</option>
            </optgroup>
          </select><ChevronDown size={13}/></label>
          <label className="rc-filter rc-filter-user"><UserRound size={15}/><select aria-label="按创建者筛选任务" value={creatorFilter} onChange={event => setCreatorFilter(event.target.value)}>
            <option value={ALL}>创建者</option>
            {creatorIds.map(id => <option key={id} value={id}>{personLabel(id)}</option>)}
          </select><ChevronDown size={13}/></label>
          <label className="rc-filter rc-filter-user"><UserRoundCheck size={15}/><select aria-label="按负责人筛选任务" value={assigneeFilter} onChange={event => setAssigneeFilter(event.target.value)}>
            <option value={ALL}>负责人</option>
            {assigneeIds.map(id => <option key={id} value={id}>{personLabel(id)}</option>)}
          </select><ChevronDown size={13}/></label>
          <label className="rc-filter rc-filter-sort"><ArrowUpDown size={15}/><select className="aw-task-sort" aria-label="任务排序" value={sort} onChange={event => setSort(event.target.value as TaskSort)}>
            {TASK_SORTS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select><ChevronDown size={13}/></label>
          </div>
          <div className="aw-task-segments" role="group" aria-label="任务视图切换">
            <button type="button" data-testid="channel-task-view-list" aria-label="List (列表)" aria-pressed={viewMode === 'list'} onClick={() => setViewMode('list')}>
              <LayoutList size={15} /> 列表
            </button>
            <button type="button" data-testid="channel-task-view-board" aria-label="Board (看板)" aria-pressed={viewMode === 'board'} onClick={() => { setSelectedIds(new Set()); setBulkMessage(''); setViewMode('board') }}>
              <Columns3 size={15} /> 看板
            </button>
          </div>
          <button type="button" className="aw-task-create" disabled={!defaultChannel} onClick={() => setCreateChannel(defaultChannel.id)}>
            <Plus size={16} /> 新建任务
          </button>
      </div>

      {runRows.length > 0 && (
        <section className="raft-task-runs" aria-label="Agent 执行">
          <h3><Activity size={14} aria-hidden="true" /> Agent 执行</h3>
          <ul>
            {runRows.map(({ job, agent, title, task }) => (
              <li key={job.id} className="raft-task-run">
                <button type="button" className="raft-task-run-link" onClick={() => onOpenRun(job)}>
                  <strong>{task && `#${task.number} `}{title}</strong>
                  <small>{channelLabel(job.channel)} · {agent.name}</small>
                </button>
                <AgentRunStatus agent={agent} job={job} reconnecting={reconnecting} />
                <button type="button" className="raft-run-stop" onClick={() => void onStop(job.id)}>
                  <Square size={12} /> {job.taskId ? '暂停任务' : '停止本轮回复'}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {viewMode === 'board' ? (
        <div className="aw-task-board" ref={board}>
          {BOARD_COLUMNS.map(({ status, label, states }) => {
            const list = filtered.filter(task => states.includes(task.status))
            const isCollapsed = collapsed.has(status)
            const acceptsDrop = dragging && !states.includes(dragging.status) && canMoveTask(dragging, status)
            const toggleColumn = () => setCollapsed(current => {
              const next = new Set(current)
              if (next.has(status)) next.delete(status)
              else next.add(status)
              return next
            })
            return (
              <section key={status} data-slot="task-section" className="raft-board-col" data-drop-target={dropColumn === status || undefined}
                onDragOver={event => {
                  if (!acceptsDrop || !event.dataTransfer.types.includes(TASK_DRAG_TYPE)) return
                  event.preventDefault()
                  event.dataTransfer.dropEffect = 'move'
                  setDropColumn(status)
                }}
                onDragLeave={event => {
                  if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
                  setDropColumn(current => current === status ? null : current)
                }}
                onDrop={event => {
                  if (!acceptsDrop || !dragging || event.dataTransfer.getData(TASK_DRAG_TYPE) !== dragging.id) return
                  event.preventDefault()
                  void changeStatus(dragging, status)
                  clearDrag()
                }}>
                <header>
                  <button type="button" className="aw-task-lane-toggle" data-slot="task-section-trigger" aria-expanded={!isCollapsed}
                    aria-label={`${label}，${list.length} 个任务`} onClick={toggleColumn}>
                    <i className={`rc-mark ${status}`} aria-hidden="true" />
                    <span data-slot="task-section-heading">{label}</span>
                    <span className="aw-task-lane-count" data-slot="task-section-count">{list.length}</span>
                    <ChevronDown size={15} aria-hidden="true" />
                  </button>
                  {states.length > 1 && (
                    <div className="aw-task-lane-states">
                      {states.filter(state => state !== status && list.some(task => task.status === state)).map(state => (
                        <span key={state} className={`aw-badge ${state}`}>{BOARD_STATUS_LABEL[state]}</span>
                      ))}
                    </div>
                  )}
                </header>
                <div data-slot="task-section-panel" className="aw-task-lane-cards" hidden={isCollapsed}>
                  {list.length === 0 && <p data-slot="task-section-empty" className="aw-task-empty">没有{label}的任务</p>}
                  {list.map(task => (
                    <article key={task.id} data-slot="task-card" className="aw-task-card aw-task-board-card" onClick={event=>openFromCard(event,task)}
                      draggable={!pending.has(task.id)} data-dragging={dragging?.id === task.id || undefined}
                      onDragStart={event => {
                        event.dataTransfer.setData(TASK_DRAG_TYPE, task.id)
                        event.dataTransfer.effectAllowed = 'move'
                        setDragging(task)
                      }}
                      onDragEnd={clearDrag}>
                      <div data-slot="task-card-row" className="aw-task-card-context">
                        <span title={channelLabel(task.channel)}>{channelLabel(task.channel)}</span>
                        <strong data-slot="task-card-number">#{task.number}</strong>
                        {task.followed && <Bell size={13} aria-label="已关注"/>}
                        {replyCount(task)}
                      </div>
                      <button type="button" data-slot="task-card-title" title={taskSummary(task)} className="aw-task-title" onClick={() => onOpen(task)}>{taskSummary(task)}</button>
                      <div className="aw-task-card-meta">
                        {renderStatus(task)}
                        {renderOwner(task)}
                        <time dateTime={task.updated} title={dayTime(task.updated)}>{updatedLabel(task.updated)}</time>
                        {!task.assignee && !['paused', 'done', 'closed'].includes(task.status) && (
                          <button type="button" className="aw-task-card-action" disabled={pending.has(task.id)}
                            onClick={() => void actOnTask(task.id, { action: 'claim', agent: 'user' })}>认领</button>
                        )}
                        {task.status === 'in_review' && task.approval?.state === 'pending' && (
                          <button type="button" className="aw-task-card-action" disabled={pending.has(task.id)}
                            onClick={() => void actOnTask(task.id, { action: 'approve' })}><Check size={13} /> 通过</button>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            )
          })}
        </div>
      ) : (
        <div className="aw-traces aw-task-list" onKeyDown={event => {
          if (event.key === 'Escape' && selected.length > 0 && !bulkBusy) setSelectedIds(new Set())
        }}>
          {(selected.length > 0 || bulkMessage) && (
            <div className="aw-task-bulk" role="group" aria-label="批量操作">
              {selected.length > 0 && <>
                <strong>已选 {selected.length} 个</strong>
                <TaskStatusMenu label="批量修改状态" placeholder="修改状态" disabled={bulkBusy}
                  canSelect={status => selected.some(task => task.status !== status) &&
                    selected.every(task => task.status === status || canMoveTask(task, status))}
                  onSelect={status => applyBulk(selected.filter(task => task.status !== status), task => taskStatusAction(task, status))}/>
                <select aria-label="批量修改负责人" value="" disabled={bulkBusy || selected.some(task => task.status === 'paused'||task.status==='in_review')} onChange={event => {
                  const agent = event.target.value
                  void applyBulk(selected, () => ({ action: 'assign', agent, noRun: true }))
                }}>
                  <option value="" disabled>指派负责人</option>
                  <option value="unassigned">未指派</option>
                  <option value="user">我</option>
                  {agents.filter(agent => !agent.archived && selected.every(task => channelById.get(task.channel)?.members.includes(agent.id))).map(agent => (
                    <option key={agent.id} value={agent.id}>{agent.name}</option>
                  ))}
                </select>
                <button type="button" className="aw-task-control" disabled={bulkBusy} onClick={() => {
                  const followed = !selected.every(task => task.followed)
                  void applyBulk(selected, () => ({ action: 'follow', followed }))
                }}><Bell size={14} /> {selected.every(task => task.followed) ? '取消关注' : '关注'}</button>
                <button type="button" className="aw-task-control" disabled={bulkBusy} onClick={() => setDeleteTasks(selected)}><Trash2 size={14} /> 删除</button>
                <button type="button" className="aw-task-control" disabled={bulkBusy} onClick={() => setSelectedIds(new Set())}>取消选择</button>
              </>}
              {bulkMessage && <span role="status">{bulkMessage}</span>}
            </div>
          )}
          <table className="aw-trace-table" aria-label="任务列表">
            <thead><tr>
              <th scope="col"><input type="checkbox" aria-label="选择当前列表任务" disabled={bulkBusy || !filtered.length}
                checked={filtered.length > 0 && selected.length === filtered.length} onChange={event => {
                  setSelectedIds(new Set(event.target.checked ? filtered.map(task => task.id) : []))
                }} /></th>
              <th>{scopedChannel?'任务编号':'频道与任务编号'}</th><th>任务标题</th><th>讨论</th><th>负责人</th><th>状态</th><th>更新时间</th>
            </tr></thead>
            {listSections.map(({ label, rows }) => (
              <tbody key={label}>
                {label && <tr className="aw-task-list-section"><th scope="rowgroup" colSpan={7}>{label} <span>{rows.length}</span></th></tr>}
                {label && !rows.length && <tr><td colSpan={7}><div className="aw-task-empty">没有</div></td></tr>}
                {rows.map(task => (
                  <tr key={task.id} data-slot="list-row" onClick={event=>openFromCard(event,task)} data-selected={selectedIds.has(task.id) || undefined}>
                    <td><input type="checkbox" aria-label={`选择任务 #${task.number} ${task.title}`} disabled={bulkBusy}
                      checked={selectedIds.has(task.id)} onChange={() => toggleSelection(task.id)} /></td>
                    <td title={channelLabel(task.channel)}>{!scopedChannel && channelLabel(task.channel)+':'}#{task.number}</td>
                    <td><button type="button" className="aw-task-title" title={taskSummary(task)} onClick={() => onOpen(task)}>{taskSummary(task)}</button></td>
                    <td>{task.followed && <Bell size={13} aria-label="已关注"/>} {replyCount(task)}</td>
                    <td>{renderOwner(task)}</td>
                    <td>{renderStatus(task)}</td>
                    <td><time dateTime={task.updated} title={dayTime(task.updated)}>{updatedLabel(task.updated)}</time></td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
          {scope==='all' && filtered.length === 0 && <p className="aw-task-empty"><CircleCheck size={16} aria-hidden="true" />没有符合条件的任务</p>}
        </div>
      )}

      {createChannel !== null && (
        <TaskCreateDialog channels={createChannels} initialChannel={createChannel} fixedChannel={Boolean(scopedChannel)}
          agents={agents} channelLabel={channelLabel} onClose={() => setCreateChannel(null)} onCreate={onCreate} />
      )}
      {deleteTasks && <TaskDeleteDialog count={deleteTasks.length} onClose={() => setDeleteTasks(null)}
        onDelete={() => applyBulk(deleteTasks, () => ({ action: 'delete' }))} />}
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
                    {(t.model || t.execution) && <b>{executionLabel(t)}</b>}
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
