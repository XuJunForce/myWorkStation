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
  compact, sections=[],
  agents,
  onClose,
  onCreate
}: {
  compact?: boolean
  sections?: string[]
  agents: Agent[]
  onClose: () => void
  onCreate: (body: { section?: string; pinned?: boolean; name: string; topic: string; workspacePath: string; visibility: 'public' | 'private'; members: string[] }) => Promise<void>
}) {
  const [name, setName] = useState('')
  const [topic, setTopic] = useState('')
  const [workspacePath, setWorkspacePath] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [visibility, setVisibility] = useState<'public' | 'private'>('public')
  const [members, setMembers] = useState<string[]>(compact?[]:agents.filter(a=>!a.archived).map(a => a.id))
  const [next,setNext] = useState(false)
  const [query,setQuery] = useState('')
  const [section,setSection] = useState('')
  const heading = next ? '向 #'+name.trim()+' 添加成员' : '创建频道'

  const toggleMember = (id: string) => {
    setMembers(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]))
  }

  return (
    <div className="aw-modal-backdrop" onClick={() => { if (!busy) onClose() }}>
      <div className="aw-modal raft-dialog" role="dialog" aria-modal="true" aria-label={heading} onKeyDown={e=>{if(e.key==='Escape'&&!busy)onClose()}} onClick={e => e.stopPropagation()}>
        <div className="aw-modal-head">
          <strong>{compact?heading:"Create Channel (新建频道)"}</strong>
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
            if (compact && !next) {
              if (workspacePath.trim() && !workspacePath.trim().startsWith('/')) {setError('请选择本机绝对路径');return}
              setNext(true)
              return
            }
            setBusy(true)
            try {
              await onCreate({ name: name.trim(), topic: topic.trim(), workspacePath: workspacePath.trim(), visibility, members, pinned: section==='pinned', section: section.startsWith('custom:') ? section.slice(7) : '' })
            } catch (error) {
              setError((error as Error).message)
            } finally {
              setBusy(false)
            }
          }}
        >
          {!next && <>
          <label className="aw-field">
            <span>{compact?'名称':'Name *'}</span>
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
            <span>{compact?'描述（可选）':'Description (optional)'}</span>
            <textarea
              rows={2}
              placeholder="描述该频道的讨论主题与分工范围…"
              value={topic}
              onChange={e => setTopic(e.target.value)}
            />
          </label>
          <div className="aw-field">
            <span>{compact?"可见性":"Visibility"}</span>
            <div className="raft-vis-toggle">
              <button
                type="button"
                className={visibility === 'public' ? 'active' : ''}
                aria-pressed={visibility==='public'} onClick={() => setVisibility('public')}
              >
                <Hash size={13} /> {compact?'公开':'Public (公开频道)'}
              </button>
              <button
                type="button"
                className={visibility === 'private' ? 'active' : ''}
                aria-pressed={visibility==='private'} onClick={() => {if(visibility!=='private')setMembers([]);setVisibility('private')}}
              >
                <Lock size={13} /> {compact?'私密':'Private (私有频道)'}
              </button>
            </div>
          </div>
          {compact && <label className="aw-field"><span>放在侧栏</span>
            <select value={section} onChange={e => setSection(e.target.value)}><option value="">频道</option><option value="pinned">已置顶</option>
              {sections.map(s => <option key={s} value={'custom:'+s}>{s}</option>)}</select></label>}
          </>}
          {(!compact||next) && <div className="aw-field">
            <span>{compact?'成员（可选）':'Members (选择加入此频道的 Agent 队友)'}</span>
            {compact && <input type="search" aria-label="搜索成员" autoFocus value={query} onChange={e=>setQuery(e.target.value)} placeholder="搜索成员"/>}
            <div className="raft-member-checklist">
              {agents.filter(a=>!a.archived && (a.name+' @'+a.handle).toLowerCase().includes(query.toLowerCase())).map(a => (
                <label key={a.id} className="raft-member-check-row">
                  <input type="checkbox" aria-label={a.name} checked={members.includes(a.id)} onChange={() => toggleMember(a.id)} />
                  <PixelAvatar color={a.color} name={a.name} isAgent small />
                  <strong>{a.name}</strong>
                  <span>@{a.handle}</span>
                </label>
              ))}
            </div>
            {compact && <small>{visibility==='private'?'私密频道':'公开频道'} · {members.length?'已选 '+members.length+' 个 Agent':'暂不添加 Agent'}</small>}
          </div>}
          <div className="aw-modal-foot">
            <button type="button" onClick={() => next?setNext(false):onClose()} disabled={busy}>
              {compact?(next?'返回':'取消'):'Cancel'}
            </button>
            <button type="submit" className="raft-pink-cta" disabled={!name.trim() || busy}>
              {compact?(next?'创建':'下一步'):'Create Channel'}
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
