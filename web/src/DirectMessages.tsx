import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowDownUp,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  FolderPlus,
  Mail,
  MailOpen,
  MessageSquare,
  Monitor,
  MoreHorizontal,
  Pin,
  PinOff,
  Plus,
  ScrollText,
  Search,
  SlidersHorizontal,
  UserRound,
  X
} from 'lucide-react'
import type { Agent, AgentChannel, AgentMessage, AgentView, ComputerInfo } from './agentWorkspaceApi'
import { PixelAvatar } from './AgentConversation'
import { useAgentDrafts } from './agentDrafts'
import { dayTime } from './agentWorkspaceLabels'
import { agentPresence } from './agentPresence'

export type DMPatch = Pick<Partial<AgentChannel>, 'dmHidden' | 'dmSection' | 'pinned' | 'collapseLong'> & {
  readThrough?: string
  action?: 'mark_unread'
}
type DMSort = 'manual' | 'recent' | 'alphabetic'
type MenuState = { x: number; y: number; agent?: Agent; sections?: boolean; trigger?: HTMLButtonElement }
type DMPreferences = { sort: DMSort; order: string[]; collapsed: string[] }
const sortChoices = { manual: '手动', recent: '最近', alphabetic: 'A-Z' }
const prefsKey = 'mws-agent-dm-sidebar'
const groupAll = 'all'
const pinnedGroup = 'pinned'

function getPreferences(): DMPreferences {
  try {
    const prefs = JSON.parse(localStorage.getItem(prefsKey) || '{}')
    if (Object.hasOwn(sortChoices, prefs.sort) && Array.isArray(prefs.order) && Array.isArray(prefs.collapsed))
      return prefs
  } catch {}
  return { sort: 'manual', order: [], collapsed: [] }
}

export function dmSections(channels: AgentChannel[]) {
  return [...new Set(channels.flatMap((c) => (c.dmSection ? [c.dmSection] : c.section ? [c.section] : [])))]
}

export function dmStatus(agent: Agent) {
  return agentPresence(agent).text
}

export function DMAvatar({ agent, large, badge = true, state }: {
  agent: Agent; large?: boolean; badge?: boolean; state?: Agent['status']
}) {
  return (
    <PixelAvatar
      name={agent.name}
      isAgent
      large={large}
      color={agent.color}
      avatarUrl={agent.avatarUrl}
      avatarStyle={agent.avatarStyle}
      status={badge ? state || agentPresence(agent).state : undefined}
    />
  )
}

function computerGroup(agent: Agent, computer?: ComputerInfo) {
  if (!agent.computer || ['local', 'local-macbook', computer?.id].includes(agent.computer))
    return computer?.name || '本机'
  return agent.computer
}

export function Picker({
  agents,
  onOpen,
  onCreate,
  onClose
}: {
  agents: Agent[]
  onOpen: (id: string) => void
  onCreate: () => void
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const shown = agents.filter((a) =>
    [a.name, a.handle, a.model, a.runtime]
      .join(' ')
      .toLowerCase()
      .includes(query.trim().toLowerCase().replace(/^@/, ''))
  )
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    el.querySelector('input')?.focus()
    return () => el.close()
  }, [])
  useEffect(() => {
    dialog.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
  }, [active])
  return (
    <dialog
      className="dm-picker"
      ref={dialog}
      aria-label="发起私信"
      onCancel={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div>
        <header>
          <h2>发起私信</h2>
          <button type="button" aria-label="关闭选择器" onClick={onClose}>
            <X size={18} />
          </button>
        </header>
        <label>
          <Search size={16} />
          <input
            placeholder="搜索成员、@账号或模型"
            aria-label="搜索私信对象"
            value={query}
            role="combobox"
            aria-expanded
            aria-controls="dm-members"
            aria-activedescendant={shown[active] ? 'dm-choice-' + active : undefined}
            onChange={(e) => {
              setQuery(e.target.value)
              setActive(0)
            }}
            onKeyDown={(e) => {
              if (!shown.length || e.nativeEvent.isComposing) return
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length)
              } else if (e.key === 'Enter' && shown[active]) {
                e.preventDefault()
                onOpen(shown[active].id)
              }
            }}
          />
        </label>
        <div role="listbox" id="dm-members" aria-label="私信对象">
          {shown.map((agent, i) => (
            <button
              key={agent.id}
              role="option"
              id={'dm-choice-' + i}
              aria-selected={active === i}
              onMouseMove={() => setActive(i)}
              onClick={() => onOpen(agent.id)}
            >
              <DMAvatar agent={agent} />
              <span className="aw-member-text">
                <strong>{agent.name}</strong>
                <small>
                  @{agent.handle} · {agent.model || agent.runtime}
                </small>
              </span>
              <small>{dmStatus(agent)}</small>
            </button>
          ))}
          {!shown.length && <p>{agents.length ? '没有匹配的成员' : '创建一个 Agent 后即可开始私信。'}</p>}
        </div>
        <button type="button" className="dm-create" onClick={onCreate}>
          <Plus size={16} /> 创建新 Agent
        </button>
      </div>
    </dialog>
  )
}

