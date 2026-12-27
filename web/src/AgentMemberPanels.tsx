import { AgentApplicationsAccess } from './ApplicationCenter'
import { ComputerFacts, useFleet } from './ComputerControls'
import { useEffect, useRef, useState } from 'react'
import { Plus, X, MessageSquare, Trash2, Check, FileText, Archive, RotateCcw, Square, Play, Copy, Pencil, Dices, ChevronDown } from 'lucide-react'
import { type Agent, type AgentReminder, type AgentTrace, type ComputerInfo } from './agentWorkspaceApi'
import { RuntimeConfigurationFields, emptyRuntimeConfiguration, runtimeConfigurationBody } from './RuntimeConfigurationFields'
import { RuntimeModal, MemberModal, MemberAvatar, AvatarEditor, MemberSkills, runtimeName } from './MembersView'
import { agentPresence } from './agentPresence'
import { ACTION_LABEL, hhmm } from './agentWorkspaceLabels'
import { PixelAvatar } from './AgentConversation'
import { PaneSeparator } from './AgentPaneLayout'
import { ProfileActivity, ProfileChat, ProfileHeader, ProfileOverview, ProfileUsage, type ProfileDrawer, type ProfileTab } from './AgentProfileDrawer'

export function AgentDetailContent({
  drawer,
  panel,
  agent,
  ownerName,
  computer,
  reminders,
  traces,
  onOpenDM,
  onSave,
  onLifecycle,
  onAddMemory,
  onDeleteMemory,
  channelNames,
  onDelete
}: {
  drawer?: ProfileDrawer
  panel?: { tab: ProfileTab; select: (tab:ProfileTab) => void }
  agent: Agent
  ownerName: string
  computer?: ComputerInfo
  reminders: AgentReminder[]
  traces: AgentTrace[]
  onOpenDM: () => void
  onSave: (body: unknown) => Promise<boolean>
  onLifecycle: (body: unknown) => Promise<boolean>
  onAddMemory: (content: string) => Promise<boolean>
  onDeleteMemory: (mid: string) => Promise<boolean>
  channelNames: Map<string, { name:string;isDm?:boolean }>
  onDelete: (workspace: 'keep' | 'delete' | 'remove') => Promise<boolean>
}) {
  const [localTab, setLocalTab] = useState<ProfileTab>('profile')
  const subTab = panel?.tab ?? localTab
  const setSubTab = panel?.select ?? setLocalTab
  const [specialty, setSpecialty] = useState(agent.specialty)
  const [editingField,setEditingField]=useState<'name'|'description'|null>(null)
  const [fieldDraft,setFieldDraft]=useState('')
  const [runtimeModal,setRuntimeModal]=useState(false)
  const [copiedDiagnostic,setCopiedDiagnostic]=useState(false)
 const [avatarOpen,setAvatarOpen]=useState(false)

  const [persona, setPersona] = useState(agent.persona)
  const [runtime, setRuntime] = useState(agent.runtime)
  const [model, setModel] = useState(agent.model || agent.runtime)
  const [mem, setMem] = useState('')
  const [selectedFile, setSelectedFile] = useState<string>('MEMORY.md')
  const [memoryMdDraft, setMemoryMdDraft] = useState(agent.memoryMd || '')
  const [noteDraft, setNoteDraft] = useState('')
  const [newNotePath, setNewNotePath] = useState('')
  const [creatingNote, setCreatingNote] = useState(false)
  const [rawMode, setRawMode] = useState(false)
  const [resetModal, setResetModal] = useState(false)
  const [resetKind, setResetKind] = useState<'restart' | 'reset_session' | 'full_reset'>('restart')
  const [deleteModal, setDeleteModal] = useState(false)
  const [removeModal, setRemoveModal] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [archiveWorkspace, setArchiveWorkspace] = useState<'keep' | 'delete'>('keep')

  useEffect(() => {
    setSpecialty(agent.specialty)
    setPersona(agent.persona)
    setRuntime(agent.runtime)
    setModel(agent.model || agent.runtime)
    setMemoryMdDraft(agent.memoryMd || '')
    if (selectedFile !== 'MEMORY.md') {
      setNoteDraft(agent.notes?.[selectedFile] || '')
    }
  }, [agent, selectedFile])

  const noteFiles = Object.keys(agent.notes || {})

  const actions=(
        <div className="raft-agent-top-actions">
          <button type="button" className="raft-tool-btn" title="发私信 (DM)" onClick={onOpenDM}>
            <MessageSquare size={14} /> 私信
          </button>
          {agent.status === 'working' && (
            <button
              type="button"
              className="raft-tool-btn warn"
              title="停止当前轮次 (Stop Current Turn)"
              onClick={() => void onLifecycle({ action: 'stop_turn' })}
            >
              <Square size={13} /> 停止当前轮次
            </button>
          )}
          {agent.archived ? (
            <>
              <span className="raft-tag-status stopped" title="该 Agent 已归档，档案与消息只读 (Archived)">
                ⚪ 已归档 (Archived)
              </span>
              <button
                type="button"
                className="raft-tool-btn"
                title="取消归档并恢复 Agent (Unarchive)"
                onClick={() => void onLifecycle({ action: 'unarchive' })}
              >
                <RotateCcw size={13} /> 取消归档
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="raft-tool-btn"
                title={agent.enabled ? '停止 Agent (Stop Agent)' : '启动 Agent (Start Agent)'}
                onClick={() => void onLifecycle({ action: agent.enabled ? 'stop' : 'start' })}
              >
                {agent.enabled ? <Square size={13} /> : <Play size={13} />}
                {agent.enabled ? '停止' : '启动'}
              </button>
              <button
                type="button"
                className="raft-tool-btn"
                title="重启或重置 Agent (Restart or Reset)"
                onClick={() => setResetModal(true)}
              >
                <RotateCcw size={13} /> 重启/重置
              </button>
              <button
                type="button"
                className="raft-tool-btn warn"
                title="归档 Agent (Archive Agent)"
                onClick={() => {
                  setArchiveWorkspace('keep')
                  setDeleteModal(true)
                }}
              >
                <Archive size={13} /> 归档
              </button>
            </>
          )}
          <button type="button" className="raft-tool-btn warn" aria-label="删除 Agent" onClick={() => setRemoveModal(true)}><Trash2 size={13}/>删除</button>
        </div>
  )
  return (
    <div className="raft-agent-detail-wrap">
      {drawer ? <ProfileHeader agent={agent} drawer={drawer} tab={subTab} select={setSubTab} onOpenDM={onOpenDM} actions={actions}/> : <>
      <div className="raft-agent-top-bar">
        <div className="raft-agent-top-id">
          <PixelAvatar color={agent.color} name={agent.name} avatarStyle={agent.avatarStyle} avatarUrl={agent.avatarUrl} isAgent status={agent.archived || !agent.enabled ? 'stopped' : agent.status} />
          <div>
            <strong>{agent.name}</strong>
            <span>@{agent.handle}</span>
          </div>
        </div>
        {actions}
      </div>


      <div className="raft-subtabs" aria-label="Agent 资料">
        {([['profile','资料'],['activity','动态'],['usage','用量'],['chat','聊天'],['reminders','提醒'],['workspace','Workspace (工作区文件)'],['apps','应用']] as const).map(([id,label])=><button key={id} type="button" className={`raft-subtab ${subTab===id?'active':''}`} onClick={()=>setSubTab(id)}>{label}</button>)}
      </div>
      </>}
      {subTab === 'profile' && <div className={'members-agent-profile'+(drawer?' rc-drawer-body':'')}>
        {drawer ? <ProfileOverview agent={agent} computer={computer} traces={traces} drawer={drawer} select={setSubTab} save={onSave}
          edit={field=>{
            if (field==='avatar') setAvatarOpen(true)
            else if (field==='runtime') setRuntimeModal(true)
            else { setEditingField(field); setFieldDraft(field==='description'?agent.specialty:agent.name) }
          }}/> : <>
        <div className="members-agent-identity">
          <button className="members-avatar-change" aria-label="更换头像" disabled={agent.archived} onClick={()=>setAvatarOpen(true)}><span className="members-avatar-large"><MemberAvatar agent color={agent.color} name={agent.name} avatarStyle={agent.avatarStyle} avatarUrl={agent.avatarUrl} external={agent.runtime==='external'}/></span></button>
          <h2>{agent.name} {!agent.archived&&<button aria-label="编辑显示名称" onClick={()=>{setEditingField('name');setFieldDraft(agent.name)}}><Pencil size={14}/></button>}</h2>
          <p>@{agent.handle}</p><p>Agent · {runtimeName(agent.runtime)}</p>
          <span className="members-agent-state">{agentPresence(agent).text}</span>
        </div>
        <section><h3>描述 {!agent.archived&&<button aria-label="编辑描述" onClick={()=>{setEditingField('description');setFieldDraft(agent.specialty)}}><Pencil size={14}/></button>}</h3><p>{agent.specialty || '没有描述'}</p></section>
        <section><h3>信息</h3><dl><dt>角色</dt><dd><select aria-label="编辑角色" disabled={agent.archived} value={agent.role||'Member'} onChange={e=>void onSave({role:e.target.value})}><option value="Member">成员</option><option value="Admin">管理员</option></select></dd><ComputerFacts agent={agent} computer={computer}/><dt>创建时间</dt><dd>{agent.created?new Date(agent.created).toLocaleDateString('zh-CN'):'—'}</dd><dt>创建者</dt><dd>{agent.creator && agent.creator !== 'user' ? agent.creator : ownerName}</dd></dl></section>
        {agent.runtime!=='external'&&<section><h3>运行时配置 {!agent.archived&&<button aria-label="编辑运行时配置" onClick={()=>setRuntimeModal(true)}><Pencil size={14}/></button>}</h3><dl><dt>运行时</dt><dd>{runtimeName(agent.runtime)}</dd><dt>模型</dt><dd>{agent.model||'默认'}</dd><dt>推理强度</dt><dd>{agent.reasoning||'默认'}</dd><dt>模式</dt><dd>{agent.fastMode?'快速':'默认'}</dd></dl></section>}
        </>}
        {agent.runtime!=='external'&&<MemberSkills agentId={agent.id}/>}
        <section>
          <h3>长期记忆与偏好</h3>
          <form
            className="aw-memory-form"
            onSubmit={async e => {
              e.preventDefault()
              if (!mem.trim()) return
              if (await onAddMemory(mem.trim())) {
                setMem('')
              }
            }}
          >
            <input
              placeholder="新增长期记忆..."
              value={mem}
              onChange={e => setMem(e.target.value)}
            />
            <button type="submit" className="aw-primary" disabled={!mem.trim()}>
              记住
            </button>
          </form>
          <ul className="aw-memory-list">
            {(!agent.memory || agent.memory.length === 0) && !agent.memoryMd && <li className="aw-muted">暂无长期记忆。</li>}
            {(agent.memory || []).map(m => (
              <li key={m.id}>
                <span className={`aw-mem-src ${m.source}`}>{m.source === 'human' ? '用户录入' : m.source === 'feedback' ? '反馈' : 'Agent 沉淀'}</span>
                <span className="aw-mem-text">{m.content}</span>
                <button type="button" onClick={() => void onDeleteMemory(m.id)} title="删除记忆">
                  <Trash2 size={12} />
                </button>
              </li>
            ))}
            {agent.memoryMd && (!agent.memory || !agent.memory.some(m => m.content === agent.memoryMd)) && (
              <li>
                <span className="aw-mem-src human">工作区记忆</span>
                <span className="aw-mem-text">{agent.memoryMd}</span>
              </li>
            )}
          </ul>
        </section>
        <section><h3>操作</h3><div className="members-agent-operations">
         {agent.archived?<button onClick={()=>void onLifecycle({action:'unarchive'})}><RotateCcw size={14}/>取消归档</button>:<><button onClick={()=>void onLifecycle({action:agent.enabled?'stop':'start'})}>{agent.enabled?<Square size={14}/>:<Play size={14}/>} {agent.enabled?'停止 Agent':'启动 Agent'}</button>{agent.runtime!=='external'&&<button onClick={()=>setResetModal(true)}><RotateCcw size={14}/>重启 / 重置</button>}</>}
         <button onClick={async()=>{await navigator.clipboard.writeText(JSON.stringify({id:agent.id,runtime:agent.runtime,model:agent.model,status:agent.status,computer:agent.workerId?agent.computer:computer?.name},null,2));setCopiedDiagnostic(true)}}><Copy size={14}/>{copiedDiagnostic?'已复制':'复制诊断信息'}</button>
         {!agent.archived&&<button onClick={()=>{setArchiveWorkspace('keep');setDeleteModal(true)}}><Archive size={14}/>归档 Agent</button>}
         <button className="agent-delete-action" onClick={()=>setRemoveModal(true)}><Trash2 size={14}/>删除 Agent</button>
        </div></section>
      </div>}
      {subTab==='usage' && <ProfileUsage agent={agent} traces={traces}/>}
      {drawer && subTab==='activity' && <ProfileActivity agent={agent} drawer={drawer} traces={traces}/>}
      {drawer && subTab==='chat' && <ProfileChat agent={agent} drawer={drawer} open={onOpenDM}/>}
      {!drawer && subTab==='chat'&&<div className="members-empty"><MessageSquare size={30}/><p>打开私信，查看与 {agent.name} 的聊天。</p><button onClick={onOpenDM}>私信</button></div>}
      {subTab==='apps' && (agent.runtime==='external'
        ? <div className="members-empty"><p>此 Agent 的技能由外部运行时管理</p></div>
        : <div className={'members-agent-profile'+(drawer?' rc-drawer-body':'')}><AgentApplicationsAccess agent={agent}/><MemberSkills agentId={agent.id}/></div>)}
      {editingField&&<MemberModal title={editingField==='name'?'编辑显示名称':'编辑描述'} onClose={()=>setEditingField(null)}><form onSubmit={async e=>{e.preventDefault();if(await onSave(editingField==='name'?{name:fieldDraft}:{specialty:fieldDraft}))setEditingField(null)}}><div className="members-modal-body"><textarea aria-label={editingField==='name'?'显示名称':'描述'} maxLength={editingField==='name'?40:3000} value={fieldDraft} onChange={e=>setFieldDraft(e.target.value)}/></div><footer><button type="button" onClick={()=>setEditingField(null)}>取消</button><button className="members-primary" disabled={editingField==='name'&&!fieldDraft.trim()}>保存</button></footer></form></MemberModal>}
      {avatarOpen&&<AvatarEditor avatarStyle={agent.avatarStyle} avatarUrl={agent.avatarUrl} onClose={()=>setAvatarOpen(false)} onSave={async body=>{if(await onSave(body))setAvatarOpen(false);else throw new Error('保存失败')}}/>}
      {runtimeModal&&<RuntimeModal agent={agent} computer={computer} onClose={()=>setRuntimeModal(false)} onSave={async body=>{if(await onSave(body))setRuntimeModal(false);else throw new Error('保存失败，请重试')}}/>}

      {/* 1:1 Raft Workspace File Tree & MEMORY.md Viewer (05-workspace-file-tree.png) */}
      {subTab === 'workspace' && (
        <div className="raft-workspace-explorer">
          <div className="raft-ws-path">
            <code>{agent.name} / 工作区</code>
          </div>
          <div className="raft-ws-split">
            <div className="raft-ws-tree">
              <div className="raft-ws-tree-head" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span>Workspace</span>
                {!agent.archived && (
                  <button
                    type="button"
                    className="widget-icon-btn"
                    title="新建工作区文件"
                    aria-label="新建工作区文件"
                    onClick={() => {
                      setCreatingNote(v => !v)
                      setNewNotePath('notes/new-note.md')
                    }}
                  >
                    <Plus size={12} />
                  </button>
                )}
              </div>
              {creatingNote && (
                <form
                  className="aw-inline-form"
                  onSubmit={async e => {
                    e.preventDefault()
                    const p = newNotePath.trim()
                    if (!p) return
                    if (await onLifecycle({ action: 'save_note', path: p, content: `# ${p}\n` })) {
                      setSelectedFile(p)
                      setNoteDraft(`# ${p}\n`)
                      setCreatingNote(false)
                      setNewNotePath('')
                    }
                  }}
                >
                  <input
                    autoFocus
                    aria-label="新工作区文件路径"
                    placeholder="notes/example.md"
                    value={newNotePath}
                    onChange={e => setNewNotePath(e.target.value)}
                    onKeyDown={e => e.key === 'Escape' && setCreatingNote(false)}
                  />
                </form>
              )}
              <button
                type="button"
                className={`raft-ws-file ${selectedFile === 'MEMORY.md' ? 'active' : ''}`}
                onClick={() => setSelectedFile('MEMORY.md')}
              >
                <FileText size={13} /> MEMORY.md
              </button>
              {noteFiles.map(path => (
                <button
                  key={path}
                  type="button"
                  className={`raft-ws-file ${selectedFile === path ? 'active' : ''}`}
                  onClick={() => {
                    setSelectedFile(path)
                    setNoteDraft(agent.notes?.[path] || '')
                  }}
                >
                  <FileText size={13} /> {path}
                </button>
              ))}
            </div>
            <div className="raft-ws-viewer">
              <div className="raft-ws-viewer-head">
                <strong>{selectedFile}</strong>
                <div className="raft-view-toggle">
                  {selectedFile !== 'MEMORY.md' && !agent.archived && (
                    <button
                      type="button"
                      title="删除此文件"
                      aria-label={`删除 ${selectedFile}`}
                      onClick={async () => {
                        if (await onLifecycle({ action: 'delete_note', path: selectedFile })) {
                          setSelectedFile('MEMORY.md')
                        }
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                  <button type="button" className={rawMode ? 'active' : ''} onClick={() => setRawMode(true)}>
                    Raw (编辑)
                  </button>
                  <button type="button" className={!rawMode ? 'active' : ''} onClick={() => setRawMode(false)}>
                    Preview (预览)
                  </button>
                </div>
              </div>
              {selectedFile === 'MEMORY.md' ? (
                rawMode ? (
                  <div className="raft-ws-editor">
                    <textarea rows={10} value={memoryMdDraft} onChange={e => setMemoryMdDraft(e.target.value)} />
                    <button
                      type="button"
                      className="aw-primary"
                      onClick={() => {
                        void onLifecycle({ action: 'update_memory_md', memoryMd: memoryMdDraft })
                        setRawMode(false)
                      }}
                    >
                      保存 MEMORY.md
                    </button>
                  </div>
                ) : (
                  <pre className="raft-ws-preview">{memoryMdDraft}</pre>
                )
              ) : rawMode ? (
                <div className="raft-ws-editor">
                  <textarea rows={10} value={noteDraft} onChange={e => setNoteDraft(e.target.value)} />
                  <button
                    type="button"
                    className="aw-primary"
                    onClick={() => {
                      void onLifecycle({ action: 'save_note', path: selectedFile, content: noteDraft })
                      setRawMode(false)
                    }}
                  >
                    保存 {selectedFile}
                  </button>
                </div>
              ) : (
                <pre className="raft-ws-preview">{agent.notes?.[selectedFile] || ''}</pre>
              )}
            </div>
          </div>
        </div>
      )}

      {subTab === 'reminders' && <section className="raft-profile-scroll rc-reminders" aria-label="提醒列表">
        <p>请在需要跟进的消息列里告诉 {agent.name} 何时提醒，修改和取消也在原对话中进行。</p>
        {!reminders.length && <p className="aw-muted">暂无提醒</p>}
        {[...reminders].sort((a,b)=>Number(b.status==='active')-Number(a.status==='active') || (a.nextAt||'').localeCompare(b.nextAt||'')).map(rem=>{
          const ch=channelNames.get(rem.channel)
          const href='/agents/'+(ch?.isDm?'dm/'+encodeURIComponent(rem.channel.slice(3)):'channel/'+encodeURIComponent(rem.channel))
          const params=new URLSearchParams()
          if(rem.discussion)params.set('task',rem.discussion)
          else if(rem.thread)params.set('thread',rem.channel+':'+rem.thread)
          if(rem.anchor)params.set('msg',rem.anchor)
          return <article key={rem.id}>
            <div><b>{rem.schedule}</b> · {({active:'已安排',fired:'已触发',canceled:'已取消',invalid:'已失效'})[rem.status]}</div>
            <p>{rem.note}</p>
            {rem.status==='active'&&rem.nextAt&&<time dateTime={rem.nextAt}>{new Date(rem.nextAt).toLocaleString('zh-CN')}</time>}
            {ch&&<a href={href+'?'+params}>{ch.isDm?'@':'#'}{ch.name}{rem.discussion?' · 任务讨论':rem.thread?' · 原消息列':''} ↗</a>}
          </article>
        })}
      </section>}

      {!drawer && subTab === 'activity' && (
        <div className="raft-profile-scroll">
          <ul className="aw-memory-list">
            {traces.length === 0 && <li className="aw-muted">暂无执行轨迹记录。</li>}
            {[...traces].reverse().map(tr => (
              <li key={tr.id}>
                <span className="aw-mem-src human">{ACTION_LABEL[tr.action] || tr.action}</span>
                <span className="aw-mem-text">
                  {tr.reason} {tr.output ? `· ${tr.output}` : ''}
                </span>
                <small className="aw-muted">{hhmm(tr.created)}</small>
              </li>
            ))}
          </ul>
        </div>
      )}


      {resetModal&&<MemberModal title={'重新启动或重置 '+agent.name} onClose={()=>setResetModal(false)}><div className="members-modal-body"><div className="members-reset-options" role="radiogroup" aria-label={'重新启动或重置 '+agent.name}>{([
       ['restart','重新启动','停止并重新启动 Agent 进程，保留运行时会话和工作区文件。'],
       ['reset_session','重置会话并重启','清除运行时会话并重启。工作区文件（MEMORY.md、notes/）会保留。'],
       ['full_reset','完全重置并重启','清除运行时会话，删除所有工作区文件，并从零开始重启。']
      ] as const).map(([id,label,hint])=><label key={id}><input type="radio" name="reset-kind" checked={resetKind===id} onChange={()=>setResetKind(id)}/><span><strong>{label}</strong><small>{hint}</small></span></label>)}</div></div><footer><button onClick={()=>setResetModal(false)}>取消</button><button className="members-primary" onClick={async()=>{if(await onLifecycle({action:resetKind}))setResetModal(false)}}>重新启动</button></footer></MemberModal>}
      {removeModal&&<MemberModal title="删除 Agent" onClose={()=>{if(!removing)setRemoveModal(false)}}><div className="members-modal-body"><p>确定删除 <strong>{agent.name}</strong> 吗？</p><p>它将停止工作，并从成员列表和计算机中移除。配置、记忆、工作区及提醒会被删除；未完成任务会解除指派。</p><p>历史消息与作者署名保留。此操作无法撤销。</p></div><footer><button disabled={removing} onClick={()=>setRemoveModal(false)}>取消</button><button className="members-primary agent-delete-confirm" disabled={removing} onClick={async()=>{if(removing)return;setRemoving(true);try{if(await onDelete('remove'))setRemoveModal(false)}finally{setRemoving(false)}}}>{removing?'正在删除…':'确认删除'}</button></footer></MemberModal>}
      {deleteModal&&<MemberModal title="归档 Agent" onClose={()=>setDeleteModal(false)}><div className="members-modal-body"><p>归档 {agent.name} 后，它会停止工作并取消其提醒。其档案与消息保持可见（只读）。</p><div className="members-reset-options" role="radiogroup" aria-label="工作区处理方式"><label><input type="radio" name="archive-workspace" checked={archiveWorkspace==='keep'} onChange={()=>setArchiveWorkspace('keep')}/><span>保留工作区</span></label><label><input type="radio" name="archive-workspace" checked={archiveWorkspace==='delete'} onChange={()=>setArchiveWorkspace('delete')}/><span>删除工作区</span></label></div></div><footer><button onClick={()=>setDeleteModal(false)}>取消</button><button className="members-primary" onClick={async()=>{if(await onDelete(archiveWorkspace))setDeleteModal(false)}}>确认归档</button></footer></MemberModal>}

    </div>
  )
}

export function AgentProfileModal({onClose,...props}:React.ComponentProps<typeof AgentDetailContent> & {onClose:()=>void}) {
  const {agent,drawer}=props
  const profileRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.repeat || document.querySelector('.dm-menu,[role="menu"]')) return
      const dialogs = document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"]')
      if (dialogs[dialogs.length - 1] !== profileRef.current) return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
    document.addEventListener('keydown', handleEscape)
    return () => document.removeEventListener('keydown', handleEscape)
  }, [onClose])

  if (drawer) return <div ref={profileRef} className="rc-agent-drawer" role="dialog" aria-modal="false" aria-label={agent.name+' 档案'}>
    {!drawer.expanded && <PaneSeparator width={drawer.width} resize={drawer.resize} label="调整资料抽屉宽度"/>}
    <AgentDetailContent {...props}/>
  </div>
  return (
    <div className="aw-modal-backdrop" onClick={onClose}>
      <div
        ref={profileRef}
        className="aw-modal raft-profile-modal"
        role="dialog"
        aria-label={`${agent.name} 档案`}
        onClick={e => e.stopPropagation()}
      >
        <div className="aw-modal-head">
          <PixelAvatar color={agent.color} name={agent.name} avatarStyle={agent.avatarStyle} avatarUrl={agent.avatarUrl} isAgent status={agent.archived || !agent.enabled ? 'stopped' : agent.status} />
          <div>
            <strong>{agent.name}</strong>
            <span>
              @{agent.handle} · {agent.runtime}
            </span>
          </div>
          <button type="button" className="widget-icon-btn" aria-label="关闭档案" onClick={onClose}>
            <X size={15} />
          </button>
        </div>
        <AgentDetailContent {...props}/>
      </div>
    </div>
  )
}

const RANDOM_AGENT_NAMES = [
  'ReviewBot',
  'Oliver',
  'Maya',
  'Leo',
  'Lucas',
  'Felix',
  'Amelia',
  'Sophia',
  'Ethan',
  'Harper'
]

// 1:1 with media_1794748337987_b0e3ebfd.png

const SUPPORTED_RUNTIMES = [{id:'claude',name:'Claude Code'},{id:'codex',name:'Codex CLI'},{id:'deepseek',name:'DeepSeek Harness'},{id:'doubao',name:'Doubao CLI'},{id:'hermes',name:'Hermes Agent'}]

export function CreateAgentModal({
  computer,
  onClose,
  onCreate
}: {
  computer?: ComputerInfo
  onClose: () => void
  onCreate: (body: {
    name: string
    handle: string
    specialty: string
    runtime: string
    model: string
    computer?: string
    workerId?:string
    fastMode?: boolean
    reasoning?: string
    runtimeCommand?: string
    env?: Record<string,string>
  }) => Promise<void>
}) {
  const [workerId, chooseWorker] = useState('')
  const {data:fleet}=useFleet()
  const computerOptions = [{id:'',name:computer?.name||'本机'},...(fleet?.machines||[]).filter(m=>m.codex&&m.state==='online').map(m=>({id:m.id,name:m.name+' · '+m.id.slice(0,6)}))]
  const selectedComputer=computerOptions.find(c=>c.id===workerId)?.name||'设备离线，请重新选择'
  const [computerOpen, setComputerOpen] = useState(false)

  const [name, setName] = useState('ReviewBot')
  const [description, setDescription] = useState('')

  const [runtime, setRuntime] = useState('Claude Code')
  const [runtimeOpen, setRuntimeOpen] = useState(false)
  const [showAllRuntimes, setShowAllRuntimes] = useState(false)

  const [configuration,setConfiguration] = useState(emptyRuntimeConfiguration)
  const [creating,setCreating] = useState(false)
  const [createError,setCreateError] = useState('')
  const dialog=useRef<HTMLDivElement>(null)
  const closeRef=useRef(onClose),creatingRef=useRef(creating)
  closeRef.current=onClose;creatingRef.current=creating
  useEffect(()=>{
    const previous=document.activeElement as HTMLElement|null
    dialog.current?.querySelector<HTMLElement>('input,button')?.focus()
    const key=(e:KeyboardEvent)=>{
      if(e.key==='Escape'&&!creatingRef.current){e.stopPropagation();closeRef.current()}
      if(e.key==='Tab'){
        const fields=Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[tabindex="0"]')||[]).filter(el=>el.offsetParent!==null)
        const first=fields[0],last=fields.at(-1)
        if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus()}
        else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus()}
      }
    }
    document.addEventListener('keydown',key)
    return()=>{document.removeEventListener('keydown',key);previous?.focus()}
  },[])


  const randomizeName = () => {
    const list = RANDOM_AGENT_NAMES.filter(n => n !== name)
    const next = list[Math.floor(Math.random() * list.length)]
    setName(next)
  }

  const availableRuntimes = SUPPORTED_RUNTIMES.filter(r=>computer?.detectedRuntimes.some(p=>p.id===r.id&&p.installed))
  const displayedRuntimes = workerId?['Codex CLI']:(showAllRuntimes?SUPPORTED_RUNTIMES:availableRuntimes).map(r=>r.name)

  return (
    <div className="aw-modal-backdrop" onClick={()=>{if(!creating)onClose()}}>
      <div
        ref={dialog}
        className="raft-create-agent-modal"
        role="dialog"
        aria-modal="true"
        aria-label="创建 Agent"
        onClick={e => {
          e.stopPropagation()
          const target = e.target as HTMLElement
          if (!target.closest('.raft-select-wrap')) {
            setComputerOpen(false)
            setRuntimeOpen(false)
          }
        }}
      >
        {/* Header */}
        <div className="raft-ca-header">
          <h2>创建 Agent</h2>
          <button
            type="button"
            className="raft-ca-close-btn"
            aria-label="关闭对话框"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        <form
          className="raft-ca-form"
          onSubmit={async e => {
            e.preventDefault()
            if (!name.trim() || creating) return
            setCreateError('')
            try {
              const settings = runtimeConfigurationBody(configuration)
              setCreating(true)
              await onCreate({name:name.trim(),handle:name.trim().toLowerCase().replace(/[^\p{L}\p{N}_-]+/gu,'-').replace(/^-+|-+$/g,''),specialty:description.trim(),runtime,computer:computer?.id||selectedComputer,workerId,...settings})
            } catch(error) {setCreateError((error as Error).message)} finally {setCreating(false)}
          }}
        >
          <div className="runtime-create-body">
          {/* Field 1: 计算机 (Computer) */}
          <div className="raft-ca-field raft-select-wrap">
            <label className="raft-ca-label" id="label-computer">
              计算机
            </label>
            <button
              type="button"
              className={`raft-ca-select-trigger ${computerOpen ? 'open' : ''}`}
              aria-labelledby="label-computer"
              aria-expanded={computerOpen}
              onClick={() => {
                setComputerOpen(prev => !prev)
                setRuntimeOpen(false)
              }}
            >
              <span>{selectedComputer}</span>
              <ChevronDown size={14} className={`raft-ca-chevron ${computerOpen ? 'rotate' : ''}`} />
            </button>

            {computerOpen && (
              <div className="raft-ca-dropdown-popover" role="listbox" aria-label="选择计算机">
                <div className="raft-ca-dropdown-group-title">可用计算节点</div>
                {computerOptions.map(c => {
                  const active = c.id === workerId
                  return (
                    <div
                      key={c.id}
                      role="option"
                      tabIndex={0}
                      onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();e.currentTarget.click()}}}
                      aria-selected={active}
                      className={`raft-ca-dropdown-option ${active ? 'active' : ''}`}
                      onClick={() => {
                        if(c.id!==workerId){chooseWorker(c.id);setConfiguration(emptyRuntimeConfiguration());if(c.id)setRuntime('Codex CLI')}
                        setComputerOpen(false)
                      }}
                    >
                      <span className="raft-ca-option-text">{c.name}</span>
                      {active && <Check size={14} className="raft-ca-check-icon" />}
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* Field 2: 名称 (Name) */}
          <div className="raft-ca-field">
            <div className="raft-ca-label-row">
              <label className="raft-ca-label" htmlFor="ca-agent-name">
                名称
              </label>
              <button
                type="button"
                className="raft-ca-dice-btn"
                aria-label="随机名称"
                title="随机名称"
                onClick={randomizeName}
              >
                <Dices size={15} />
              </button>
            </div>
            <input
              id="ca-agent-name"
              className="raft-ca-input"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="输入 Agent 名称"
              autoFocus
            />
          </div>

          {/* Field 3: 描述 (Description) */}
          <div className="raft-ca-field">
            <div className="raft-ca-label-row">
              <label className="raft-ca-label" htmlFor="ca-agent-desc">
                描述 <span className="raft-ca-optional">可选</span>
              </label>
            </div>
            <textarea
              id="ca-agent-desc"
              className="raft-ca-textarea"
              placeholder="留空作为通用 Agent，或描述一个角色..."
              maxLength={3000}
              value={description}
              onChange={e => setDescription(e.target.value)}
            />
            <div className="raft-ca-char-count">描述用于频道任务分配 · {description.length}/3000</div>
          </div>

          {/* Field 4: 运行时 (Runtime) */}
          <div className="raft-ca-field raft-select-wrap">
            <label className="raft-ca-label" id="label-runtime">
              运行时
            </label>
            <button
              type="button"
              className={`raft-ca-select-trigger ${runtimeOpen ? 'open' : ''}`}
              aria-labelledby="label-runtime"
              aria-expanded={runtimeOpen}
              onClick={() => {
                setRuntimeOpen(prev => !prev)
                setComputerOpen(false)
              }}
            >
              <span>{runtime}</span>
              <ChevronDown size={14} className={`raft-ca-chevron ${runtimeOpen ? 'rotate' : ''}`} />
            </button>

            {/* 1:1 Raft Runtime Dropdown Popover */}
            {runtimeOpen && (
              <div
                className="raft-ca-dropdown-popover"
                role="listbox"
                id="runtime-dropdown-popover"
                aria-label="选择运行时"
                onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();setRuntimeOpen(false)}if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();const options=Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role=option]'));const index=options.indexOf(document.activeElement as HTMLElement);options[(index+(e.key==='ArrowDown'?1:-1)+options.length)%options.length]?.focus()}}}
              >
                <div className="raft-ca-dropdown-group-title">{showAllRuntimes?'所有支持的运行时':availableRuntimes.length?'这台 Computer 上可用':'未检测到可用的运行时'}</div>
                {displayedRuntimes.map(r => {
                  const active = r === runtime
                  return (
                    <div
                      key={r}
                      role="option"
                      tabIndex={0}
                      onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();e.currentTarget.click()}}}
                      aria-selected={active}
                      className={`raft-ca-dropdown-option ${active ? 'active' : ''}`}
                      onClick={() => {
                        setRuntime(r)
                        setConfiguration(emptyRuntimeConfiguration())
                        setRuntimeOpen(false)
                      }}
                    >
                      <span className="raft-ca-option-text">{r}</span>
                      {active && <Check size={14} className="raft-ca-check-icon" />}
                    </div>
                  )
                })}

                <div className="raft-ca-dropdown-divider" />
                <button
                  type="button"
                  className="raft-ca-dropdown-action-btn"
                  onClick={e => {
                    e.stopPropagation()
                    setShowAllRuntimes(prev => !prev)
                  }}
                >
                  {showAllRuntimes ? '仅显示这台 Computer 可用' : '显示所有支持的运行时'}
                </button>
              </div>
            )}
          </div>

          {workerId&&<p className="runtime-field-hint">已选配对设备。仅将文字、对话上下文和记忆发送到该计算机处理。</p>}
          <RuntimeConfigurationFields paired={!!workerId} runtime={runtime} value={configuration} onChange={setConfiguration} initializeDefaults/>
          {createError&&<p className="runtime-form-error" role="alert">{createError}</p>}

          </div>
          {/* Footer Actions */}
          <div className="raft-ca-footer">
            <button type="button" className="raft-ca-cancel-btn" disabled={creating} onClick={onClose}>
              取消
            </button>
            <button
              type="submit"
              className="raft-ca-create-btn"
              disabled={!name.trim()||creating}
            >
              {creating?'创建中…':'创建'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
