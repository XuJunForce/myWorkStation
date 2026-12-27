import React, { useEffect, useRef, useState } from 'react'
import {
  Archive,
  ArrowDownUp,
  ArrowDown,
  ArrowUp,
  Bell,
  BellOff,
  Bookmark,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FolderPlus,
  Hash,
  Inbox,
  Lock,
  LogOut,
  Mail,
  MailOpen,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Plus,
  ShieldCheck,
  UserRound,
  X
} from 'lucide-react'
import { agentPresence } from './agentPresence'
import type { Agent, AgentChannel, AgentQueuedJob, AgentView, AgentWorkspace } from './agentWorkspaceApi'
import { DMAvatar, DMMenu, Picker, dmSections } from './DirectMessages'
import { shortSpecialty } from './agentWorkspaceLabels'
import { runtimeName } from './MembersView'
import { discardDraft, useAgentDrafts, type AgentDraft } from './agentDrafts'

type Sort = 'manual' | 'recent' | 'alphabetic'
type Group = { order?: string[]; sort?: Sort; collapsed?: boolean }
type Prefs = Record<string, Group>
type Entry = { id: string; name: string; agent?: Agent; channel?: AgentChannel }
type Popup = { x: number; y: number; entry?: Entry; section: string; mode?: 'sections' | 'notifications' }
type Update = Partial<AgentChannel> & { action?: 'mark_unread'; readThrough?: string }
const storage = 'mws-raft-conversations-v1'
const getPrefs = (): Prefs => {
  try {
    return JSON.parse(localStorage.getItem(storage) || '{}') || {}
  } catch {
    return {}
  }
}
const hasDraft = (d?: AgentDraft) => !!(d?.text.trim() || d?.files.length || d?.quoteId)
const unread = (item: Entry) => item.channel?.dmUnread || item.channel?.unread || 0
const sortLabels = { manual: '手动', recent: '最近', alphabetic: 'A-Z' }
const notifications = { all: '所有消息', mentions: '仅提及我', none: '静音' }
const containerOf = ({ channel, agent }: Entry) => {
  const custom = channel?.dmSection || channel?.section
  return channel?.pinned ? 'pinned' : custom ? 'section:' + custom : agent ? 'dm' : 'channel'
}
export function conversationEntries(ws: AgentWorkspace, includeClosed = false): Entry[] {
  const byId = new Map(ws.channels.map((c) => [c.id, c]))
  const regular = ws.channels
    .filter((c) => !c.isDm && !c.archived && !c.left && (c.id!=='general'||!ws.preferences?.hideAll))
    .map((channel) => ({ id: channel.id, name: channel.name, channel }))
  const agents = ws.agents.flatMap((agent) => {
    const id = 'dm:' + agent.id
    const channel = byId.get(id)
    if ((agent.archived && (includeClosed || !channel)) || (!includeClosed && channel?.dmHidden)) return []
    return [{ id, name: agent.name, channel, agent }]
  })
  return [...regular, ...agents]
}

