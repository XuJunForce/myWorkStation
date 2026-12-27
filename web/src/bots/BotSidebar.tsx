import {WorkbenchButton} from '../Workbench'
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  CalendarClock,
  ChevronsDownUp,
  ChevronsUpDown,
  Download,
  House,
  LayoutTemplate,
  List,
  PanelLeft,
  SlidersHorizontal,
  Archive,
  ChevronDown,
  ChevronRight,
  Ellipsis,
  Folder,
  FolderPlus,
  GitBranch,
  MessageCircle,
  Pause,
  Pin,
  Play,
  Plus,
  Search,
  Users,
  X,
} from 'lucide-react'
import { WorkingMark, botLine, chatAge, type BotActivity } from './orca'
import { ManagementDialog } from '../ManagementDialog'
import type { AgentChannel, AgentSearchResult } from '../agentWorkspaceApi'
import { BotError, BotIcon } from './BotSetup'
import { botApi, chatName, home, needsYou, owner, useBotAction, type Bots, type Navigation, type Navigate } from './api'

const titles = {
  new_chat: '新建对话',
  new_worker: '新建代码工作区',
  new_group: '新建群聊',
  rename_chat: '重命名会话',
  bind_path: '关联项目',
  group_members: '管理群成员',
  new_folder: '新建文件夹',
  rename_folder: '重命名文件夹',
  delete_folder: '解散文件夹',
  close_chat: '关闭会话',
  move: '移动 Bot',
  move_chat: '移动群聊',
}
export type ChatEdit = { action: keyof typeof titles; bot?: string; channel?: string; folder?: string }
type SideProps = {
  ws: Bots
  nav: Navigation
  go: Navigate
  refresh: () => void
  create: (folder: string, action: 'new' | 'templates' | 'import') => void
  activity: BotActivity
  collapse: () => void
  edit: (input: ChatEdit) => void
  search: () => void
  close?: () => void
}

