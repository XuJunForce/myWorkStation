import { ApplicationRequestCard } from './ApplicationCenter'
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { DraftAttachments, MessageAttachments } from './AgentAttachments'
import { AgentMessageMarkdown } from './AgentMessageMarkdown'
import { MemberPattern } from './MemberPattern'
import { DeliveryDetails } from './DeliveryDetails'
import { LocalDictation } from './LocalDictation'
import { ArrowRight, Link2, Forward, ListChecks, Send, MessageSquare, Undo2, Bookmark, Pin, Smile, MoreHorizontal, Copy, CheckSquare, Paperclip, ImagePlus, Maximize2, Minimize2, Loader2, Quote, X } from 'lucide-react'
import { type Agent, type AgentMessage } from './agentWorkspaceApi'
import { hhmm, dayTime } from './agentWorkspaceLabels'

const REACTION_PRESETS = ['👍', '❤️', '🎉', '👀', '🔥', '😂', '✅', '🍻']

// A panel resize and the arrival of media can reflow an entire conversation
// without adding a message. Preserve the reader's position away from the end.
export function usePinnedChatResize(
  list: React.RefObject<HTMLDivElement | null>,
  pinned: React.RefObject<boolean>,
  enabled: boolean,
  keepStartOnResize = false
) {
  const lastPosition = useRef<number | null>(null)
  const scrollToEnd = useCallback(() => {
    const el = list.current
    if (!el) return
    el.scrollTop = el.scrollHeight
    lastPosition.current = el.scrollTop > 0 ? el.scrollTop : null
    pinned.current = true
  }, [list, pinned])
  useLayoutEffect(() => {
    const el = list.current
    lastPosition.current = null
    if (!enabled || !el) return
    const follow = () => {
      if (pinned.current && el.clientHeight > 0) scrollToEnd()
    }
    const observer = new ResizeObserver(() => {
      // A task that just fit has both ends visible. Keep its title visible
      // when a second pane opens or a narrower viewport wraps the text.
      if (!keepStartOnResize || el.scrollTop > 0) follow()
    })
    observer.observe(el)
    el.addEventListener('load', follow, true)
    el.addEventListener('loadedmetadata', follow, true)
    return () => {
      observer.disconnect()
      el.removeEventListener('load', follow, true)
      el.removeEventListener('loadedmetadata', follow, true)
    }
  }, [list, pinned, enabled, keepStartOnResize, scrollToEnd])
  // A jump or drag can dispatch its scroll event after the next reflow.
  // Ignore that old position only while the reader is still following.
  const isPinnedScroll = () => enabled && pinned.current && list.current?.scrollTop === lastPosition.current
  return { isPinnedScroll, scrollToEnd }
}