export function RaftNavigator({
  ws,
  activeJobs,
  reconnecting,
  counts,
  active,
  onOpen,
  onProfile,
  onUpdate,
  onPage,
  onCreate,
  onChannel,
  onWidth,
  width,
  onError
}: {
  ws: AgentWorkspace
  activeJobs: ReadonlyMap<string, AgentQueuedJob>
  reconnecting: boolean
  counts?: AgentView['counts']
  active: string
  onOpen: (id: string) => void
  onProfile: (id: string) => void
  onUpdate: (id: string, patch: Update) => Promise<boolean>
  onPage: (kind: 'saved' | 'drafts' | 'inbox' | 'approvals') => void
  onCreate: () => void
  onChannel: () => void
  width: number
  onWidth: (width: number) => void
  onError: (error: string) => void
}) {
  const drafts = useAgentDrafts()
  const [picker, setPicker] = useState(false)
  const [prefs, setPrefs] = useState(getPrefs)
  const [popup, setPopup] = useState<Popup>()
  const [dragging, drag] = useState<Entry>()
  const [over, setOver] = useState('')
  const resizing = useRef<{ x: number; width: number } | null>(null)
  const selected = useRef<HTMLDivElement>(null)
  const entries = conversationEntries(ws)
  const draftCount = [...drafts.values()].filter(hasDraft).length
  const sections = dmSections(ws.channels)
  const groups = [
    ['pinned', '已置顶'],
    ...sections.map((s) => ['section:' + s, s]),
    ['channel', '频道'],
    ['dm', '私信']
  ]
  const save = (key: string, value: Group) => {
    const next = { ...prefs, [key]: { ...prefs[key], ...value } }
    setPrefs(next)
    try {
      localStorage.setItem(storage, JSON.stringify(next))
    } catch {}
  }
  useEffect(() => {
    const selection = entries.find((e) => e.id === active)
    if (selection && prefs[containerOf(selection)]?.collapsed) save(containerOf(selection), { collapsed: false })
    const frame = requestAnimationFrame(() => selected.current?.scrollIntoView({ block: 'nearest' }))
    return () => cancelAnimationFrame(frame)
  }, [active])
  const list = (key: string) => {
    const { sort, order = [] } = prefs[key] || {}
    const rank = (id: string) => (order.includes(id) ? order.indexOf(id) : Number.MAX_SAFE_INTEGER)
    const last = (e: Entry) => counts?.latest?.[e.id] || e.channel?.created || e.agent?.created || ''
    return entries
      .filter((e) => key === containerOf(e))
      .sort((a, b) =>
        sort === 'recent'
          ? last(b).localeCompare(last(a))
          : sort === 'alphabetic'
            ? a.name.localeCompare(b.name, 'zh-Hans-CN')
            : rank(a.id) - rank(b.id)
      )
  }
  const move = async (item: Entry, section: string, index: number) => {
    if ((section === 'channel' && item.agent) || (section === 'dm' && !item.agent)) return
    if (containerOf(item) !== section) {
      const ok = await onUpdate(
        item.id,
        section === 'pinned'
          ? { pinned: true }
          : { pinned: false, section: section.startsWith('section:') ? section.slice(8) : '' }
      )
      if (!ok) return
    }
    const order = list(section)
      .map((e) => e.id)
      .filter((id) => id !== item.id)
    order.splice(Math.max(0, index), 0, item.id)
    save(section, { sort: 'manual', order, collapsed: false })
  }
  const drop = (e: React.DragEvent, key: string, index: number) => {
    if (!dragging) return
    e.preventDefault()
    e.stopPropagation()
    void move(dragging, key, index)
    drag(undefined)
    setOver('')
  }
  const menu = (event: React.MouseEvent, section: string, entry?: Entry) => {
    event.preventDefault()
    const rect = event.currentTarget.getBoundingClientRect()
    setPopup({ section, entry, x: event.clientX || rect.left, y: event.clientY || rect.bottom })
  }
  const close = () => setPopup(undefined)
  const item = popup?.entry
  const ch = item?.channel
  const update = (patch: Update) => {
    close()
    if (item) void onUpdate(item.id, patch)
  }
  const sectionItems = popup && list(popup.section)
  const index = sectionItems?.findIndex((e) => e.id === item?.id) ?? -1
  const hidden = ws.channels.filter((c) => !c.isDm && (c.left || c.archived))
  return (
    <aside className="aw-rail raft-sidebar rc-sidebar" aria-label="Agent 工作区导航">
      <div className="rc-nav-scroll">
        <div className="rc-quick">
          <button className={active === 'saved' ? 'current' : ''} onClick={() => onPage('saved')}>
            <Bookmark />
            已保存{!!counts?.saved && <small>{counts.saved}</small>}
          </button>
          <button className={active === 'drafts' ? 'current' : ''} onClick={() => onPage('drafts')}>
            <Pencil />
            草稿{!!draftCount && <small>{draftCount}</small>}
          </button>
          {!!counts?.inbox && (
            <button onClick={() => onPage('inbox')}>
              <Inbox />
              收件箱<small>{counts.inbox}</small>
            </button>
          )}
          {ws.tasks.some((t) => t.approval?.state === 'pending') && (
            <button onClick={() => onPage('approvals')}>
              <ShieldCheck />
              待审批
            </button>
          )}
        </div>
        {groups.map(([key, title]) => {
          const visible = list(key)
          if (key.startsWith('section:') && !visible.length) return null
          const collapsed = !!prefs[key]?.collapsed
          const n = visible.reduce((x, e) => x + unread(e), 0)
          const accept =
            !!dragging &&
            (key === 'pinned' || key.startsWith('section:') || key === (dragging.agent ? 'dm' : 'channel'))
          const toggle = () => save(key, { collapsed: !collapsed })
          return (
            <section
              key={key}
              aria-label={title}
              className={'rc-nav-group' + (over === key ? ' over' : '')}
              onDragOver={(e) => {
                if (accept) {
                  e.preventDefault()
                  setOver(key)
                }
              }}
              onDrop={(e) => drop(e, key, visible.length)}
            >
              <header>
                <button title={title} onClick={toggle} aria-expanded={!collapsed}>
                  <span>{title}</span>
                  <small>{visible.length}</small>
                  {collapsed && n > 0 && <b className="dm-badge">{n}</b>}
                </button>
                <button aria-label={title + '排序'} title="排序" onClick={(e) => menu(e, key)}>
                  <ArrowDownUp />
                </button>
                {key === 'channel' && (
                  <button
                    aria-label="新建频道"
                    title="创建频道"
                    data-testid="sidebar-create-channel-button"
                    onClick={onChannel}
                  >
                    <Plus />
                  </button>
                )}
                {key === 'dm' && (
                  <button aria-label="发起私信" title="发起私信" onClick={() => setPicker(true)}>
                    <Plus />
                  </button>
                )}
                <button aria-label={(collapsed ? '展开' : '收起') + title} onClick={toggle}>
                  {collapsed ? <ChevronRight /> : <ChevronDown />}
                </button>
              </header>
              {!collapsed &&
                !visible.length &&
                (key === 'pinned' ? (
                  <div className="rc-pin-drop">将频道或私信拖到这里置顶</div>
                ) : (
                  <button className="rc-empty-choice" onClick={key === 'dm' ? () => setPicker(true) : onChannel}>
                    <Plus />
                    {key === 'dm' ? '发起私信' : '创建频道'}
                  </button>
                ))}
              {!collapsed &&
                visible.map((entry, i) => {
                  const { agent, channel, id, name } = entry
                  const activeRow = active === id
                  const draft = !activeRow && hasDraft(drafts.get(id))
                  const count = unread(entry)
                  const note = agent && (shortSpecialty(agent.specialty) || agent.model || '@' + agent.handle)
                  const presence = agent && agentPresence(agent, activeJobs.get(agent.id), reconnecting)
                  const busy = !!presence && (['working','error','offline','disconnected'].includes(presence.state)||reconnecting)
                  const runtime = agent && (agent.runtime === 'deepseek' ? 'DeepSeek' : runtimeName(agent.runtime))
                  return (
                    <div
                      key={id}
                      ref={activeRow ? selected : undefined}
                      data-agent={agent?.id}
                      data-conversation={id}
                      className={
                        'rc-nav-item' +
                        (activeRow ? ' current' : '') +
                        (count ? ' unread' : '') +
                        (channel?.notification === 'none' ? ' muted' : '') +
                        (over === id ? ' insert' : '')
                      }
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData('application/x-mws-conversation', id)
                        e.dataTransfer.effectAllowed = 'move'
                        drag(entry)
                      }}
                      onDragOver={(e) => {
                        if (accept) {
                          e.preventDefault()
                          e.stopPropagation()
                          setOver(id)
                        }
                      }}
                      onDrop={(e) => drop(e, key, i)}
                      onDragEnd={() => {
                        drag(undefined)
                        setOver('')
                      }}
                      onContextMenu={(e) => menu(e, key, entry)}
                    >
                      {agent && (
                        <button
                          className="dm-profile"
                          title={presence?.text}
                          aria-label={'查看 ' + name + ' 档案'}
                          onClick={() => onProfile(agent.id)}
                        >
                          <DMAvatar agent={agent} state={presence?.state} />
                        </button>
                      )}
                      <button
                        className={agent ? 'aw-member' : 'rc-channel'}
                        aria-label={agent ? '与 ' + name + ' 私信' : name}
                        aria-current={activeRow ? 'page' : undefined}
                        title={agent ? name + ' · @' + agent.handle + ' · ' + runtime + ' · ' + presence?.text + '\n' + note : name}
                        onClick={() => onOpen(id)}
                        onKeyDown={(e) => {
                          if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
                            e.preventDefault()
                            void move(entry, key, i + (e.key === 'ArrowUp' ? -1 : 1))
                          }
                        }}
                      >
                        {!agent && (channel?.visibility === 'private' ? <Lock size={15} /> : <Hash size={16} />)}
                        {draft && <em>草稿</em>}
                        <strong>{name}</strong>
                        {agent && <span>{note}</span>}
                        {agent && (busy || (runtime && !count && !draft)) &&
                          <small title={busy?presence?.text:undefined} className={'rc-dm-runtime' + (busy ? ' rc-dm-progress' : '')}>
                            {busy ? presence?.text : runtime}
                          </small>}
                      </button>
                      {channel?.notification === 'none' && <BellOff size={12} />}
                      {count > 0 && (
                        <b className="dm-badge" aria-label={count + ' 条未读'}>
                          {count}
                        </b>
                      )}
                      <button
                        className="rc-options"
                        aria-label={name + ' 的' + (agent ? '私信' : '频道') + '操作'}
                        onClick={(e) => menu(e, key, entry)}
                      >
                        <MoreHorizontal size={16} />
                      </button>
                    </div>
                  )
                })}
            </section>
          )
        })}
        {hidden.length > 0 && (
          <details className="rc-closed">
            <summary>已归档和已离开 ({hidden.length})</summary>
            {hidden.map((c) => (
              <button key={c.id} onClick={() => onOpen(c.id)}>
                {c.visibility === 'private' ? <Lock /> : <Hash />}
                {c.name}
              </button>
            ))}
          </details>
        )}
      </div>
      <button
        className="rc-resize"
        role="separator"
        aria-orientation="vertical"
        aria-label="调整侧栏宽度"
        aria-valuenow={width}
        aria-valuemin={192}
        aria-valuemax={420}
        onDoubleClick={() => onWidth(240)}
        onKeyDown={(e) => {
          if (e.key === 'Home') onWidth(240)
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault()
            onWidth(width + (e.key === 'ArrowLeft' ? -12 : 12))
          }
        }}
        onPointerDown={(e) => {
          if (e.button === 0) {
            e.preventDefault()
            e.currentTarget.setPointerCapture(e.pointerId)
            resizing.current = { x: e.clientX, width }
          }
        }}
        onPointerMove={(e) => {
          if (resizing.current) onWidth(resizing.current.width + e.clientX - resizing.current.x)
        }}
        onLostPointerCapture={() => {
          resizing.current = null
        }}
      />
      {popup && (
        <DMMenu position={popup} label={item ? (item.agent ? '私信操作' : '频道操作') : '排序'} onClose={close}>
          {!item ? (
            Object.entries(sortLabels).map(([value, label]) => {
              const current = (prefs[popup.section]?.sort || 'manual') === value
              return (
                <button
                  key={value}
                  role="menuitemradio"
                  aria-checked={current}
                  onClick={() => {
                    save(popup.section, { sort: value as Sort })
                    close()
                  }}
                >
                  {label}
                  {current && <Check />}
                </button>
              )
            })
          ) : popup.mode === 'notifications' ? (
            Object.entries(notifications).map(([v, label]) => (
              <button
                key={v}
                role="menuitemradio"
                aria-checked={(ch?.notification || 'all') === v}
                onClick={() => update({ notification: v })}
              >
                {label}
                {(ch?.notification || 'all') === v && <Check />}
              </button>
            ))
          ) : popup.mode === 'sections' ? (
            <>
              <button role="menuitem" onClick={() => update({ pinned: false, section: '' })}>
                默认分区
              </button>
              {sections.map((s) => (
                <button key={s} role="menuitem" onClick={() => update({ pinned: false, section: s })}>
                  {s}
                  {(ch?.section || ch?.dmSection) === s && <Check />}
                </button>
              ))}
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  const section = String(new FormData(e.currentTarget).get('section') || '').trim()
                  if (section) update({ pinned: false, section })
                }}
              >
                <input name="section" maxLength={40} required placeholder="新分区名称" aria-label="新分区名称" />
                <button type="submit" aria-label="新建分区">
                  <Plus />
                </button>
              </form>
            </>
          ) : (
            <>
              <button
                role="menuitem"
                onClick={() =>
                  update(unread(item) ? { readThrough: ch?.dmLatest || ch?.latestId || '' } : { action: 'mark_unread' })
                }
              >
                {unread(item) ? <MailOpen /> : <Mail />}
                {unread(item) ? '标为已读' : '标为未读'}
              </button>
              <button role="menuitem" onClick={() => setPopup({ ...popup, mode: 'notifications' })}>
                <Bell />
                通知
                <ChevronRight />
              </button>
              <button
                role="menuitem"
                onClick={async () => {
                  close()
                  try {
                    await navigator.clipboard.writeText(item.name)
                  } catch {
                    onError('无法写入剪贴板')
                  }
                }}
              >
                <Copy />
                {item.agent ? '复制姓名' : '复制频道名称'}
              </button>
              <button role="menuitem" onClick={() => update({ pinned: !ch?.pinned })}>
                {ch?.pinned ? <PinOff /> : <Pin />}
                {ch?.pinned ? '取消置顶' : '置顶'}
              </button>
              <button role="menuitem" onClick={() => setPopup({ ...popup, mode: 'sections' })}>
                <FolderPlus />
                移动到分区
                <ChevronRight />
              </button>
              {sectionItems && sectionItems.length > 1 && (
                <>
                  <button
                    role="menuitem"
                    disabled={index <= 0}
                    onClick={() => {
                      void move(item, popup.section, index - 1)
                      close()
                    }}
                  >
                    <ArrowUp />
                    上移
                  </button>
                  <button
                    role="menuitem"
                    disabled={index >= sectionItems.length - 1}
                    onClick={() => {
                      void move(item, popup.section, index + 1)
                      close()
                    }}
                  >
                    <ArrowDown />
                    下移
                  </button>
                </>
              )}
              {item.agent ? (
                <>
                  <button
                    role="menuitem"
                    onClick={() => {
                      onProfile(item.agent!.id)
                      close()
                    }}
                  >
                    <UserRound />
                    查看资料
                  </button>
                  <button role="menuitem" onClick={() => update({ dmHidden: true })}>
                    <X />
                    关闭私信
                  </button>
                </>
              ) : (
                item.id !== 'general' && (
                  <>
                    <button role="menuitem" onClick={() => update({ archived: true })}>
                      <Archive />
                      归档频道
                    </button>
                    <button role="menuitem" onClick={() => update({ left: true })}>
                      <LogOut />
                      离开频道
                    </button>
                  </>
                )
              )}
            </>
          )}
        </DMMenu>
      )}
      {picker && (
        <Picker
          agents={ws.agents.filter((a) => !a.archived || entries.some((e) => e.agent?.id === a.id))}
          onClose={() => setPicker(false)}
          onOpen={(id) => {
            setPicker(false)
            onOpen('dm:' + id)
          }}
          onCreate={() => {
            setPicker(false)
            onCreate()
          }}
        />
      )}
    </aside>
  )
}