type Action = [string, () => void, boolean?, React.ReactNode?, boolean?]
export function Options({
  label,
  actions,
  icon,
  className = '',
  align = 'end',
}: {
  label: string
  actions: Action[]
  icon?: React.ReactNode
  className?: string
  align?: 'start' | 'end'
}) {
  const [pos, set] = useState<{ top?: number; bottom?: number; left: number }>()
  const holder = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!pos) return
    const out = (event: Event) => {
      if (!holder.current?.contains(event.target as Node)) set(undefined)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        set(undefined)
        trigger.current?.focus()
      }
    }
    document.addEventListener('pointerdown', out, true)
    document.addEventListener('keydown', escape, true)
    document.addEventListener('scroll', out, true)
    window.addEventListener('resize', out)
    return () => {
      document.removeEventListener('pointerdown', out, true)
      document.removeEventListener('keydown', escape, true)
      document.removeEventListener('scroll', out, true)
      window.removeEventListener('resize', out)
    }
  }, [pos])
  const toggle = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (pos) {
      set(undefined)
      return
    }
    const rect = e.currentTarget.getBoundingClientRect()
    const left = Math.max(8, Math.min(align === 'start' ? rect.left : rect.right - 196, window.innerWidth - 204))
    const above = rect.bottom + actions.length * 32 + 24 > innerHeight && rect.top > innerHeight / 2
    set(above ? { bottom: innerHeight - rect.top + 5, left } : { top: rect.bottom + 5, left })
    if (!e.detail)
      requestAnimationFrame(() => menu.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus())
  }
  return (
    <div
      ref={holder}
      className={'bt-more ' + className}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) set(undefined)
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="bt-icon"
        aria-expanded={!!pos}
        aria-label={label}
        title={label}
        onClick={toggle}
      >
        {icon || <Ellipsis size={14} />}
      </button>
      {pos && (
        <div
          role="group"
          ref={menu}
          className="bt-popover"
          style={pos}
          aria-label={label}
          onKeyDown={(e) => {
            if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
            const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
            if (!buttons.length) return
            e.preventDefault()
            const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
            buttons[
              e.key === 'Home'
                ? 0
                : e.key === 'End'
                  ? buttons.length - 1
                  : (index + (e.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length
            ]?.focus()
          }}
        >
          {actions.map(([title, action, danger, symbol, disabled]) => (
            <button
              type="button"
              key={title}
              disabled={disabled}
              className={danger ? 'bt-danger' : ''}
              onClick={() => {
                set(undefined)
                action()
              }}
            >
              {symbol}
              {title}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function BotSidebar({ ws, nav, go, refresh, create, edit, search, close, activity, collapse }: SideProps) {
  const { run, error, busy } = useBotAction(refresh)
  const [folded, fold] = useState<string[]>([])
  const [closed, foldBots] = useState(false)
  const [showSearch, find] = useState(false)
  const [query, filter] = useState('')
  const [sort, order] = useState<'recent' | 'name'>('recent')
  const [filterMode, setFilter] = useState<'all' | 'unread' | 'working'>('all')
  const [, tick] = useState(Date.now)
  useEffect(() => {
    const clock = setInterval(() => tick(Date.now()), 30000)
    return () => clearInterval(clock)
  }, [])
  const [open, unfold] = useState<Set<string>>(new Set(nav.bot ? [nav.bot] : []))
  const current = ws.channels.find((c) => c.id === nav.chat)
  const currentFolder = current?.isDm && nav.bot ? ws.bots.profiles[nav.bot]?.folder : current?.section
  useLayoutEffect(() => {
    const id = nav.bot
    if (!id || !nav.chat) return
    foldBots(false)
    unfold((prev) => (prev.has(id) ? prev : new Set(prev).add(id)))
    if (currentFolder) fold((prev) => prev.filter((key) => key !== 'folder:' + currentFolder))
  }, [nav.bot, nav.chat, currentFolder])
  // Reveal on navigation and when leaving search. Keep the ref stable across
  // syncs and timer ticks so a user looking through the list stays in place.
  const revealChat = useCallback(
    (row: HTMLDivElement | null) => {
      if (row && !showSearch && filterMode === 'all') row.scrollIntoView({ block: 'nearest' })
    },
    [showSearch, filterMode, sort]
  )
  const toggle = (id: string) => fold((v) => (v.includes(id) ? v.filter((k) => k !== id) : v.concat(id)))
  const active = ws.agents.filter((a) => !a.archived)
  const count = ws.tasks.filter(needsYou).length
  const { profiles, folders = [], disabled } = ws.bots
  const groups = ws.channels.filter((ch) => !ch.isDm && !ch.archived && owner(ws, ch))
  const act = (body: object) => void run('/actions', body)
  const match = (text: string) => !showSearch || text.toLowerCase().includes(query.toLowerCase().trim())
  const visible = (ch: AgentChannel) =>
    filterMode === 'all' ||
    (filterMode === 'unread' ? !!(ch.dmUnread || ch.unread) : ws.pendingJobs?.some((j) => j.channel === ch.id))
  function drop(e: React.DragEvent, folder: string) {
    const data = e.dataTransfer.getData('application/mws-bot')
    if (!data) return
    e.preventDefault()
    e.stopPropagation()
    const [bot, channel] = data.split('\n')
    act({ action: channel ? 'move_chat' : 'move', bot, channel, folder })
  }
  const allow = (e: React.DragEvent) => {
    if (e.dataTransfer.types.includes('application/mws-bot')) {
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
    }
  }
  function chatRow(ch: AgentChannel) {
    const bot = owner(ws, ch, nav.bot)
    const target = { bot, channel: ch.id }
    const name = chatName(ch)
    const selected = nav.chat === ch.id
    const running = ws.pendingJobs?.some((j) => j.channel === ch.id && j.started)
    const unread = ch.isDm ? ch.dmUnread : ch.unread
    const actions: Action[] = [
      [ch.pinned ? '取消置顶' : '置顶', () => act({ ...target, action: 'pin_chat', on: !ch.pinned })],
      ['重命名', () => edit({ ...target, action: 'rename_chat' })],
    ]
    if (!ch.botWorker) actions.push(['关联项目', () => edit({ ...target, action: 'bind_path' })])
    if (!ch.isDm)
      actions.push(
        ['管理群成员', () => edit({ ...target, action: 'group_members' })],
        ['移动到…', () => edit({ ...target, action: 'move_chat', folder: ch.section })]
      )
    actions.push(['关闭会话', () => edit({ ...target, action: 'close_chat' }), true])
    const main = ch.id.startsWith('dm:')
    const Symbol = ch.botWorker ? GitBranch : main ? House : ch.isDm ? MessageCircle : Users
    return (
      <div
        key={ch.id}
        ref={selected ? revealChat : undefined}
        className={'bt-line bt-row bt-chat-link' + (selected ? ' active' : '') + (main ? ' is-home' : '')}
        draggable={!ch.isDm}
        onDragStart={(e) => e.dataTransfer.setData('application/mws-bot', bot + '\n' + ch.id)}
      >
        <button
          className="bt-link"
          onClick={() => go({ bot, chat: ch.id })}
          aria-label={name}
          aria-current={selected ? 'page' : undefined}
          title={name}
        >
          <span className="bt-mark-anchor">
            <Symbol size={12} />
            {running && <WorkingMark />}
          </span>
          <span className="bt-truncate">{name}</span>
          {ch.pinned && <Pin size={11} />}
          {!!unread && <em>{unread}</em>}
          {!running && !unread && <time>{chatAge(ch, activity)}</time>}
        </button>
        {!main && <Options label={name + '的选项'} actions={actions} />}
      </div>
    )
  }
  function section(folder: string) {
    const key = 'folder:' + folder
    const hidden = folded.includes(key)
    const chats = groups.filter((c) => (c.section || '') === folder && match(c.name) && visible(c))
    const bots = active
      .filter((a) => (profiles[a.id]?.folder || '') === folder)
      .map((a) => {
        const direct = ws.channels
          .filter((c) => c.dmAgent === a.id && !c.archived)
          .sort(
            (l, r) =>
              Number(r.id === home(a.id)) - Number(l.id === home(a.id)) ||
              Number(!!r.pinned) - Number(!!l.pinned) ||
              (activity.get(r.id)?.created || r.created).localeCompare(activity.get(l.id)?.created || l.created)
          )
        const line = botLine(a, ws, activity)
        const recent =
          direct
            .map((c) => activity.get(c.id)?.created || c.created)
            .sort()
            .pop() ||
          a.created ||
          ''
        return { a, direct, line, recent }
      })
      .filter(
        ({ a, direct }) =>
          (match(a.name + ' ' + a.handle) || direct.some((c) => match(chatName(c)))) && direct.some(visible)
      )
    bots.sort(
      (l, r) =>
        Number(!!profiles[r.a.id]?.pinned) - Number(!!profiles[l.a.id]?.pinned) ||
        (sort === 'recent' ? r.recent.localeCompare(l.recent) : l.a.name.localeCompare(r.a.name))
    )
    const unreadCount = hidden
      ? [...chats, ...bots.flatMap((e) => e.direct)].reduce((n, c) => n + (c.isDm ? c.dmUnread || 0 : c.unread || 0), 0)
      : 0
    if (((showSearch && query) || filterMode !== 'all') && !bots.length && !chats.length) return null
    return (
      <section
        key={key}
        className={'bt-section' + (folder ? ' bt-in-folder' : '')}
        onDrop={(e) => drop(e, folder)}
        onDragOver={allow}
      >
        {folder && (
          <div className="bt-line bt-row bt-label">
            <button className="bt-link" aria-expanded={!hidden} onClick={() => toggle(key)}>
              {hidden ? <ChevronRight size={13} /> : <ChevronDown size={13} />} <Folder size={14} />
              <span className="bt-truncate">{folder}</span>
              {!!unreadCount && <em aria-label={unreadCount + ' 条未读'}>{unreadCount}</em>}
            </button>
            <Options
              label={folder + '的选项'}
              actions={[
                ['在此新建 Bot', () => create(folder, 'new')],
                ['重命名', () => edit({ action: 'rename_folder', folder })],
                ['解散文件夹', () => edit({ action: 'delete_folder', folder }), true],
              ]}
            />
          </div>
        )}
        {!hidden && (
          <>
            {bots.map(({ a, direct, line }) => {
              const p = profiles[a.id] || {}
              const opened = open.has(a.id) || !!(showSearch && query.trim())
              const unread = direct.reduce((sum, c) => sum + (c.dmUnread || 0), 0)
              return (
                <div
                  className="bt-bot-entry"
                  key={a.id}
                  draggable
                  onDragStart={(e) => {
                    if (e.target === e.currentTarget) e.dataTransfer.setData('application/mws-bot', a.id)
                  }}
                >
                  <div className="bt-line bt-row bt-bot-row">
                    <button
                      className="bt-link"
                      aria-label={a.name}
                      title={a.name}
                      onClick={() => {
                        unfold((prev) => new Set(prev).add(a.id))
                        go({ bot: a.id, chat: home(a.id) })
                      }}
                    >
                      <span className="bt-mark-anchor">
                        <BotIcon value={p.icon} />
                        {line.busy && <WorkingMark />}
                      </span>
                      <span className="bt-row-text">
                        <span>
                          <span className={'bt-truncate' + (unread ? ' is-unread' : '')}>{a.name}</span>
                          {p.pinned && <Pin size={11} />}
                          {!line.asks && <time>{line.age}</time>}
                        </span>
                        {line.text && <small className="bt-truncate">{line.text}</small>}
                      </span>
                      {line.asks > 0 ? <em>{line.asks}</em> : !opened && unread > 0 ? <em>{unread}</em> : null}
                    </button>
                    <div className="bt-row-end">
                      <Options
                        label={a.name + '的选项'}
                        actions={[
                          ['新建对话', () => edit({ action: 'new_chat', bot: a.id })],
                          ['新建代码工作区', () => edit({ action: 'new_worker', bot: a.id, channel: home(a.id) })],
                          [p.pinned ? '取消置顶' : '置顶', () => act({ action: 'pin', bot: a.id, on: !p.pinned })],
                          ['移动到…', () => edit({ action: 'move', bot: a.id, folder: p.folder })],
                          ['自动化', () => go({ bot: a.id, chat: home(a.id), tab: 'rules' })],
                          ['文件与记忆', () => go({ bot: a.id, chat: home(a.id), tab: 'files' })],
                        ]}
                      />
                      <button
                        className="bt-icon"
                        aria-label={(opened ? '折叠' : '展开') + a.name}
                        aria-expanded={opened}
                        onClick={() =>
                          unfold((prev) => {
                            const next = new Set(prev)
                            if (opened) next.delete(a.id)
                            else next.add(a.id)
                            return next
                          })
                        }
                      >
                        {opened ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      </button>
                    </div>
                  </div>
                  {opened && <div className="bt-nested">{direct.map(chatRow)}</div>}
                </div>
              )
            })}
            {chats.sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned)).map(chatRow)}
            {!bots.length && !chats.length && folder && (
              <button className="bt-side-note" onClick={() => create(folder, 'new')}>
                在此新建 Bot
              </button>
            )}
          </>
        )}
      </section>
    )
  }
  const allClosed = !open.size
  const toggleSearch = () => {
    find(!showSearch)
    filter('')
  }
  const sections = ['', ...folders].map(section)
  return (
    <aside className="bt-side" aria-label="Bots 导航">
      <div className="bt-side-bar">
        <WorkbenchButton />
        <button
          className="bt-icon"
          aria-label={close ? '关闭 Bots 导航' : '收起 Bots 侧栏'}
          onClick={close || collapse}
        >
          <PanelLeft size={16} />
        </button>
        <span>myWorkStation</span>
        <button className="bt-icon" aria-label="后退" onClick={() => history.back()}>
          <ArrowLeft size={13} />
        </button>
        <button className="bt-icon" aria-label="前进" onClick={() => history.forward()}>
          <ArrowRight size={13} />
        </button>
      </div>
      <nav className="bt-switches" aria-label="快捷入口">
        <button className="bt-link bt-search" onClick={search} aria-label="搜索 Bots">
          <Search size={16} />
          搜索
        </button>
        <button
          className="bt-link"
          aria-current={nav.page === 'needs' ? 'page' : undefined}
          onClick={() => go({ page: 'needs' })}
        >
          <List size={16} />
          <span>任务</span>
          {!!count && <em aria-label={'需要你 ' + count}>{count}</em>}
        </button>
        <button
          className="bt-link"
          aria-current={nav.page === 'automations' ? 'page' : undefined}
          onClick={() => go({ page: 'automations' })}
        >
          <CalendarClock size={16} />
          <span>自动化</span>
        </button>
      </nav>
      <div className="bt-side-head">
        <button
          className="bt-fold-bots"
          aria-label={closed ? '展开 Bots' : '折叠 Bots'}
          aria-expanded={!closed}
          onClick={() => foldBots(!closed)}
        >
          Bots
          <ChevronDown size={12} />
        </button>
        {!closed && (
          <>
            {!!active.length && (
              <button
                className="bt-icon bt-head-hover"
                aria-label={allClosed ? '展开所有 bots' : '折叠所有 bots'}
                onClick={() => unfold(new Set(allClosed ? active.map((a) => a.id) : []))}
              >
                {allClosed ? <ChevronsUpDown size={12} /> : <ChevronsDownUp size={12} />}
              </button>
            )}
            <div className="bt-head-tools">
              <Options
                label="Bots 显示选项"
                className="bt-head-hover"
                icon={<SlidersHorizontal size={14} />}
                actions={[
                  [
                    sort === 'recent' ? '按名称排序' : '按最近活动排序',
                    () => order(sort === 'recent' ? 'name' : 'recent'),
                  ],
                  [
                    filterMode === 'unread' ? '显示全部' : '仅显示未读',
                    () => setFilter(filterMode === 'unread' ? 'all' : 'unread'),
                  ],
                  [
                    filterMode === 'working' ? '显示全部' : '仅显示工作中',
                    () => setFilter(filterMode === 'working' ? 'all' : 'working'),
                  ],
                  ['已归档', () => go({ page: 'archive' }), false, <Archive size={15} />],
                  [
                    disabled ? '恢复所有 Bots' : '暂停所有 Bots',
                    () => act({ action: 'pause_all', on: !disabled }),
                    false,
                    disabled ? <Play size={15} /> : <Pause size={15} />,
                    busy,
                  ],
                ]}
              />
              {!!active.length && (
                <button
                  className="bt-icon"
                  aria-label="搜索 bot 和聊天"
                  title="搜索 bot 和聊天"
                  aria-pressed={showSearch}
                  onClick={toggleSearch}
                >
                  <Search size={14} />
                </button>
              )}
              <Options
                label="新建 bot、群聊或文件夹"
                className="bt-add"
                icon={<Plus size={12} />}
                align="start"
                actions={[
                  ['新建 bot', () => create('', 'new'), false, <Bot size={16} />],
                  [
                    '新建群聊',
                    () => edit({ action: 'new_group', bot: active.find((a) => a.id === nav.bot)?.id || active[0]?.id }),
                    false,
                    <Users size={16} />,
                    active.length < 2,
                  ],
                  ['新建文件夹', () => edit({ action: 'new_folder' }), false, <FolderPlus size={16} />],
                  ['浏览模板', () => create('', 'templates'), false, <LayoutTemplate size={16} />],
                  ['从其他应用导入…', () => create('', 'import'), false, <Download size={16} />],
                ]}
              />
            </div>
          </>
        )}
      </div>
      {!closed && (
        <div className="bt-scroll bt-directory" onDrop={(e) => drop(e, '')} onDragOver={allow}>
          {showSearch && (
            <label className="bt-search">
              <Search size={14} />
              <input
                autoFocus
                aria-label="筛选 Bots"
                placeholder="搜索 bot 和聊天"
                value={query}
                onChange={(e) => filter(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation()
                    toggleSearch()
                  }
                }}
              />
              <button className="bt-icon" aria-label="关闭搜索" onClick={toggleSearch}>
                <X size={14} />
              </button>
            </label>
          )}
          {filterMode !== 'all' && (
            <button className="bt-tag" onClick={() => setFilter('all')}>
              {filterMode === 'unread' ? '仅显示未读' : '仅显示工作中'}
              <X size={12} />
            </button>
          )}
          {sections}
          {!active.length && (
            <div className="bt-empty-card">
              <div>
                <b>你的 AI 队友</b>
                <span>
                  {['A1', 'E1', 'M1'].map((i) => (
                    <BotIcon key={i} value={i} />
                  ))}
                </span>
              </div>
              <p>分配任务或安排定时工作。</p>
              <button className="bt-btn" onClick={() => create('', 'new')}>
                新建 bot
              </button>
            </div>
          )}
          {!!active.length && !sections.some(Boolean) && <small className="bt-side-note">没有匹配项</small>}
        </div>
      )}
      <BotError error={error} />
    </aside>
  )
}

export function ChatDialog({
  ws,
  input,
  nav,
  go,
  refresh,
  close,
}: Pick<SideProps, 'ws' | 'nav' | 'go' | 'refresh'> & { input: ChatEdit; close: () => void }) {
  const { action, channel, bot } = input
  const ch = ws.channels.find((c) => c.id === channel)
  const { run, busy, error } = useBotAction(refresh)
  const [name, setName] = useState(
    action === 'rename_chat' ? ch?.name || '' : action === 'rename_folder' ? input.folder || '' : ''
  )
  const [members, pick] = useState<string[]>(
    () => ch?.members.filter((id) => ws.agents.some((a) => a.id === id && !a.archived)) || [bot || '']
  )
  const [folder, move] = useState(input.folder || '')
  const worker = action === 'new_worker'
  const [path, bind] = useState(ch?.botWorker?.source || ch?.workspacePath || '')
  const group = action === 'new_group' || action === 'group_members'
  const destructive = action === 'close_chat' || action === 'delete_folder'
  const canMove = action === 'move' || action === 'move_chat' || action === 'new_group'
  const submit = async () => {
    const result = worker
      ? await run('/workers', { bot, name, path })
      : await run('/actions', { ...input, bot: action === 'new_group' ? members[0] : bot, name, members, folder, path })
    if (!result) return
    close()
    if (result.channel) {
      const updated = result.channel
      if (updated.archived) {
        if (channel === nav.chat && bot) go({ bot, chat: home(bot) })
      } else go({ bot: owner(ws, updated, bot), chat: updated.id })
    }
  }
  return (
    <ManagementDialog title={titles[action]} close={close} busy={busy}>
      <form
        className="bt-dialog"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <div className="bt-fields bt-scroll">
          {['new_chat', 'new_group', 'new_worker', 'new_folder', 'rename_folder', 'rename_chat'].includes(action) && (
            <label>
              名称
              <input
                required
                autoFocus
                maxLength={action.endsWith('folder') ? 40 : 60}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
          )}
          {group && (
            <fieldset>
              <legend>选择至少两位 Bot，使用 @ 提及唤醒</legend>
              {ws.agents
                .filter((a) => !a.archived)
                .map((a) => (
                  <label className="bt-check" key={a.id}>
                    <input
                      type="checkbox"
                      checked={members.includes(a.id)}
                      onChange={(e) =>
                        pick(e.target.checked ? members.concat(a.id) : members.filter((id) => id !== a.id))
                      }
                    />
                    <BotIcon value={ws.bots.profiles[a.id]?.icon} />
                    {a.name} <small>@{a.handle}</small>
                  </label>
                ))}
            </fieldset>
          )}
          {canMove && (
            <label>
              文件夹
              <select value={folder} onChange={(e) => move(e.target.value)}>
                <option value="">未分组</option>
                {ws.bots.folders?.map((f) => (
                  <option key={f}>{f}</option>
                ))}
              </select>
            </label>
          )}
          {worker && (
            <>
              <label>
                Git 项目路径
                <input
                  required
                  value={path}
                  placeholder="本机可信项目的绝对路径"
                  onChange={(e) => bind(e.target.value)}
                />
              </label>
              <p>
                从当前提交检出独立 Git 工作树，未提交改动留在原项目。创建后用新对话发送代码任务，查看差异并下载补丁。
              </p>
              <small>仅限本机标准 Codex。此会话允许写入新工作目录，只接收手动任务。关闭会话会保留目录。</small>
            </>
          )}
          {['new_chat', 'new_group', 'bind_path'].includes(action) && (
            <>
              <label>
                项目路径
                <input
                  autoFocus={action === 'bind_path'}
                  placeholder="本机文件或文件夹的绝对路径"
                  value={path}
                  onChange={(e) => bind(e.target.value)}
                />
              </label>
              <small>运行时可以读取该项目。留空时使用 Bot 的工作目录。</small>
            </>
          )}
          {action === 'delete_folder' && <p>「{input.folder}」中的 Bots 和群聊会移回未分组，所有记录都会保留。</p>}
          {action === 'close_chat' && (
            <p>「{ch?.name}」和相关记录会保留在已归档中。此会话的自动化将暂停，重新打开后需单独启用。</p>
          )}
        </div>
        <BotError error={error} />
        <footer>
          <button type="button" disabled={busy} onClick={close}>
            取消
          </button>
          <button className={destructive ? 'bt-danger' : 'bt-primary'} disabled={busy || (group && members.length < 2)}>
            {worker ? (busy ? '正在创建…' : '创建工作区') : destructive ? titles[action] : '确定'}
          </button>
        </footer>
      </form>
    </ManagementDialog>
  )
}

export function MessageSearch({
  ws,
  go,
  item,
  close,
}: {
  ws: Bots
  go: Navigate
  item: (id: string) => void
  close: () => void
}) {
  const [query, change] = useState('')
  const [res, set] = useState<AgentSearchResult>()
  const [error, fail] = useState('')
  const key = query.toLowerCase().trim()
  useEffect(() => {
    set(undefined)
    fail('')
    if (!key) return
    const ctrl = new AbortController()
    const timer = setTimeout(
      () =>
        botApi<AgentSearchResult>('/search?q=' + encodeURIComponent(key), undefined, 'GET', ctrl.signal)
          .then(set)
          .catch((e) => {
            if (!ctrl.signal.aborted) fail(e.message)
          }),
      180
    )
    return () => {
      ctrl.abort()
      clearTimeout(timer)
    }
  }, [key])
  const matches = (text: string) => text.toLowerCase().includes(key)
  const bots = ws.agents.filter((a) => matches(a.name + ' ' + a.handle))
  const rooms = ws.channels.filter((c) => !c.id.startsWith('dm:') && matches(c.name))
  const tasks = ws.tasks.filter((t) => matches(t.title + ' ' + t.description))
  return (
    <ManagementDialog title="搜索 Bots" close={close}>
      <div className="bt-fields bt-scroll bt-results">
        <input
          autoFocus
          placeholder="搜索 Bot、会话、任务或消息"
          aria-label="搜索词"
          type="search"
          value={query}
          onChange={(e) => change(e.target.value)}
        />
        <BotError error={error} />
        {bots.map((a) => (
          <button key={a.id} onClick={() => go({ bot: a.id, chat: home(a.id) })}>
            <BotIcon value={ws.bots.profiles[a.id]?.icon} />
            {a.name}
            <small>@{a.handle}</small>
          </button>
        ))}
        {rooms.map((c) => (
          <button key={c.id} onClick={() => go({ bot: owner(ws, c), chat: c.id })}>
            <MessageCircle size={16} />
            {chatName(c)}
          </button>
        ))}
        {key &&
          tasks.slice(0, 25).map((t) => (
            <button key={t.id} onClick={() => item(t.id)}>
              #{t.number} {t.title}
            </button>
          ))}
        {res?.messages?.map((m) => {
          const c = ws.channels.find((ch) => ch.id === m.channel)
          return (
            <button
              key={m.id}
              onClick={() =>
                m.taskId && ws.tasks.some((t) => t.id === m.taskId)
                  ? item(m.taskId)
                  : go({ bot: owner(ws, c), chat: c?.id, focus: m.thread || m.id })
              }
            >
              <small>{chatName(c)}</small>
              <span>{m.content}</span>
            </button>
          )
        })}
        {res && !res.total && !bots.length && !rooms.length && !tasks.length && <small>未找到结果</small>}
      </div>
    </ManagementDialog>
  )
}