function avatarInk(color: string) {
  if (!/^#[0-9a-f]{6}$/i.test(color)) return undefined
  const [r, g, b] = [1, 3, 5].map(start => {
    const v = parseInt(color.slice(start, start + 2), 16) / 255
    return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4
  })
  return .2126 * r + .7152 * g + .0722 * b > .179 ? '#000' : '#fff'
}

export function PixelAvatar({
  color,
  name,
  handle,
  isAgent,
  avatarUrl,
  avatarStyle,
  status,
  small,
  large
}: {
  color: string
  name: string
  handle?: string
  isAgent?: boolean
  avatarUrl?: string
  avatarStyle?: string
  status?: Agent['status']
  small?: boolean
  large?: boolean
}) {
  const sizeClass = large ? 'large' : small ? 'small' : ''
  return (
    <span
      data-slot="avatar"
      data-size={large ? 'lg' : small ? 'sm' : 'md'}
      data-type={isAgent ? 'agent' : 'human'}
      className={`aw-avatar raft-avatar ${isAgent ? 'agent-pixel' : 'human'} ${sizeClass}`}
      style={{ background: isAgent ? '#18181b' : color, color: isAgent ? undefined : avatarInk(color) }}
    >
      <span data-slot="avatar-fallback">
        {avatarUrl ? <img className="raft-avatar-image" src={avatarUrl} alt="" /> : avatarStyle ? (
          <MemberPattern style={avatarStyle} color={color} className="raft-pixel-svg"/>
        ) : isAgent ? (
          <svg viewBox="0 0 16 16" className="raft-pixel-svg" aria-hidden="true">
            <rect x="2" y="2" width="12" height="12" fill="#18181b" />
            <rect x="3" y="2" width="2" height="2" fill={color} />
            <rect x="11" y="2" width="2" height="2" fill={color} />
            <rect x="2" y="4" width="12" height="8" fill={color} />
            <rect x="4" y="6" width="3" height="3" fill="#ffffff" />
            <rect x="9" y="6" width="3" height="3" fill="#ffffff" />
            <rect x="5" y="7" width="2" height="2" fill="#18181b" />
            <rect x="10" y="7" width="2" height="2" fill="#18181b" />
            <rect x="5" y="11" width="6" height="2" fill="#18181b" />
          </svg>
        ) : (
          name.replace(/^@/, '').slice(0, 1).toUpperCase()
        )}
      </span>
      {status && <i data-slot="avatar-badge" className={`aw-dot raft-status-dot ${status}`} />}
    </span>
  )
}

export function MessageQuote({ source, name, onJump, onCancel, loading }: {
  source?: AgentMessage; name?: string; onJump: (source: AgentMessage) => void; onCancel?: () => void; loading?: boolean
}) {
  return <div className={`raft-quote${onCancel ? ' draft' : ''}`} onClick={e => e.stopPropagation()}>
    <button type="button" disabled={!source} title="查看引用的原消息" onClick={() => source && onJump(source)}>
      <Quote size={13} />
      {source && <strong>{name}</strong>}
      <span>{source ? source.content : loading ? '正在读取引用…' : '原消息已撤回或删除'}</span>
    </button>
    {onCancel && <button type="button" aria-label="取消引用" onClick={onCancel}><X size={14} /></button>}
  </div>
}

// Keep actions in the top layer so the bottom message and narrow, scrollable
// thread panes have the same accessible menu as the middle of the channel.
function MessageMenu({ trigger, close, children }: {
  trigger: React.RefObject<HTMLButtonElement | null>; close: () => void; children: React.ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current!
    const anchor = trigger.current!
    el.showPopover?.()
    const rect = anchor.getBoundingClientRect()
    const bottom = window.innerHeight - rect.bottom - 8
    const top = bottom >= el.offsetHeight ? rect.bottom + 3 : rect.top - el.offsetHeight - 3
    el.style.top = Math.max(8,Math.min(top,window.innerHeight-el.offsetHeight-8))+'px'
    el.style.left = Math.max(8,Math.min(rect.right-el.offsetWidth,window.innerWidth-el.offsetWidth-8))+'px'
    el.querySelector<HTMLButtonElement>('[role=menuitem]')?.focus({preventScroll:true})
    const dismiss = (e: Event) => {
      if (e.target instanceof Node && !el.contains(e.target) && !anchor.contains(e.target)) close()
    }
    window.addEventListener('pointerdown', dismiss, true)
    window.addEventListener('scroll', dismiss, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('pointerdown', dismiss, true)
      window.removeEventListener('scroll', dismiss, true)
      window.removeEventListener('resize', close)
    }
  },[trigger,close])
  return <div className="raft-context-menu rc-message-menu" role="menu" popover="manual" ref={ref} onKeyDown={e => {
    if (e.key==='Escape' || e.key==='Tab') { close();trigger.current?.focus({preventScroll:true});return }
    if (e.key!=='ArrowDown' && e.key!=='ArrowUp') return
    e.preventDefault()
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
    const i = items.indexOf(document.activeElement as HTMLButtonElement)
    items[(i+(e.key==='ArrowUp'?-1:1)+items.length)%items.length]?.focus()
  }}>{children}</div>
}

