import React, { useState } from 'react'
import {
  MessageSquareText,
  Bot,
  Activity,
  Sparkles,
  Send,
  X,
  ArrowUpRight,
  PanelLeftClose,
  PanelLeftOpen,
  FileText,
  Terminal,
  CheckCircle2
} from 'lucide-react'
import {
  type MonitorBoard,
  type MonitorWidget,
  formatMetricValue,
  Sparkline,
  LiveTelemetryPill
} from './MonitorView'

export type DocComment = {
  id: string
  docId: string
  kind: 'inline' | 'document'
  quote?: string
  author: string
  roleTag?: string
  content: string
  created: string
}

export type AgentMember = {
  id: string
  name: string
  handle: string
  adapter: string
  command: string
  specialty: string
  status: 'ready' | 'busy'
}

export const DEFAULT_AGENTS: AgentMember[] = [
  {
    id: 'deepseek-harness',
    name: 'DeepSeek Harness',
    handle: '@deepseek',
    adapter: 'Direct API Harness',
    command: 'deepseek-reasoner / chat',
    specialty: '深度推理、架构评审与系统指标诊断',
    status: 'ready'
  },
  {
    id: 'claude-code',
    name: 'Claude Code',
    handle: '@claude-code',
    adapter: 'CLI Stream JSON',
    command: 'claude --output-format stream-json',
    specialty: '代码重构、长文档结构化批注与 A2A 协同',
    status: 'ready'
  },
  {
    id: 'codex',
    name: 'Codex CLI',
    handle: '@codex',
    adapter: 'ACP / Stdio Wrapper',
    command: 'codex --full-auto',
    specialty: '自动化脚本検証、单元测试与补丁生成',
    status: 'ready'
  },
  {
    id: 'hermes',
    name: 'Hermes Agent',
    handle: '@hermes',
    adapter: 'A2A Message Bus',
    command: 'hermes-agent serve --stdio',
    specialty: '多跳任务路由、跨知识库检索与汇总',
    status: 'ready'
  },
  {
    id: 'doubao-cli',
    name: '豆包 Doubao CLI',
    handle: '@doubao',
    adapter: 'Volcengine CLI Adapter',
    command: 'doubao chat --stream',
    specialty: '中文写作润色、飞书文档风格校对与摘要',
    status: 'ready'
  }
]

export type ChatMessage = {
  id: string
  sender: string
  handle?: string
  isUser?: boolean
  content: string
  time: string
  handoffTo?: string
}

