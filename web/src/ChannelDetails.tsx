import React, {useEffect, useRef, useState} from 'react'
import {Hash, Lock, X, Pencil, Users, UserRound, SlidersHorizontal, Archive, LogOut, Square, Trash2, ChevronRight, Plus, FolderOpen} from 'lucide-react'
import type {AgentMessage} from './agentWorkspaceApi'
import type {Agent, AgentChannel} from './AgentWorkspace'
import {MemberAvatar} from './MembersView'
import {ChannelWorkspaceField} from './ChannelWorkspaceField'

type Props = {manage:()=>void;sections?:string[]; pins?:AgentMessage[]; onJump?:(m:AgentMessage)=>void; onTraces?:()=>void; owner: {name:string; color:string}; channel: AgentChannel; agents: Agent[]; onClose: () => void; onSave: (patch: Record<string, unknown>) => Promise<boolean>; onDelete: () => void; onOpenAgent: (id: string) => void}
export function ChannelDetails({manage,sections=[],pins=[],onJump,onTraces,owner,channel:c, agents, onClose, onSave, onDelete, onOpenAgent}: Props){
 const [editing,setEditing] = useState(false), [members,setMembers] = useState(false)
 const [name,setName] = useState(c.name), [topic,setTopic] = useState(c.topic), [busy,setBusy] = useState(false)
 const [workspacePath, setWorkspacePath] = useState(c.workspacePath || '')
 const [confirm,setConfirm] = useState<'visibility'|'archive'|'leave'|'stop'|null>(null)
 const close = useRef<HTMLButtonElement>(null)
 useEffect(() => {close.current?.focus()}, [])
 const save = async (patch:Record<string,unknown>) => {setBusy(true);try{return await onSave(patch)}finally{setBusy(false)}}
 const selected = agents.filter(a => c.members.includes(a.id))
 const privateChannel = c.visibility === 'private'
 return <aside className="channel-details" data-testid="channel-settings-panel" aria-label="频道详情与设置" onKeyDown={e => {if(e.key === 'Escape'){e.stopPropagation(); if(confirm)setConfirm(null);else if(editing)setEditing(false);else onClose()}}}>
  <header><h2>{members ? '成员' : '详情'}</h2><button ref={close} title="关闭频道详情与设置" onClick={onClose}><X size={19}/></button></header>
  <div className="channel-details-scroll">
  {editing ? (
    <form className="channel-edit" onSubmit={async e => {
      e.preventDefault()
      if (!busy && await save({ name: name.trim(), topic, workspacePath: workspacePath.trim() })) setEditing(false)
    }}>
      <label>名称<input autoFocus maxLength={40} placeholder="例如 ai-research" value={name} onChange={e=>setName(e.target.value)}/></label>
      <label>描述 <small>可选</small><textarea maxLength={200} placeholder="这个频道是做什么的？" value={topic} onChange={e=>setTopic(e.target.value)}/></label>
      <ChannelWorkspaceField path={workspacePath} onChange={setWorkspacePath} />
      <small>{privateChannel ? '只有频道成员能看到。' : '工作区里的所有人都能找到并阅读。'}</small>
      <div>
        <button type="submit" disabled={busy || !name.trim() || (name.trim() === c.name && topic === c.topic && workspacePath.trim() === (c.workspacePath || ''))}>保存</button>
        <button type="button" onClick={()=>setEditing(false)}>取消</button>
      </div>
    </form>
  ) : <div className="channel-details-title" data-testid="channel-details-identity"><span className="channel-details-hash">{privateChannel?<Lock size={23}/>:<Hash size={25}/>}</span><h3 data-testid="channel-overflow-title-text">{c.name}<small data-testid="channel-overflow-visibility-badge">{privateChannel?'私密':'公开'}</small></h3><button data-testid="channel-details-edit" onClick={()=>{setName(c.name);setTopic(c.topic);setWorkspacePath(c.workspacePath || '');setEditing(true)}}><Pencil size={15}/>编辑</button></div>}
  {!editing && c.topic && <p className="channel-details-topic">{c.topic}</p>}
  {!editing && c.workspacePath && <div className="channel-workspace-summary"><FolderOpen size={17}/><div><strong>本机工作区</strong><span>{c.workspacePath}</span></div></div>}
  <section className="channel-details-card" data-testid="channel-overflow-members-card"><button className="channel-members-heading" data-testid="channel-overflow-members-entry" onClick={()=>setMembers(!members)} aria-expanded={members}><strong data-testid="channel-overflow-members-heading">成员</strong><span>{1+(c.people?.length||0)} 位人类 · {selected.length} 个 Agent</span><ChevronRight size={17}/></button><div className="channel-member-avatars" data-testid="channel-overflow-members-grid"><span className="channel-human-avatar" title={owner.name} style={{background:owner.color}} data-kind="human">{owner.name.slice(0,1).toUpperCase()}</span>{selected.map(a=><button key={a.id} title={a.name} data-kind="agent" onClick={()=>onOpenAgent(a.id)}><MemberAvatar {...a} agent/></button>)}<button data-testid="channel-overflow-members-add-tile" title="添加成员" onClick={()=>setMembers(true)}><Plus size={20}/></button></div>
  {members && <div className="channel-member-list"><div><span>{owner.name}</span><small>我 · 人类</small></div>{agents.filter(a=>!a.archived).map(a=><label key={a.id}><MemberAvatar {...a} agent/><span>{a.name}<small>@{a.handle}</small></span><input type="checkbox" aria-label={'频道成员 '+a.name} checked={c.members.includes(a.id)} disabled={busy} onChange={()=>void save({members:c.members.includes(a.id)?c.members.filter(id=>id!==a.id):[...c.members,a.id]})}/></label>)}</div>}
  </section>
  <button className="rc-traces-button" onClick={manage}>管理成员与外部协作<ChevronRight size={15}/></button>
  {!!pins.length && <section className="channel-details-card rc-pins"><h4>置顶消息</h4>{pins.map(m=>
    <button key={m.id} onClick={()=>onJump?.(m)}>{m.content}</button>)}</section>}
  {onTraces && <button className="rc-traces-button" onClick={onTraces}>决策轨迹 <ChevronRight size={15}/></button>}
  <h4><SlidersHorizontal size={15}/>频道设置</h4><section className="channel-details-card channel-visibility" data-testid="channel-settings-visibility"><div><strong>{privateChannel?'私密':'公开'}</strong><p>{privateChannel?'只有受邀成员能找到并阅读。':'工作区里的所有人都能找到并阅读。'}</p></div><button data-testid="channel-settings-visibility-action" disabled={busy} onClick={()=>setConfirm('visibility')}>{privateChannel?'设为公开':'设为私密'}</button></section>
  <section className="channel-details-card channel-preferences">
    <label>Agent 响应<select aria-label="Agent 响应" disabled={busy} value={c.wakeMode||'selective'} onChange={e=>void save({wakeMode:e.target.value})}>
      <option value="selective">按提及和职责</option><option value="mentions">仅点名</option><option value="all">全员自主判断</option>
    </select></label>
    <p>{c.wakeMode==='all'?'普通频道消息会唤醒可用成员，未被点名的成员可以保持安静。会增加模型用量。':c.wakeMode==='mentions'?'仅唤醒明确点名的 Agent。任务仍由负责人处理。':'点名优先。没有点名时，根据职责和路由匹配。'}</p>
  </section>
  <h4><UserRound size={15}/>我的偏好</h4><section className="channel-details-card channel-preferences" data-testid="channel-settings-preferences">
   <label>通知<select data-testid="channel-settings-notification-level-select" aria-label="通知" disabled={busy} value={c.notification || ''} onChange={e=>void save({notification:e.target.value})}><option value="">跟随工作区</option><option value="all">所有新消息</option><option value="mentions">仅提及我</option><option value="none">静音</option></select></label>
   <label>侧栏分区<select data-testid="channel-settings-section-select" aria-label="侧栏分区" disabled={busy} value={c.pinned?'pinned':c.section?'section:'+c.section:'channels'} onChange={e=>void save({pinned:e.target.value==='pinned',section:e.target.value.startsWith('section:')?e.target.value.slice(8):''})}><option value="channels">频道</option><option value="pinned">已置顶</option>{sections.map(s=><option key={s} value={'section:'+s}>{s}</option>)}</select></label>
   <div><span>折叠长消息</span><button data-testid="channel-settings-collapse-switch" className="channel-switch" role="switch" aria-label="折叠长消息" aria-checked={!!c.collapseLong} disabled={busy} onClick={()=>void save({collapseLong:!c.collapseLong})}><i/></button></div>
  </section>
  <div data-testid="channel-settings-manage-group" className="channel-settings-manage-group"><section className="channel-details-card channel-actions" data-testid="channel-settings-lifecycle-group"><button data-testid="channel-settings-archive-action" disabled={busy} onClick={()=>setConfirm('archive')}><Archive size={18}/>{c.archived?'取消归档':'归档频道'}</button><button data-testid="channel-overflow-leave" disabled={busy} onClick={()=>setConfirm('leave')}><LogOut size={18}/>{c.left?'重新加入频道':'离开频道'}</button><button data-testid="channel-overflow-stop-agents" disabled={busy} onClick={()=>setConfirm('stop')}><Square size={18}/>停止所有 Agent</button>{c.id!=='general' && <button data-testid="channel-settings-delete-action" className="danger" onClick={onDelete}><Trash2 size={18}/>删除频道</button>}</section></div>
   {confirm && (
     <div className="channel-action-confirm" role="alertdialog" aria-label="确认频道操作">
       <strong>
         {confirm === 'visibility'
           ? `将频道设为${privateChannel ? '公开' : '私密'}？`
           : confirm === 'archive'
           ? '更改频道归档状态？'
           : confirm === 'leave'
           ? '更改频道加入状态？'
           : '停止此频道中的所有 Agent？'}
       </strong>
       <p>
         {confirm === 'stop'
           ? '将中止此频道当前正在执行的 Agent 回复。'
           : confirm === 'archive'
           ? '聊天记录会保留，可从搜索中重新打开频道并取消归档。'
           : confirm === 'leave'
           ? '聊天记录会保留，可从搜索中重新加入。'
           : '频道的可见性将随之更新。'}
       </p>
       <button
         disabled={busy}
         onClick={async () => {
           let payload: any = { action: 'stop' }
           if (confirm === 'visibility') {
             payload = { visibility: privateChannel ? 'public' : 'private' }
           } else if (confirm === 'archive') {
             payload = { archived: !c.archived }
           } else if (confirm === 'leave') {
             payload = { left: !c.left }
           }
           const ok = await save(payload)
           if (ok) setConfirm(null)
         }}
       >
         确认
       </button>
       <button onClick={() => setConfirm(null)}>取消</button>
     </div>
   )}
  </div>
 </aside>
}