export function MessageRow({
  m,
  compact, grouped, readers, dmRead, recipient, assignment, onProfile, onMention, onForward, onCopyLink, onSelectMessage, selected, selecting,
  quote,
  author,
  active,
  hasTask,
  onReplyInThread,
  onQuote,
  onConvertToTask,
  onReact,
  onToggleSave,
  onTogglePin,
  onRecall,
  children
}: {
  m: AgentMessage
  compact?: boolean
  grouped?: boolean
  readers?: string
  dmRead?: boolean
  recipient?: React.ComponentProps<typeof PixelAvatar>
  assignment?: { number: number; title: string }
  onProfile?: () => void
  onMention?: (handle:string) => void
  onForward?: () => void
  onCopyLink?: () => void
  onSelectMessage?: () => void
  selected?: boolean
  selecting?: boolean
  quote?: React.ReactNode
  author: { name: string; color: string; handle: string; isAgent?: boolean; avatarUrl?: string; status?: Agent['status'] }
  active?: boolean
  hasTask?: boolean
  onReplyInThread?: () => void
  onQuote?: () => void
  onConvertToTask?: () => void
  onReact?: (emoji: string) => void
  onToggleSave?: () => void
  onTogglePin?: () => void
  onRecall?: () => void
  children?: React.ReactNode
}) {
  const [delivery, setDelivery] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const menuButton = useRef<HTMLButtonElement>(null)
  const closeMenu = useCallback(() => setMenuOpen(false), [])
  const [reactOpen, setReactOpen] = useState(false)
  const canRecall = m.author === 'user' && m.kind === 'message' && !m.recalled && onRecall

  const transfer = compact && m.kind==='handoff' && !!m.handoffReason && !!recipient
  const event = compact && m.discussion && m.kind==='system'
  const transferAction = m.returnToSender ? '交回给' : '指派给'
  const timeWithReceipt = <>{hhmm(m.created)}{dmRead && !m.recalled && <small className="rc-read" aria-label="已读" title="已读">✓</small>}</>
  return (
    <article
      id={onReplyInThread ? `msg-${m.id}` : undefined}
      data-msg-id={m.id}
      data-message-id={m.id}
      data-slot="message-item"
      data-message-item=""
      role="article"
      className={`aw-msg raft-msg-row ${grouped ? "rc-grouped" : ""} ${selected?"rc-selected":""} ${m.kind} ${transfer?'rc-transfer':''} ${event?'rc-event':''} ${active ? 'active' : ''}`}
      tabIndex={compact && !m.recalled ? 0 : undefined}
      onMouseLeave={() => setReactOpen(false)}
      onKeyDown={e => {
        if (menuButton.current && e.target===e.currentTarget && (e.key==='Enter'||e.key==='ContextMenu'||(e.key==='F10'&&e.shiftKey))) {
          e.preventDefault()
          setMenuOpen(true)
        }
      }}
    >
      {selecting && onSelectMessage && !m.recalled && <input className="rc-select-message" type="checkbox" aria-label="选择消息" checked={!!selected} onChange={onSelectMessage}/>}
      <div data-slot="message-item-gutter" className="raft-msg-gutter">
        <div data-slot="message-item-avatar-slot" className="raft-msg-avatar-slot">
          {grouped ? <time>{timeWithReceipt}</time> : onProfile ?
            <button className="rc-profile" aria-label={'打开 '+author.name+' 的资料'} onClick={onProfile}><PixelAvatar {...author}/></button> :
            <PixelAvatar {...author}/>}

        </div>
      </div>
      <div data-slot="message-item-content" className="aw-msg-body min-w-0 flex-1">
        {!grouped && <header data-slot="message-item-header">
          <strong data-slot="message-item-sender">{onProfile ? <button className="rc-author" onClick={onProfile}>{author.name}</button>:author.name}</strong>
          {author.handle && (!compact || author.isAgent) && <span className="raft-author-role" title={author.handle}>{author.handle}</span>}
          <time data-slot="message-item-time">{timeWithReceipt}</time>
          {m.pinned && <span className="raft-pin-tag">📌 已置顶</span>}
        </header>}
        {!m.recalled && m.forwardedBy && <small className="rc-forward-source"><Forward size={12}/>转发自 {m.forwardedBy}</small>}
        {!m.recalled && quote}
        {m.recalled ? <span className="raft-recalled-message">消息已撤回</span> : transfer ?
          <div className="rc-transfer-card" role="group"
            aria-label={author.name+(assignment?' 把 #'+assignment.number:'')+' '+transferAction+'了 '+recipient.name}>
            <div>
              {m.returnToSender ? <Undo2 size={14}/> : <ArrowRight size={14}/>}
              <strong>{transferAction} {recipient.name}</strong>
              {m.changesRequested && <small className="rc-revision">退回修改</small>}
            </div>
            {assignment && <span className="rc-transfer-task" title={assignment.title}>#{assignment.number} {assignment.title}</span>}
            <AgentMessageMarkdown content={m.handoffReason!} onMention={onMention}/>
            {m.handedBack && <small className="rc-returned"><Undo2 size={12}/> {recipient.name} 已交回</small>}
          </div> : m.content && <AgentMessageMarkdown content={m.content} readers={readers} onMention={onMention} />}
        {!m.recalled&&m.appCard&&<ApplicationRequestCard card={m.appCard}/>}
        <MessageAttachments message={m} />
        {!onReplyInThread && !m.recalled && m.reactions && <div className="raft-msg-pills">{Object.entries(m.reactions).map(([emoji,people]) =>
          <button key={emoji} className="raft-reaction-pill active" onClick={() => onReact?.(emoji)}>{emoji} {people.length}</button>)}</div>}
        {children}
      </div>

      {/* 1:1 Raft Hover Action Bar & Context Menu (08-reaction-presets-hover.png & 11-convert-to-task-context-menu.png) */}
      {(onReplyInThread || compact) && !m.recalled && (
        <div className="raft-msg-hover-bar">
          <button
            type="button"
            className="raft-hover-btn"
            title={compact?'点赞':'添加表情回应 (React)'}
            aria-label={compact?'点赞':'添加表情回应'}
            onClick={e => {
              if (!compact) { setReactOpen(v => !v); return }
              // A new reaction raises a bottom-aligned row. Keep its actions
              // reachable even if the pointer is no longer over that row.
              e.currentTarget.focus({preventScroll:true})
              onReact?.('👍')
            }}
          >
            {compact ? <span>👍</span>:<Smile size={14} />}
          </button>
          {onReplyInThread && <button
            type="button"
            className="raft-hover-btn"
            aria-label={compact?'在消息列回复':'在线程中回复 (Reply in Thread)'}
            title={compact?'在消息列回复':'在线程中回复 (Reply in Thread)'}
            onClick={onReplyInThread}
          >
            <MessageSquare size={14} />
          </button>}
          {onForward && <button type="button" className="raft-hover-btn" aria-label="转发" title="转发" onClick={onForward}><Forward size={14}/></button>}
          {onQuote && <button type="button" className="raft-hover-btn" title="引用" aria-label="引用" onClick={onQuote}>
            <Quote size={14} />
          </button>}
          {onConvertToTask && (
            <button
              type="button"
              className="raft-hover-btn convert"
              title={hasTask?'从这条消息再创建任务':'转为任务 (Convert to Task)'}
              onClick={onConvertToTask}
            >
              <CheckSquare size={14} />
            </button>
          )}
          {onToggleSave && (
            <button
              type="button"
              className={`raft-hover-btn ${m.saved ? 'active' : ''}`}
              aria-label={m.saved?'取消保存':'保存消息'}
              title={m.saved ? '取消保存' : '保存消息 (Save)'}
              onClick={onToggleSave}
            >
              <Bookmark size={14} />
            </button>
          )}
          <button
            type="button"
            className="raft-hover-btn"
            ref={menuButton} title="更多消息操作 (More actions)" aria-haspopup="menu" aria-label="更多消息操作" aria-expanded={menuOpen}
            onClick={() => setMenuOpen(v => !v)}
          >
            <MoreHorizontal size={14} />
          </button>

          {reactOpen && onReact && (
            <div className="raft-reaction-popover">
              {REACTION_PRESETS.map(e => (
                <button
                  key={e}
                  type="button"
                  onClick={() => {
                    onReact(e)
                    setReactOpen(false)
                  }}
                >
                  {e}
                </button>
              ))}
            </div>
          )}

          {menuOpen && (
            <MessageMenu trigger={menuButton} close={closeMenu}>
              <div className="raft-context-time">{dayTime(m.created)}</div>
              {m.author==='user'&&m.kind==='message'&&!m.recalled&&<button type="button" role="menuitem" onClick={()=>{closeMenu();setDelivery(true)}}><ListChecks size={13}/>投递与回复</button>}
              {onReact && (
                <div className="raft-context-reactions">
                  {REACTION_PRESETS.map(e => (
                    <button
                      key={e}
                      type="button"
                      onClick={() => {
                        onReact(e)
                        setMenuOpen(false)
                      }}
                    >
                      {e}
                    </button>
                  ))}
                </div>
              )}
              {onReplyInThread && <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false)
                  onReplyInThread()
                }}
              >
                <MessageSquare size={13} /> {compact?'在消息列回复':'Reply in Thread (在线程中回复)'}
              </button>}
              {onCopyLink && <button type="button" role="menuitem" onClick={() => {onCopyLink();setMenuOpen(false)}}><Link2 size={13}/>复制消息链接</button>}
              {onSelectMessage && <button type="button" role="menuitem" onClick={() => {onSelectMessage();setMenuOpen(false)}}><ListChecks size={13}/>多选消息</button>}
              {onConvertToTask && (
                <button
                  type="button"
                  role="menuitem"
                  className="highlight-convert"
                  onClick={() => {
                    setMenuOpen(false)
                    onConvertToTask()
                  }}
                >
                  <CheckSquare size={13} /> {hasTask?'再创建一个任务':compact?'创建任务':'Convert to Task (转为任务)'}
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  void navigator.clipboard?.writeText(m.content)
                  setMenuOpen(false)
                }}
              >
                <Copy size={13} /> {compact?'复制 Markdown':'Copy Markdown (复制内容)'}
              </button>
              {onTogglePin && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false)
                    onTogglePin()
                  }}
                >
                  <Pin size={13} /> {m.pinned ? '取消置顶消息' : '置顶消息'}
                </button>
              )}
              {onToggleSave && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false)
                    onToggleSave()
                  }}
                >
                  <Bookmark size={13} /> {m.saved ? '取消保存' : '保存消息'}
                </button>
              )}
              {canRecall && (
                <button type="button" role="menuitem" onClick={() => {
                  setMenuOpen(false)
                  canRecall()
                }}>
                  <Undo2 size={13} /> 撤回消息
                </button>
              )}
            </MessageMenu>
          )}
        </div>
      )}
      {!compact && !onReplyInThread && !m.recalled && (canRecall || onQuote || onTogglePin || onToggleSave) && (
        <div className="raft-msg-hover-bar">
          {onQuote && <button type="button" className="raft-hover-btn" aria-label="引用" onClick={onQuote}><Quote size={14} /></button>}
          {onToggleSave && <button type="button" className="raft-hover-btn" aria-label={m.saved ? '取消保存' : '保存消息'} aria-pressed={!!m.saved} onClick={onToggleSave}><Bookmark size={14} /></button>}
          {onTogglePin && <button type="button" className="raft-hover-btn" aria-label={m.pinned ? '取消置顶消息' : '置顶消息'} aria-pressed={!!m.pinned} onClick={onTogglePin}><Pin size={14} /></button>}
          {canRecall && <button type="button" className="raft-hover-btn" title="撤回消息" aria-label="撤回消息" onClick={canRecall}>
            <Undo2 size={14} />
          </button>}
        </div>
      )}
      {delivery&&<DeliveryDetails id={m.id} onClose={()=>setDelivery(false)}/>}
    </article>
  )
}

