import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowDown,
  Columns2,
  GitFork,
  History,
  MessageSquarePlus,
  Plus,
  Server,
  Settings,
  ShieldAlert,
  Undo2,
  ArrowUp,
  AtSign,
  ChevronRight,
  CircleCheck,
  CircleDot,
  ClipboardList,
  Clock3,
  FileText,
  FolderClosed,
  GitBranch,
  MessageSquare,
  Paperclip,
  Play,
  Puzzle,
  Search,
  Square,
  Users,
  X,
} from 'lucide-react'
import { AgentMessageMarkdown } from '../AgentMessageMarkdown'
import { ApplicationCenter } from '../ApplicationCenter'
import { ManagementDialog } from '../ManagementDialog'
import type { AgentMessage, AgentTask, AgentView, AgentQueuedJob } from '../agentWorkspaceApi'
import { useAgentSync } from '../useAgentSync'
import { templates } from './catalog'
import { WorkerReview } from './BotWorker'
import { BotError, BotIcon } from './BotSetup'
import { Options, type ChatEdit } from './BotSidebar'
import {
  attachmentURL,
  botApi,
  chatName,
  createMessage,
  downloadText,
  formatDate,
  memberPath,
  needsYou,
  root,
  runtimeNames,
  taskLabels,
  taskTitle,
  useBotAction,
  type BotContext,
  type Bots,
  type Tab,
} from './api'

import { MessageRail } from './MessageRail'
import { CopyButton } from './CopyButton'

import { clockText, duration, LoadingSpinner, useElapsed } from './orca'
import { ModelPicker } from './ModelPicker'
import { LocalDictation } from '../LocalDictation'
import { modelLabel } from '../agentWorkspaceLabels'

type MessageProps = {
  ws: Bots
  m: AgentMessage
  quote?: AgentMessage
  group?: boolean
  reply?: () => void
  branch?: () => void
  rewind?: () => void
  locked?: boolean
}
function QuotedMessage({ message, clear }: { message: AgentMessage; clear?: () => void }) {
  return (
    <div className="bt-quoted">
      <Undo2 size={14} />
      <span className="bt-truncate">{message.content || message.attachments?.[0]?.name}</span>
      {clear && (
        <button className="bt-icon" aria-label="取消回复" onClick={clear}>
          <X size={13} />
        </button>
      )}
    </div>
  )
}
export function Message({ ws, m, group, quote, reply, branch, rewind, locked }: MessageProps) {
  const [apps, open] = useState(false)
  const user = m.author === 'user'
  const agent = ws.agents.find((a) => a.id === m.author)
  const artifact = m.artifactId && ws.artifacts?.find((f) => f.id === m.artifactId)
  const by =
    agent?.name ||
    ws.formerAgents?.find((a) => a.id === m.author)?.name ||
    (user ? '你' : m.author === 'system' ? '工作站' : m.author)
  const system = m.author === 'system' && m.kind !== 'error'
  const trace = !user && !system ? ws.traces?.find((t) => t.messageId === m.id && t.action === 'run') : undefined
  const took = trace?.durationMs
  const label = typeof took === 'number' ? '工作了 ' + duration(took) : ''
  return (
    <article
      data-message={m.id}
      className={
        'bt-message' +
        (user ? ' bt-user' : system ? ' bt-notice' : ' bt-answer') +
        (m.kind === 'error' ? ' bt-failure' : '')
      }
    >
      {!user && !system && (
        <header className="bt-turn-head" title={by}>
          <BotIcon value={ws.bots.profiles[agent?.id || '']?.icon} />
          {(group || !label) && <span>{by}</span>}
          {label && <span>{label}</span>}
        </header>
      )}
      <div className="bt-content">
        {quote && <QuotedMessage message={quote} />}
        {m.botExternal && system ? (
          <details className="bt-event">
            <summary>{m.content.split('\n')[0]}</summary>
            <pre>{m.content.slice(m.content.indexOf('\n') + 1)}</pre>
          </details>
        ) : (
          m.content && <AgentMessageMarkdown content={m.content} />
        )}
        {!!m.attachments?.length && (
          <div className="bt-attachments">
            {m.attachments.map((f) => (
              <a key={f.id} href={attachmentURL(m.id, f.id)} download={f.name}>
                {f.type.startsWith('image/') ? <img src={attachmentURL(m.id, f.id)} alt="" /> : <FileText size={15} />}
                <span>{f.name}</span>
              </a>
            ))}
          </div>
        )}
        {artifact && (
          <details className="bt-card">
            <summary>
              {artifact.title} · v{artifact.version}
            </summary>
            {artifact.kind === 'markdown' ? (
              <AgentMessageMarkdown content={artifact.content} />
            ) : (
              <pre>{artifact.content}</pre>
            )}
            <button className="bt-btn" onClick={() => downloadText(artifact.content, artifact.title + '.txt')}>
              下载内容
            </button>
          </details>
        )}
        {m.appCard && (
          <button className="bt-btn" onClick={() => open(true)}>
            {m.appCard.name} · 查看授权请求
          </button>
        )}
        {apps && (
          <ApplicationCenter
            agents={ws.agents}
            endpoint={root + '/applications'}
            focus={m.appCard?.id}
            close={() => open(false)}
          />
        )}
      </div>
      {!system && (
        <div className="bt-message-actions">
          {m.content && <CopyButton title="复制消息" value={m.content} />}
          {reply && (
            <button className="bt-icon" aria-label="回复" title="回复" onClick={reply}>
              <Undo2 />
            </button>
          )}
          {!user && branch && (
            <button
              className="bt-icon"
              aria-label="从此处创建分支"
              title={locked ? '聊天空闲时可用' : '从此处创建分支'}
              disabled={locked}
              onClick={branch}
            >
              <GitFork />
            </button>
          )}
          {!user && (
            <button
              className="bt-icon"
              title="将此消息滚动到顶部"
              aria-label="将此消息滚动到顶部"
              onClick={(e) => e.currentTarget.closest('article')?.scrollIntoView({ block: 'start' })}
            >
              <ArrowUp />
            </button>
          )}
          <time dateTime={m.created} title={formatDate(m.created, true)}>
            {clockText(m.created)}
          </time>
          {user && rewind && (
            <button
              className="bt-icon"
              title={locked ? '聊天空闲时可用' : '回溯到此处'}
              aria-label="回溯到此处"
              disabled={locked}
              onClick={rewind}
            >
              <History />
            </button>
          )}
        </div>
      )}
    </article>
  )
}

