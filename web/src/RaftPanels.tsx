import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  Activity,
  FileCode2,
  MessagesSquare,
  CheckSquare,
  ChevronDown,
  Copy,
  Forward,
  Hash,
  ListChecks,
  Lock,
  Maximize2,
  Minimize2,
  Paperclip,
  Plus,
  Search,
  X
} from 'lucide-react'
import { PaneSeparator } from './AgentPaneLayout'
import { PixelAvatar } from './AgentConversation'
import type {
  AgentMessage,
  AgentTask,
  AgentWorkspace,
  AgentChannel,
  Agent,
  AgentReplyPreview
} from './agentWorkspaceApi'
import { DMAvatar, DMMenu } from './DirectMessages'
import { conversationEntries } from './RaftNavigator'
import { hhmm } from './agentWorkspaceLabels'
import { BOARD_COLUMNS, boardColumn, stateLabel } from './taskStatus'

type Author = (id: string) => { name: string; color: string; avatarUrl?: string; isAgent?: boolean }
export const chatPath = (channel: string) =>
  channel.startsWith('dm:')
    ? '/agents/dm/' + encodeURIComponent(channel.slice(3))
    : '/agents/channel/' + encodeURIComponent(channel)
export function messageLink(m: AgentMessage) {
  const u = new URL(chatPath(m.channel), window.location.origin)
  if (m.discussion && m.taskId) u.searchParams.set('task', m.taskId)
  else if (m.thread) u.searchParams.set('thread', m.channel + ':' + m.thread)
  u.searchParams.set('msg', m.id)
  return u.href
}

