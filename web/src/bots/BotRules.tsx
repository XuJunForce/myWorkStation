import { useEffect, useState } from 'react'
import { ChevronRight, Clock3, Edit3, Link2, Pause, Play, Plus, Puzzle, Trash2, Zap } from 'lucide-react'
import { ApplicationCenter } from '../ApplicationCenter'
import { ManagementDialog } from '../ManagementDialog'
import { CopyButton } from './CopyButton'
import { BotError } from './BotSetup'
import {
  botApi,
  chatName,
  currentTimeZone,
  formatDate,
  home,
  providers,
  root,
  useBotAction,
  type BotContext,
  type BotRule,
  type BotRun,
  type Bots,
  type Navigate,
  type Provider,
} from './api'

const events: Record<Provider, string> = {
  webhook: 'webhook',
  github: 'issues.opened、pull_request.opened、push',
  linear: 'Issue.create、Comment.create',
  slack: 'app_mention、message',
  telegram: 'message',
  feishu: 'im.message.receive_v1',
  lark: 'im.message.receive_v1',
}
const sender: Record<Provider, string> = {
  webhook: '',
  github: 'GitHub 用户名',
  linear: 'Linear 用户 ID',
  slack: 'Slack 用户 ID',
  telegram: 'Telegram 数字用户 ID',
  feishu: '飞书 open_id',
  lark: 'Lark open_id',
}
const keys: Record<Provider, string> = {
  webhook: 'Bearer 密钥',
  github: 'Webhook Secret',
  linear: 'Signing Secret',
  slack: 'Signing Secret',
  telegram: 'secret_token',
  feishu: 'Verification Token',
  lark: 'Verification Token',
}
const tokens: Record<Provider, string> = {
  webhook: '',
  github: '有评论权限的 Token',
  linear: 'API Key',
  slack: 'Bot User OAuth Token',
  telegram: 'Bot Token',
  feishu: 'App Secret',
  lark: 'App Secret',
}
const routines = {
  look: {
    name: '巡视',
    description: '根据近期私聊和未完成的任务，给出下一步建议。你可以在主页选择要创建的任务。',
    schedule: '0 8,12,16,20 * * 1-5',
  },
  memory: {
    name: '整理记忆',
    description: '对照当前记忆与近期私聊中的偏好，整理出一份草稿。只有你确认后才会更新记忆。',
    schedule: '0 3 * * *',
  },
}
const presets = [
  ['weekdays', '每个工作日'],
  ['daily', '每天'],
  ['weekly', '每周'],
  ['hourly', '每小时'],
  ['once', '仅一次'],
  ['custom', 'Cron 或 RRULE'],
]
function scheduleText(mode: string, time: string, day: string, date: string, spec: string) {
  if (mode === 'custom') return spec
  if (mode === 'once') return date && isFinite(Date.parse(date)) ? new Date(date).toISOString() : ''
  if (!time) return ''
  const [h, m] = time.split(':').map(Number)
  return [m, mode === 'hourly' ? '*' : h, '*', '*', mode === 'weekdays' ? '1-5' : mode === 'weekly' ? day : '*'].join(
    ' '
  )
}
export function RuleEditor({
  ws,
  bot,
  chat,
  rule,
  kind,
  routine = rule?.routine,
  close,
  refresh,
  saved,
}: BotContext & {
  rule?: BotRule
  kind: BotRule['kind']
  routine?: BotRule['routine']
  close: () => void
  saved: (r: BotRule) => void
}) {
  const external = kind !== 'schedule'
  const auto = routine && routines[routine]
  const [name, rename] = useState(rule?.name || auto?.name || (external ? providers[kind] + ' 事件' : ''))
  const [channel, select] = useState(
    rule?.channel || (auto || chat.archived || chat.botWorker ? home(bot.id) : chat.id)
  )
  const [prompt, write] = useState(rule?.prompt || auto?.description || '')
  const [mode, preset] = useState(rule || auto ? 'custom' : 'weekdays')
  const [time, at] = useState('09:00')
  const [day, setDay] = useState('1')
  const [date, once] = useState('')
  const [spec, specify] = useState(rule?.schedule || auto?.schedule || '0 9 * * 1-5')
  const [tz, zone] = useState(rule?.timezone || currentTimeZone())
  const [enabled, enable] = useState(rule?.enabled ?? !external)
  const [event, watch] = useState(rule?.event || '')
  const [allowed, allow] = useState(rule?.allowed?.join(', ') || '')
  const [filter, match] = useState(rule?.filter || '')
  const [repository, repo] = useState(rule?.repository || '')
  const [preview, set] = useState<string[]>([])
  const [warning, warn] = useState('')
  const { error, run, busy } = useBotAction(refresh)
  const schedule = scheduleText(mode, time, day, date, spec)
  const timezone = mode === 'once' ? currentTimeZone() : tz
  useEffect(() => {
    if (external) return
    set([])
    warn('')
    const ctrl = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const res = await botApi(
          '/rules',
          { action: 'preview', bot: bot.id, rule: { schedule, timezone, id: rule?.id } },
          'POST',
          ctrl.signal
        )
        if (!ctrl.signal.aborted) {
          set(res.times || [])
          if (!res.times?.length) warn('没有下一次执行时间')
        }
      } catch (e) {
        if (!ctrl.signal.aborted) warn((e as Error).message)
      }
    }, 250)
    return () => {
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [schedule, timezone, external, bot.id, rule?.id])
  async function submit() {
    const fields = external
      ? { event, filter, allowed: allowed.split(/[,，\s]+/).filter(Boolean), repository }
      : { schedule, timezone }
    const result = await run('/rules', {
      action: 'save',
      bot: bot.id,
      rule: { id: rule?.id, kind, routine, name, channel, prompt, enabled, ...fields },
    })
    if (result?.rule) saved(result.rule)
  }
  return (
    <ManagementDialog
      title={(rule ? '编辑' : '新建') + (auto?.name || (external ? providers[kind] + ' 连接器' : '定时任务'))}
      busy={busy}
      close={close}
    >
      <form
        className="bt-dialog"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <div className="bt-fields bt-scroll">
          <label>
            名称
            <input required autoFocus maxLength={100} value={name} onChange={(e) => rename(e.target.value)} />
          </label>
          {auto ? (
            <section className="bt-card">
              <p>{auto.description}</p>
              <small>在主对话使用本机标准 Codex，只读取资料。每次执行都会消耗模型额度，定时检查无新内容时跳过。</small>
            </section>
          ) : (
            <label>
              目标会话
              <select value={channel} onChange={(e) => select(e.target.value)}>
                {ws.channels
                  .filter((c) => c.members.includes(bot.id) && !c.archived && !c.botWorker)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {chatName(c)}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {external ? (
            <>
              <small>
                外部事件使用本机标准 Codex
                的受限文本模式，不加载项目、会话历史、长期记忆和工具。请在下一步配置验证密钥。
              </small>
              {rule?.connected && (rule.channel !== channel || (rule.repository && rule.repository !== repository)) && (
                <p className="bt-banner">切换目标会话或仓库会暂停连接并清除原凭据，保存后需要重新配置。</p>
              )}
              {kind === 'github' && (
                <label>
                  仓库
                  <input required value={repository} onChange={(e) => repo(e.target.value)} placeholder="owner/repo" />
                </label>
              )}
              {kind !== 'webhook' && (
                <>
                  <label>
                    允许的{sender[kind]}
                    <input
                      required
                      value={allowed}
                      onChange={(e) => allow(e.target.value)}
                      placeholder="多个值用逗号分隔"
                    />
                  </label>
                  <label>
                    事件类型
                    <input value={event} placeholder={events[kind]} onChange={(e) => watch(e.target.value)} />
                  </label>
                </>
              )}
              <label>
                关键词
                <input
                  maxLength={200}
                  value={filter}
                  placeholder="可选，只响应包含此内容的事件"
                  onChange={(e) => match(e.target.value)}
                />
              </label>
              {['telegram', 'feishu', 'lark'].includes(kind) && (
                <small>群聊仅处理带指定关键词的文本消息。留空时只接收私聊。</small>
              )}
            </>
          ) : (
            <>
              <div className="bt-line">
                <label>
                  重复方式
                  <select value={mode} onChange={(e) => preset(e.target.value)}>
                    {presets.map(([v, n]) => (
                      <option key={v} value={v}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>
                {mode === 'weekly' && (
                  <label>
                    星期
                    <select value={day} onChange={(e) => setDay(e.target.value)}>
                      {Array.from('日一二三四五六').map((d, i) => (
                        <option key={d} value={i}>
                          周{d}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {mode !== 'custom' && mode !== 'once' && (
                  <label>
                    {mode === 'hourly' ? '每小时的分钟数' : '执行时间'}
                    {mode === 'hourly' ? (
                      <input
                        type="number"
                        min={0}
                        max={59}
                        required
                        value={Number(time.split(':')[1])}
                        onChange={(e) => at('09:' + e.target.value.padStart(2, '0'))}
                      />
                    ) : (
                      <input type="time" required value={time} onChange={(e) => at(e.target.value)} />
                    )}
                  </label>
                )}
              </div>
              {mode === 'once' && (
                <label>
                  本地时间
                  <input type="datetime-local" required value={date} onChange={(e) => once(e.target.value)} />
                </label>
              )}
              {mode === 'custom' && (
                <label>
                  时间表达式
                  <input
                    autoComplete="off"
                    required
                    placeholder="0 9 * * 1-5"
                    value={spec}
                    onChange={(e) => specify(e.target.value)}
                  />
                  <small>五段 Cron、RRULE 或 ISO 8601 时间</small>
                </label>
              )}
              {mode !== 'once' && (
                <label>
                  时区
                  <input placeholder="Asia/Shanghai" required value={tz} onChange={(e) => zone(e.target.value)} />
                </label>
              )}
              {warning && <small>{warning}</small>}
              {!!preview.length && (
                <small>接下来将在本地时间 {preview.map((d) => formatDate(d)).join('、')} 执行。</small>
              )}
            </>
          )}
          {!auto && (
            <label>
              执行指令
              <textarea
                required
                rows={4}
                maxLength={3000}
                value={prompt}
                onChange={(e) => write(e.target.value)}
                placeholder={external ? '收到事件后如何处理？' : '这项任务每次运行要做什么？'}
              />
            </label>
          )}
          {!external && (
            <label className="bt-check">
              <input type="checkbox" checked={enabled} onChange={(e) => enable(e.target.checked)} />
              保存后启用
            </label>
          )}
        </div>
        <BotError error={error} />
        <footer>
          <button type="button" disabled={busy} onClick={close}>
            取消
          </button>
          <button className="bt-primary" disabled={busy || !name.trim() || !prompt.trim()}>
            {external && !rule ? '保存并配置密钥' : '保存'}
          </button>
        </footer>
      </form>
    </ManagementDialog>
  )
}

function Credentials({
  bot,
  rule,
  refresh,
  close,
  endpoint,
}: {
  bot: string
  rule: BotRule
  refresh: () => void
  close: () => void
  endpoint: string
}) {
  const kind = rule.kind as Provider
  const generated = ['webhook', 'telegram', 'github'].includes(kind)
  const [secret, enter] = useState('')
  const [token, authorize] = useState('')
  const [appId, identify] = useState('')
  const [reply, allow] = useState(false)
  const [saved, done] = useState(false)
  const [key, show] = useState('')
  const { error, run, busy } = useBotAction(refresh)
  async function connect() {
    const result = await run('/rules', {
      bot,
      action: 'connect',
      id: rule.id,
      secret,
      appId,
      token: reply ? token : '',
    })
    if (result) {
      show(result.credential || '')
      enter('')
      authorize('')
      done(true)
    }
  }
  return (
    <ManagementDialog title={providers[kind] + ' 连接设置'} close={close} busy={busy}>
      <form
        className="bt-dialog"
        onSubmit={(e) => {
          e.preventDefault()
          if (saved) close()
          else void connect()
        }}
        autoComplete="off"
      >
        <div className="bt-fields bt-scroll">
          <b>回调地址</b>
          <div className="bt-line bt-code">
            <code>{endpoint}</code>
            <CopyButton title="复制回调地址" value={endpoint} />
          </div>
          {!endpoint.startsWith('https://') && (
            <small>当前为本地地址。外部平台回调需要配置工作站的 HTTPS 成员入口，请仅代理成员入口。</small>
          )}
          {saved ? (
            <>
              <p>凭据已保存。请先在来源平台核对回调设置，再从连接器列表中启用。</p>
              {key && (
                <>
                  <b>只显示一次，请保存密钥</b>
                  <div className="bt-line bt-code">
                    <code>{key}</code>
                    <CopyButton title="复制密钥" value={key} />
                  </div>
                </>
              )}
            </>
          ) : (
            <>
              {rule.connected && <p className="bt-banner">更新将停用当前连接，替换原凭据并撤销旧回执。</p>}
              {(kind === 'feishu' || kind === 'lark') && (
                <>
                  <label>
                    App ID
                    <input required value={appId} onChange={(e) => identify(e.target.value)} />
                  </label>
                  <small>仅接收未开启事件加密的明文 v2 消息。</small>
                </>
              )}
              <label>
                {keys[kind]}
                <input
                  type="password"
                  autoComplete="new-password"
                  minLength={16}
                  maxLength={256}
                  required={!generated}
                  value={secret}
                  onChange={(e) => enter(e.target.value)}
                  placeholder={generated ? '留空则自动生成' : '填写平台的请求验证密钥'}
                />
              </label>
              {kind !== 'webhook' && (
                <>
                  <label className="bt-check">
                    <input type="checkbox" checked={reply} onChange={(e) => allow(e.target.checked)} />
                    授权 Bot 向原消息或对应事项自动回复
                  </label>
                  {reply && (
                    <label>
                      {tokens[kind]}
                      <input
                        type="password"
                        required
                        autoComplete="new-password"
                        value={token}
                        onChange={(e) => authorize(e.target.value)}
                      />
                    </label>
                  )}
                  <small>默认只在工作站生成结果。授权后会把 Bot 的回复发送到外部平台。</small>
                </>
              )}
            </>
          )}
          {kind === 'webhook' && (
            <details>
              <summary>如何调用</summary>
              <p>向回调地址 POST 文本或 JSON。使用唯一的 Idempotency-Key 避免重复运行。</p>
              <pre>{'Authorization: Bearer <密钥>\nIdempotency-Key: <事件 ID>'}</pre>
              <p>收到 receipt 后，带相同的 Authorization 请求头 GET 回调地址下的 /&lt;receipt&gt;，查询状态和回复。</p>
            </details>
          )}
        </div>
        <BotError error={error} />
        <footer>
          {!saved && (
            <button type="button" disabled={busy} onClick={close}>
              取消
            </button>
          )}
          <button className="bt-primary" disabled={busy}>
            {saved ? '完成' : rule.connected ? '更新凭据' : '保存凭据'}
          </button>
        </footer>
      </form>
    </ManagementDialog>
  )
}
const labels: Record<string, string> = {
  queued: '等待中',
  running: '运行中',
  completed: '已完成',
  failed: '失败',
  stopped: '已停止',
  silent: '无需回复',
  pending: '待发送',
  sending: '发送中',
  sent: '已回传',
  canceled: '已取消',
  unknown: '状态未确认',
}
export function RunList({ runs, bot, go, ws }: { runs: BotRun[]; bot: string; go: Navigate; ws: Bots }) {
  return (
    <>
      {runs
        .slice()
        .reverse()
        .map((r) => (
          <button
            className="bt-file bt-run"
            key={r.id}
            disabled={!ws.channels.find((c) => c.id === r.channel)?.members.includes(bot)}
            onClick={() => go({ bot, chat: r.channel, focus: r.id })}
          >
            <Clock3 size={15} />
            <div>
              <b>{r.name}</b>
              <small>
                {formatDate(r.created)} · {labels[r.status] || r.status}
                {r.delivery ? ' · 回传' + (labels[r.delivery] || r.delivery) : ''}
              </small>
              {r.error && <small className="bt-danger">{r.error}</small>}
            </div>
            <ChevronRight size={14} />
          </button>
        ))}
    </>
  )
}

export function BotRules(props: BotContext & { connectors: boolean; back: () => void }) {
  const { ws, bot, go, profile, refresh, connectors } = props
  const [editor, edit] = useState<{ kind: BotRule['kind']; rule?: BotRule; routine?: BotRule['routine'] }>()
  const [credentials, configure] = useState<BotRule>()
  const [confirm, ask] = useState<{ action: 'disconnect' | 'delete'; rule: BotRule }>()
  const [apps, open] = useState(false)
  const [origin, point] = useState(location.origin)
  const [showAll, expand] = useState(false)
  const { run, error, busy, setError } = useBotAction(refresh)
  useEffect(() => {
    if (!connectors) return
    const ctrl = new AbortController()
    void botApi<{ origin: string }>('/endpoint', undefined, 'GET', ctrl.signal)
      .then((v) => point(v.origin || location.origin))
      .catch(() => {})
    return () => ctrl.abort()
  }, [connectors])
  const endpoint = (id: string) => origin + '/collab/api/bots/' + id
  const rules = profile.rules?.filter((r) => (r.kind !== 'schedule') === connectors) || []
  const runs = profile.runs?.filter((r) => (r.kind !== 'manual' && r.kind !== 'schedule') === connectors) || []
  const disabled = !!bot.archived || busy
  async function act(rule: BotRule, action: string) {
    const result = await run('/rules', { bot: bot.id, id: rule.id, action, enabled: !rule.enabled })
    if (result) ask(undefined)
  }
  return (
    <div className="bt-pane bt-scroll">
      {!connectors && (
        <button className="bt-tag bt-back" onClick={props.back}>
          <ChevronRight size={14} />
          主页
        </button>
      )}
      {connectors && (
        <>
          <h3>连接外部服务</h3>
          <button className="bt-file bt-card" onClick={() => open(true)}>
            <Puzzle size={18} />
            <div>
              <b>应用与工具</b>
              <small>管理可调用的应用、权限和审批</small>
            </div>
            <ChevronRight size={15} />
          </button>
          {apps && (
            <ApplicationCenter
              agents={ws.agents}
              endpoint={root + '/applications'}
              close={() => {
                open(false)
                refresh()
              }}
            />
          )}
          <small>选择事件来源。每条连接都有独立的回调地址与凭据。</small>
          <div className="bt-wrap">
            {Object.entries(providers).map(([kind, name]) => (
              <button
                disabled={disabled}
                className="bt-btn"
                key={kind}
                onClick={() => edit({ kind: kind as Provider })}
              >
                <Plus size={13} />
                {name}
              </button>
            ))}
          </div>
        </>
      )}
      <div className="bt-line bt-heading">
        <h3>
          {connectors ? '已配置' : '定时任务'} <small>{rules.length}</small>
        </h3>
        {!connectors && (
          <button className="bt-btn" disabled={disabled} onClick={() => edit({ kind: 'schedule' })}>
            <Plus size={15} />
            新建计划
          </button>
        )}
      </div>
      {!rules.length && (
        <small>
          {connectors ? '还没有添加事件来源。' : '安排一次性或重复工作。也可以在对话中提出计划，核对后启用。'}
        </small>
      )}
      {!connectors && (
        <div className="bt-wrap">
          {(['look', 'memory'] as const).map(
            (routine) =>
              !rules.some((r) => r.routine === routine) && (
                <button
                  key={routine}
                  disabled={disabled}
                  className="bt-btn"
                  onClick={() => edit({ kind: 'schedule', routine })}
                >
                  <Plus size={14} />
                  {routines[routine].name}
                </button>
              )
          )}
        </div>
      )}
      {(ws.bots.disabled || !bot.enabled) && <small>Bot 已暂停，恢复后才会运行。</small>}
      {!confirm && <BotError error={error} />}
      {rules.map((r) => (
        <section className="bt-card bt-rule" key={r.id}>
          <div className="bt-line">
            <b>{r.name}</b>
            <small>{r.enabled ? '已启用' : connectors && !r.connected ? '待连接' : '已暂停'}</small>
          </div>
          <small>
            {r.kind === 'schedule'
              ? r.schedule + ' · ' + r.timezone
              : providers[r.kind] + (r.reply ? ' · 自动回复' : ' · 仅接收')}{' '}
            · {chatName(ws.channels.find((c) => c.id === r.channel))}
          </small>
          <p>{r.prompt}</p>
          {r.nextAt && <small>下次执行 {formatDate(r.nextAt, true)}</small>}
          {r.lastAt && <small>上次执行 {formatDate(r.lastAt)}</small>}
          {r.error && <BotError error={r.error} />}
          {connectors && (
            <div className="bt-line">
              <button className="bt-tag" disabled={disabled} onClick={() => configure(r)}>
                <Link2 size={14} />
                {r.connected ? '更新凭据' : '配置凭据'}
              </button>
              <CopyButton title="复制回调地址" value={endpoint(r.id)} />
              {r.connected && (
                <button className="bt-tag" disabled={disabled} onClick={() => ask({ action: 'disconnect', rule: r })}>
                  断开
                </button>
              )}
            </div>
          )}
          <div className="bt-wrap">
            <button
              className="bt-btn"
              disabled={disabled || (connectors && !r.connected)}
              onClick={() => void act(r, 'enable')}
            >
              {r.enabled ? <Pause size={13} /> : <Play size={13} />}
              {r.enabled ? '暂停' : '启用'}
            </button>
            {!connectors && (
              <button
                className="bt-tag"
                disabled={disabled || ws.bots.disabled || !bot.enabled}
                onClick={() => void act(r, 'run')}
              >
                <Zap size={13} />
                立即运行
              </button>
            )}
            <button
              className="bt-icon"
              aria-label={'编辑' + r.name}
              title="编辑"
              disabled={disabled}
              onClick={() => edit({ kind: r.kind, rule: r })}
            >
              <Edit3 size={14} />
            </button>
            <button
              className="bt-icon"
              aria-label={'删除' + r.name}
              title="删除"
              disabled={disabled}
              onClick={() => {
                setError('')
                ask({ action: 'delete', rule: r })
              }}
            >
              <Trash2 size={14} />
            </button>
          </div>
        </section>
      ))}
      <div className="bt-line bt-heading">
        <h3>运行记录</h3>
        {runs.length > 8 && (
          <button className="bt-tag" onClick={() => expand(!showAll)}>
            {showAll ? '收起' : '全部'}
          </button>
        )}
      </div>
      <RunList runs={showAll ? runs : runs.slice(-8)} ws={ws} bot={bot.id} go={go} />
      {!runs.length && <small>暂无运行记录</small>}
      {editor && (
        <RuleEditor
          {...props}
          {...editor}
          close={() => edit(undefined)}
          saved={(r) => {
            edit(undefined)
            if (r.kind !== 'schedule' && !r.connected) configure(r)
          }}
        />
      )}
      {credentials && (
        <Credentials
          rule={credentials}
          bot={bot.id}
          close={() => configure(undefined)}
          refresh={refresh}
          endpoint={endpoint(credentials.id)}
        />
      )}
      {confirm && (
        <ManagementDialog
          title={confirm.action === 'delete' ? '删除自动化' : '断开连接'}
          busy={busy}
          close={() => ask(undefined)}
        >
          <div className="bt-fields">
            <p>
              「{confirm.rule.name}」
              {confirm.action === 'delete' ? '将被移除。' : '将停用，已保存的连接凭据和回执会失效。'}
              现有会话和运行记录会保留。
            </p>
            <BotError error={error} />
          </div>
          <footer>
            <button onClick={() => ask(undefined)}>取消</button>
            <button className="bt-danger" disabled={busy} onClick={() => void act(confirm.rule, confirm.action)}>
              确认{confirm.action === 'delete' ? '删除' : '断开'}
            </button>
          </footer>
        </ManagementDialog>
      )}
    </div>
  )
}