export function DraftsView({ ws, open }: { ws: AgentWorkspace; open: (scope: string) => void }) {
  const drafts = [...useAgentDrafts()].filter(([, d]) => hasDraft(d))
  const [remove, setRemove] = useState('')
  return (
    <>
      <div className="aw-channel-head raft-panel-header">
        <h2>草稿</h2>
      </div>
      <div className="rc-drafts">
        {!drafts.length && <div className="aw-empty-inline">还没有草稿</div>}
        {drafts.map(([scope, d]) => {
          const [id, thread] = scope.split('/')
          const ch = ws.channels.find((c) => c.id === id)
          const agent = ws.agents.find((a) => 'dm:' + a.id === id)
          const task = ws.tasks.find((t) => 'task:' + t.id === thread)
          return (
            <div key={scope}>
              <button onClick={() => open(scope)}>
                <strong>
                  {agent ? '@' : '#'}
                  {agent?.name || ch?.name || id}
                </strong>
                {task ? ' · 任务 #' + task.number : thread ? ' · 消息列' : d.asTask ? ' · 作为任务' : ''}
                <p>
                  {d.text || (d.quoteId ? '引用消息' : '')}
                  {!!d.files.length && ' · ' + d.files.length + ' 个附件'}
                </p>
              </button>
              <button
                onClick={() => {
                  if (remove === scope) {
                    discardDraft(scope)
                    setRemove('')
                  } else setRemove(scope)
                }}
                onBlur={() => setRemove('')}
              >
                {remove === scope ? '确认删除' : '丢弃'}
              </button>
            </div>
          )
        })}
      </div>
    </>
  )
}
