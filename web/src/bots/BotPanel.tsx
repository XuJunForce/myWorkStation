import { useState } from 'react'
import {
  Archive,
  ArrowLeft,
  ChevronRight,
  Clock3,
  FileText,
  Folder,
  List,
  MessageCircle,
  Pause,
  Pin,
  Play,
  RefreshCw,
  Eye,
  Moon,
  Bell,
  History,
  Plus,
  Settings,
  Plug,
  X,
  House,
  UserRound,
  Trash2,
} from 'lucide-react'
import type { Agent, AgentView } from '../agentWorkspaceApi'
import { ManagementDialog } from '../ManagementDialog'
import { BotFiles } from './BotFiles'
import { WorkerReview } from './BotWorker'
import { botLine, chatAge, type BotActivity } from './agec'
import { BotRules, RuleEditor, RunList } from './BotRules'
import { BotError, BotIcon } from './BotSetup'
import { Options, type ChatEdit } from './BotSidebar'
import { BotDetail, BotTasks, TaskGroups } from './BotTasks'
import {
  activityLabels,
  chatName,
  formatDate,
  home,
  memberPath,
  owner,
  providers,
  runtimeNames,
  useBotAction,
  type BotContext,
  type Bots,
  type Navigate,
  type Tab,
} from './api'