// Native chat's active turn stays in the transcript while the composer remains usable.
function ActiveTurn({ job, ws, group, stop }: { job: AgentQueuedJob; ws: Bots; group: boolean; stop: () => void }) {
  const elapsed = useElapsed(job)
  const agent = ws.agents.find((a) => a.id === job.agent)
  const provider =
    agent?.runtime === 'codex'
      ? 'Codex'
      : agent?.runtime === 'claude'
        ? 'Claude'
        : (agent && runtimeNames[agent.runtime]) || agent?.name || 'Bot'
  return (
    <article className="bt-message bt-answer bt-active-turn">
      <header className="bt-turn-head" title={agent?.name}>
        <BotIcon value={ws.bots.profiles[job.agent]?.icon} />
        {group && <span>{agent?.name}</span>}
        <span aria-live="off">{!job.started ? '排队中' : elapsed ? '已工作 ' + elapsed : '正在回复'}</span>
        {group && (
          <button className="bt-icon" title="停止" aria-label={'停止 ' + agent?.name} onClick={stop}>
            <Square size={12} fill="currentColor" />
          </button>
        )}
      </header>
      <div className="bt-waiting" role="status">
        <LoadingSpinner />
        {job.started ? '正在等待 ' + provider + '…' : '等待运行'}
      </div>
    </article>
  )
}

function Replies({ id, ws, channel, close }: { id: string; ws: Bots; channel: string; close: () => void }) {
  const [before, older] = useState('')
  const q = new URLSearchParams({ channel, thread: id, threadBefore: before })
  const { view, syncError } = useAgentSync(q.toString(), channel, id, root)
  const page = view.thread?.page
  return (
    <ManagementDialog title="对话记录" close={close} wide>
      <div className="bt-fields bt-scroll">
        <BotError error={syncError} />
        {view.thread?.root && <Message ws={ws} m={view.thread.root} />}
        {page?.before && (
          <button className="bt-btn" onClick={() => older(page.before!)}>
            查看更早消息
          </button>
        )}
        {page?.messages?.map((m) => (
          <Message key={m.id} ws={ws} m={m} />
        ))}
        {before && (
          <button className="bt-btn" onClick={() => older('')}>
            回到最新
          </button>
        )}
      </div>
    </ManagementDialog>
  )
}