export function DMMenu({
  position,
  label,
  children,
  onClose
}: {
  position: MenuState
  label: string
  children: React.ReactNode
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const menu = ref.current!
    menu.style.left = Math.max(8, Math.min(position.x, window.innerWidth - menu.offsetWidth - 8)) + 'px'
    menu.style.top = Math.max(8, Math.min(position.y, window.innerHeight - menu.offsetHeight - 8)) + 'px'
    menu.querySelector<HTMLElement>('input, button:not(:disabled)')?.focus({ preventScroll: true })
  }, [position])
  useEffect(() => {
    const dismiss = (event: Event) => {
      if (event.target instanceof Node && !ref.current?.contains(event.target) && !position.trigger?.contains(event.target)) onClose()
    }
    window.addEventListener('pointerdown', dismiss, true)
    window.addEventListener('scroll', dismiss, true)
    window.addEventListener('resize', onClose)
    return () => {
      window.removeEventListener('pointerdown', dismiss, true)
      window.removeEventListener('scroll', dismiss, true)
      window.removeEventListener('resize', onClose)
    }
  }, [onClose, position.trigger])
  return (
    <div
      className="dm-menu"
      role="menu"
      aria-label={label}
      ref={ref}
      onKeyDown={(e) => {
        if (e.key === 'Escape' || e.key === 'Tab') {
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            position.trigger?.focus({ preventScroll: true })
          }
          onClose()
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault()
          const options = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
          const index = options.indexOf(document.activeElement as HTMLButtonElement)
          options[(index + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length]?.focus()
        }
      }}
    >
      {children}
    </div>
  )
}