type PanelProps = BotContext & {
  activity: BotActivity
  item: (id: string) => void
  itemId?: string
  tab: Tab
  select: (id: Tab) => void
  view: Partial<AgentView>
  older: (id: string) => void
  previous: boolean
  settings: () => void
  edit: (input: ChatEdit) => void
}
function upcomingTime(when: string) {
  return new Date(when)
    .toLocaleString('zh-CN', { weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false })
    .replace(/\s/g, '')
}
export function BotPanel(props: PanelProps) {
  const { ws, bot, profile, go, refresh, chat, itemId, tab, select, settings, edit } = props
  const { run, error, busy } = useBotAction(refresh)
  const [confirm, ask] = useState(false)
  const actPin = () => void run('/actions', { action: 'pin', bot: bot.id, on: !profile.pinned })
  const task = ws.tasks.find((t) => t.id === itemId && t.channel === chat.id)
  const [routine, setRoutine] = useState<'memory' | 'look'>()
  const [history, showHistory] = useState(false)
  const lifecycle = (action: string) => void run(memberPath(bot.id) + '/lifecycle', { action })
  const archive = async () => {
    if (await run(memberPath(bot.id), undefined, 'DELETE')) {
      ask(false)
      go({ page: 'archive' })
    }
  }
  if (itemId)
    return task ? (
      <BotDetail {...props} task={task} back={() => select('home')} />
    ) : (
      <div className="bt-pane">
        <button className="bt-tag" onClick={() => select('home')}>
          <ArrowLeft size={14} />
          返回主页
        </button>
        <small>任务暂不可用或已删除</small>
      </div>
    )
  if (tab === 'files') return <BotFiles {...props} />
  if (tab === 'rules' || tab === 'connectors')
    return <BotRules {...props} connectors={tab === 'connectors'} back={() => select('home')} />
  const chats = ws.channels
    .filter((c) => !c.archived && c.members?.includes(bot.id))
    .sort(
      (a, b) =>
        Number(b.id === home(bot.id)) - Number(a.id === home(bot.id)) ||
        Number(!!b.pinned) - Number(!!a.pinned) ||
        (props.activity.get(b.id)?.created || b.created).localeCompare(props.activity.get(a.id)?.created || a.created)
    )
  const rules = profile.rules || []
  const schedules = rules.filter((r) => !r.routine)
  const reminders = ws.reminders?.filter((r) => r.agentId === bot.id && r.status === 'active') || []
  const traces = ws.traces.filter((t) => t.actor === bot.id)
  const line = botLine(bot, ws, props.activity)
  if (tab === 'chats')
    return (
      <div className="bt-pane bt-scroll">
        <div className="bt-line bt-heading">
          <h3>{bot.name} 的聊天</h3>
          <button
            className="bt-icon"
            title="新建聊天"
            aria-label="新建聊天"
            disabled={!!bot.archived}
            onClick={() => edit({ action: 'new_chat', bot: bot.id })}
          >
            <Plus size={15} />
          </button>
        </div>
        {chats.map((c) => (
          <button
            key={c.id}
            className="bt-file"
            aria-current={c.id === chat.id ? 'page' : undefined}
            onClick={() => go({ bot: bot.id, chat: c.id, tab: 'chats' })}
          >
            {c.id === home(bot.id) ? (
              <House size={15} />
            ) : c.workspacePath ? (
              <Folder size={15} />
            ) : (
              <MessageCircle size={15} />
            )}
            <div>
              <b>{chatName(c)}</b>
              <small className="bt-truncate">{props.activity.get(c.id)?.snippet}</small>
            </div>
            {c.pinned && <Pin size={13} />}
            <small>{chatAge(c, props.activity)}</small>
          </button>
        ))}
        <button className="bt-file" onClick={() => go({ page: 'archive' })}>
          <Archive size={15} />
          已归档
        </button>
      </div>
    )
  if (tab === 'people')
    return (
      <div className="bt-pane bt-scroll">
        <div className="bt-line bt-heading">
          <h3>{chat.isDm ? '人员' : '群聊成员'}</h3>
          {!chat.isDm && !bot.archived && (
            <button className="bt-tag" onClick={() => edit({ action: 'group_members', bot: bot.id, channel: chat.id })}>
              管理群成员
            </button>
          )}
        </div>
        <div className="bt-file">
          <UserRound size={16} />你<small>所有者</small>
        </div>
        {ws.agents
          .filter((a) => chat.members.includes(a.id))
          .map((a) => (
            <button className="bt-file" key={a.id} onClick={() => go({ bot: a.id, chat: home(a.id) })}>
              <BotIcon value={ws.bots.profiles[a.id]?.icon} />
              <div>
                <b>{a.name}</b>
                <small>@{a.handle}</small>
              </div>
            </button>
          ))}
      </div>
    )
  return (
    <div className="bt-pane bt-home bt-scroll" data-bot-home-panel="">
      <div className="bt-line bt-about">
        <button className="bt-picture" aria-label="更改头像" disabled={bot.archived} onClick={settings}>
          <BotIcon value={profile.icon} />
          {!line.busy && !line.paused && <i className={line.asks ? 'attention' : ''} />}
        </button>
        <div>
          <b className="bt-truncate">{bot.name}</b>
          <small className="bt-truncate" title={line.text}>
            {line.text}
          </small>
        </div>
        {!bot.archived && (
          <div className="bt-home-actions">
            <button className="bt-icon" onClick={settings} aria-label="编辑资料" title="设置">
              <Settings size={14} />
            </button>
            <Options
              label="管理 Bot"
              actions={[
                [
                  bot.enabled ? '暂停 Bot' : '启动 Bot',
                  () => lifecycle(bot.enabled ? 'stop' : 'start'),
                  false,
                  bot.enabled ? <Pause size={14} /> : <Play size={14} />,
                ],
                [profile.pinned ? '取消置顶' : '置顶', () => actPin(), false, <Pin size={14} />],
                [
                  '移动到…',
                  () => edit({ action: 'move', bot: bot.id, folder: profile.folder }),
                  false,
                  <Folder size={14} />,
                ],
                ['自动化', () => select('rules'), false, <Clock3 size={14} />],
                ['近期活动', () => showHistory(true), false, <History size={14} />],
                ['重新启动', () => lifecycle('restart'), false, <RefreshCw size={14} />],
                ['归档 Bot', () => ask(true), true, <Archive size={14} />],
              ]}
            />
          </div>
        )}
      </div>
      {bot.lastError && bot.status === 'error' && <BotError error={bot.lastError} />}
      <BotError error={error} />
      {profile.memoryDraft && !bot.archived && (
        <button className="bt-file bt-card" onClick={() => select('files')}>
          <FileText size={16} />
          <span>核对记忆草稿</span>
          <ChevronRight size={14} />
        </button>
      )}
      <BotTasks {...props} />
      <section className="bt-upcoming">
        <div className="bt-section-title">
          <button className="bt-section-open" onClick={() => select('rules')}>
            自动化
          </button>
          <button
            className="bt-icon"
            aria-label="新建自动化"
            title="新建自动化"
            disabled={bot.archived}
            onClick={() => go({ bot: bot.id, chat: home(bot.id), draft: '设置自动化，以便' })}
          >
            <Plus size={14} />
          </button>
        </div>
        {(['memory', 'look'] as const).map((key) => {
          const entry = rules.find((r) => r.routine === key)
          const label = key === 'memory' ? '整理记忆' : '巡视'
          const Icon = key === 'memory' ? Moon : Eye
          return (
            <button
              key={key}
              className="bt-upcoming-item"
              disabled={bot.archived}
              title={label + '设置'}
              onClick={() => setRoutine(key)}
            >
              <Icon size={14} />
              <span>{label}</span>
              {entry?.enabled && entry.nextAt && <time dateTime={entry.nextAt}>{upcomingTime(entry.nextAt)}</time>}
            </button>
          )
        })}
        {schedules.map((entry) => (
          <button
            key={entry.id}
            className="bt-upcoming-item"
            onClick={() => select(entry.kind === 'schedule' ? 'rules' : 'connectors')}
          >
            {entry.kind === 'schedule' ? <Clock3 size={14} /> : <Plug size={14} />}
            <span className="bt-truncate">{entry.name}</span>
            <time>{entry.enabled ? (entry.nextAt ? upcomingTime(entry.nextAt) : '') : '已暂停'}</time>
          </button>
        ))}
        {reminders.map((r) => (
          <div key={r.id} className="bt-upcoming-item">
            <Bell size={14} />
            <span className="bt-truncate" title={r.note}>
              {r.note}
            </span>
            <time>{r.nextAt ? upcomingTime(r.nextAt) : r.schedule}</time>
            <button
              className="bt-icon"
              title="取消提醒"
              aria-label="取消提醒"
              disabled={busy}
              onClick={() => void run('/reminders/' + r.id, undefined, 'DELETE')}
            >
              <X size={12} />
            </button>
          </div>
        ))}
        {!schedules.length && !reminders.length && <p>在聊天中让 {bot.name} 按计划运行任务，或在某件事发生时运行</p>}
      </section>
      {routine && (
        <RuleEditor
          {...props}
          kind="schedule"
          routine={routine}
          rule={rules.find((r) => r.routine === routine)}
          close={() => setRoutine(undefined)}
          saved={() => setRoutine(undefined)}
        />
      )}
      {history && (
        <ManagementDialog title="近期活动" close={() => showHistory(false)}>
          <div className="bt-fields bt-scroll">
            <small>
              {runtimeNames[bot.runtime]} · 已运行 {bot.runs || 0} 次
            </small>
            {traces
              .slice(-30)
              .reverse()
              .map((t) => (
                <p key={t.id}>
                  <small>
                    {formatDate(t.created)} · {activityLabels[t.action] || t.action}
                  </small>
                  {t.error || t.reason}
                </p>
              ))}
          </div>
        </ManagementDialog>
      )}

      {confirm && (
        <ManagementDialog title="归档 Bot" close={() => ask(false)} busy={busy}>
          <div className="bt-fields">
            <p>
              「{bot.name}」会停止运行并解除外部连接。角色、记忆、会话和计划将保留，提醒会取消，未完成任务将解除指派。
            </p>
            <BotError error={error} />
          </div>
          <footer>
            <button onClick={() => ask(false)}>取消</button>
            <button className="bt-danger" disabled={busy} onClick={() => void archive()}>
              确认归档
            </button>
          </footer>
        </ManagementDialog>
      )}
    </div>
  )
}