function draft(key: string) {
  try {
    return sessionStorage.getItem(key) || ''
  } catch {
    return ''
  }
}
type WriterProps = Pick<BotContext, 'bot' | 'ws' | 'chat' | 'refresh'> & {
  task?: AgentTask
  sent: () => void
  quote?: AgentMessage
  clearQuote?: () => void
  prefill?: { text: string }
  settings?: () => void
  edit?: (change: ChatEdit) => void
  stop?: () => void
  context?: AgentMessage[]
}
export function BotComposer({
  bot,
  ws,
  chat,
  refresh,
  task,
  sent,
  quote,
  clearQuote,
  prefill,
  settings,
  edit,
  stop,
  context,
}: WriterProps) {
  const key = 'mws-bots-draft-' + (task?.id || chat.id)
  const [text, change] = useState(() => draft(key))
  const [files, attach] = useState<File[]>([])
  const [asTask, plan] = useState(false)
  const [review, ask] = useState(false)
  const [caret, point] = useState(-1)
  const [active, highlight] = useState(0)
  const [dragging, drag] = useState(false)
  const { run, busy, error } = useBotAction(refresh)
  const input = useRef<HTMLTextAreaElement>(null)
  const restoreCaret = useRef<number | null>(null)
  const select = useRef<HTMLInputElement>(null)
  const menuId = useId()
  const [pickSkill, chooseSkill] = useState(false)
  const skills = chat.isDm
    ? Object.keys(bot.notes || {})
        .flatMap((k) => k.match(/^skills\/([^/]+)\/SKILL\.md$/)?.[1] || [])
        .sort()
    : []
  const selectedModel = modelLabel(bot.model) || runtimeNames[bot.runtime] || bot.runtime
  const target = { channel: chat.id, bot: bot.id }
  const permissions =
    bot.runtime === 'codex' && !bot.runtimeCommand
      ? chat.botWorker
        ? '工作区写入'
        : '只读'
      : runtimeNames[bot.runtime] || bot.runtime
  const [details, showDetails] = useState<'permissions' | 'context'>()
  const lastPrefill = useRef<typeof prefill>(undefined)
  useEffect(() => {
    if (!prefill || lastPrefill.current === prefill) return
    lastPrefill.current = prefill
    const next = text ? text + '\n' + prefill.text : prefill.text
    restoreCaret.current = next.length
    write(next)
  }, [prefill])
  useEffect(() => {
    if (quote) input.current?.focus()
  }, [quote])
  const prefix = caret < 0 ? '' : text.slice(0, caret)
  const mention = !chat.isDm && /@([\p{L}\p{N}_-]*)$/u.exec(prefix)
  const slash = chat.isDm && /^\/([^\n/]*)$/u.exec(prefix)
  const candidates = mention
    ? ws.agents
        .filter(
          (a) =>
            a.enabled &&
            !a.archived &&
            chat.members.includes(a.id) &&
            (a.handle + ' ' + a.name).toLowerCase().includes(mention[1].toLowerCase())
        )
        .map((a) => ({ name: a.name, value: '@' + a.handle, icon: ws.bots.profiles[a.id]?.icon }))
    : slash || pickSkill
      ? skills
          .filter((s) => !slash || s.toLowerCase().startsWith(slash[1].toLowerCase()))
          .map((name) => ({ name, value: '/' + name, icon: '' }))
      : []
  const index = Math.min(active, candidates.length - 1)
  useLayoutEffect(() => {
    if (index >= 0) document.getElementById(menuId + '-' + index)?.scrollIntoView({ block: 'nearest' })
  }, [menuId, index])
  function write(next: string) {
    change(next)
    try {
      if (next) sessionStorage.setItem(key, next)
      else sessionStorage.removeItem(key)
    } catch {}
  }
  function hideChoices() {
    chooseSkill(false)
    point(-1)
  }
  function insert(value: string) {
    const first = (mention ? text.slice(0, mention.index) : '') + value + ' '
    const rest = mention || slash ? text.slice(caret) : text
    write(first + rest)
    hideChoices()
    restoreCaret.current = first.length
  }
  function at() {
    const start = input.current?.selectionStart ?? text.length
    const left = text.slice(0, start)
    const first = left + (left && !/\s$/.test(left) ? ' @' : '@')
    write(first + text.slice(start))
    point(first.length)
    highlight(0)
    restoreCaret.current = first.length
  }
  async function send() {
    if ((!text.trim() && !files.length) || busy) return
    const body = {
      channel: chat.id,
      content: text,
      timeline: !task,
      quoteId: quote?.id,
      asTask,
      requireApproval: asTask && review,
      thread: task?.thread,
      discussion: task?.separate ? task.id : undefined,
    }
    const result = await run('/messages', createMessage(body, files))
    if (result) {
      write('')
      attach([])
      plan(false)
      ask(false)
      hideChoices()
      clearQuote?.()
      sent()
      requestAnimationFrame(() => input.current?.focus())
    }
  }
  useLayoutEffect(() => {
    const area = input.current
    if (!area) return
    if (restoreCaret.current !== null) {
      // Apply the selection before another input event can arrive.
      const next = restoreCaret.current
      restoreCaret.current = null
      area.focus()
      area.setSelectionRange(next, next)
    }
    area.style.height = 'auto'
    area.style.height = area.scrollHeight + 'px'
  }, [text, caret])
  return (
    <div
      className={'bt-compose' + (dragging ? ' bt-drag' : '') + (task ? ' bt-compact' : '')}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          drag(true)
        }
      }}
      onDragLeave={() => drag(false)}
      onDrop={(e) => {
        e.preventDefault()
        drag(false)
        if (!busy) attach(files.concat(Array.from(e.dataTransfer.files)))
      }}
    >
      <BotError error={error} />
      {!!candidates.length && (
        <div id={menuId} className="bt-mentions" role="listbox" aria-label={mention ? '提及 Bot' : '选择技能'}>
          {candidates.map((a, i) => (
            <button
              role="option"
              id={menuId + '-' + i}
              key={a.value}
              aria-selected={index === i}
              tabIndex={-1}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => insert(a.value)}
            >
              {mention ? (
                <>
                  <BotIcon value={a.icon} />
                  {a.name}
                  <small>{a.value}</small>
                </>
              ) : (
                <>
                  <Puzzle size={15} />
                  <span>{a.value}</span>
                </>
              )}
            </button>
          ))}
        </div>
      )}
      {quote && <QuotedMessage message={quote} clear={clearQuote} />}
      {!!files.length && (
        <div className="bt-attachments">
          {files.map((file, i) => (
            <button key={i} disabled={busy} onClick={() => attach(files.filter((_, j) => j !== i))}>
              <Paperclip size={13} />
              <span>{file.name}</span>
              <X size={14} />
            </button>
          ))}
        </div>
      )}
      <textarea
        ref={input}
        rows={1}
        aria-controls={index >= 0 ? menuId : undefined}
        aria-autocomplete="list"
        aria-activedescendant={index >= 0 ? menuId + '-' + index : undefined}
        aria-label={task ? '任务讨论' : '发送给 Bot'}
        placeholder={
          task
            ? task.assignee === 'user'
              ? '给自己留一条备注，@ 可请 Bot 回复'
              : '补充说明或继续讨论…'
            : chat.isDm
              ? '有问题尽管问，@ 或 /'
              : '@ 一位或多位 Bot 开始对话…'
        }
        disabled={busy}
        maxLength={20000}
        value={text}
        onChange={(e) => {
          chooseSkill(false)
          write(e.target.value)
          point(e.target.selectionStart)
          highlight(0)
        }}
        onClick={(e) => point(e.currentTarget.selectionStart)}
        onBlur={hideChoices}
        onPaste={(e) => {
          if (e.clipboardData.files.length) {
            attach(files.concat(Array.from(e.clipboardData.files)))
            e.preventDefault()
          }
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return
          if (candidates.length) {
            if (e.key === 'Escape') {
              hideChoices()
              e.stopPropagation()
              return
            }
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault()
              highlight((index + (e.key === 'ArrowUp' ? -1 : 1) + candidates.length) % candidates.length)
              return
            }
            if (e.key === 'Tab' || e.key === 'Enter') {
              e.preventDefault()
              insert(candidates[index].value)
              return
            }
          }
          if (e.key === 'Escape' && quote) {
            e.stopPropagation()
            clearQuote?.()
            return
          }
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            void send()
          }
        }}
      />
      <div className="bt-line bt-tools">
        <input
          type="file"
          multiple
          hidden
          ref={select}
          aria-label="消息附件"
          onChange={(e) => {
            attach(files.concat(Array.from(e.target.files || [])))
            e.target.value = ''
          }}
        />
        {task ? (
          <button
            className="bt-icon"
            aria-label="添加附件"
            title="添加附件"
            disabled={busy}
            onClick={() => select.current?.click()}
          >
            <Paperclip size={16} />
          </button>
        ) : (
          <Options
            label="添加"
            align="start"
            icon={<Plus size={17} />}
            actions={[
              ['添加附件', () => select.current?.click(), false, <Paperclip size={15} />, busy],
              ['任务', () => plan(!asTask), false, <ClipboardList size={15} />, busy],
              ...(!chat.isDm
                ? [['提及 Bot', at, false, <AtSign size={15} />] as [string, () => void, boolean, React.ReactNode]]
                : []),
              ...(skills.length
                ? [
                    [
                      '使用技能',
                      () => {
                        input.current?.focus()
                        point(-1)
                        highlight(0)
                        chooseSkill(true)
                      },
                      false,
                      <Puzzle size={15} />,
                    ] as [string, () => void, boolean, React.ReactNode],
                  ]
                : []),
              ...(!chat.botWorker
                ? [
                    [
                      '关联项目',
                      () => edit?.({ ...target, action: 'bind_path' }),
                      false,
                      <FolderClosed size={15} />,
                    ] as [string, () => void, boolean, React.ReactNode],
                  ]
                : []),
            ]}
          />
        )}
        {!task && (
          <button
            className="bt-icon bt-access"
            title={'权限 · ' + permissions}
            aria-label="权限"
            onClick={() => showDetails('permissions')}
          >
            <ShieldAlert size={15} />
          </button>
        )}
        {task && !chat.isDm && (
          <button className="bt-icon" aria-label="提及 Bot" onClick={at}>
            <AtSign size={15} />
          </button>
        )}
        {asTask && (
          <>
            <button
              className="bt-tag"
              disabled={busy}
              aria-pressed="true"
              onClick={() => plan(false)}
              title="取消发送为任务"
            >
              <ClipboardList size={14} />
              任务
              <X size={11} />
            </button>
            <label className="bt-check">
              <input type="checkbox" checked={review} onChange={(e) => ask(e.target.checked)} />
              需要我确认
            </label>
          </>
        )}
        {!task && (
          <div className="bt-model-controls">
            <ModelPicker bot={bot} settings={settings} refresh={refresh} />
            <button
              className="bt-icon bt-budget"
              title="上下文"
              aria-label="上下文"
              onClick={() => showDetails('context')}
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="8" cy="8" r="7" opacity=".3" />
                <circle
                  cx="8"
                  cy="8"
                  r="7"
                  pathLength="12"
                  strokeDasharray={Math.min(12, context?.length || 0) + ' 12'}
                  strokeLinecap="round"
                  transform="rotate(-90 8 8)"
                />
              </svg>
            </button>
            <LocalDictation value={text} files={files} onChange={write} attach={attach} />
          </div>
        )}
        {stop && !text.trim() && !files.length ? (
          <button className="bt-send bt-stop" aria-label="停止" title="停止" onClick={stop}>
            <Square size={15} fill="currentColor" />
          </button>
        ) : (
          <button
            className="bt-send"
            aria-label={task ? '发送讨论' : '发送消息'}
            disabled={busy || (!text.trim() && !files.length)}
            title="发送 · Enter，换行 · Shift + Enter"
            onClick={() => void send()}
          >
            <ArrowUp size={17} strokeWidth={2.1} />
          </button>
        )}
      </div>
      {details && (
        <ManagementDialog title={details === 'permissions' ? '权限' : '上下文'} close={() => showDetails(undefined)}>
          <div className="bt-fields">
            {details === 'permissions' ? (
              <>
                <b>{permissions}</b>
                <p className="bt-hint">{chat.workspacePath || '未关联项目'}</p>
                {!chat.botWorker && (
                  <button
                    className="bt-btn"
                    onClick={() => {
                      showDetails(undefined)
                      edit?.({ ...target, action: 'bind_path' })
                    }}
                  >
                    <FolderClosed size={15} />
                    关联项目
                  </button>
                )}
                {chat.isDm &&
                  !chat.botWorker &&
                  bot.runtime === 'codex' &&
                  !bot.runtimeCommand &&
                  !Object.keys(bot.env || {}).length && (
                    <button
                      className="bt-btn"
                      onClick={() => {
                        showDetails(undefined)
                        edit?.({ ...target, action: 'new_worker' })
                      }}
                    >
                      <GitBranch size={15} />
                      新建代码工作区
                    </button>
                  )}
              </>
            ) : (
              <>
                <b>{selectedModel}</b>
                <p>
                  当前页有 {context?.length || 0} 条消息。新对话回合最多引用最近 12 条聊天消息，另有当前线程的上下文。
                </p>
              </>
            )}
          </div>
        </ManagementDialog>
      )}
    </div>
  )
}

