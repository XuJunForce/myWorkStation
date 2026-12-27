import React, { useEffect, useState } from 'react'
import {
  MessageSquareText,
  Bot,
  Activity,
  Sparkles,
  Send,
  X,
  ArrowUpRight,
  Inbox
} from 'lucide-react'
import {
  type MonitorBoard,
  formatMetricValue,
  Sparkline
} from './MonitorView'
import {
  AgentHubView,
  fetchAgents,
  ingestToAgentInbox,
  type Agent
} from './AgentWorkspace'

export { AgentHubView, ingestToAgentInbox }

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
    id: 'deepseek',
    name: 'DeepSeek Harness',
    handle: '@deepseek',
    adapter: 'DeepSeek Harness',
    command: 'dsh headless --permission-mode read-only',
    specialty: '深度推理、架构评审与系统指标诊断',
    status: 'ready'
  },
  {
    id: 'claude-code',
    name: 'Claude Code',
    handle: '@claude-code',
    adapter: 'CLI Stream JSON',
    command: 'claude -p --output-format text',
    specialty: '代码重构、长文档结构化批注与方案设计',
    status: 'ready'
  },
  {
    id: 'codex',
    name: 'Codex CLI',
    handle: '@codex',
    adapter: 'ACP / Stdio Wrapper',
    command: 'codex exec --sandbox read-only',
    specialty: '自动化脚本验证、单元测试与补丁生成',
    status: 'ready'
  },
  {
    id: 'hermes',
    name: 'Hermes Agent',
    handle: '@hermes',
    adapter: 'A2A Message Bus',
    command: 'hermes-agent --query',
    specialty: '多跳任务路由、跨知识库检索与汇总',
    status: 'ready'
  },
  {
    id: 'doubao',
    name: '豆包 Doubao CLI',
    handle: '@doubao',
    adapter: 'Volcengine CLI Adapter',
    command: 'doubao -p --permission-mode ask_always',
    specialty: '中文写作润色、飞书文档风格校对与摘要',
    status: 'ready'
  }
]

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
  const [liveAgents, setLiveAgents] = useState<Agent[] | null>(null)
  const [routedNotice, setRoutedNotice] = useState('')

  useEffect(() => {
    if (activeTab === 'agent') {
      void fetchAgents().then(setLiveAgents).catch(() => {})
    }
  }, [activeTab])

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

  const sendCommentToInbox = async (c: DocComment) => {
    try {
      await ingestToAgentInbox({
        source: 'doc_comment',
        title: `${docTitle || '未命名文档'} · ${c.roleTag || '评论'}`,
        body: c.quote ? `引用：「${c.quote}」\n评论：${c.content}` : c.content,
        ref: docTitle || docId
      })
      setRoutedNotice('已投递到 Agent 收件箱')
      setTimeout(() => setRoutedNotice(''), 2500)
    } catch {}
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

      {routedNotice && (
        <div style={{ padding: '6px 12px', fontSize: 11, color: '#16a34a', background: 'rgba(22, 163, 74, 0.1)' }}>
          {routedNotice}
        </div>
      )}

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
                  <button
                    type="button"
                    className="monitor-btn"
                    style={{ height: 24, fontSize: 11, marginTop: 4 }}
                    onClick={() => void sendCommentToInbox(c)}
                  >
                    <Inbox size={11} />
                    <span>投递到 Agent 收件箱</span>
                  </button>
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
          {(liveAgents
            ? liveAgents.map(a => ({
                id: a.id,
                name: a.name,
                handle: '@' + a.handle,
                specialty: a.specialty,
                statusText: !a.enabled ? '已停用' : a.status === 'working' ? '● 执行中' : '● 就绪',
                memoryCount: a.memory.length
              }))
            : DEFAULT_AGENTS.map(a => ({
                id: a.id,
                name: a.name,
                handle: a.handle,
                specialty: a.specialty,
                statusText: '● 就绪',
                memoryCount: 0
              }))
          ).map(ag => (
            <div key={ag.id} className="comment-card">
              <div className="comment-meta">
                <span className="comment-author">
                  {ag.name}
                  <span className="comment-author-tag">{ag.handle}</span>
                </span>
                <span style={{ color: '#3b7a43' }}>{ag.statusText}</span>
              </div>
              <div style={{ fontSize: 11, color: 'var(--muted)' }}>
                {ag.specialty}
                {ag.memoryCount > 0 ? ` · 记忆 ${ag.memoryCount} 条` : ''}
              </div>
              <button
                type="button"
                className="monitor-btn"
                style={{ height: 26, fontSize: 11, marginTop: 4 }}
                onClick={() =>
                  onOpenAgentHub(`${ag.handle} 请结合文档《${docTitle || '未命名文档'}》进行协作分析`)
                }
              >
                <ArrowUpRight size={12} />
                <span>在 Agent 工作区召唤</span>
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
              工作区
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
