import { MemberModal } from './MembersView'

import { ChannelWorkspaceField } from './ChannelWorkspaceField'
import { useState } from 'react'
import { Hash, Lock, X, Trash2 } from 'lucide-react'
import { type Agent, type AgentChannel } from './agentWorkspaceApi'
import { PixelAvatar } from './AgentConversation'

export function DeleteChannelModal({
  channel,
  onClose,
  onConfirm
}: {
  channel: AgentChannel
  onClose: () => void
  onConfirm: () => Promise<void>
}) {
  return (
    <div className="aw-modal-backdrop" onClick={onClose}>
      <div className="aw-modal raft-small-modal" role="dialog" aria-label="删除频道" onClick={e => e.stopPropagation()}>
        <div className="aw-modal-head">
          <strong>Delete Channel (删除频道)</strong>
          <button type="button" className="widget-icon-btn" onClick={onClose}>
            <X size={15} />
          </button>
        </div>
        <div className="aw-confirm-body">
          <p>
            即将永久删除频道 <strong>#{channel.name}</strong>，其中的全部消息、任务、文件与提醒都会被一并移除。
          </p>
          <p className="aw-muted">此操作无法撤销。若想保留历史，可改为保留频道或仅置顶其它频道。</p>
        </div>
        <div className="aw-modal-foot">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="aw-danger" onClick={() => void onConfirm()}>
            <Trash2 size={13} /> 确认删除
          </button>
        </div>
      </div>
    </div>
  )
}

export function CreateChannelModal({
  agents,
  onClose,
  onCreate
}: {
  agents: Agent[]
  onClose: () => void
  onCreate: (body: { name: string; topic: string; workspacePath: string; visibility: 'public' | 'private'; members: string[] }) => Promise<void>
}) {
  const [name, setName] = useState('')
  const [topic, setTopic] = useState('')
  const [workspacePath, setWorkspacePath] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [visibility, setVisibility] = useState<'public' | 'private'>('public')
  const [members, setMembers] = useState<string[]>(agents.map(a => a.id))

  const toggleMember = (id: string) => {
    setMembers(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]))
  }

  return (
    <div className="aw-modal-backdrop" onClick={() => { if (!busy) onClose() }}>
      <div className="aw-modal raft-dialog" role="dialog" aria-label="创建频道" onClick={e => e.stopPropagation()}>
        <div className="aw-modal-head">
          <strong>Create Channel (新建频道)</strong>
          <button type="button" className="widget-icon-btn" onClick={onClose} disabled={busy}>
            <X size={15} />
          </button>
        </div>
        <form
          className="raft-dialog-form"
          onSubmit={async e => {
            e.preventDefault()
            if (!name.trim() || busy) return
            setError('')
            setBusy(true)
            try {
              await onCreate({ name: name.trim(), topic: topic.trim(), workspacePath: workspacePath.trim(), visibility, members })
            } catch (error) {
              setError((error as Error).message)
            } finally {
              setBusy(false)
            }
          }}
        >
          <label className="aw-field">
            <span>Name *</span>
            <input
              autoFocus
              aria-label="频道名称"
              placeholder="例如：roadmap 或 架构评审"
              value={name}
              onChange={e => setName(e.target.value)}
            />
          </label>
          <ChannelWorkspaceField path={workspacePath} onChange={setWorkspacePath} />
          <label className="aw-field">
            <span>Description (optional)</span>
            <textarea
              rows={2}
              placeholder="描述该频道的讨论主题与分工范围…"
              value={topic}
              onChange={e => setTopic(e.target.value)}
            />
          </label>
          <div className="aw-field">
            <span>Visibility</span>
            <div className="raft-vis-toggle">
              <button
                type="button"
                className={visibility === 'public' ? 'active' : ''}
                onClick={() => setVisibility('public')}
              >
                <Hash size={13} /> Public (公开频道)
              </button>
              <button
                type="button"
                className={visibility === 'private' ? 'active' : ''}
                onClick={() => setVisibility('private')}
              >
                <Lock size={13} /> Private (私有频道)
              </button>
            </div>
          </div>
          <div className="aw-field">
            <span>Members (选择加入此频道的 Agent 队友)</span>
            <div className="raft-member-checklist">
              {agents.map(a => (
                <label key={a.id} className="raft-member-check-row">
                  <input type="checkbox" checked={members.includes(a.id)} onChange={() => toggleMember(a.id)} />
                  <PixelAvatar color={a.color} name={a.name} isAgent small />
                  <strong>{a.name}</strong>
                  <span>@{a.handle}</span>
                </label>
              ))}
            </div>
          </div>
          <div className="aw-modal-foot">
            <button type="button" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="raft-pink-cta" disabled={!name.trim() || busy}>
              Create Channel
            </button>
          </div>
          {error && <p className="channel-workspace-error" role="alert">{error}</p>}
        </form>
      </div>
    </div>
  )
}

/* ============================================================================
 * 1:1 Raft Create Agent Modal (01-agent-basics-create-agent-dialog.png)
 * ========================================================================== */

export function RecallMessageDialog({ root, onClose, onConfirm }: {
  root: boolean
  onClose: () => void
  onConfirm: () => Promise<boolean>
}) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  return (
    <MemberModal title="撤回消息" onClose={() => { if (!busy) onClose() }}>
      <div className="members-modal-body">
        <p>{root ? '原文会隐藏，这条消息发起的未完成任务会关闭。' : '原文会隐藏。如果关联任务仍在执行，任务会暂停，方便补充更正。'}</p>
        <p>已经执行的操作需要单独处理。</p>
        {failed && <p role="alert" className="members-error">撤回失败，请重试。</p>}
      </div>
      <footer>
        <button type="button" disabled={busy} onClick={onClose}>取消</button>
        <button type="button" disabled={busy} onClick={async () => {
          setBusy(true)
          setFailed(!(await onConfirm()))
          setBusy(false)
        }}>{busy ? '正在撤回…' : '确认撤回'}</button>
      </footer>
    </MemberModal>
  )
}