export function CompanionDrawer({
  activeTab,
  onTabChange,
  onClose,
  docId,
  docTitle,
  selectedText,
  comments,
  onAddComment,
  board,
  onOpenMonitor,
  onOpenAgentHub
}: {
  activeTab: 'comments' | 'agent' | 'monitor'
  onTabChange: (t: 'comments' | 'agent' | 'monitor') => void
  onClose: () => void
  docId: string
  docTitle: string
  selectedText: string
  comments: DocComment[]
  onAddComment: (c: Omit<DocComment, 'id' | 'created'>) => void
  board: MonitorBoard | null
  onOpenMonitor: (group?: string) => void
  onOpenAgentHub: (prompt?: string) => void
}) {
  const [commentKind, setCommentKind] = useState<'inline' | 'document'>('inline')
  const [quoteInput, setQuoteInput] = useState('')
  const [commentText, setCommentText] = useState('')
  const [agentPrompt, setAgentPrompt] = useState('')

  const docComments = comments.filter(c => c.docId === docId)
  const effectiveQuote = selectedText.trim() || quoteInput.trim()

  const handleSubmitComment = (e: React.FormEvent) => {
    e.preventDefault()
    if (!commentText.trim()) return
    onAddComment({
      docId,
      kind: commentKind,
      quote: commentKind === 'inline' ? effectiveQuote || docTitle || '正文段落批注' : undefined,
      author: '我',
      roleTag: commentKind === 'inline' ? '笔记评论' : '文档评论',
      content: commentText.trim()
    })
    setCommentText('')
    setQuoteInput('')
  }

  const triggerAgentReview = () => {
    const targetQuote = effectiveQuote || docTitle || '当前文档核心段落'
    onAddComment({
      docId,
      kind: 'inline',
      quote: targetQuote,
      author: 'DeepSeek Harness',
      roleTag: 'Agent 笔记批注',
      content: `已结合知识库审阅「${targetQuote.slice(0, 24)}」：结构清晰，建议补充边界异常处理说明。`
    })
  }

  return (
    <aside className="companion-drawer" aria-label="跨模块协作与联动抽屉">
      <div className="companion-header">
        <div className="companion-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'comments'}
            className={`companion-tab ${activeTab === 'comments' ? 'active' : ''}`}
            onClick={() => onTabChange('comments')}
          >
            <MessageSquareText size={13} />
            <span>评论 ({docComments.length})</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'agent'}
            className={`companion-tab ${activeTab === 'agent' ? 'active' : ''}`}
            onClick={() => onTabChange('agent')}
          >
            <Bot size={13} />
            <span>Agent</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'monitor'}
            className={`companion-tab ${activeTab === 'monitor' ? 'active' : ''}`}
            onClick={() => onTabChange('monitor')}
          >
            <Activity size={13} />
            <span>监控</span>
          </button>
        </div>
        <button
          type="button"
          className="widget-icon-btn"
          aria-label="关闭联动抽屉"
          onClick={onClose}
        >
          <X size={15} />
        </button>
      </div>

      {activeTab === 'comments' && (
        <>
          <div className="companion-body">
            <div className="comment-kind-switch" role="group" aria-label="评论类型切换">
              <button
                type="button"
                className={commentKind === 'inline' ? 'active' : ''}
                onClick={() => setCommentKind('inline')}
              >
                笔记评论（黄色虚线）
              </button>
              <button
                type="button"
                className={commentKind === 'document' ? 'active' : ''}
                onClick={() => setCommentKind('document')}
              >
                文档评论（全文右侧）
              </button>
            </div>

            <button
              type="button"
              className="monitor-btn"
              style={{ width: '100%', justifyContent: 'center' }}
              onClick={triggerAgentReview}
            >
              <Sparkles size={13} />
              <span>召唤 Agent 生成黄色虚线笔记批注</span>
            </button>

            {docComments.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '28px 12px', color: 'var(--muted)', fontSize: 12 }}>
                暂无评论。可在正文中选中文字添加带黄色虚线的「笔记评论」，或直接发表「文档评论」。
              </div>
            ) : (
              docComments.map(c => (
                <div
                  key={c.id}
                  className={`comment-card ${c.kind === 'inline' ? 'inline-note' : ''}`}
                >
                  <div className="comment-meta">
                    <span className="comment-author">
                      {c.author}
                      {c.roleTag && <span className="comment-author-tag">{c.roleTag}</span>}
                    </span>
                    <span>{c.created}</span>
                  </div>
                  {c.kind === 'inline' && c.quote && (
                    <div className="comment-quote-underline">
                      <span>{c.quote}</span>
                    </div>
                  )}
                  <div>{c.content}</div>
                </div>
              ))
            )}
          </div>

          <form className="comment-composer" onSubmit={handleSubmitComment}>
            {commentKind === 'inline' && (
              <input
                style={{
                  padding: '6px 9px',
                  fontSize: 11,
                  borderRadius: 5,
                  border: '1px dashed #f59e0b',
                  background: 'rgba(245, 158, 11, 0.06)'
                }}
                placeholder="划线引用文字（选中正文将自动带入）…"
                value={selectedText || quoteInput}
                onChange={e => setQuoteInput(e.target.value)}
              />
            )}
            <textarea
              aria-label="输入评论内容"
              placeholder={
                commentKind === 'inline'
                  ? '输入笔记评论（将在文字下方呈现黄色虚线标注）…'
                  : '输入针对整篇文档的协作评论…'
              }
              value={commentText}
              onChange={e => setCommentText(e.target.value)}
            />
            <button type="submit" className="monitor-btn primary" style={{ justifyContent: 'center' }}>
              <Send size={13} />
              <span>发布{commentKind === 'inline' ? '笔记评论' : '文档评论'}</span>
            </button>
          </form>
        </>
      )}

      {activeTab === 'agent' && (
        <div className="companion-body">
          <div style={{ fontSize: 11, color: 'var(--muted)', lineHeight: 1.6 }}>
            当前知识库上下文：<strong>{docTitle || '未命名文档'}</strong>
          </div>
          {DEFAULT_AGENTS.map(ag => (
            <div key={ag.id} className="comment-card">
              <div className="comment-meta">
                <span className="comment-author">
                  {ag.name}
                  <span className="comment-author-tag">{ag.handle}</span>
                </span>
                <span style={{ color: '#3b7a43' }}>● 就绪</span>
              </div>
              <div style={{ fontSize: 11, color: 'var(--muted)' }}>{ag.specialty}</div>
              <button
                type="button"
                className="monitor-btn"
                style={{ height: 26, fontSize: 11, marginTop: 4 }}
                onClick={() =>
                  onOpenAgentHub(`${ag.handle} 请结合文档《${docTitle || '未命名文档'}》进行协作分析`)
                }
              >
                <ArrowUpRight size={12} />
                <span>在多 Agent 群聊中召唤</span>
              </button>
            </div>
          ))}
          <div style={{ marginTop: 'auto', display: 'flex', gap: 6 }}>
            <input
              style={{
                flex: 1,
                padding: '7px 10px',
                fontSize: 12,
                borderRadius: 6,
                border: '1px solid var(--line)',
                background: 'var(--page)'
              }}
              placeholder="@deepseek @doubao 协同指令…"
              value={agentPrompt}
              onChange={e => setAgentPrompt(e.target.value)}
            />
            <button
              type="button"
              className="monitor-btn primary"
              onClick={() => onOpenAgentHub(agentPrompt || `@deepseek 审阅《${docTitle || '未命名文档'}》`)}
            >
              群聊
            </button>
          </div>
        </div>
      )}

      {activeTab === 'monitor' && (
        <div className="companion-body">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 11, color: 'var(--muted)' }}>主机与 AI 订阅实时速览</span>
            <button
              type="button"
              className="monitor-btn"
              style={{ height: 26, fontSize: 11 }}
              onClick={() => onOpenMonitor('all')}
            >
              <span>打开完整画板</span>
              <ArrowUpRight size={12} />
            </button>
          </div>
          {board?.widgets.map(w => (
            <div key={w.id} className="comment-card" style={{ gap: 4 }}>
              <div className="comment-meta">
                <span className="comment-author">{w.name}</span>
                <span className={`widget-status-badge ${w.status}`}>
                  {w.unit === '¥' || w.unit === '$'
                    ? `${w.unit}${formatMetricValue(w)}`
                    : `${formatMetricValue(w)} ${w.unit}`}
                </span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <small style={{ fontSize: 10, color: 'var(--muted)' }}>{w.subtitle}</small>
                <Sparkline values={w.history} status={w.status} id={`drawer-${w.id}`} />
              </div>
            </div>
          ))}
        </div>
      )}
    </aside>
  )
}