export function DirectMessages({
  agents,
  channels,
  computer,
  counts,
  active,
  onOpen,
  onProfile,
  onChange,
  onCreate
}: {
  agents: Agent[]
  channels: AgentChannel[]
  computer?: ComputerInfo
  counts?: AgentView['counts']
  active?: string
  onOpen: (id: string) => void
  onProfile: (id: string) => void
  onChange: (id: string, patch: DMPatch) => Promise<boolean>
  onCreate: () => void
}) {
  const [prefs, setPrefs] = useState(getPreferences)
  const [picker, setPicker] = useState(false)
  const [menu, setMenu] = useState<MenuState>()
  const [dragging, setDragging] = useState('')
  const [target, setTarget] = useState('')
  const menuTrigger = useRef<HTMLElement | null>(null)
  const activeRow = useRef<HTMLDivElement | null>(null)
  const drafts = useAgentDrafts()
  const byID = useMemo(() => new Map(channels.filter((c) => c.isDm).map((c) => [c.dmAgent, c])), [channels])
  const shown = agents.filter((a) => !byID.get(a.id)?.dmHidden || a.id === active)
  const positions = new Map(prefs.order.map((id, i) => [id, i]))
  const order = (agent: Agent) => positions.get(agent.id) ?? prefs.order.length
  shown.sort((a, b) => {
    if (prefs.sort === 'alphabetic')
      return a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true, sensitivity: 'base' })
    if (prefs.sort === 'recent')
      return (counts?.latest['dm:' + b.id] || '').localeCompare(counts?.latest['dm:' + a.id] || '')
    return order(a) - order(b)
  })
  const groupKey = (agent: Agent) => {
    const dm = byID.get(agent.id)
    return dm?.pinned
      ? pinnedGroup
      : dm?.dmSection
        ? 'section:' + dm.dmSection
        : 'computer:' + computerGroup(agent, computer)
  }
  const grouped = new Map<string, { label: string; agents: Agent[] }>()
  for (const a of shown) {
    const dm = byID.get(a.id)
    const computerName = computerGroup(a, computer)
    const key = groupKey(a)
    const label = dm?.pinned ? '已置顶' : dm?.dmSection || computerName
    if (!grouped.has(key)) grouped.set(key, { label, agents: [] })
    grouped.get(key)!.agents.push(a)
  }
  const groups = Array.from(grouped.entries()).sort(([a], [b]) => Number(b === pinnedGroup) - Number(a === pinnedGroup))
  const save = (patch: Partial<DMPreferences>) => {
    const value = { ...prefs, ...patch }
    setPrefs(value)
    try {
      localStorage.setItem(prefsKey, JSON.stringify(value))
    } catch {}
  }
  const toggle = (group: string) =>
    save({
      collapsed: prefs.collapsed.includes(group)
        ? prefs.collapsed.filter((g) => g !== group)
        : [...prefs.collapsed, group]
    })
  const open = (id: string) => {
    setPicker(false)
    const agent = agents.find((a) => a.id === id)
    const key = agent && groupKey(agent)
    save({ collapsed: prefs.collapsed.filter((g) => g !== groupAll && g !== key) })
    onOpen(id)
  }
  useLayoutEffect(() => {
    activeRow.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [active])
  const closeMenu = () => {
    setMenu(undefined)
    menuTrigger.current?.focus({ preventScroll: true })
  }
  const showMenu = (e: React.MouseEvent<HTMLElement>, agent?: Agent) => {
    e.preventDefault()
    const trigger = e.currentTarget
    menuTrigger.current = trigger.matches('button') ? trigger : trigger.querySelector('button.aw-member')
    const rect = trigger.getBoundingClientRect()
    const pointer = e.type === 'contextmenu' && (e.clientX || e.clientY)
    setMenu({ x: pointer ? e.clientX : rect.left, y: pointer ? e.clientY : rect.bottom + 4, agent })
  }
  const move = (id: string, anchor: string) => {
    const ids = shown.map((a) => a.id)
    const i = ids.indexOf(id)
    const dest = ids.indexOf(anchor)
    if (i < 0 || dest < 0 || i === dest) return
    ids.splice(i, 1)
    ids.splice(dest, 0, id)
    save({ order: ids, sort: 'manual' })
  }
  const selected = menu?.agent
  const dm = selected && byID.get(selected.id)
  const change = (patch: DMPatch) => {
    closeMenu()
    if (selected) void onChange(selected.id, patch)
  }
  const totalUnread = shown.reduce((n, a) => n + (byID.get(a.id)?.dmUnread || 0), 0)
  const collapsed = prefs.collapsed.includes(groupAll)
  return (
    <section className="dm-sidebar" aria-label="私信">
      <div className="aw-rail-head dm-heading">
        <button type="button" aria-expanded={!collapsed} onClick={() => toggle(groupAll)}>
          {collapsed ? <ChevronRight /> : <ChevronDown />}
          <span>私信与 Agent 成员 ({shown.length})</span>
          {collapsed && !!totalUnread && <b className="dm-badge">{totalUnread}</b>}
        </button>
        <button
          type="button"
          title="私信排序"
          aria-label="私信排序"
          aria-haspopup="menu"
          aria-expanded={!!menu && !selected}
          onClick={(e) => showMenu(e)}
        >
          <ArrowDownUp />
        </button>
        <button type="button" title="发起私信" aria-label="发起私信" onClick={() => setPicker(true)}>
          <Plus />
        </button>
      </div>
      {!collapsed && !groups.length && (
        <button type="button" className="dm-empty" onClick={() => (agents.length ? setPicker(true) : onCreate())}>
          <Plus size={14} />
          {agents.length ? '选择成员开始私信' : '创建第一个 Agent'}
        </button>
      )}
      {!collapsed &&
        groups.map(([key, group]) => {
          const folded = prefs.collapsed.includes(key)
          const unread = group.agents.reduce((n, a) => n + (byID.get(a.id)?.dmUnread || 0), 0)
          return (
            <div key={key} className="dm-group">
              <button
                className="raft-computer-group-label"
                type="button"
                title={group.label}
                aria-expanded={!folded}
                onClick={() => toggle(key)}
              >
                {key === pinnedGroup ? <Pin /> : key.startsWith('computer:') ? <Monitor /> : <FolderPlus />}
                <span>{group.label}</span>
                <small>· {group.agents.length}</small>
                {folded && !!unread && <b className="dm-badge">{unread}</b>}
                {folded ? <ChevronRight /> : <ChevronDown />}
              </button>
              {!folded &&
                group.agents.map((a, idx) => {
                  const channel = byID.get(a.id)
                  const draft = drafts.get('dm:' + a.id)
                  const count = counts?.channel['dm:' + a.id] || 0
                  const isActive = a.id === active
                  const status = dmStatus(a)
                  const info =
                    a.archived || !a.enabled || a.status !== 'idle' || a.queue ? status : a.model || a.runtime
                  return (
                    <div
                      key={a.id}
                      ref={isActive ? activeRow : null}
                      className={`aw-member-row dm-row${isActive ? ' active' : ''}${target === a.id ? ' dm-drop-target' : ''}`}
                      data-agent={a.id}
                      onContextMenu={(e) => showMenu(e, a)}
                      draggable={prefs.sort === 'manual'}
                      onDragStart={(e) => {
                        e.dataTransfer.setData('application/x-mws-dm', a.id)
                        e.dataTransfer.effectAllowed = 'move'
                        setDragging(a.id)
                      }}
                      onDragOver={(e) => {
                        if (!dragging || !group.agents.some((member) => member.id === dragging)) return
                        e.preventDefault()
                        setTarget(a.id)
                      }}
                      onDragEnd={() => {
                        setDragging('')
                        setTarget('')
                      }}
                      onDrop={(e) => {
                        if (!dragging || target !== a.id) return
                        e.preventDefault()
                        move(dragging, a.id)
                        setTarget('')
                        setDragging('')
                      }}
                    >
                      <button
                        type="button"
                        className="dm-profile"
                        onClick={() => onProfile(a.id)}
                        aria-label={`查看 ${a.name} 档案`}
                        title={`${a.name} · ${status}，查看档案`}
                      >
                        <DMAvatar agent={a} />
                      </button>
                      <button
                        type="button"
                        className="aw-member"
                        aria-current={isActive ? 'page' : undefined}
                        onClick={() => open(a.id)}
                        aria-label={`与 ${a.name} 私信`}
                        title={`与 ${a.name} 私信 (Direct Message) · ${a.model || a.runtime} · @${a.handle} · ${status}`}
                        onKeyDown={(e) => {
                          if (!e.altKey || !['ArrowUp', 'ArrowDown'].includes(e.key)) return
                          e.preventDefault()
                          const other = group.agents[idx + (e.key === 'ArrowUp' ? -1 : 1)]
                          if (other) move(a.id, other.id)
                        }}
                      >
                        <span className="aw-member-text">
                          <strong>{a.name}</strong>
                          <small>
                            {!isActive && (draft?.text.trim() || draft?.files.length || draft?.quoteId) ? (
                              <em>草稿 · </em>
                            ) : null}
                            <span>{info}</span>
                            <span> · @{a.handle}</span>
                          </small>
                        </span>
                      </button>
                      {!!channel?.dmUnread && (
                        <b className="dm-badge" aria-label={`${channel.dmUnread} 条未读`}>
                          {channel.dmUnread}
                        </b>
                      )}
                      <button
                        type="button"
                        className="dm-open-chat"
                        title={count + ' 条消息，打开私信'}
                        aria-label={'打开与 ' + a.name + ' 的对话'}
                        onClick={() => open(a.id)}
                      >
                        <MessageSquare size={12} />
                        {count || null}
                      </button>
                      <button
                        type="button"
                        className="raft-dm-jump"
                        title="更多操作"
                        aria-label={`${a.name} 的私信操作`}
                        aria-haspopup="menu"
                        aria-expanded={selected?.id === a.id}
                        onClick={(e) => showMenu(e, a)}
                      >
                        <MoreHorizontal size={15} />
                      </button>
                    </div>
                  )
                })}
            </div>
          )
        })}
      {menu && (
        <DMMenu position={menu} label={selected ? '私信操作' : '排序'} onClose={closeMenu}>
          {!selected ? (
            Object.entries(sortChoices).map(([key, name]) => (
              <button
                type="button"
                key={key}
                role="menuitemradio"
                aria-checked={prefs.sort === key}
                onClick={() => {
                  save({ sort: key as DMSort })
                  closeMenu()
                }}
              >
                {name}
                {prefs.sort === key && <Check />}
              </button>
            ))
          ) : menu.sections ? (
            <>
              <button role="menuitem" onClick={() => change({ dmSection: '', pinned: false })}>
                <Monitor />
                默认分区
              </button>
              {dmSections(channels).map((section) => (
                <button key={section} role="menuitem" onClick={() => change({ dmSection: section, pinned: false })}>
                  {section}
                  {dm?.dmSection === section && <Check />}
                </button>
              ))}
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  const name = String(new FormData(e.currentTarget).get('section') || '').trim()
                  if (name) change({ dmSection: name, pinned: false })
                }}
              >
                <input name="section" maxLength={40} required aria-label="新分区名称" placeholder="新分区名称" />
                <button type="submit" aria-label="新建分区">
                  <Plus />
                </button>
              </form>
            </>
          ) : (
            <>
              <button
                role="menuitem"
                onClick={() => change(dm?.dmUnread ? { readThrough: dm.dmLatest || '' } : { action: 'mark_unread' })}
              >
                {dm?.dmUnread ? <MailOpen /> : <Mail />}
                {dm?.dmUnread ? '标为已读' : '标为未读'}
              </button>
              <button role="menuitem" onClick={() => change({ pinned: !dm?.pinned })}>
                {dm?.pinned ? <PinOff /> : <Pin />}
                {dm?.pinned ? '取消置顶' : '置顶'}
              </button>
              <button role="menuitem" onClick={() => setMenu({ ...menu, sections: true })}>
                <FolderPlus />
                移动到分区
                <ChevronRight />
              </button>
              {prefs.sort === 'manual' &&
                groups
                  .filter(([, group]) => group.agents.some((a) => a.id === selected.id))
                  .map(([, group]) => {
                    const i = group.agents.findIndex((a) => a.id === selected.id)
                    return (
                      group.agents.length > 1 && (
                        <React.Fragment key="move">
                          <button
                            role="menuitem"
                            disabled={!i}
                            onClick={() => {
                              move(selected.id, group.agents[i - 1].id)
                              closeMenu()
                            }}
                          >
                            <ArrowUp />
                            上移
                          </button>
                          <button
                            role="menuitem"
                            disabled={i === group.agents.length - 1}
                            onClick={() => {
                              move(selected.id, group.agents[i + 1].id)
                              closeMenu()
                            }}
                          >
                            <ArrowDown />
                            下移
                          </button>
                        </React.Fragment>
                      )
                    )
                  })}
              <button
                role="menuitem"
                onClick={() => {
                  closeMenu()
                  onProfile(selected.id)
                }}
              >
                <UserRound />
                查看资料
              </button>
              <button role="menuitem" title="从侧栏隐藏，保留全部消息" onClick={() => change({ dmHidden: true })}>
                <X />
                关闭私信
              </button>
            </>
          )}
        </DMMenu>
      )}
      {picker && (
        <Picker
          agents={agents}
          onOpen={open}
          onCreate={() => {
            setPicker(false)
            onCreate()
          }}
          onClose={() => setPicker(false)}
        />
      )}
    </section>
  )
}

