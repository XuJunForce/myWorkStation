import { useEffect, useMemo, useRef, useState } from 'react'
import { Plus, X, MessageSquare, Trash2, Check, FileText, Archive, RotateCcw, Square, Play, Copy, Pencil, Dices, ChevronDown } from 'lucide-react'
import { type Agent, type AgentReminder, type AgentTrace, type ComputerInfo } from './agentWorkspaceApi'
import { RuntimeConfigurationFields, emptyRuntimeConfiguration, runtimeConfigurationBody } from './RuntimeConfigurationFields'
import { RuntimeModal, MemberModal, MemberAvatar, AvatarEditor, MemberSkills, runtimeName } from './MembersView'
import { ACTION_LABEL, hhmm } from './agentWorkspaceLabels'
import { PixelAvatar } from './AgentConversation'

export function AgentDetailContent({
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
  onCreateReminder,
  onDeleteReminder,
  onDelete
}: {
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
  onCreateReminder: (body: unknown) => Promise<boolean>
  onDeleteReminder: (id: string) => Promise<boolean>
  onDelete: (workspace: 'keep' | 'delete' | 'remove') => Promise<boolean>
}) {
  const [subTab, setSubTab] = useState<'profile' | 'workspace' | 'reminders' | 'activity' | 'chat' | 'apps'>('profile')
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
  const [remNote, setRemNote] = useState('')
  const [remSchedule, setRemSchedule] = useState('每日 09:00')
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

  return (
    <div className="raft-agent-detail-wrap">
      <div className="raft-agent-top-bar">
        <div className="raft-agent-top-id">
          <PixelAvatar color={agent.color} name={agent.name} isAgent status={agent.archived || !agent.enabled ? 'stopped' : agent.status} />
          <div>
            <strong>{agent.name}</strong>
            <span>@{agent.handle}</span>
          </div>
        </div>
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
      </div>


      <div className="raft-subtabs" aria-label="Agent 资料">
        {([['profile','资料'],['activity','动态'],['chat','聊天'],['reminders','提醒'],['workspace','Workspace (工作区文件)'],['apps','应用']] as const).map(([id,label])=><button key={id} type="button" className={`raft-subtab ${subTab===id?'active':''}`} onClick={()=>setSubTab(id)}>{label}</button>)}
      </div>
      {subTab === 'profile' && <div className="members-agent-profile">
        <div className="members-agent-identity">
          <button className="members-avatar-change" aria-label="更换头像" disabled={agent.archived} onClick={()=>setAvatarOpen(true)}><span className="members-avatar-large"><MemberAvatar agent color={agent.color} name={agent.name} avatarStyle={agent.avatarStyle} avatarUrl={agent.avatarUrl} external={agent.runtime==='external'}/></span></button>
          <h2>{agent.name} {!agent.archived&&<button aria-label="编辑显示名称" onClick={()=>{setEditingField('name');setFieldDraft(agent.name)}}><Pencil size={14}/></button>}</h2>
          <p>@{agent.handle}</p><p>Agent · {runtimeName(agent.runtime)}</p>
          <span className="members-agent-state">{agent.archived?'已归档':!agent.enabled?'已停止':agent.status==='working'?'工作中':agent.status==='error'?'异常':'在线'}</span>
        </div>
        <section><h3>描述 {!agent.archived&&<button aria-label="编辑描述" onClick={()=>{setEditingField('description');setFieldDraft(agent.specialty)}}><Pencil size={14}/></button>}</h3><p>{agent.specialty || '没有描述'}</p></section>
        <section><h3>信息</h3><dl><dt>角色</dt><dd><select aria-label="编辑角色" disabled={agent.archived} value={agent.role||'Member'} onChange={e=>void onSave({role:e.target.value})}><option value="Member">成员</option><option value="Admin">管理员</option></select></dd><dt>计算机</dt><dd>{agent.runtime==='external'?'外部 Agent':computer?.name||agent.computer||'本机'}</dd><dt>Computer 状态</dt><dd>{agent.runtime==='external'?(agent.lastActive?'已连接':'等待连接'):computer?.status||'未知'}</dd><dt>Computer 版本</dt><dd>{computer?.version||'—'}</dd><dt>创建时间</dt><dd>{agent.created?new Date(agent.created).toLocaleDateString('zh-CN'):'—'}</dd><dt>创建者</dt><dd>{agent.creator && agent.creator !== 'user' ? agent.creator : ownerName}</dd></dl></section>
        {agent.runtime!=='external'&&<section><h3>运行时配置 {!agent.archived&&<button aria-label="编辑运行时配置" onClick={()=>setRuntimeModal(true)}><Pencil size={14}/></button>}</h3><dl><dt>运行时</dt><dd>{runtimeName(agent.runtime)}</dd><dt>模型</dt><dd>{agent.model||'默认'}</dd><dt>推理强度</dt><dd>{agent.reasoning||'默认'}</dd><dt>模式</dt><dd>{agent.fastMode?'快速':'默认'}</dd></dl></section>}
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
         <button onClick={async()=>{await navigator.clipboard.writeText(JSON.stringify({id:agent.id,runtime:agent.runtime,model:agent.model,status:agent.status,computer:computer?.name},null,2));setCopiedDiagnostic(true)}}><Copy size={14}/>{copiedDiagnostic?'已复制':'复制诊断信息'}</button>
         {!agent.archived&&<button onClick={()=>{setArchiveWorkspace('keep');setDeleteModal(true)}}><Archive size={14}/>归档 Agent</button>}
         <button className="agent-delete-action" onClick={()=>setRemoveModal(true)}><Trash2 size={14}/>删除 Agent</button>
        </div></section>
      </div>}
      {subTab==='chat'&&<div className="members-empty"><MessageSquare size={30}/><p>打开私信，查看与 {agent.name} 的聊天。</p><button onClick={onOpenDM}>私信</button></div>}
      {subTab==='apps'&&<div className="members-empty"><p>暂无关联应用</p></div>}
      {editingField&&<MemberModal title={editingField==='name'?'编辑显示名称':'编辑描述'} onClose={()=>setEditingField(null)}><form onSubmit={async e=>{e.preventDefault();if(await onSave(editingField==='name'?{name:fieldDraft}:{specialty:fieldDraft}))setEditingField(null)}}><div className="members-modal-body"><textarea aria-label={editingField==='name'?'显示名称':'描述'} maxLength={editingField==='name'?40:3000} value={fieldDraft} onChange={e=>setFieldDraft(e.target.value)}/></div><footer><button type="button" onClick={()=>setEditingField(null)}>取消</button><button className="members-primary" disabled={editingField==='name'&&!fieldDraft.trim()}>保存</button></footer></form></MemberModal>}
      {avatarOpen&&<AvatarEditor avatarStyle={agent.avatarStyle} avatarUrl={agent.avatarUrl} onClose={()=>setAvatarOpen(false)} onSave={async body=>{if(await onSave(body))setAvatarOpen(false);else throw new Error('保存失败')}}/>}
      {runtimeModal&&<RuntimeModal agent={agent} computer={computer} onClose={()=>setRuntimeModal(false)} onSave={async body=>{if(await onSave(body))setRuntimeModal(false);else throw new Error('保存失败，请重试')}}/>}

      {/* 1:1 Raft Workspace File Tree & MEMORY.md Viewer (05-workspace-file-tree.png) */}
      {subTab === 'workspace' && (
        <div className="raft-workspace-explorer">
          <div className="raft-ws-path">
            <code>~/.raft/agents/{agent.id}/</code>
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

      {/* 1:1 Raft Reminders Tab (06-reminder-firing-thread.png) */}
      {subTab === 'reminders' && (
        <div className="raft-profile-scroll">
          <p className="aw-muted">
            提醒（Reminders）让 {agent.name} 按计划或延后时间主动唤醒自己并跟进线程，空闲时不消耗任何额度。
          </p>
          <form
            className="aw-memory-form"
            onSubmit={async e => {
              e.preventDefault()
              if (!remNote.trim()) return
              if (await onCreateReminder({ agentId: agent.id, channel: 'general', note: remNote.trim(), schedule: remSchedule })) {
                setRemNote('')
              }
            }}
          >
            <input
              placeholder="调度周期（如：每日 09:00 / 2 小时后）"
              value={remSchedule}
              onChange={e => setRemSchedule(e.target.value)}
              style={{ maxWidth: 160 }}
            />
            <input
              placeholder="提醒跟进事项（如：检查外接磁盘温度并汇总到 #运维诊断）"
              value={remNote}
              onChange={e => setRemNote(e.target.value)}
            />
            <button type="submit" className="aw-primary" disabled={!remNote.trim()}>
              添加提醒
            </button>
          </form>
          <ul className="aw-memory-list">
            {reminders.length === 0 && <li className="aw-muted">当前无定时提醒。</li>}
            {reminders.map(r => (
              <li key={r.id}>
                <span className="aw-mem-src agent">{r.schedule}</span>
                <span className="aw-mem-text">{r.note}</span>
                <button type="button" onClick={() => void onDeleteReminder(r.id)} title="取消提醒">
                  <Trash2 size={12} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {subTab === 'activity' && (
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

export function AgentProfileModal({
  agent,
  ownerName,
  computer,
  reminders,
  traces,
  onClose,
  onOpenDM,
  onSave,
  onLifecycle,
  onAddMemory,
  onDeleteMemory,
  onCreateReminder,
  onDeleteReminder,
  onDelete
}: {
  agent: Agent
  ownerName: string
  computer?: ComputerInfo
  reminders: AgentReminder[]
  traces: AgentTrace[]
  onClose: () => void
  onOpenDM: () => void
  onSave: (body: unknown) => Promise<boolean>
  onLifecycle: (body: unknown) => Promise<boolean>
  onAddMemory: (content: string) => Promise<boolean>
  onDeleteMemory: (mid: string) => Promise<boolean>
  onCreateReminder: (body: unknown) => Promise<boolean>
  onDeleteReminder: (id: string) => Promise<boolean>
  onDelete: (workspace: 'keep' | 'delete' | 'remove') => Promise<boolean>
}) {
  return (
    <div className="aw-modal-backdrop" onClick={onClose}>
      <div
        className="aw-modal raft-profile-modal"
        role="dialog"
        aria-label={`${agent.name} 档案`}
        onClick={e => e.stopPropagation()}
      >
        <div className="aw-modal-head">
          <PixelAvatar color={agent.color} name={agent.name} isAgent status={agent.archived || !agent.enabled ? 'stopped' : agent.status} />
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
        <AgentDetailContent ownerName={ownerName}
          agent={agent}
          computer={computer}
          reminders={reminders}
          traces={traces}
          onOpenDM={onOpenDM}
          onSave={onSave}
          onLifecycle={onLifecycle}
          onAddMemory={onAddMemory}
          onDeleteMemory={onDeleteMemory}
          onCreateReminder={onCreateReminder}
          onDeleteReminder={onDeleteReminder}
          onDelete={onDelete}
        />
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

const SUPPORTED_RUNTIMES = [{id:'claude',name:'Claude Code'},{id:'codex',name:'Codex CLI'},{id:'deepseek',name:'DeepSeek API'},{id:'doubao',name:'Doubao CLI'},{id:'hermes',name:'Hermes Agent'}]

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
    fastMode?: boolean
    reasoning?: string
    runtimeCommand?: string
    env?: Record<string,string>
  }) => Promise<void>
}) {
  const [selectedComputer, setSelectedComputer] = useState(computer?.name || '本机')
  const computerOptions = useMemo(() => [computer?.name || '本机'], [computer?.name])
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
  const displayedRuntimes = (showAllRuntimes||!availableRuntimes.length?SUPPORTED_RUNTIMES:availableRuntimes).map(r=>r.name)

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
              await onCreate({name:name.trim(),handle:name.trim().toLowerCase().replace(/[^\p{L}\p{N}_-]+/gu,'-').replace(/^-+|-+$/g,''),specialty:description.trim(),runtime,computer:computer?.id||selectedComputer,...settings})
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
                  const active = c === selectedComputer
                  return (
                    <div
                      key={c}
                      role="option"
                      tabIndex={0}
                      onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();e.currentTarget.click()}}}
                      aria-selected={active}
                      className={`raft-ca-dropdown-option ${active ? 'active' : ''}`}
                      onClick={() => {
                        setSelectedComputer(c)
                        setComputerOpen(false)
                      }}
                    >
                      <span className="raft-ca-option-text">{c}</span>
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
                <div className="raft-ca-dropdown-group-title">这台 Computer 上可用</div>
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

          <RuntimeConfigurationFields runtime={runtime} value={configuration} onChange={setConfiguration} initializeDefaults/>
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
