import React, { useEffect, useRef, useState } from 'react'
import { Hash, X, ArrowRightLeft, Search, Clock, CheckSquare } from 'lucide-react'
import { searchAgentHistory, type Agent, type AgentChannel, type AgentTask, type AgentWorkspace, type AgentSearchMessage, type AgentSearchResult } from './agentWorkspaceApi'
import { dayTime } from './agentWorkspaceLabels'
import { PixelAvatar } from './AgentConversation'

export function SearchModal({
  ws,
  latest,
  query,
  onQueryChange,
  channelFilter,
  onChannelFilterChange,
  authorFilter,
  onAuthorFilterChange,
  timeFilter,
  onTimeFilterChange,
  sortMode,
  onSortModeChange,
  author,
  onSelectChannel,
  onSelectAgent,
  onSelectMessage,
  onSelectTask,
  onClose
}: {
  ws: AgentWorkspace
  latest?: Record<string, string>
  query: string
  onQueryChange: (q: string) => void
  channelFilter: string
  onChannelFilterChange: (c: string) => void
  authorFilter: string
  onAuthorFilterChange: (a: string) => void
  timeFilter: 'any' | 'today' | '7d' | '30d'
  onTimeFilterChange: (t: 'any' | 'today' | '7d' | '30d') => void
  sortMode: 'relevant' | 'recent'
  onSortModeChange: (s: 'relevant' | 'recent') => void
  author: (id: string) => { name: string; color: string; isAgent?: boolean }
  onSelectChannel: (c: AgentChannel) => void
  onSelectAgent: (a: Agent) => void
  onSelectMessage: (m: AgentSearchMessage) => void
  onSelectTask: (t: AgentTask) => void
  onClose: () => void
}) {
  const q = query.trim().toLowerCase()
  const searchKey = JSON.stringify([q, channelFilter, authorFilter, timeFilter, sortMode])
  const [results, setResults] = useState<{ key: string; data?: AgentSearchResult; error?: string }>()
  useEffect(() => {
    if (!q) return
    const controller = new AbortController()
    const params = new URLSearchParams({ q, time: timeFilter, sort: sortMode })
    if (channelFilter !== 'all') params.set('channel', channelFilter)
    if (authorFilter !== 'all') params.set('author', authorFilter)
    const timer = setTimeout(async () => {
      try {
        const data = await searchAgentHistory(params, controller.signal)
        if (!controller.signal.aborted) setResults({ key: searchKey, data })
      } catch (error) {
        if (!controller.signal.aborted) setResults({ key: searchKey, error: (error as Error).message })
      }
    }, 150)
    return () => { clearTimeout(timer); controller.abort() }
  }, [q, channelFilter, authorFilter, timeFilter, sortMode, searchKey])
  const current = results?.key === searchKey ? results : undefined
  const matchedMessages = current?.data?.messages || []

  const highlight = (text: string) => {
    if (!q) return text
    const idx = text.toLowerCase().indexOf(q)
    if (idx < 0) return text
    return (
      <>
        {text.slice(0, idx)}
        <mark className="raft-search-hit">{text.slice(idx, idx + q.length)}</mark>
        {text.slice(idx + q.length)}
      </>
    )
  }

  const dialog = useRef<HTMLDivElement>(null)
  const previousFocus = useRef(document.activeElement as HTMLElement | null)
  const [selected, setSelected] = useState(0)
  const [full, setFull] = useState(false)
  const channels = ws.channels.filter(c => !c.isDm && (!q || c.name.toLowerCase().includes(q)))
    .sort((a, b) => (latest?.[b.id] || '').localeCompare(latest?.[a.id] || ''))
  const agents = ws.agents.filter(a => !a.archived && (!q || (a.name + a.handle).toLowerCase().includes(q.replace(/^@/, ''))))
  useEffect(() => { setSelected(0) }, [query, channelFilter, authorFilter, timeFilter])
  useEffect(() => {
    return () => previousFocus.current?.focus()
  }, [])
  const choose = (index: number) => dialog.current?.querySelectorAll<HTMLButtonElement>('[data-search-choice]')[index]?.click()
  const keyboard = (e: React.KeyboardEvent) => {
    if(e.key === 'Escape'){e.preventDefault(); onClose()}
    if(e.key === 'ArrowDown' || e.key === 'ArrowUp'){
      e.preventDefault()
      const count = dialog.current?.querySelectorAll('[data-search-choice]').length || 0
      setSelected(i => { const n = (i + (e.key === 'ArrowDown' ? 1 : -1) + count) % Math.max(count, 1); dialog.current?.querySelectorAll('[data-search-choice]')[n]?.scrollIntoView({block:'nearest'}); return n })
    }
    if(e.key === 'Enter' && e.target instanceof HTMLInputElement){e.preventDefault(); if(q && !full) setFull(true); else choose(selected)}
    if(e.key === 'Tab'){
      const elements = Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input, select') || [])
      if(e.shiftKey && document.activeElement === elements[0]){e.preventDefault();elements.at(-1)?.focus()}
      else if(!e.shiftKey && document.activeElement === elements.at(-1)){e.preventDefault();elements[0]?.focus()}
    }
  }
  const matchedTasks = ws.tasks.filter(t => t.title.toLowerCase().includes(q) && (channelFilter === 'all' || t.channel === channelFilter))
  let index = 0
  const choice = () => {const i = index++; return {'data-search-choice':true, 'aria-selected': selected === i, onMouseMove: () => setSelected(i), className: 'channel-search-choice ' + (selected === i ? 'selected' : '')} }
  return <div className={"aw-modal-backdrop channel-search-backdrop " + (full ? "full-page" : "")} onMouseDown={e => {if(e.target === e.currentTarget) onClose()}}>
    <div ref={dialog} className={'aw-modal channel-search-dialog ' + (full ? 'full-results' : '')} role="dialog" aria-modal="true" aria-label="全局搜索" onKeyDown={keyboard}>
      <div className="channel-search-input"><Search size={21}/><input autoFocus aria-label="搜索频道、成员、消息" placeholder="频道、成员、消息…" value={query} onChange={e => onQueryChange(e.target.value)}/>{query && <button title="清除搜索" onClick={() => onQueryChange('')}><X size={16}/></button>}<button onClick={onClose}><kbd>Esc</kbd></button></div>
      {q && <div className="channel-search-filters" role="toolbar" aria-label="搜索筛选">
        <select aria-label="发送者" value={authorFilter} onChange={e => onAuthorFilterChange(e.target.value)}><option value="all">发送者</option><option value="user">{ws.humans?.find(h => h.id === 'user')?.name || '我'}（我）</option>{ws.agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
        <select aria-label="范围" value={channelFilter} onChange={e => onChannelFilterChange(e.target.value)}><option value="all">范围：全部频道</option>{ws.channels.filter(c => !c.isDm).map(c => <option key={c.id} value={c.id}>#{c.name}</option>)}</select>
        <select aria-label="时间" value={timeFilter} onChange={e => onTimeFilterChange(e.target.value as typeof timeFilter)}><option value="any">不限时间</option><option value="today">今天</option><option value="7d">过去 7 天</option><option value="30d">过去 30 天</option></select>
        <button onClick={() => {onChannelFilterChange('all');onAuthorFilterChange('all');onTimeFilterChange('any')}}>清除筛选</button>
        <select aria-label="排序" value={sortMode} onChange={e => onSortModeChange(e.target.value as typeof sortMode)}><option value="relevant">相关度</option><option value="recent">最新</option></select>
      </div>}
      <div className="channel-search-content" role="listbox" aria-label="搜索结果">
        {q && !full && <button className="channel-search-expand" onClick={() => setFull(true)}><Search size={19}/><span>搜索「{query}」<small>打开完整结果页，可筛选并预览上下文</small></span><ArrowRightLeft size={16}/></button>}
        <h3><Clock size={15}/>{q ? `服务器内容 · ${channels.length + agents.length}` : '最近的会话'}</h3>
        {channels.map(c => <button role="option" key={c.id} {...choice()} onClick={() => onSelectChannel(c)}><span className="channel-search-avatar"><Hash size={21}/></span><span><strong>{highlight(c.name)} <em>频道</em></strong><small>{c.archived ? '已归档' : c.topic || '频道'}</small></span>{selected === index - 1 && <kbd>↵</kbd>}</button>)}
        {agents.map(a => <button role="option" key={a.id} {...choice()} onClick={() => onSelectAgent(a)}><PixelAvatar color={a.color} name={a.name} isAgent small/><span><strong>{highlight(a.name)} <em>Agent</em></strong><small>@{a.handle}</small></span>{selected === index - 1 && <kbd>↵</kbd>}</button>)}
        {q && <><h3>消息{current?.data ? ` · ${current.data.total}` : ''}</h3>
        {!current && <p className="channel-search-empty" role="status">正在搜索消息…</p>}
        {current?.error && <p className="channel-search-empty" role="alert">{current.error}</p>}{matchedMessages.slice(0, full ? 100 : 15).map(m => {const a = author(m.author);return <button role="option" key={m.id} {...choice()} onClick={() => onSelectMessage(m)}><PixelAvatar color={a.color} name={a.name} isAgent={a.isAgent} small/><span><strong>{a.name}<em>#{ws.channels.find(c => c.id === m.channel)?.name}</em><time>{dayTime(m.created)}</time>{m.archived && <em>已归档</em>}</strong><small>{highlight(m.content)}</small></span></button>})}
        {!!matchedTasks.length && <h3>任务</h3>}
        {matchedTasks.map(t => <button role="option" key={t.id} {...choice()} onClick={() => onSelectTask(t)}><CheckSquare size={22}/><span><strong>{highlight(t.title)}</strong><small>#{t.number} · {t.status}</small></span></button>)}
        {current?.data && !channels.length && !agents.length && !matchedMessages.length && !matchedTasks.length && <p className="channel-search-empty">没有找到匹配结果，试试其他关键词。</p>}</>}
      </div>
      <footer><kbd>↑</kbd><kbd>↓</kbd> 选择 <kbd>↵</kbd> 打开</footer>
    </div>
  </div>

}