export function DMDetails({
  channel,
  agent,
  sections,
  pins,
  onClose,
  onChange,
  onProfile,
  onJump,
  onTraces
}: {
  channel: AgentChannel
  agent?: Agent
  sections: string[]
  pins: AgentMessage[]
  onClose: () => void
  onChange: (patch: DMPatch) => Promise<boolean>
  onProfile: () => void
  onJump: (message: AgentMessage) => void
  onTraces: () => void
}) {
  const close = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    close.current?.focus()
  }, [])
  return (
    <aside
      className="channel-details dm-details"
      aria-label="私信详情与设置"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose()
      }}
    >
      <header>
        <h2>详情</h2>
        <button type="button" ref={close} aria-label="关闭详情与设置" onClick={onClose}>
          <X size={19} />
        </button>
      </header>
      <div className="channel-details-scroll">
        {agent && (
          <button type="button" className="dm-detail-profile" onClick={onProfile}>
            <DMAvatar agent={agent} />
            <span>
              <strong>{agent.name}</strong>
              <small>
                @{agent.handle} · {agent.model || agent.runtime}
              </small>
            </span>
            <ChevronRight size={16} />
          </button>
        )}
        <h4>
          <Pin size={15} />
          置顶内容
        </h4>
        <section className="channel-details-card dm-pins" aria-label="置顶内容">
          {!pins.length && <span>没有置顶内容</span>}
          {pins.map((m) => (
            <button type="button" onClick={() => onJump(m)} key={m.id}>
              <span>{m.content}</span>
              <time>{dayTime(m.created)}</time>
            </button>
          ))}
        </section>
        <h4>
          <SlidersHorizontal size={15} />
          我的偏好
        </h4>
        <section className="channel-details-card channel-preferences">
          <label>
            侧栏分区
            <select
              aria-label="侧栏分区"
              value={channel.pinned ? 'pinned' : channel.dmSection ? 'section:' + channel.dmSection : 'dm'}
              onChange={(e) => {
                const value = e.target.value
                void onChange(
                  value === 'pinned'
                    ? { pinned: true }
                    : { pinned: false, dmSection: value === 'dm' ? '' : value.slice(8) }
                )
              }}
            >
              <option value="dm">私信</option>
              <option value="pinned">已置顶</option>
              {sections.map((section) => (
                <option key={section} value={'section:' + section}>
                  {section}
                </option>
              ))}
            </select>
          </label>
          <div>
            <span>提前折叠消息</span>
            <button
              type="button"
              role="switch"
              className="channel-switch"
              aria-label="提前折叠消息"
              aria-checked={!!channel.collapseLong}
              onClick={() => void onChange({ collapseLong: !channel.collapseLong })}
            >
              <i />
            </button>
          </div>
        </section>
        <button type="button" onClick={onTraces}>
          <ScrollText size={16} />
          决策轨迹
        </button>
        <button type="button" onClick={() => void onChange({ dmHidden: true })}>
          <X size={16} />
          关闭私信
        </button>
        <p>关闭后仍可通过搜索或“发起私信”找回完整记录。</p>
      </div>
    </aside>
  )
}