export function ReplyPreview({
  preview,
  author,
  open
}: {
  preview: AgentReplyPreview
  author: Author
  open: () => void
}) {
  return (
    <button type="button" className="rc-preview" aria-label={preview.count + ' 条回复'} onClick={open}>
      <b>{preview.messages.every(m=>m.kind==='system') && <MessagesSquare size={13}/>}{preview.count} 条回复</b>
      {preview.messages
        .filter((m) => m.kind !== 'system')
        .map((m) => {
          const a = author(m.author)
          const text = m.recalled
            ? '消息已撤回'
            : m.content.replace(/[*_`>~]/g, '').replace(/\s+/g, ' ') +
              (m.attachments?.length ? (m.content ? ' · ' : '') + m.attachments.length + ' 个附件' : '')
          return (
            <span key={m.id}>
              <PixelAvatar {...a} small />
              <strong>{a.name}</strong>
              <span>{text}</span>
              <time>{hhmm(m.created)}</time>
            </span>
          )
        })}
    </button>
  )
}

export type DockKey = 'artifacts' | 'board' | 'files' | 'traces' | `task:${string}`

export function Dock({
  width,
  resize,
  tabs,
  active,
  tasks,
  open,
  close,
  children,
  expand,
  expanded
}: {
  width: number
  resize: (width:number) => void
  tabs: DockKey[]
  active: DockKey
  tasks: AgentTask[]
  open: (id: DockKey) => void
  close: (id: DockKey) => void
  children: ReactNode
  expand: () => void
  expanded: boolean
}) {
  const [addMenu,setAddMenu] = useState<{x:number;y:number}>()
  const selected = useRef<HTMLButtonElement>(null)
  useLayoutEffect(()=>{
    selected.current?.scrollIntoView({inline:'nearest',block:'nearest'})
  },[active])
  const label = (id: DockKey) => {
    if (id === 'board') return '任务'
    if (id === 'artifacts') return 'Artifacts'
    if (id === 'files') return '文件'
    if (id === 'traces') return '决策轨迹'
    const task = tasks.find((t) => t.id === id.slice(5))
    return task ? '#' + task.number + ' ' + task.title : '任务详情'
  }
  return (
    <section className="rc-dock" aria-label="会话面板">
      {!expanded && <PaneSeparator width={width} resize={resize} label="调整会话面板宽度" className="rc-dock-splitter"/>}
      <div className="rc-dock-head">
        <div role="tablist" aria-label="会话工具">
          {tabs.map((id) => (
            <span key={id} className={active === id ? 'current' : ''}>
              <button ref={active===id?selected:undefined} role="tab" aria-selected={active === id} onClick={() => open(id)} title={label(id)}>
                {id === 'artifacts' ? <FileCode2/> : id === 'files' ? <Paperclip /> : id === 'board' ? <ListChecks /> : id === 'traces' ? <Activity/> : <i className={'rc-mark '+tasks.find(t=>t.id===id.slice(5))?.status}/>}
                <span>{label(id)}</span>
              </button>
              <button aria-label={'关闭' + label(id)} onClick={() => close(id)}>
                <X />
              </button>
            </span>
          ))}
        </div>
        <button aria-label="新标签页" aria-haspopup="menu" aria-expanded={!!addMenu} title="新标签页" onClick={e=>{
          const box=e.currentTarget.getBoundingClientRect()
          setAddMenu({x:box.right-190,y:box.bottom+5})
        }}><Plus/></button>
        {addMenu && <DMMenu position={addMenu} label="新标签页" onClose={()=>setAddMenu(undefined)}>
          {(['board','files','artifacts','traces'] as DockKey[]).map(key=>
            <button key={key} role="menuitem" onClick={()=>{setAddMenu(undefined);open(key)}}>
              {key==='board'?<ListChecks/>:key==='files'?<Paperclip/>:key==='artifacts'?<FileCode2/>:<Activity/>}{label(key)}
            </button>)}
        </DMMenu>}
        <button aria-label={expanded ? '还原面板' : '最大化面板'} title={expanded ? '还原' : '最大化'} onClick={expand}>
          {expanded ? <Minimize2 /> : <Maximize2 />}
        </button>
      </div>
      <div role="tabpanel" aria-label={label(active)} className="rc-dock-body">
        {children}
      </div>
    </section>
  )
}

export function ChannelTasks({
  tasks,
  channel,
  author,
  open,
  create,
  readOnly
}: {
  tasks: AgentTask[]
  channel: AgentChannel
  author: Author
  open: (t: AgentTask) => void
  create: () => void
  readOnly: boolean
}) {
  const [filter, setFilter] = useState('all')
  const [query, setQuery] = useState('')
  const matches = tasks
    .filter(
      (t) =>
        t.channel === channel.id &&
        (filter === 'all' || (filter === 'open' && !['closed', 'done'].includes(t.status)) || filter === boardColumn(t.status)) &&
        (t.title + ' #' + t.number + ' ' + (t.assignee ? author(t.assignee).name : ''))
          .toLowerCase()
          .includes(query.trim().toLowerCase())
    )
    .reverse()
  return (
    <section className="rc-channel-tasks">
      <header>
        <strong>
          {channel.isDm ? '@' : '#'}
          {channel.name}
        </strong>
        <button disabled={readOnly} onClick={create}>
          <Plus size={15} />
          新建任务
        </button>
      </header>
      <div className="rc-task-filter">
        <Search size={15} />
        <input
          type="search"
          aria-label="搜索会话任务"
          value={query}
          placeholder="搜索任务"
          onChange={(e) => setQuery(e.target.value)}
        />
        <select aria-label="任务状态筛选" value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="all">全部状态</option>
          <option value="open">未完成</option>
          {BOARD_COLUMNS.map(({status:key, label:value}) => (
            <option key={key} value={key}>
              {value}
            </option>
          ))}
        </select>
      </div>
      {!matches.length && (
        <div className="aw-empty-inline">{query || filter !== 'all' ? '没有匹配的任务' : '暂无任务'}</div>
      )}
      {matches.map((t) => (
        <button type="button" key={t.id} className="rc-task-entry" onClick={() => open(t)}>
          <span>
            <small>#{t.number}</small>
            {t.title}
          </span>
          <span>
            <span className={'rc-task-state ' + t.status}><i/>{stateLabel(t.status)}</span>
            <small>{t.assignee ? author(t.assignee).name : '未指派'}</small>
          </span>
        </button>
      ))}
    </section>
  )
}

export function ForwardDialog({
  ws,
  messages,
  author,
  onSend,
  close
}: {
  ws: AgentWorkspace
  messages: AgentMessage[]
  author: Author
  onSend: (targets: string[], note: string) => Promise<boolean>
  close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [query, setQuery] = useState('')
  const [targets, setTargets] = useState<string[]>([])
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const entries = conversationEntries(ws, true)
  const source = entries.find((entry) => entry.id === messages[0].channel)
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={dialog}
      aria-label="转发消息"
      className="rc-forward"
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          if (busy || !targets.length) return
          setBusy(true)
          if (await onSend(targets, note)) close()
          else {
            setFailed(true)
            setBusy(false)
          }
        }}
      >
        <header>
          <strong>转发消息</strong>
          <button type="button" disabled={busy} onClick={close} aria-label="关闭">
            <X size={17} />
          </button>
        </header>
        <p>
          来自 {source?.agent ? '@' : '#'}
          {source?.name || '当前会话'} · {messages.length} 条消息
        </p>
        <div className="rc-forward-preview">
          {messages.map((m) => (
            <div key={m.id}>
              <b>{author(m.author).name}</b> {m.content}
              {!!m.attachments?.length && <small> · {m.attachments.length} 个附件</small>}
            </div>
          ))}
        </div>
        <input
          type="search"
          autoFocus
          placeholder="搜索频道或私信"
          aria-label="搜索转发目标"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="rc-forward-list">
          {entries
            .filter((entry) =>
              (entry.name + ' ' + (entry.agent?.handle || ''))
                .toLowerCase()
                .includes(query.toLowerCase().replace(/^[@#]/, ''))
            )
            .map(({ id, agent, name, channel }) => (
              <label key={id}>
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={targets.includes(id)}
                  onChange={() => setTargets((old) => (old.includes(id) ? old.filter((v) => v !== id) : [...old, id]))}
                />
                {agent ? <DMAvatar agent={agent} /> : channel?.visibility === 'private' ? <Lock /> : <Hash />}
                <span>{name}</span>
                {agent && <small>@{agent.handle}</small>}
              </label>
            ))}
        </div>
        {targets.length > 0 && (
          <small>
            发送至{' '}
            {entries
              .filter((e) => targets.includes(e.id))
              .map((e) => (e.agent ? '@' : '#') + e.name)
              .join('、')}
          </small>
        )}
        <textarea
          rows={2}
          aria-label="转发附言"
          placeholder="添加附言（可选）"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        {failed && <div role="alert">转发失败，请检查附件与目标会话后重试。</div>}
        <footer>
          <button type="button" disabled={busy} onClick={close}>
            取消
          </button>
          <button type="submit" disabled={busy || !targets.length}>
            <Forward size={15} />
            转发{targets.length ? ' (' + targets.length + ')' : ''}
          </button>
        </footer>
      </form>
    </dialog>
  )
}

export function WorkspaceMenu({
  title,icon,manage,compact,
  change,
  agents,
  showProfile,
  openInbox,
  openApprovals,
  focusMode,
  toggleFocus
}: {
  title:string
  icon?:string
  manage:()=>void
  focusMode: boolean
  toggleFocus: () => void
  compact: boolean
  change: () => void
  agents: Agent[]
  showProfile: (id: string) => void
  openInbox: () => void
  openApprovals: () => void
}) {
  const [menu, setMenu] = useState<{ x: number; y: number }>()
  return (
    <>
      <button
        className="rc-workspace"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          setMenu({ x: r.left + 6, y: r.bottom + 4 })
        }}
        aria-label="工作区菜单"
        aria-expanded={!!menu}
      >
        <b>{icon?.startsWith('data:image/png;')?<img alt="" src={icon}/>:icon||Array.from(title)[0]?.toUpperCase()}</b>
        <span>{title}</span>
        <ChevronDown size={15} />
      </button>
      {menu && (
        <DMMenu label="工作区菜单" position={menu} onClose={() => setMenu(undefined)}>
          <button
            role="menuitem"
            onClick={() => {
              setMenu(undefined)
              change()
            }}
          >
            {compact ? '切换为按电脑分组' : '切换为紧凑布局'}
          </button>
          <button
            role="menuitem"
            onClick={() => {
              setMenu(undefined)
              toggleFocus()
            }}
          >
            {focusMode ? '退出专注模式' : '专注模式'}
          </button>
          <button
            role="menuitem"
            onClick={() => {
              setMenu(undefined)
              openInbox()
            }}
          >
            收件箱
          </button>
          <button
            role="menuitem"
            onClick={() => {
              setMenu(undefined)
              openApprovals()
            }}
          >
            待审批
          </button>
          <button role="menuitem" onClick={()=>{setMenu(undefined);manage()}}>工作区设置</button>
          {agents
            .filter((a) => a.status === 'working')
            .map((a) => (
              <button
                role="menuitem"
                key={a.id}
                onClick={() => {
                  setMenu(undefined)
                  showProfile(a.id)
                }}
              >
                {a.name} · 执行中
              </button>
            ))}
        </DMMenu>
      )}
    </>
  )
}
