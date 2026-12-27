import { useEffect, useState } from 'react'
import {
  ListChecks,
  ArrowLeft,
  Check,
  ChevronRight,
  CircleCheck,
  CircleDashed,
  CircleDot,
  Edit3,
  MessageCircleQuestion,
  Pause,
  Play,
  Plus,
  Search,
  X,
} from 'lucide-react'
import { AgentMessageMarkdown } from '../AgentMessageMarkdown'
import type { AgentTask, AgentView } from '../agentWorkspaceApi'
import { ManagementDialog } from '../ManagementDialog'
import { BotComposer, Message } from './BotConversation'
import { BotError } from './BotSetup'
import {
  activityLabels,
  chatName,
  formatDate,
  home,
  needsYou,
  type BotSuggestion,
  related,
  taskLabels,
  taskTitle,
  useBotAction,
  type BotContext,
  type Bots,
} from './api'

type ItemProps = BotContext & { item: (id: string) => void }
const groups = [
  ['需要你', 'in_review'],
  ['进行中', 'in_progress'],
  ['等待中', 'waiting', 'paused', 'blocked'],
  ['计划中', 'todo'],
  ['已结束', 'done', 'closed'],
]
export function TaskRow({ ws, t, item }: { ws: Bots; t: AgentTask; item: (id: string) => void }) {
  const who = ws.agents.find((a) => a.id === (t.approval?.requester || t.assignee))
  const ch = ws.channels.find((c) => c.id === t.channel)
  const Icon = needsYou(t)
    ? MessageCircleQuestion
    : t.status === 'done'
      ? CircleCheck
      : t.status === 'in_progress'
        ? CircleDot
        : CircleDashed
  return (
    <button className={'bt-task-row' + (needsYou(t) ? ' needs' : '')} onClick={() => item(t.id)}>
      <Icon size={16} />
      <div>
        <b>{taskTitle(t)}</b>
        {needsYou(t) && <p>{t.approval?.reason}</p>}
        <small>
          #{t.number} · {who?.name || (t.assignee === 'user' ? '我' : '未分配')} · {chatName(ch)} ·{' '}
          {taskLabels[t.status]}
        </small>
      </div>
      <ChevronRight size={15} />
    </button>
  )
}
function TaskEditor({
  ws,
  bot,
  chat,
  refresh,
  task,
  suggestion,
  close,
  created,
}: { task?: AgentTask; created?: () => void; suggestion?: BotSuggestion; close: () => void } & BotContext) {
  const [requestId] = useState(() => suggestion?.id || crypto.randomUUID().replaceAll('-', ''))
  const [title, rename] = useState(task?.title || suggestion?.title || '')
  const [description, describe] = useState(task?.description || suggestion?.description || '')
  const [status, change] = useState('todo')
  const [assignee, pick] = useState(bot.id)
  const [review, ask] = useState(false)
  const { busy, error, run } = useBotAction(refresh)
  const submit = async () => {
    const result = task
      ? await run('/tasks/' + task.id, { action: 'edit', title, description })
      : await run('/tasks', {
          requestId,
          suggestionId: suggestion?.id,
          title,
          description,
          status,
          assignee,
          requireApproval: review && assignee !== 'user',
          channel: chat.id,
          timeline: true,
        })
    if (result) (created || close)()
  }
  return (
    <ManagementDialog title={task ? '编辑任务' : '新建任务'} close={close} busy={busy}>
      <form
        className="bt-dialog"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <div className="bt-fields bt-scroll">
          <label>
            任务名称
            <input autoFocus required maxLength={160} value={title} onChange={(e) => rename(e.target.value)} />
          </label>
          <label>
            说明
            <textarea
              rows={5}
              maxLength={20000}
              placeholder="目标、背景和验收条件"
              value={description}
              onChange={(e) => describe(e.target.value)}
            />
          </label>
          {!task && (
            <>
              <div className="bt-line">
                <label>
                  负责人
                  <select
                    value={assignee}
                    onChange={(e) => {
                      pick(e.target.value)
                      if (e.target.value === 'user') change('todo')
                    }}
                  >
                    <option value="user">我</option>
                    {ws.agents
                      .filter((a) => chat.members.includes(a.id) && a.enabled && !a.archived)
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  启动方式
                  <select disabled={assignee === 'user'} value={status} onChange={(e) => change(e.target.value)}>
                    <option value="todo">先加入计划</option>
                    <option value="in_progress">立即运行</option>
                  </select>
                </label>
              </div>
              {assignee !== 'user' && (
                <label className="bt-check">
                  <input type="checkbox" checked={review} onChange={(e) => ask(e.target.checked)} />
                  完成前需要我确认
                </label>
              )}
              <small>任务将在「{chatName(chat)}」中保留独立讨论。</small>
            </>
          )}
        </div>
        <BotError error={error} />
        <footer>
          <button type="button" onClick={close} disabled={busy}>
            取消
          </button>
          <button className="bt-primary" disabled={busy || !title.trim()}>
            {task ? '保存' : '创建任务'}
          </button>
        </footer>
      </form>
    </ManagementDialog>
  )
}

export function TaskGroups({
  ws,
  tasks,
  item,
  query,
}: {
  ws: Bots
  tasks: AgentTask[]
  item: (id: string) => void
  query: string
}) {
  const [ended, expand] = useState(false)
  return (
    <>
      {groups.map(([name, ...values]) => {
        const list = tasks.filter((t) => values.includes(t.status))
        if (!list.length) return null
        const toggle = name === '已结束'
        return (
          <section key={name} className="bt-bucket">
            <div className="bt-line">
              {toggle ? (
                <button className="bt-toggle" onClick={() => expand(!ended)} aria-expanded={ended}>
                  <ChevronRight size={12} />
                  {name}
                </button>
              ) : (
                <b>{name}</b>
              )}
              <small>{list.length}</small>
            </div>
            {(!toggle || query || ended) && list.map((t) => <TaskRow key={t.id} ws={ws} t={t} item={item} />)}
          </section>
        )
      })}
    </>
  )
}

export function BotTasks(props: ItemProps) {
  const { ws, bot, chat, item, profile, refresh, go } = props
  const { busy, error, run } = useBotAction(refresh)
  const [suggestion, review] = useState<BotSuggestion>()
  const suggestions = profile.suggestions || []
  const main = ws.channels.find((c) => c.id === home(bot.id))
  const [creating, create] = useState(false)
  const [query, filter] = useState('')
  const [here, scope] = useState(!chat.isDm)
  const [searching, find] = useState(false)
  const tasks = ws.tasks
    .filter(
      (t) =>
        (here
          ? t.channel === chat.id
          : related(t, bot.id) || ws.channels.some((c) => c.id === t.channel && c.dmAgent === bot.id)) &&
        (t.title + ' ' + t.number + ' ' + t.description).toLowerCase().includes(query.toLowerCase().trim())
    )
    .sort((a, b) => b.updated.localeCompare(a.updated))
  return (
    <>
      {!!suggestions.length && !bot.archived && (
        <details className="bt-history" open={suggestions.length <= 2}>
          <summary>下一步建议 · {suggestions.length}</summary>
          {suggestions.map((s) => (
            <section className="bt-card" key={s.id}>
              <b>{s.title}</b>
              <p>{s.description}</p>
              <div className="bt-wrap">
                <button
                  className="bt-btn"
                  disabled={busy || !main || ws.bots.disabled || !bot.enabled}
                  onClick={() => review(s)}
                >
                  创建任务
                </button>
                <button
                  className="bt-tag"
                  disabled={busy}
                  onClick={() => void run('/actions', { action: 'dismiss_suggestion', bot: bot.id, id: s.id })}
                >
                  忽略
                </button>
              </div>
            </section>
          ))}
          <BotError error={error} />
        </details>
      )}
      {suggestion && main && (
        <TaskEditor
          {...props}
          chat={main}
          suggestion={suggestion}
          close={() => review(undefined)}
          created={() => {
            review(undefined)
            if (main.id !== chat.id) go({ bot: bot.id, chat: main.id })
          }}
        />
      )}
      <section className="bt-items">
        {!tasks.length && !here && !searching && !query && !suggestions.length ? (
          <div className="bt-empty-items">
            <div>
              <ListChecks size={16} />
              <b>还没有事项</b>
              <button
                className="bt-icon"
                disabled={bot.archived || chat.archived || !bot.enabled || ws.bots.disabled}
                aria-label="新建任务"
                title="新建任务"
                onClick={() => create(true)}
              >
                <Plus size={14} />
              </button>
            </div>
            当 {bot.name} 为你接手任务时，会在这里显示它正在做什么，以及需要你做什么
          </div>
        ) : (
          <>
            <div className="bt-line bt-heading">
              <select
                aria-label="任务范围"
                className="bt-inline"
                value={here ? 'here' : 'all'}
                onChange={(e) => scope(e.target.value === 'here')}
              >
                <option value="all">该 Bot 的所有任务</option>
                <option value="here">当前会话</option>
              </select>
              <button
                className="bt-icon"
                aria-label="搜索任务"
                onClick={() => {
                  find(!searching)
                  filter('')
                }}
              >
                <Search size={14} />
              </button>
              <button
                className="bt-icon"
                title="新建任务"
                aria-label="新建任务"
                disabled={bot.archived || chat.archived || !bot.enabled || ws.bots.disabled}
                onClick={() => create(true)}
              >
                <Plus size={14} />
              </button>
            </div>
            {searching && (
              <label className="bt-search">
                <Search size={14} />
                <input
                  autoFocus
                  type="search"
                  placeholder="搜索任务"
                  aria-label="搜索任务"
                  value={query}
                  onChange={(e) => filter(e.target.value)}
                />
              </label>
            )}
            <TaskGroups ws={ws} tasks={tasks} item={item} query={query} />
            {!tasks.length && query && <small>没有匹配的任务</small>}
          </>
        )}
      </section>
      {creating && <TaskEditor {...props} close={() => create(false)} />}
    </>
  )
}

export function BotDetail({
  task,
  view,
  older,
  previous,
  back,
  ...props
}: ItemProps & {
  task: AgentTask
  view: Partial<AgentView>
  older: (id: string) => void
  previous: boolean
  back: () => void
}) {
  const { ws, bot, chat, refresh, item } = props
  const { busy, error, run } = useBotAction(refresh)
  const [editing, edit] = useState(false)
  const [confirm, ask] = useState(false)
  const [note, write] = useState('')
  const [agent, pick] = useState(
    task.assignee === 'user' ? bot.id : task.approval?.requester || task.assignee || bot.id
  )
  const ap = task.approval
  const pending = needsYou(task)
  const ended = ['done', 'closed'].includes(task.status)
  const disabled = bot.archived || chat.archived || busy || ws.bots.disabled
  const children = ws.tasks.filter((t) => t.parentTaskId === task.id)
  const assigned = ws.agents.find((a) => a.id === (ap?.requester || task.assignee))
  const discussion = view.discussion
  const messages = discussion?.page?.messages || []
  const traces = ws.traces.filter((t) => t.taskId === task.id)
  useEffect(() => {
    write('')
    pick(task.assignee === 'user' ? bot.id : task.approval?.requester || task.assignee || bot.id)
  }, [ap?.requested, task.assignee, bot.id])
  async function act(action: string, extra?: object) {
    const result = await run('/tasks/' + task.id, {
      action,
      fromStatus: task.status,
      requested: ap?.requested,
      ...extra,
    })
    if (result) {
      write('')
      if (action === 'delete') back()
    }
  }
  return (
    <div className="bt-pane bt-scroll bt-detail">
      <div className="bt-line bt-heading">
        <button className="bt-tag" onClick={back}>
          <ArrowLeft size={15} />
          任务
        </button>
        <small>
          #{task.number} · {taskLabels[task.status]}
        </small>
        <button className="bt-icon" aria-label="编辑任务" onClick={() => edit(true)} disabled={disabled}>
          <Edit3 size={15} />
        </button>
      </div>
      <h3>{taskTitle(task)}</h3>
      <small>
        {assigned?.name || (task.assignee === 'user' ? '我' : '未分配')} · {formatDate(task.updated)} · {chatName(chat)}
      </small>
      {task.description !== task.title && <AgentMessageMarkdown content={task.description} />}
      {task.parentTaskId && (
        <button className="bt-tag" onClick={() => item(task.parentTaskId!)}>
          查看上级任务
        </button>
      )}
      {children.map((t) => (
        <TaskRow key={t.id} ws={ws} t={t} item={item} />
      ))}
      {task.result && (
        <section className="bt-card">
          <b>执行结果</b>
          <AgentMessageMarkdown content={task.result} />
        </section>
      )}
      {pending && ap && (
        <section className="bt-card bt-question">
          <b>{ap.question ? '需要你的回答' : '确认结果'}</b>
          <AgentMessageMarkdown content={ap.reason} />
          {ap.question && !!ap.choices?.length && (
            <div className="bt-wrap">
              {ap.choices.map((c) => (
                <button key={c} className="bt-tag" aria-pressed={note === c} onClick={() => write(c)}>
                  {c}
                </button>
              ))}
            </div>
          )}
          <textarea
            aria-label={ap.question ? '回答' : '审批意见'}
            rows={3}
            maxLength={3000}
            value={note}
            placeholder={ap.question ? '也可以直接写下回答' : '可补充意见，要求修改时必填'}
            onChange={(e) => write(e.target.value)}
          />
          {ap.question ? (
            <button
              className="bt-primary"
              disabled={disabled || !note.trim()}
              onClick={() => void act('answer', { note })}
            >
              回答并继续
            </button>
          ) : (
            <div className="bt-wrap">
              <button className="bt-primary" disabled={disabled} onClick={() => void act('approve', { note })}>
                <Check size={15} />
                通过
              </button>
              <button
                className="bt-btn"
                disabled={disabled || !note.trim()}
                onClick={() => void act('reject', { note })}
              >
                要求修改
              </button>
            </div>
          )}
        </section>
      )}
      <BotError error={error} />
      {!pending && !ended && task.status !== 'paused' && !chat.isDm && (
        <label>
          执行 Bot
          <select disabled={disabled} value={agent} onChange={(e) => pick(e.target.value)}>
            {ws.agents
              .filter((a) => chat.members.includes(a.id) && a.enabled && !a.archived)
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
          </select>
        </label>
      )}
      <div className="bt-wrap">
        {ended ? (
          <button className="bt-btn" disabled={disabled} onClick={() => void act('reopen')}>
            重新打开
          </button>
        ) : (
          <>
            {!pending && (
              <>
                {task.status === 'paused' ? (
                  <button className="bt-btn" disabled={disabled} onClick={() => void act('resume')}>
                    <Play size={14} />
                    继续
                  </button>
                ) : (
                  <>
                    {(task.status !== 'in_progress' || agent !== task.assignee) && (
                      <button
                        className="bt-btn"
                        disabled={disabled || !agent}
                        onClick={() => void act('assign', { agent })}
                      >
                        <Play size={14} />
                        {agent !== task.assignee ? '指派并运行' : '开始执行'}
                      </button>
                    )}
                    {task.assignee !== 'user' && (
                      <button
                        className="bt-tag"
                        disabled={disabled}
                        onClick={() => void act('assign', { agent: 'user', noRun: true })}
                      >
                        转给我
                      </button>
                    )}
                    <button className="bt-btn" disabled={disabled} onClick={() => void act('pause')}>
                      <Pause size={14} />
                      暂停
                    </button>
                  </>
                )}
                <button className="bt-btn" disabled={disabled} onClick={() => void act('status', { status: 'done' })}>
                  标为完成
                </button>
              </>
            )}
            <button className="bt-tag" disabled={disabled} onClick={() => void act('close')}>
              <X size={14} />
              关闭任务
            </button>
          </>
        )}
        {ended && (
          <button className="bt-tag bt-danger" disabled={disabled} onClick={() => ask(true)}>
            删除任务
          </button>
        )}
      </div>
      <h3>
        讨论 <small>{discussion?.count || 0}</small>
      </h3>
      {discussion?.root && !!discussion.root.attachments?.length && <Message ws={ws} m={discussion.root} />}
      {discussion?.page?.before && (
        <button className="bt-tag" onClick={() => older(discussion.page!.before!)}>
          更早消息
        </button>
      )}
      {messages.map((m) => (
        <Message ws={ws} key={m.id} m={m} />
      ))}
      {previous && (
        <button className="bt-tag" onClick={() => older('')}>
          回到最新
        </button>
      )}
      {!ended && task.status !== 'paused' && !disabled && bot.enabled && (
        <BotComposer {...props} task={task} sent={() => older('')} />
      )}
      {!!traces.length && (
        <details className="bt-history">
          <summary>运行记录 · {traces.length}</summary>
          {traces.map((t) => (
            <p key={t.id}>
              <small>
                {formatDate(t.created)} · {activityLabels[t.action] || t.action}
              </small>
              {t.error || t.reason}
            </p>
          ))}
        </details>
      )}
      {editing && <TaskEditor {...props} task={task} close={() => edit(false)} />}
      {confirm && (
        <ManagementDialog title="删除任务" close={() => ask(false)} busy={busy}>
          <div className="bt-fields">
            <p>将删除「{taskTitle(task)}」及其子任务。此操作无法撤销。</p>
            <BotError error={error} />
          </div>
          <footer>
            <button onClick={() => ask(false)}>取消</button>
            <button className="bt-danger" disabled={busy} onClick={() => void act('delete')}>
              确认删除
            </button>
          </footer>
        </ManagementDialog>
      )}
    </div>
  )
}