export function AgentHubView({
  sidebar,
  onToggleSidebar,
  board,
  onOpenMonitor,
  activeDocTitle,
  initialPrompt,
  onClearInitialPrompt
}: {
  sidebar: boolean
  onToggleSidebar: () => void
  board: MonitorBoard | null
  onOpenMonitor: (group?: string) => void
  activeDocTitle: string
  initialPrompt: string
  onClearInitialPrompt: () => void
}) {
  const [mode, setMode] = useState<'relay' | 'broadcast' | 'supervisor'>('relay')
  const [input, setInput] = useState(initialPrompt || '')
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'm1',
      sender: 'Hermes Agent',
      handle: '@hermes',
      content:
        '多 Agent 聚合消息总线 (A2A Room Bus) 已就绪。已挂载本机 CLI 适配器：DeepSeek Harness、Codex、Claude Code、Hermes、豆包 Doubao CLI。支持 @点名接力、圆桌并发对比与主控委派。',
      time: '刚刚',
      handoffTo: '@deepseek'
    },
    {
      id: 'm2',
      sender: 'DeepSeek Harness',
      handle: '@deepseek',
      content:
        '已同步「数据监控」画板实时状态与「写作空间」知识库上下文。你可以在下方输入指令，或从监控卡片点击机器人图标直接发起联动诊断。',
      time: '刚刚'
    }
  ])

  React.useEffect(() => {
    if (initialPrompt) {
      setInput(initialPrompt)
      onClearInitialPrompt()
    }
  }, [initialPrompt, onClearInitialPrompt])

  const sendGroupMessage = (e: React.FormEvent) => {
    e.preventDefault()
    const text = input.trim()
    if (!text) return
    const userMsg: ChatMessage = {
      id: 'u-' + Date.now(),
      sender: '我',
      isUser: true,
      content: text,
      time: new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
    }
    const replies: ChatMessage[] = []
    if (mode === 'broadcast') {
      replies.push(
        {
          id: 'r1-' + Date.now(),
          sender: 'DeepSeek Harness',
          handle: '@deepseek',
          content: `[圆桌并发 · 深度推理] 针对「${text}」：当前主机温度与功耗处于安全区间，建议采用适配器接口分层接入并启用 max_hops=5 防止 A2A 循环。`,
          time: '刚刚'
        },
        {
          id: 'r2-' + Date.now(),
          sender: 'Claude Code',
          handle: '@claude-code',
          content: `[圆桌并发 · 代码与文档审阅] 已检索关联知识库《${activeDocTitle || '本地工作区'}》，可直接通过 --output-format stream-json 流式回传修改补丁。`,
          time: '刚刚'
        },
        {
          id: 'r3-' + Date.now(),
          sender: '豆包 Doubao CLI',
          handle: '@doubao',
          content: `[圆桌并发 · 中文总结] 已将要点整理为飞书云文档风格摘要，可随时写回写作空间评论区。`,
          time: '刚刚'
        }
      )
    } else {
      replies.push({
        id: 'r1-' + Date.now(),
        sender: 'DeepSeek Harness',
        handle: '@deepseek',
        content: `已收到指令：「${text}」。正在分析上下文并通过 A2A 协议交接给 @claude-code 与 @doubao 协同处理。`,
        time: '刚刚',
        handoffTo: '@claude-code'
      })
    }
    setMessages(prev => [...prev, userMsg, ...replies])
    setInput('')
  }

  return (
    <div className="agent-hub-page" data-testid="agent-hub-view">
      <header className="monitor-header">
        <div className="monitor-header-left">
          <button
            type="button"
            className="widget-icon-btn"
            aria-label="切换侧栏"
            onClick={onToggleSidebar}
          >
            {sidebar ? <PanelLeftClose size={18} /> : <PanelLeftOpen size={18} />}
          </button>
          <h1>多 Agent 聚合平台</h1>
          <span className="monitor-live-badge">
            <i />
            <span>A2A 消息总线 · 5 个 Agent 已挂载</span>
          </span>
        </div>
        <div className="monitor-header-actions">
          <LiveTelemetryPill board={board} onOpenMonitor={onOpenMonitor} />
          <div className="monitor-view-segmented" role="group" aria-label="群聊编排模式">
            <button
              type="button"
              className={mode === 'relay' ? 'active' : ''}
              onClick={() => setMode('relay')}
            >
              @点名接力
            </button>
            <button
              type="button"
              className={mode === 'broadcast' ? 'active' : ''}
              onClick={() => setMode('broadcast')}
            >
              圆桌并发
            </button>
            <button
              type="button"
              className={mode === 'supervisor' ? 'active' : ''}
              onClick={() => setMode('supervisor')}
            >
              主控委派
            </button>
          </div>
        </div>
      </header>

      <div className="agent-hub-body">
        <aside className="agent-roster-pane">
          <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--muted)' }}>
            已接入 CLI / Harness 节点
          </div>
          {DEFAULT_AGENTS.map(ag => (
            <button
              key={ag.id}
              type="button"
              className="agent-roster-card"
              onClick={() => setInput(prev => `${ag.handle} ${prev}`.trim() + ' ')}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
                <strong style={{ fontSize: 13 }}>{ag.name}</strong>
                <span className="comment-author-tag">{ag.handle}</span>
              </div>
              <div style={{ fontSize: 11, color: 'var(--muted)' }}>{ag.specialty}</div>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 10,
                  color: 'var(--muted)',
                  marginTop: 2
                }}
              >
                <Terminal size={11} />
                <code>{ag.command}</code>
              </div>
            </button>
          ))}
        </aside>

        <section className="agent-chat-pane">
          <div className="agent-messages-scroll">
            {messages.map(m => (
              <div key={m.id} className={`agent-msg-bubble ${m.isUser ? 'user' : ''}`}>
                <div className="comment-meta" style={{ marginBottom: 6 }}>
                  <span className="comment-author">
                    {m.sender}
                    {m.handle && <span className="comment-author-tag">{m.handle}</span>}
                    {m.handoffTo && (
                      <span className="comment-author-tag">A2A 交接 ➔ {m.handoffTo}</span>
                    )}
                  </span>
                  <span>{m.time}</span>
                </div>
                <div>{m.content}</div>
              </div>
            ))}
          </div>

          <form className="agent-composer-bar" onSubmit={sendGroupMessage}>
            <input
              aria-label="多 Agent 群聊输入框"
              placeholder="输入群聊指令，支持 @deepseek @claude-code @codex @hermes @doubao 点名接力…"
              value={input}
              onChange={e => setInput(e.target.value)}
            />
            <button type="submit" className="monitor-btn primary">
              <Send size={14} />
              <span>发送群聊</span>
            </button>
          </form>
        </section>
      </div>
    </div>
  )
}