type Props = BotContext & {
  view: Partial<AgentView>
  synced: boolean
  before: string
  focus?: string
  older: (s: string) => void
  latest: () => void
  item: (id: string) => void
  tab: (t: Tab) => void
  edit: (input: ChatEdit) => void
  search: () => void
  settings: () => void
  split?: (id: string) => void
  close?: () => void
  draftText?: string
  consumed?: () => void
}
export function BotConversation({
  ws,
  bot,
  chat,
  profile,
  view,
  synced,
  before,
  focus,
  older,
  latest,
  item,
  tab,
  edit,
  search,
  refresh,
  settings,
  split,
  close,
  go,
  draftText,
  consumed,
}: Props) {
  const [thread, show] = useState('')
  const [quote, setQuote] = useState<AgentMessage>()
  const [confirm, ask] = useState<{ message: AgentMessage; through: string }>()
  const [prefill, setPrefill] = useState<{ text: string }>()
  useEffect(() => {
    if (draftText) {
      setPrefill({ text: draftText })
      consumed?.()
    }
  }, [draftText])
  const [review, inspect] = useState(false)
  const [away, setAway] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const { run, busy, error } = useBotAction(refresh)
  const page = view.channel
  const messages = page?.messages || []
  const jobs = ws.pendingJobs?.filter((j) => j.channel === chat.id) || []
  const live = !before && !focus
  const target = { bot: bot.id, channel: chat.id }
  const unavailable = bot.archived || chat.archived || ws.bots.disabled || (chat.isDm && !bot.enabled)
  const title = bot.archived
    ? '恢复 Bot'
    : chat.archived
      ? '重新打开会话'
      : ws.bots.disabled
        ? '恢复所有 Bots'
        : '恢复运行'
  function resume() {
    if (chat.archived && !bot.archived) return run('/actions', { ...target, action: 'open_chat' })
    if (ws.bots.disabled && !bot.archived) return run('/actions', { action: 'pause_all', on: false })
    return run(memberPath(bot.id) + '/lifecycle', { action: bot.archived ? 'unarchive' : 'start' })
  }
  function bottom() {
    follow.current = true
    if (!live) latest()
    if (list.current) list.current.scrollTop = list.current.scrollHeight
    setAway(false)
  }
  useLayoutEffect(() => {
    const area = list.current
    if (!area || !synced) return
    if (focus && !before) {
      const el = Array.from(area.querySelectorAll<HTMLElement>('[data-message]')).find(
        (el) => el.dataset.message === focus
      )
      el?.scrollIntoView({ block: 'center' })
    } else if (before) area.scrollTop = 0
    else if (follow.current) area.scrollTop = area.scrollHeight
  }, [page, view.previews, before, focus, synced, jobs.length])
  const through = chat.isDm ? chat.dmLatest : chat.latestId
  const unread = chat.isDm ? chat.dmUnread : chat.unread
  useEffect(() => {
    if (!live || !synced || !through || !unread || away) return
    const mark = () => {
      if (!document.hidden)
        void botApi('/actions', { action: 'read', channel: chat.id, through })
          .then(refresh)
          .catch(() => {})
    }
    mark()
    document.addEventListener('visibilitychange', mark)
    return () => document.removeEventListener('visibilitychange', mark)
  }, [live, synced, through, unread, chat.id, away, refresh])
  const first = templates.find((t) => t.id === profile.template)?.first
  const related = ws.tasks.filter((t) => t.channel === chat.id)
  const main = chat.id === 'dm:' + bot.id
  const showStart = synced && !page?.before && !before
  const history = !!(live && chat.isDm && !chat.botWorker && !unavailable)
  const last = messages.at(-1)?.id || ''
  const active = jobs.find((j) => j.started) || jobs[0]
  const stop = (job: AgentQueuedJob) => void run('/runs/' + encodeURIComponent(job.id) + '/stop', {})
  async function branch(m: AgentMessage) {
    const result = await run('/actions', { ...target, action: 'fork_chat', id: m.id, through: last })
    if (result?.channel) go({ bot: bot.id, chat: result.channel.id })
  }
  async function rewind() {
    if (!confirm) return
    const { message, through } = confirm
    const result = await run('/actions', { ...target, action: 'rewind_chat', id: message.id, through })
    ask(undefined)
    if (result) {
      setQuote(undefined)
      setPrefill({ text: message.content })
      bottom()
    }
  }
  async function newChat(inSplit = false) {
    const result = await run('/actions', { bot: bot.id, action: 'new_chat', name: '新聊天' })
    if (result?.channel) {
      if (inSplit) split?.(result.channel.id)
      else go({ bot: bot.id, chat: result.channel.id })
    }
  }
  return (
    <section className="bt-chat-pane" aria-label={chatName(chat)}>
      <div className="bt-pane-actions">
        {close && <span className="bt-truncate">{chatName(chat)}</span>}
        {!close && (
          <button
            className="bt-icon"
            title="新建聊天"
            aria-label="新建聊天并打开"
            disabled={busy || bot.archived}
            onClick={() => void newChat()}
          >
            <MessageSquarePlus />
          </button>
        )}
        {split && (
          <button
            className="bt-icon"
            title="向右拆分"
            aria-label="向右拆分"
            disabled={busy || bot.archived}
            onClick={() => void newChat(true)}
          >
            <Columns2 />
          </button>
        )}
        <Options
          label="聊天设置"
          icon={<Settings />}
          actions={[
            ['搜索会话', search, false, <Search size={15} />],
            ['查看自动化', () => tab('rules'), false, <Clock3 size={15} />],
            ...(!chat.isDm
              ? [
                  ['管理群成员', () => edit({ ...target, action: 'group_members' }), false, <Users size={15} />] as [
                    string,
                    () => void,
                    boolean,
                    React.ReactNode,
                  ],
                ]
              : []),
            ['Bot 设置', settings, false, <Settings size={15} />, !!bot.archived],
          ]}
        />
        {close && (
          <button className="bt-icon" aria-label="关闭拆分" onClick={close}>
            <X />
          </button>
        )}
      </div>
      <div
        ref={list}
        role="log"
        aria-label="会话记录"
        className="bt-feed bt-scroll"
        onScroll={(e) => {
          const area = e.currentTarget
          follow.current = area.scrollHeight - area.scrollTop - area.clientHeight < 80
          setAway(!follow.current)
        }}
      >
        <div className="bt-lineup">
          {page?.before && (
            <button className="bt-tag bt-older" onClick={() => older(page.before!)}>
              查看更早消息
            </button>
          )}
          {showStart && (
            <>
              <div className="bt-chat-time">
                <time dateTime={messages[0]?.created || chat.created}>
                  {clockText(messages[0]?.created || chat.created)}
                </time>
              </div>
              {main && <div className="bt-greeting">{first || '你好！你想让我先做什么？'}</div>}
              {!messages.length && !chat.isDm && (
                <div className="bt-greeting">使用 @ 提及一位或多位 Bot，分别说明要做的事。</div>
              )}
            </>
          )}
          {messages.map((m) => {
            const preview = view.previews?.[m.id]
            const tasks = related.filter((t) => t.thread === m.id)
            return (
              <div key={m.id} className={'bt-block' + (focus === m.id ? ' bt-highlight' : '')}>
                <Message
                  ws={ws}
                  m={m}
                  group={!chat.isDm}
                  quote={m.quoteId ? view.quotes?.[m.quoteId] : undefined}
                  reply={!unavailable && !m.recalled ? () => setQuote(m) : undefined}
                  branch={history && m.author === bot.id && m.kind === 'message' ? () => void branch(m) : undefined}
                  rewind={
                    history && m.author === 'user' && m.kind === 'message'
                      ? () => ask({ message: m, through: last })
                      : undefined
                  }
                  locked={!!jobs.length || busy}
                />
                {preview && preview.count > preview.messages.length && (
                  <button className="bt-tag" onClick={() => show(m.id)}>
                    <MessageSquare size={14} />
                    全部 {preview.count} 条回复
                  </button>
                )}
                {preview?.messages.map((reply) => (
                  <Message key={reply.id} ws={ws} m={reply} />
                ))}
                {tasks.map((t) => (
                  <button
                    key={t.id}
                    className={'bt-task-link' + (needsYou(t) ? ' needs' : '')}
                    onClick={() => item(t.id)}
                  >
                    {t.status === 'done' ? <CircleCheck size={18} /> : <CircleDot size={18} />}
                    <div>
                      <small>
                        #{t.number} · {taskLabels[t.status]}
                      </small>
                      <b>{needsYou(t) ? t.approval?.reason : taskTitle(t)}</b>
                      {t.result && <p>{t.result}</p>}
                    </div>
                    <ChevronRight size={16} />
                  </button>
                ))}
              </div>
            )
          })}
          {live &&
            jobs.map((j) => (
              <ActiveTurn key={j.id} ws={ws} job={j} group={!chat.isDm || jobs.length > 1} stop={() => stop(j)} />
            ))}
        </div>
      </div>
      <MessageRail messages={messages} list={list} />
      <div className="bt-bottom">
        {(!live || away) && (
          <button className="bt-btn bt-jump" onClick={bottom}>
            <ArrowDown size={14} />
            回到最新
          </button>
        )}
        <BotError error={error} />
        {chat.botWorker?.removed ? (
          <div className="bt-locked">代码工作区已移除，仅保留对话记录</div>
        ) : unavailable ? (
          <div className="bt-locked">
            <small>当前会话只读</small>
            <button className="bt-btn" disabled={busy} onClick={() => void resume()}>
              <Play size={14} />
              {title}
            </button>
          </div>
        ) : (
          <BotComposer
            ws={ws}
            bot={bot}
            chat={chat}
            refresh={refresh}
            sent={bottom}
            settings={settings}
            edit={edit}
            context={messages}
            quote={quote}
            clearQuote={() => setQuote(undefined)}
            prefill={prefill}
            stop={active ? () => stop(active) : undefined}
          />
        )}
        <div className="bt-location">
          <button title={view.computer?.hostname || view.computer?.name} onClick={settings} disabled={bot.archived}>
            <Server size={13} />
            <span className="bt-truncate">{view.computer?.name || bot.computer || '本机'}</span>
          </button>
          {chat.botWorker ? (
            <button
              aria-label="代码工作区 · 查看改动"
              onClick={() => inspect(true)}
              disabled={chat.botWorker.removed}
              title={chat.workspacePath}
            >
              <GitBranch size={13} />
              <span className="bt-truncate">{chat.botWorker.removed ? '工作区已移除' : chatName(chat)}</span>
            </button>
          ) : (
            <button
              aria-label="关联项目"
              title={chat.workspacePath || '关联项目'}
              disabled={!!bot.archived || chat.archived}
              onClick={() => edit({ ...target, action: 'bind_path' })}
            >
              <FolderClosed size={13} />
              <span className="bt-truncate">{chat.workspacePath?.split('/').filter(Boolean).pop() || bot.name}</span>
            </button>
          )}
        </div>
      </div>
      {confirm && (
        <ManagementDialog title="回溯到此处？" busy={busy} close={() => ask(undefined)}>
          <div className="bt-fields">
            <p>要丢弃此消息及其之后的所有内容吗？该消息会返回到输入框，以便你编辑并重新发送，磁盘上的文件更改会保留</p>
            <div className="bt-line bt-actions">
              <button className="bt-btn" disabled={busy} onClick={() => ask(undefined)}>
                取消
              </button>
              <button
                className="bt-btn bt-danger"
                disabled={busy || !!jobs.length || confirm.through !== last}
                onClick={() => void rewind()}
              >
                回溯
              </button>
            </div>
          </div>
        </ManagementDialog>
      )}
      {review && chat.botWorker && !chat.botWorker.removed && (
        <WorkerReview chat={chat} refresh={refresh} close={() => inspect(false)} />
      )}
      {thread && <Replies id={thread} ws={ws} channel={chat.id} close={() => show('')} />}
    </section>
  )
}

type SplitProps = Omit<Props, 'view' | 'synced' | 'before' | 'older' | 'latest' | 'split'>
export function SplitChat(props: SplitProps) {
  const [before, older] = useState('')
  const q = new URLSearchParams({ channel: props.chat.id, agent: props.bot.id, traces: '1', before })
  const { view, refresh, synced, syncError } = useAgentSync(q.toString(), props.chat.id, '', root)
  return (
    <>
      {syncError && <BotError error={syncError} />}
      <BotConversation
        {...props}
        ws={(view.workspace as Bots) || props.ws}
        view={view}
        synced={synced}
        refresh={() => {
          refresh()
          props.refresh()
        }}
        before={before}
        older={older}
        latest={() => older('')}
      />
    </>
  )
}