type SuggestionMember = {
  id: string
  name: string
  handle: string
  color: string
  isAgent: boolean
  avatarStyle?: string
  avatarUrl?: string
  badge: '人类成员' | 'Agent'
}

export function Composer({
  compact,
  voiceTrigger,
  agents,
  channelMembers,
  notifyOnce=[],
  onNotifyOnce,
  onInvite,
  value,
  onChange,
  files,
  onFilesChange,
  quote,
  onSubmit,
  sending,
  label,
  placeholder,
  asTask = false,
  onToggleAsTask,
  requireApproval = false,
  onToggleRequireApproval,
  extraRight,
  currentUser
}: {
  compact?: boolean
  voiceTrigger?: React.Ref<HTMLButtonElement>
  agents: Agent[]
  channelMembers?: string[]
  notifyOnce?: string[]
  onNotifyOnce?: (members:string[])=>void
  onInvite?: (id:string) => Promise<boolean>
  value: string
  onChange: (v: string) => void
  files: File[]
  onFilesChange: (files: File[]) => void
  quote?: React.ReactNode
  onSubmit: (once?:string[]) => void
  sending?: boolean
  label: string
  placeholder: string
  asTask?: boolean
  onToggleAsTask?: (v: boolean) => void
  requireApproval?: boolean
  onToggleRequireApproval?: (v: boolean) => void
  extraRight?: React.ReactNode
  currentUser: { name: string; handle: string; color: string }
}) {
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const imageInputRef = useRef<HTMLInputElement>(null)
  const suggestionsRef = useRef<HTMLDivElement>(null)
  const composerId = React.useId()
  const suggestionsId = onToggleAsTask ? 'composer-suggestions' : composerId
  const inviteDialog = useRef<HTMLDialogElement>(null)
  const [inviting,setInviting] = useState(false)
  const [invite,setInvite] = useState<{member:SuggestionMember; text:string; caret:number}>()
  useLayoutEffect(() => {
    if (!invite) return
    const dialog = inviteDialog.current!
    dialog.showModal()
    return () => dialog.close()
  },[invite])
  const pendingMention = useRef<{ text: string; caret: number } | null>(null)
  const insertMention = useCallback((text: string, caret: number) => {
    pendingMention.current = { text, caret }
    onChange(text)
    setCaretPos(caret)
  }, [onChange])
  // Restore selection as the controlled value commits. A frame later the user
  // may already have typed, and moving the caret then would split that text.
  useLayoutEffect(() => {
    const pending = pendingMention.current
    const input = inputRef.current
    if (!pending || !input) return
    pendingMention.current = null
    if (pending.text !== value) return
    input.focus({ preventScroll: true })
    input.setSelectionRange(pending.caret, pending.caret)
  }, [value])
  const [highlightedIndex, setHighlightedIndex] = useState(0)
  const [caretPos, setCaretPos] = useState<number>(value.length)
  const [triggerMatch, setTriggerMatch] = useState<{ query: string; start: number } | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [dragging, setDragging] = useState(false)
  const canSend = Boolean(value.trim() || files.length) && !sending
  const quoting = Boolean(quote)
  useEffect(() => {
    if (quoting) inputRef.current?.focus({ preventScroll: true })
  }, [quoting])

  useLayoutEffect(() => {
    const input = inputRef.current
    if (!input) return
    input.style.height = 'auto'
    input.style.height = expanded ? 'min(38vh, 400px)' : Math.min(input.scrollHeight, 120) + 'px'
  }, [value, expanded])

  const addFiles = (incoming: FileList | null) => {
    if (!incoming?.length) return
    onFilesChange([...files, ...Array.from(incoming)])
    inputRef.current?.focus()
  }

  // Build the list of members available for @mentions (Human + Agents)
  const allMembers = useMemo<SuggestionMember[]>(() => {
    const human: SuggestionMember = {
      id: 'user',
      name: currentUser.name,
      handle: currentUser.handle,
      color: currentUser.color,
      isAgent: false,
      badge: '人类成员'
    }
    const agentMembers: SuggestionMember[] = agents.filter(a => !a.archived).map(a => ({
      id: a.id,
      name: a.name,
      handle: a.handle,
      color: a.color,
      avatarStyle: a.avatarStyle,
      avatarUrl: a.avatarUrl,
      isAgent: true,
      badge: 'Agent'
    }))
    return [human, ...agentMembers]
  }, [agents, currentUser])

  // Pasted and typed mentions need the same confirmation as selection by mouse.
  const outsideMentions = useMemo(()=>{
    if(!channelMembers||!onInvite) return []
    const names = new Set(Array.from(value.matchAll(/(?:^|[^a-z0-9_.+@-])@([\p{L}\p{N}][\p{L}\p{N}_-]*)/giu),m=>m[1].toLowerCase()))
    return allMembers.filter(m=>m.isAgent&&!channelMembers.includes(m.id)&&names.has(m.handle.toLowerCase()))
  },[value,channelMembers,onInvite,allMembers])
  const once = asTask||!onNotifyOnce ? [] : outsideMentions.filter(m=>notifyOnce.includes(m.id))
  const submit = ()=>{
    const member=outsideMentions.find(m=>!once.includes(m))
    if(member){setTriggerMatch(null);setInvite({member,text:value,caret:caretPos});return}
    onSubmit(once.length?once.map(m=>m.id):undefined)
  }

  // Detect active @trigger in text before caret
  const detectTrigger = useCallback((textBeforeCaret: string) => {
    const match = textBeforeCaret.match(/(?:^|\s)@([^\s]*)$/)
    if (!match) return null
    const query = match[1]
    const start = match.index! + match[0].lastIndexOf('@')
    return { query, start }
  }, [])

  // Filter members based on query
  const filteredMembers = useMemo(() => {
    if (!triggerMatch) return []
    const q = triggerMatch.query.toLowerCase()
    if (!q) return allMembers
    return allMembers.filter(
      m =>
        m.name.toLowerCase().includes(q) ||
        m.handle.toLowerCase().includes(q) ||
        m.badge.toLowerCase().includes(q)
    )
  }, [allMembers, triggerMatch])

  // Split into in-channel vs out-channel
  const inChannelMembers = useMemo(() => {
    if (!channelMembers) return filteredMembers
    return filteredMembers.filter(m => m.id === 'user' || channelMembers.includes(m.id))
  }, [filteredMembers, channelMembers])

  const outChannelMembers = useMemo(() => {
    if (!channelMembers) return []
    return filteredMembers.filter(m => m.id !== 'user' && !channelMembers.includes(m.id))
  }, [filteredMembers, channelMembers])

  const flatSelectable = useMemo(() => {
    return channelMembers && outChannelMembers.length > 0
      ? [...inChannelMembers, ...outChannelMembers]
      : filteredMembers
  }, [channelMembers, inChannelMembers, outChannelMembers])

  const open = Boolean(triggerMatch && flatSelectable.length > 0)

  // Sync trigger on value/caret change
  const updateTrigger = useCallback(
    (text: string, caret: number) => {
      setCaretPos(caret)
      const nextMatch = detectTrigger(text.slice(0, caret))
      setTriggerMatch(prev => {
        if (prev?.query !== nextMatch?.query || prev?.start !== nextMatch?.start) {
          setHighlightedIndex(0)
        }
        return nextMatch
      })
    },
    [detectTrigger]
  )

  const selectMember = useCallback(
    (member: SuggestionMember) => {
      if (!triggerMatch) return
      const beforeTrigger = value.slice(0, triggerMatch.start)
      const afterCaret = value.slice(caretPos)
      const insertion = `@${member.handle} `
      const nextValue = `${beforeTrigger}${insertion}${afterCaret}`
      setTriggerMatch(null)
      const caret = beforeTrigger.length + insertion.length
      if (onInvite && channelMembers && member.isAgent && !channelMembers.includes(member.id)) {
        setInvite({member, text:nextValue, caret})
      } else {
        insertMention(nextValue,caret)
      }
    },
    [caretPos, channelMembers, insertMention, onInvite, triggerMatch, value]
  )

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return

    if (open) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setHighlightedIndex(prev => (prev + 1) % flatSelectable.length)
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setHighlightedIndex(prev => (prev - 1 + flatSelectable.length) % flatSelectable.length)
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        if (!e.shiftKey && flatSelectable[highlightedIndex]) {
          e.preventDefault()
          selectMember(flatSelectable[highlightedIndex])
          return
        }
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setTriggerMatch(null)
        return
      }
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      if (canSend) submit()
    } else if (e.key === 'Escape' && expanded) {
      setExpanded(false)
    }
  }

  // Scroll active suggestion into view
  useEffect(() => {
    if (!open || !suggestionsRef.current) return
    const el = suggestionsRef.current.querySelector('.raft-suggestion-option.active') as HTMLElement
    if (el) {
      el.scrollIntoView({ block: 'nearest' })
    }
  }, [highlightedIndex, open])

  const handleFileAttach = (event: React.ChangeEvent<HTMLInputElement>) => {
    addFiles(event.currentTarget.files)
    event.currentTarget.value = ''
  }

  return (
    <form
      data-slot="composer-root"
      className={`aw-composer raft-composer-box${expanded ? ' expanded' : ''}${dragging ? ' dragging' : ''}`}
      data-testid="composer-frame"
      onSubmit={e => {
        e.preventDefault()
        if (canSend) submit()
      }}
      onDragOver={e => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
        setDragging(true)
      }}
      onDragLeave={e => {
        if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setDragging(false)
      }}
      onDrop={e => {
        setDragging(false)
        if (!e.dataTransfer.files.length) return
        e.preventDefault()
        addFiles(e.dataTransfer.files)
      }}
      onPaste={e => {
        if (!e.clipboardData.files.length) return
        e.preventDefault()
        addFiles(e.clipboardData.files)
      }}
    >
      {!!once.length&&<small className="rc-once-note">仅这一次 · {once.map(m=>'@'+m.handle).join('、')} 只会收到本条文字</small>}
      {invite && onInvite && <dialog className="rc-forward rc-invite" ref={inviteDialog} aria-label="邀请成员加入频道" onCancel={e => {
        e.preventDefault()
        if (!inviting) setInvite(undefined)
      }}>
        <strong>邀请 {invite.member.name} 加入频道？</strong>
        <p>加入后，@{invite.member.handle} 可以看到这个频道的历史消息。确认后会将提及插入你的草稿。</p>
        {onNotifyOnce && !asTask && <p>也可以只通知这一次。对方仅收到本条文字，不会加入频道。</p>}
        <footer>
          <button type="button" disabled={inviting} onClick={()=>setInvite(undefined)}>取消</button>
          {onNotifyOnce && !asTask && <button type="button" disabled={inviting} onClick={()=>{
            insertMention(invite.text,invite.caret)
            onNotifyOnce([...new Set([...notifyOnce,invite.member.id])])
            setInvite(undefined)
          }}>只通知这一次</button>}
          <button type="button" disabled={inviting} onClick={async()=>{
            setInviting(true)
            const ok = await onInvite(invite.member.id)
            if (ok) insertMention(invite.text,invite.caret)
            setInvite(undefined)
            setInviting(false)
          }}>邀请并提及</button>
        </footer>
      </dialog>}
      {dragging && <div className="raft-drop-hint">松开以添加附件</div>}
      {quote}
      <DraftAttachments files={files} onChange={onFilesChange} />
      {/* 1:1 Raft Suggestion List Popover */}
      {open && (
        <div
          ref={suggestionsRef}
          data-slot="composer-suggestion-list"
          data-testid="mention-autocomplete-popover"
          className="raft-composer-suggestions"
          role="listbox"
          id={suggestionsId}
          aria-label="提及成员列表"
        >
          {channelMembers ? (
            <>
              {inChannelMembers.length > 0 && (
                <div data-slot="composer-suggestion-group" className="raft-suggestion-group">
                  <div data-slot="composer-suggestion-group-label" className="raft-suggestion-group-label">在此频道中</div>
                  {inChannelMembers.map(item => {
                    const idx = flatSelectable.findIndex(m => m.id === item.id)
                    const active = idx === highlightedIndex
                    return (
                      <div
                        key={item.id}
                        role="option"
                        data-slot="composer-suggestion-option"
                        data-highlighted={active ? "true" : "false"}
                        aria-selected={active}
                        className={`raft-suggestion-option ${active ? 'active' : ''}`}
                        onMouseEnter={() => setHighlightedIndex(idx)}
                        onMouseDown={e => e.preventDefault()}
                        onClick={() => selectMember(item)}
                      >
                        <div data-slot="composer-suggestion-icon" className="raft-suggestion-avatar">
                          <PixelAvatar {...item} small />
                        </div>
                        <div data-slot="composer-suggestion-content" className="raft-suggestion-content">
                          <span data-slot="composer-suggestion-title" data-testid="mention-candidate-name" className="raft-suggestion-name">{item.name}</span>
                          <span data-slot="badge" className={`raft-suggestion-badge ${item.isAgent ? 'agent' : 'human'}`}>{item.badge}</span>
                          <span className="raft-suggestion-handle">@{item.handle}</span>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
              {outChannelMembers.length > 0 && (
                <div data-slot="composer-suggestion-group" className="raft-suggestion-group">
                  <div data-slot="composer-suggestion-group-label" className="raft-suggestion-group-label">不在此频道中</div>
                  {outChannelMembers.map(item => {
                    const idx = flatSelectable.findIndex(m => m.id === item.id)
                    const active = idx === highlightedIndex
                    return (
                      <div
                        key={item.id}
                        role="option"
                        data-slot="composer-suggestion-option"
                        data-highlighted={active ? "true" : "false"}
                        aria-selected={active}
                        className={`raft-suggestion-option ${active ? 'active' : ''}`}
                        onMouseEnter={() => setHighlightedIndex(idx)}
                        onMouseDown={e => e.preventDefault()}
                        onClick={() => selectMember(item)}
                      >
                        <div data-slot="composer-suggestion-icon" className="raft-suggestion-avatar">
                          <PixelAvatar {...item} small />
                        </div>
                        <div data-slot="composer-suggestion-content" className="raft-suggestion-content">
                          <span data-slot="composer-suggestion-title" data-testid="mention-candidate-name" className="raft-suggestion-name">{item.name}</span>
                          <span data-slot="badge" className={`raft-suggestion-badge ${item.isAgent ? 'agent' : 'human'}`}>{item.badge}</span>
                          <span className="raft-suggestion-handle">@{item.handle}</span>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </>
          ) : (
            filteredMembers.map((item, idx) => {
              const active = idx === highlightedIndex
              return (
                <div
                  key={item.id}
                  role="option"
                  data-slot="composer-suggestion-option"
                  data-highlighted={active ? "true" : "false"}
                  aria-selected={active}
                  className={`raft-suggestion-option ${active ? 'active' : ''}`}
                  onMouseEnter={() => setHighlightedIndex(idx)}
                  onMouseDown={e => e.preventDefault()}
                  onClick={() => selectMember(item)}
                >
                  <div data-slot="composer-suggestion-icon" className="raft-suggestion-avatar">
                    <PixelAvatar {...item} small />
                  </div>
                  <div data-slot="composer-suggestion-content" className="raft-suggestion-content">
                    <span data-slot="composer-suggestion-title" data-testid="mention-candidate-name" className="raft-suggestion-name">{item.name}</span>
                    <span data-slot="badge" className={`raft-suggestion-badge ${item.isAgent ? 'agent' : 'human'}`}>{item.badge}</span>
                    <span className="raft-suggestion-handle">@{item.handle}</span>
                  </div>
                </div>
              )
            })
          )}
        </div>
      )}

      {/* Hidden file pickers for image and attachment */}
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*,video/*"
        data-testid="composer-media-input"
        style={{ display: 'none' }}
        multiple
        onChange={handleFileAttach}
      />
      <input
        ref={fileInputRef}
        type="file"
        style={{ display: 'none' }}
        multiple
        data-testid="composer-file-input"
        onChange={handleFileAttach}
      />

      {/* Input textarea */}
      <div className="raft-composer-input-row" data-slot="scroll-area-textarea">
        <textarea
          ref={inputRef}
          rows={1}
          data-slot="composer-input"
          data-testid="composer-textarea"
          aria-label={label}
          aria-autocomplete="list"
          aria-controls={open?suggestionsId:undefined}
          placeholder={placeholder}
          value={value}
          onChange={e => {
            onChange(e.target.value)
            updateTrigger(e.target.value, e.target.selectionStart ?? e.target.value.length)
          }}
          onFocus={e => updateTrigger(e.currentTarget.value,e.currentTarget.selectionStart)}
          onSelect={e => {
            const caret = e.currentTarget.selectionStart ?? value.length
            setCaretPos(caret)
            updateTrigger(value, caret)
          }}
          onKeyDown={handleKeyDown}
          onBlur={e => {
            const next = e.relatedTarget
            if (next instanceof Node && suggestionsRef.current?.contains(next)) return
            setTriggerMatch(null)
          }}
        />
      </div>

      {/* Bottom toolbar */}
      <div className="raft-composer-toolbar" data-slot="composer-toolbar" role="toolbar" aria-label="消息工具">
        <div className="raft-composer-actions" data-slot="composer-actions">
          <button
            type="button"
            className="raft-composer-icon-btn"
            title="添加媒体"
            aria-label="上传图片"
            data-testid="composer-media-button"
            onClick={() => imageInputRef.current?.click()}
          >
            <ImagePlus size={18} />
          </button>
          <button
            type="button"
            className="raft-composer-icon-btn"
            title="添加文件"
            aria-label="添加附件"
            data-testid="composer-file-button"
            onClick={() => fileInputRef.current?.click()}
          >
            <Paperclip size={18} />
          </button>
        </div>

        <div className="raft-composer-meta">
          {onToggleAsTask ? (
            <>
              <label className="raft-check-label raft-as-task-toggle">
                <input
                  type="checkbox"
                  data-testid="composer-as-task-toggle"
                  role="checkbox"
                  aria-label="作为任务"
                  checked={asTask}
                  onChange={e => onToggleAsTask(e.target.checked)}
                />
                <span className="raft-check-text">作为任务</span>
              </label>

              {onToggleRequireApproval && asTask && (
                <label className="raft-check-label raft-approval-check">
                  <input
                    type="checkbox"
                    aria-label="完成前需人工审批"
                    checked={requireApproval}
                    onChange={e => onToggleRequireApproval(e.target.checked)}
                  />
                  <span className="raft-check-text">完成前需人工审批</span>
                </label>
              )}
            </>
          ) : (
            extraRight
          )}

          <button type="button" className="raft-composer-icon-btn" title={expanded ? '收起' : '展开'}
            aria-label={expanded ? '收起输入框' : '展开输入框'} aria-expanded={expanded}
            onClick={() => { setExpanded(!expanded); inputRef.current?.focus() }}>
            {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
          {compact && <LocalDictation trigger={voiceTrigger} value={value} files={files} onChange={onChange} attach={onFilesChange}/>}
          <button
            type="submit"
            className="raft-send-btn"
            aria-label="发送"
            title={asTask?'作为任务发送':'发送'}
            data-slot="button"
            data-testid="composer-submit-button"
            disabled={!canSend} aria-busy={sending}
          >
            {sending ? <Loader2 className="raft-run-spinner" size={18} /> : <Send size={18} strokeWidth={2} />}
          </button>
        </div>
      </div>
    </form>
  )
}

export function AgentHistoryControls({ before, olderPage, onOlder, onLatest }: {
  before?: string
  olderPage: boolean
  onOlder: (before: string) => void
  onLatest: () => void
}) {
  if (!before && !olderPage) return null
  return (
    <div className="agent-history-controls">
      {before && <button type="button" onClick={() => onOlder(before)}>更早消息</button>}
      {olderPage && <button type="button" onClick={onLatest}>返回最新</button>}
    </div>
  )
}