export function BotOverview({
  ws,
  page,
  go,
  refresh,
  item,
}: {
  ws: Bots
  page: 'needs' | 'automations' | 'archive'
  go: Navigate
  refresh: () => void
  item: (id: string) => void
}) {
  const { busy, error, run } = useBotAction(refresh)
  const [remove, ask] = useState<Agent>()
  const [review, inspect] = useState('')
  const worker = ws.channels.find((c) => c.id === review)
  const retained = ws.channels.filter(
    (c) => c.botWorker && !c.botWorker.removed && !ws.agents.some((a) => a.id === c.dmAgent)
  )
  const removingWorkers = remove
    ? ws.channels.filter((c) => c.botWorker && !c.botWorker.removed && c.dmAgent === remove.id)
    : []
  const [query, filter] = useState('')
  const tasks = ws.tasks
    .filter((t) =>
      [t.title, t.description, t.number, t.approval?.reason]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase())
    )
    .sort((a, b) => b.updated.localeCompare(a.updated))
  const profiles = ws.bots.profiles
  const archived = ws.agents.filter((a) => a.archived)
  const chats = ws.channels.filter(
    (c) => c.archived && !c.id.startsWith('dm:') && ws.agents.some((a) => c.members.includes(a.id) && !a.archived)
  )
  const sections = ws.agents.filter(
    (a) => !a.archived && (!!profiles[a.id]?.rules?.length || !!profiles[a.id]?.runs?.length)
  )
  async function deleteBot() {
    if (remove && (await run(memberPath(remove.id) + '?mode=delete', undefined, 'DELETE'))) ask(undefined)
  }
  const title = { needs: '任务', automations: '自动化', archive: '已归档' }[page]
  const description = {
    needs: '',
    automations: '查看各个 Bot 的计划、事件来源和最近的执行记录。',
    archive: '在这里恢复 Bot 或重新打开已关闭的会话。',
  }[page]
  const Icon = page === 'needs' ? List : page === 'archive' ? Archive : Clock3
  return (
    <div className="bt-overview bt-scroll">
      <div>
        <div className="bt-line">
          <Icon size={24} />
          <h1>{title}</h1>
        </div>
        {description && <p>{description}</p>}
        <BotError error={error} />
        {page === 'needs' ? (
          <>
            {!!ws.tasks.length && (
              <input
                type="search"
                aria-label="搜索任务"
                placeholder="搜索任务"
                value={query}
                onChange={(e) => filter(e.target.value)}
              />
            )}
            <TaskGroups ws={ws} tasks={tasks} item={item} query={query} />
            {!tasks.length && <small>{ws.tasks.length ? '没有匹配的任务' : '还没有任务'}</small>}
          </>
        ) : page === 'automations' ? (
          <>
            {sections.map((a) => {
              const p = profiles[a.id]
              return (
                <section key={a.id} className="bt-card">
                  <button className="bt-file" onClick={() => go({ bot: a.id, chat: home(a.id), tab: 'rules' })}>
                    <BotIcon value={p.icon} />
                    <b>{a.name}</b>
                    <small>{a.enabled && !ws.bots.disabled ? '' : '已暂停'}</small>
                    <ChevronRight size={16} />
                  </button>
                  {p.rules?.map((r) => (
                    <button
                      key={r.id}
                      className="bt-file"
                      onClick={() =>
                        go({ bot: a.id, chat: home(a.id), tab: r.kind === 'schedule' ? 'rules' : 'connectors' })
                      }
                    >
                      <div>
                        <b>{r.name}</b>
                        <small>{r.kind === 'schedule' ? r.schedule + ' · ' + r.timezone : providers[r.kind]}</small>
                      </div>
                      <small>{r.enabled ? (r.nextAt ? '下次 ' + formatDate(r.nextAt) : '已启用') : '已暂停'}</small>
                    </button>
                  ))}
                  {!!p.runs?.length && (
                    <details>
                      <summary>运行记录 · {p.runs.length}</summary>
                      <RunList bot={a.id} ws={ws} go={go} runs={p.runs} />
                    </details>
                  )}
                </section>
              )
            })}
            {!sections.length && <small>选择一个 Bot 后，在信息面板中添加自动化或连接器。</small>}
          </>
        ) : (
          <>
            {archived.map((a) => (
              <div key={a.id} className="bt-line bt-archived">
                <button className="bt-file" onClick={() => go({ bot: a.id, chat: home(a.id) })}>
                  <BotIcon value={profiles[a.id]?.icon} />
                  {a.name}
                </button>
                <button
                  className="bt-btn"
                  disabled={busy}
                  onClick={() => void run(memberPath(a.id) + '/lifecycle', { action: 'unarchive' })}
                >
                  <RefreshCw size={14} />
                  恢复
                </button>
                <button
                  className="bt-icon bt-danger"
                  disabled={busy}
                  aria-label={'删除' + a.name}
                  onClick={() => ask(a)}
                >
                  <Trash2 size={16} />
                </button>
              </div>
            ))}
            {chats.map((c) => (
              <div key={c.id} className="bt-line bt-archived">
                <button className="bt-file" onClick={() => go({ bot: owner(ws, c), chat: c.id })}>
                  <MessageCircle size={16} />
                  {chatName(c)}
                </button>
                {c.botWorker?.removed ? (
                  <small>已移除工作区</small>
                ) : (
                  <button
                    className="bt-btn"
                    disabled={busy}
                    onClick={() => void run('/actions', { action: 'open_chat', bot: owner(ws, c), channel: c.id })}
                  >
                    重新打开
                  </button>
                )}
              </div>
            ))}
            {!!retained.length && (
              <>
                <h3>保留的代码工作区</h3>
                <small>所属 Bot 已删除。请检查尚未合入的修改，可以单独移除没有改动的工作区。</small>
                {retained.map((c) => (
                  <button className="bt-file" key={c.id} onClick={() => inspect(c.id)}>
                    <Folder size={17} />
                    <div>
                      <b>{c.name}</b>
                      <small>{c.workspacePath}</small>
                    </div>
                    <ChevronRight size={16} />
                  </button>
                ))}
              </>
            )}
            {worker && <WorkerReview chat={worker} refresh={refresh} close={() => inspect('')} />}
            {!chats.length && !archived.length && !retained.length && <small>暂无归档记录</small>}
            {remove && (
              <ManagementDialog title="永久删除 Bot" busy={busy} close={() => ask(undefined)}>
                <div className="bt-fields">
                  <p>确认永久删除「{remove.name}」的配置、记忆、技能与自动化？历史消息保留作者署名，此操作无法撤销。</p>
                  {!!removingWorkers.length && (
                    <small>将保留 {removingWorkers.length} 个代码工作区，可以在「已归档」中查看差异和补丁。</small>
                  )}
                  <BotError error={error} />
                </div>
                <footer>
                  <button onClick={() => ask(undefined)}>取消</button>
                  <button className="bt-danger" disabled={busy} onClick={() => void deleteBot()}>
                    永久删除
                  </button>
                </footer>
              </ManagementDialog>
            )}
          </>
        )}
      </div>
    </div>
  )
}
