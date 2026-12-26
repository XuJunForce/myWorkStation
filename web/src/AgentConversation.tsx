import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AgentMessageMarkdown } from './AgentMessageMarkdown'
import { ShieldCheck, Send, X, MessageSquare, Check, Undo2, ArrowRightLeft, Terminal, Bookmark, Pin, Smile, MoreHorizontal, Clock, Copy, CheckSquare, Paperclip, ImagePlus } from 'lucide-react'
import { type Agent, type AgentMessage } from './agentWorkspaceApi'
import { hhmm, dayTime } from './agentWorkspaceLabels'

const REACTION_PRESETS = ['👍', '❤️', '🎉', '👀', '🔥', '😭', '✅']

export function PixelAvatar({
  color,
  name,
  handle,
  isAgent,
  status,
  small,
  large
}: {
  color: string
  name: string
  handle?: string
  isAgent?: boolean
  status?: 'idle' | 'working' | 'error' | 'stopped'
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
      style={{ background: isAgent ? '#18181b' : color }}
    >
      <span data-slot="avatar-fallback">
        {isAgent ? (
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

export function MessageRow({
  m,
  author,
  active,
  hasTask,
  onReplyInThread,
  onConvertToTask,
  onReact,
  onToggleSave,
  onTogglePin,
  onRecall,
  children
}: {
  m: AgentMessage
  author: { name: string; color: string; handle: string; isAgent?: boolean; status?: 'idle' | 'working' | 'error' | 'stopped' }
  active?: boolean
  hasTask?: boolean
  onReplyInThread?: () => void
  onConvertToTask?: () => void
  onReact?: (emoji: string) => void
  onToggleSave?: () => void
  onTogglePin?: () => void
  onRecall?: () => void
  children?: React.ReactNode
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [reactOpen, setReactOpen] = useState(false)
  const canRecall = m.author === 'user' && m.kind === 'message' && !m.recalled && onRecall

  return (
    <article
      id={`msg-${m.id}`}
      data-msg-id={m.id}
      data-message-id={m.id}
      data-slot="message-item"
      data-message-item=""
      role="article"
      className={`aw-msg raft-msg-row ${m.kind} ${active ? 'active' : ''}`}
      onMouseLeave={() => {
        setMenuOpen(false)
        setReactOpen(false)
      }}
    >
      <div data-slot="message-item-gutter" className="raft-msg-gutter">
        <div data-slot="message-item-avatar-slot" className="raft-msg-avatar-slot">
          <PixelAvatar color={author.color} name={author.name} isAgent={author.isAgent} status={author.status} />
        </div>
      </div>
      <div data-slot="message-item-content" className="aw-msg-body min-w-0 flex-1">
        <header data-slot="message-item-header">
          <strong data-slot="message-item-sender">{author.name}</strong>
          {author.handle && <span className="raft-author-role">{author.handle}</span>}
          <time data-slot="message-item-time">{hhmm(m.created)}</time>
          {m.pinned && <span className="raft-pin-tag">📌 已置顶</span>}
        </header>
        {m.recalled ? <span className="raft-recalled-message">消息已撤回</span> : <AgentMessageMarkdown content={m.content} />}
        {children}
      </div>

      {/* 1:1 Raft Hover Action Bar & Context Menu (08-reaction-presets-hover.png & 11-convert-to-task-context-menu.png) */}
      {onReplyInThread && !m.recalled && (
        <div className="raft-msg-hover-bar">
          <button
            type="button"
            className="raft-hover-btn"
            title="添加表情回应 (React)"
            onClick={() => setReactOpen(v => !v)}
          >
            <Smile size={14} />
          </button>
          <button
            type="button"
            className="raft-hover-btn"
            title="在线程中回复 (Reply in Thread)"
            onClick={onReplyInThread}
          >
            <MessageSquare size={14} />
          </button>
          {!hasTask && onConvertToTask && (
            <button
              type="button"
              className="raft-hover-btn convert"
              title="转为任务 (Convert to Task)"
              onClick={onConvertToTask}
            >
              <CheckSquare size={14} />
            </button>
          )}
          {onToggleSave && (
            <button
              type="button"
              className={`raft-hover-btn ${m.saved ? 'active' : ''}`}
              title={m.saved ? '取消保存' : '保存消息 (Save)'}
              onClick={onToggleSave}
            >
              <Bookmark size={14} />
            </button>
          )}
          <button
            type="button"
            className="raft-hover-btn"
            title="更多消息操作 (More actions)"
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
            <div className="raft-context-menu" role="menu">
              <div className="raft-context-time">{dayTime(m.created)}</div>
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
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false)
                  onReplyInThread()
                }}
              >
                <MessageSquare size={13} /> Reply in Thread (在线程中回复)
              </button>
              {!hasTask && onConvertToTask && (
                <button
                  type="button"
                  role="menuitem"
                  className="highlight-convert"
                  onClick={() => {
                    setMenuOpen(false)
                    onConvertToTask()
                  }}
                >
                  <CheckSquare size={13} /> Convert to Task (转为任务)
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
                <Copy size={13} /> Copy Markdown (复制内容)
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
                  <Pin size={13} /> {m.pinned ? 'Unpin Message' : 'Pin Message (置顶)'}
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
                  <Bookmark size={13} /> {m.saved ? 'Unsave' : 'Save (保存消息)'}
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
            </div>
          )}
        </div>
      )}
      {!onReplyInThread && canRecall && (
        <div className="raft-msg-hover-bar">
          <button type="button" className="raft-hover-btn" title="撤回消息" aria-label="撤回消息" onClick={canRecall}>
            <Undo2 size={14} />
          </button>
        </div>
      )}
    </article>
  )
}

type SuggestionMember = {
  id: string
  name: string
  handle: string
  color: string
  isAgent: boolean
  badge: '人类成员' | 'Agent'
}

export function Composer({
  agents,
  channelMembers,
  value,
  onChange,
  onSubmit,
  sending,
  label,
  placeholder,
  asTask = false,
  onToggleAsTask,
  requireApproval = false,
  onToggleRequireApproval,
  extraRight,
  currentUser = { name: 'TestOwner', handle: 'TestOwner', color: '#0198a7' }
}: {
  agents: Agent[]
  channelMembers?: string[]
  value: string
  onChange: (v: string) => void
  onSubmit: (e?: React.FormEvent) => void
  sending?: boolean
  label: string
  placeholder: string
  asTask?: boolean
  onToggleAsTask?: (v: boolean) => void
  requireApproval?: boolean
  onToggleRequireApproval?: (v: boolean) => void
  extraRight?: React.ReactNode
  currentUser?: { name: string; handle: string; color: string }
}) {
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const imageInputRef = useRef<HTMLInputElement>(null)
  const suggestionsRef = useRef<HTMLDivElement>(null)
  const [highlightedIndex, setHighlightedIndex] = useState(0)
  const [caretPos, setCaretPos] = useState<number>(value.length)
  const [triggerMatch, setTriggerMatch] = useState<{ query: string; start: number } | null>(null)
  const [attachments, setAttachments] = useState<{ name: string; type: 'image' | 'file' }[]>([])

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
    const agentMembers: SuggestionMember[] = agents.map(a => ({
      id: a.id,
      name: a.name,
      handle: a.handle,
      color: a.color,
      isAgent: true,
      badge: 'Agent'
    }))
    return [human, ...agentMembers]
  }, [agents, currentUser])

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
      onChange(nextValue)
      setTriggerMatch(null)
      const newCaret = beforeTrigger.length + insertion.length
      setCaretPos(newCaret)
      if (inputRef.current) {
        inputRef.current.focus()
        inputRef.current.setSelectionRange(newCaret, newCaret)
      }
    },
    [caretPos, onChange, triggerMatch, value]
  )

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return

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
      if (value.trim() || attachments.length > 0) {
        onSubmit()
        setAttachments([])
      }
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

  const handleFileAttach = (e: React.ChangeEvent<HTMLInputElement>, type: 'image' | 'file') => {
    const files = e.target.files
    if (!files || files.length === 0) return
    const names = Array.from(files).map(f => ({ name: f.name, type }))
    setAttachments(prev => [...prev, ...names])
    const tag = type === 'image' ? `[图片: ${names[0].name}]` : `📎 [文件: ${names[0].name}]`
    onChange(value ? `${value} ${tag}` : tag)
    e.target.value = ''
  }

  return (
    <form
      data-slot="composer-root"
      className="aw-composer raft-composer-box"
      data-testid="composer-frame"
      onSubmit={e => {
        e.preventDefault()
        if (value.trim() || attachments.length > 0) {
          onSubmit(e)
          setAttachments([])
        }
      }}
    >
      {/* 1:1 Raft Suggestion List Popover */}
      {open && (
        <div
          ref={suggestionsRef}
          data-slot="composer-suggestion-list"
          data-testid="mention-autocomplete-popover"
          className="raft-composer-suggestions"
          role="listbox"
          id="composer-suggestions"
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
                          <PixelAvatar color={item.color} name={item.name} handle={item.handle} isAgent={item.isAgent} small />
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
                          <PixelAvatar color={item.color} name={item.name} handle={item.handle} isAgent={item.isAgent} small />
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
                    <PixelAvatar color={item.color} name={item.name} handle={item.handle} isAgent={item.isAgent} small />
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
        onChange={e => handleFileAttach(e, 'image')}
      />
      <input
        ref={fileInputRef}
        type="file"
        style={{ display: 'none' }}
        onChange={e => handleFileAttach(e, 'file')}
      />

      {/* Input textarea */}
      <div className="raft-composer-input-row" data-slot="scroll-area-textarea">
        <textarea
          ref={inputRef}
          rows={1}
          data-slot="composer-input"
          data-testid="composer-textarea"
          aria-label={label}
          placeholder={placeholder}
          value={value}
          onChange={e => {
            onChange(e.target.value)
            updateTrigger(e.target.value, e.target.selectionStart ?? e.target.value.length)
            e.target.style.height = 'auto'
            e.target.style.height = `${Math.min(e.target.scrollHeight, 120)}px`
          }}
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
      <div className="raft-composer-toolbar" data-slot="composer-toolbar">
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

          <button
            type="submit"
            className="raft-send-btn"
            aria-label="发送"
            title="发送"
            data-slot="button"
            data-testid="composer-submit-button"
            disabled={(!value.trim() && attachments.length === 0) || sending}
          >
            <Send size={18} strokeWidth={2} />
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
