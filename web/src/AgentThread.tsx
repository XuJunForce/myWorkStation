import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { DMMenu, DMAvatar } from './DirectMessages'
import { Users, MoreVertical, ArrowDown, Maximize2, Minimize2, Search, ArrowRightLeft, Bell, Check, CheckSquare, Clock, ExternalLink, Pencil, Play, ShieldCheck, Square, Terminal, Trash2, Undo2, X } from 'lucide-react'
import type { Agent, AgentChannel, AgentMessage, AgentRun, AgentTask, AgentTrace } from './agentWorkspaceApi'
import { ACTION_LABEL, STATUS_EN, STATUS_LABEL, dayTime, hhmm } from './agentWorkspaceLabels'
import { AgentHistoryControls, Composer, MessageRow, usePinnedChatResize } from './AgentConversation'
import type { AgentDraft } from './agentDrafts'
import { AgentRunCards } from './AgentRunStatus'
import { TaskDeleteDialog } from './AgentTasks'
import { TaskStatusControl } from './TaskStatusMenu'
import { MemberModal } from './MembersView'
import { TaskExecutions } from './TaskHistory'
import { ConversationTaskCard, TaskDetails } from './ConversationTask'

export function ThreadPane({
  compact, onThreadAction, onSearch, onExpand, expanded, onLocate, onLinkedTask, linkedTask, linkedCount, onAgent,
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
  readOnly,
  draft: replyDraft,
  quote,
  messageActions,
  onDraft,
  sending,
  onReply,
  onConvertToTask,
  onTask,
  onStop,
  onRecall
}: {
  compact?: boolean
  onThreadAction?: (action: string, agent?: string) => Promise<boolean>
  onSearch?: () => void
  onExpand?: () => void
  expanded?: boolean
  onLocate?: () => void
  onLinkedTask?: () => void
  linkedTask?: AgentTask
  linkedCount?: number
  onAgent?: (agent:string) => void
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
  author: (id: string) => { name: string; color: string; handle: string; isAgent?: boolean; status?: Agent['status'] }
  onClose: () => void
  onOpenSource?: () => void
  readOnly: boolean
  draft: AgentDraft
  quote: React.ReactNode
  messageActions: (message: AgentMessage) => Pick<React.ComponentProps<typeof MessageRow>, 'quote' | 'onQuote' | 'onTogglePin' | 'onToggleSave'>
  onDraft: (patch: Partial<AgentDraft>) => void
  sending: boolean
  onReply: () => void
  onConvertToTask: () => Promise<boolean>
  onTask: (tid: string, body: unknown) => Promise<boolean>
  onStop: (id: string) => Promise<boolean>
  onRecall: (message: AgentMessage) => void
}) {
  const [menu, setMenu] = useState<{x:number;y:number;followers:boolean}>()
  const popup = (button: HTMLButtonElement, followers: boolean) => {
    const rect=button.getBoundingClientRect()
    setMenu({x:rect.right-200,y:rect.bottom+6,followers})
  }
  const [note, setNote] = useState('')
  const [executions, setExecutions] = useState(false)
  const [showTraces, setShowTraces] = useState(false)
  const [draft, setDraft] = useState<{ title: string; description: string } | null>(null)
  const [taskSaving, setTaskSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const paused = task?.status === 'paused'
  const list = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  const detail = Boolean(compact && task && onOpenSource)
  const { isPinnedScroll, scrollToEnd } = usePinnedChatResize(list, pinned, !!compact && !!root && !olderPage && !historyFocus, detail)
  const nearEnd = (box: HTMLDivElement) => box.scrollHeight <= box.clientHeight ||
    ((!detail || box.scrollTop > 0) && box.scrollHeight - box.scrollTop - box.clientHeight < 40)
  const [away, setAway] = useState(false)
  const toLatest = () => {
    scrollToEnd()
    setAway(false)
  }
  const checkPosition = () => {
    const box = list.current
    if (!box) return
    pinned.current = isPinnedScroll() || nearEnd(box)
    setAway(!pinned.current)
  }
  // Expanding a short task's history can introduce overflow without
  // resizing the scroller or firing a scroll event.
  useLayoutEffect(() => {
    if (!detail || !root) return
    const box = list.current
    const summary = box?.querySelector('.rc-task-details')
    if (!box || !summary) return
    const resize = new ResizeObserver(() => {
      if (!box.clientHeight) return
      pinned.current = nearEnd(box)
      setAway(!pinned.current)
    })
    resize.observe(box)
    resize.observe(summary)
    return () => resize.disconnect()
  }, [detail, task?.id, root?.id])
  // Each pane owns its position. Incoming results should not move the main
  // timeline or pull a reader away from a task's instructions or history.
  const openedTask = useRef<string | undefined>(undefined)
  const lastReply = replies.at(-1)
  const seenReply = useRef(lastReply?.id)
  useLayoutEffect(() => {
    const box = list.current
    // A newly opened task starts with its summary visible. Ordinary replies,
    // pagination and explicit links to a message keep their own anchor.
    if (box && root && compact && task && openedTask.current !== task.id) {
      openedTask.current = task.id
      seenReply.current = lastReply?.id
      if (!olderPage && !historyFocus && onOpenSource) {
        box.scrollTop = 0
        pinned.current = box.scrollHeight <= box.clientHeight
        setAway(!pinned.current)
        return
      }
    }
    pinned.current = true
    setAway(false)
  }, [root?.id, task?.id, compact, olderPage, historyFocus])
  useLayoutEffect(() => {
    const box = list.current
    if (!box) return
    if (historyFocus) {
      const item = Array.from(box.querySelectorAll<HTMLElement>('[data-msg-id]')).find(el => el.dataset.msgId === historyFocus)
      if (!item) return
      box.scrollTop += item.getBoundingClientRect().top - box.getBoundingClientRect().top - Math.max(0,(box.clientHeight-item.offsetHeight)/2)
      checkPosition()
      item.classList.add('raft-msg-highlight')
      const timer = window.setTimeout(() => item.classList.remove('raft-msg-highlight'), 2500)
      return () => { window.clearTimeout(timer); item.classList.remove('raft-msg-highlight') }
    }
    if (!olderPage && (pinned.current || !compact)) toLatest()
  }, [root?.id, task?.id, compact, replies.at(-1)?.id, runs.length, olderPage, historyFocus])

  useLayoutEffect(() => {
    if (seenReply.current !== lastReply?.id && lastReply?.author==='user' && !olderPage && !historyFocus) toLatest()
    seenReply.current = lastReply?.id
  }, [lastReply?.id, lastReply?.author, olderPage, historyFocus])

  const returns = useMemo(() => new Set(replies.filter(r=>r.returnToSender).map(r=>r.id)), [replies])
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

  const description = task?.description?.startsWith(task.title+'\n')
    ? task.description.slice(task.title.length).trimStart()
    : task?.description
  const participants = (task?.separate ? task.followers : root.followers) || []
  const members = agents.filter(a => !a.archived && channel.members.includes(a.id))
  const following = members.filter(a => channel.isDm || participants.includes(a.id))
  const change = (action:string,agent?:string) => {
    setMenu(undefined)
    if (task?.separate) void onTask(task.id,{action,agent})
    else void onThreadAction?.(action,agent)
  }
  const manage = (action:string) => {
    setMenu(undefined)
    if (task) void onTask(task.id,{action,agent:action==='claim'?task.assignee||'user':undefined,followed:action==='follow'?!task.followed:undefined})
  }
  const approval = task && !root.recalled && task.status === 'in_review' && task.approval?.state === 'pending' && (
            <div className="aw-approval-box">
              <p>
                <ShieldCheck size={13} /> 等你确认 · {task.approval.requester?author(task.approval.requester).name+' 提交了结果':''} {task.approval.reason}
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
          )
  return (
    <aside className={'aw-thread raft-thread-pane'+(detail?' rc-task-pane':'')} aria-label={task && compact?'任务讨论':'线程'}>
      {executions && task && <MemberModal title={'任务 #'+task.number+' · 模型运行记录'} onClose={()=>setExecutions(false)}>
        <TaskExecutions traces={threadTraces} author={author}/>
      </MemberModal>}
      <div className="aw-thread-head raft-panel-header">
        <div className="raft-thread-head-main">
          <div className="raft-thread-head-title-row">
            {detail && task ? <button type="button" className="rc-task-nav"
              aria-label={'任务 #'+task.number+' '+task.title+' · 查看任务信息'} title={task.title}
              onClick={() => { if (list.current) list.current.scrollTop=0; checkPosition() }}>
              <strong>任务 #{task.number}</strong>
            </button> : <strong>{task ? '任务讨论 · #'+task.number : compact?'消息列':'话题讨论'}</strong>}
            {!detail && <span className="raft-thread-channel-badge">
              {channel.isDm ? `@${channel.name}` : `#${channel.name}`}
            </span>}
          </div>
          {!detail && <span className="raft-thread-head-sub">
            {replyCount > 0 ? `共 ${replyCount} 条回复` : '暂无回复'}
          </span>}
        </div>
        <div className="raft-thread-head-actions">
          {compact && <>
            <button type="button" className="widget-icon-btn rc-watchers" aria-expanded={!!menu?.followers} aria-label={following.length+' 个 Agent 正在关注'} title={following.length+' 个 Agent 正在关注'}
              onClick={e=>popup(e.currentTarget,true)}>
              {following.length ? <span>{following.slice(0,3).map(a=><DMAvatar key={a.id} agent={a}/>)}</span> : <Users size={15}/>}
              {following.length}
            </button>
            {(!task || detail) && <button type="button" className="widget-icon-btn" aria-label={detail?'任务操作':'消息列操作'} aria-expanded={!!menu&&!menu.followers} onClick={e=>popup(e.currentTarget,false)}><MoreVertical size={17}/></button>}
            {onExpand && <button type="button" className="widget-icon-btn" aria-label={expanded?'还原消息列':'展开消息列'} onClick={onExpand}>
              {expanded?<Minimize2 size={15}/>:<Maximize2 size={15}/>}</button>}
          </>}
          {!compact && !readOnly && !task && !root.taskId && !root.recalled && (
            <button
              type="button"
              className="raft-convert-btn-sm"
              title="将此消息转为任务"
              onClick={() => void onConvertToTask()}
            >
              <CheckSquare size={12} /> 转为任务
            </button>
          )}
          {!detail && <button type="button" className="widget-icon-btn" aria-label="关闭线程" onClick={onClose}>
            <X size={15} />
          </button>}
        </div>
      </div>

      {menu && <DMMenu position={menu} label={menu.followers?'关注者':detail?'任务操作':'消息列操作'} onClose={()=>setMenu(undefined)}>
        {menu.followers ? <>
          <small>{following.length} 个 Agent 正在关注</small>
          {following.map(a=><div key={a.id} className="rc-follower">
            <button role="menuitem" disabled={!onAgent} onClick={()=>{setMenu(undefined);onAgent?.(a.id)}}>
              <DMAvatar agent={a}/><span>{a.name}</span><small>{!a.enabled?'已停用':a.status==='working'?'工作中':a.status==='error'?'异常':'在线'}</small>
            </button>
            {!readOnly && !channel.isDm && (!task || task.separate) && (
              <button role="menuitem" aria-label={'将 '+a.name+' 移出关注者'} onClick={()=>change('remove_follower',a.id)}><X size={13}/></button>
            )}
          </div>)}
          {(!task || task.separate) && !readOnly && !channel.isDm && members.filter(a=>!participants.includes(a.id)).map(a=>
            <button key={a.id} role="menuitem" onClick={()=>change('add_follower',a.id)}>添加 {a.name} 为关注者</button>)}
        </>:task ? <>
          <button role="menuitem" onClick={()=>manage('follow')}><Bell/>{task.followed?'取消关注任务':'关注任务'}</button>
          {threadTraces.some(t=>t.action==='run'||t.action==='silent')&&<button role="menuitem" onClick={()=>{setMenu(undefined);setExecutions(true)}}><Terminal/>模型运行记录</button>}
          {onSearch && <button role="menuitem" onClick={()=>{setMenu(undefined);onSearch()}}><Search/>搜索任务</button>}
          {onOpenSource && <button role="menuitem" onClick={()=>{setMenu(undefined);onOpenSource()}}><ExternalLink/>{channel.isDm?'在私信中查看':'在频道中查看'}</button>}
          {!readOnly && !root.recalled && <>
            {paused && (!task.pausedBy || task.pausedBy===task.id) && <button role="menuitem" onClick={()=>manage('resume')}><Play/>继续任务</button>}
            {!paused && ['in_progress','waiting'].includes(task.status) && <button role="menuitem" onClick={()=>manage('pause')}><Square/>暂停任务</button>}
            {task.status==='todo' && <button role="menuitem" onClick={()=>manage('claim')}><CheckSquare/>认领任务</button>}
            {task.status==='done' || task.status==='closed' ?
              <button role="menuitem" onClick={()=>manage('reopen')}><Undo2/>重新打开</button> :
              <button role="menuitem" onClick={()=>manage('close')}><X/>关闭任务</button>}
          </>}
          {!readOnly && <button role="menuitem" className="danger" onClick={()=>{setMenu(undefined);setConfirmDelete(true)}}><Trash2/>删除任务</button>}
        </>:<>
          <button role="menuitem" onClick={()=>change(root.following?'unfollow_thread':'follow_thread')}><Bell/>{root.following?'取消关注消息列':'关注消息列'}</button>
          <button role="menuitem" onClick={()=>{setMenu(undefined);onSearch?.()}}><Search/>搜索消息列</button>
          <button role="menuitem" onClick={()=>{setMenu(undefined);onLocate?.()}}><ExternalLink/>{channel.isDm?'在私信中查看':'在频道中查看'}</button>
          {!readOnly && !root.recalled && !root.taskId && <button role="menuitem" onClick={()=>{setMenu(undefined);void onConvertToTask()}}><CheckSquare/>创建任务</button>}
        </>}
      </DMMenu>}
      {task && !detail && (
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
                  {description && description !== task.title && <p>{description}</p>}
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
                <ArrowRightLeft size={11} /> 交接 {task.hops} 次：{task.handoffs.map(pair => pair.split('→').map(id=>author(id).name).join(' → ')).join('、')}
              </span>
            )}
          </div>
          {!readOnly && !root.recalled && <div className="aw-thread-controls">
            <label>
              状态
              <TaskStatusControl task={task} disabled={paused} onTask={onTask}/>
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
                  .filter(a => a.enabled && !a.archived && (channel.isDm ? a.id === channel.dmAgent : channel.members.includes(a.id)))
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

          {approval}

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
                      <span>{dayTime(tr.created)} · {author(tr.actor).name} · {tr.output ? tr.output+' ' : ''}{tr.reason}</span>
                      {tr.durationMs ? <em>{tr.durationMs}ms</em> : null}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <div className="aw-thread-list" ref={list} onScroll={checkPosition} role="log" aria-label={task?'任务讨论消息':'消息列回复'}>
        {detail && task && onOpenSource && <TaskDetails task={task} root={root} channel={channel} agents={agents} author={author}
          traces={threadTraces} returned={returns} onTask={onTask} onSource={onOpenSource} onAgent={onAgent} readOnly={readOnly||!!root.recalled}>
          {paused && <div className="rc-paused">{task.pausedBy && task.pausedBy!==task.id?'随上级任务暂停':
            <button disabled={readOnly} onClick={()=>manage('resume')}><Play size={12}/>继续任务</button>}</div>}
          {approval}
        </TaskDetails>}
        {(!compact || !task) && <div className="raft-thread-root-card">
          <MessageRow m={root} {...messageActions(root)} author={author(root.author)} hasTask={Boolean(task||linkedTask)} onRecall={() => onRecall(root)}>
            {onLinkedTask && !task && linkedTask && (compact ?
              <ConversationTaskCard task={linkedTask} count={linkedCount} author={author} open={onLinkedTask}/> :
              <button className="rc-link-task" onClick={onLinkedTask}><CheckSquare size={12}/>打开关联任务</button>)}
          </MessageRow>
        </div>}
        <div className="raft-thread-sep">
          <span>{compact ? '回复的开头' : replyCount > 0 ? `${replyCount} 条回复` : '开始回复'}</span>
        </div>
        <AgentHistoryControls before={historyBefore} olderPage={olderPage} onOlder={onOlder} onLatest={onLatest} />
        {replies.filter(r=>!(detail && r.kind==='system' && r.author==='system' && /^@\S+ 认领了任务 #\d+$/.test(r.content))).map(r => (
          <MessageRow key={r.id} m={r} {...messageActions(r)} author={author(r.author)} hasTask onRecall={() => onRecall(r)}
            assignment={task && r.kind==='handoff' ? {number:task.number, title:task.title} : undefined}
            recipient={r.handoffReason && r.mentions?.[0] ? author(r.mentions[0]) : undefined} />
        ))}
        <AgentRunCards runs={runs} reconnecting={reconnecting} onStop={onStop} />
      </div>
      {compact && away && !olderPage && (
        <div className="raft-chat-bottom-controls">
          <div className="bottom-jump-controls-main">
            <button type="button" onClick={toLatest}><ArrowDown size={15}/> 回到底部</button>
          </div>
        </div>
      )}

      {!readOnly && !root.recalled && <Composer compact={compact} currentUser={author('user')}
        agents={agents.filter(a => channel.members.includes(a.id))}
        value={replyDraft.text}
        quote={quote}
        files={replyDraft.files}
        onChange={text => onDraft({ text })}
        onFilesChange={files => onDraft({ files })}
        onSubmit={onReply}
        sending={sending}
        label={compact ? task ? '在任务里发消息' : '发送消息至消息列' : '线程回复输入框'}
        placeholder={paused ? '补充更正，继续任务后生效…' : compact?task?'在任务里发消息':'发送消息至消息列': channel.isDm ? `回复 @${channel.name}…` : '继续追问或 @其他 Agent 协作接力…'}
      />}
      {confirmDelete && task && <TaskDeleteDialog count={1} onClose={() => setConfirmDelete(false)} onDelete={async () => {
        if (await onTask(task.id, { action: 'delete' })) onClose()
      }} />}
    </aside>
  )
}
