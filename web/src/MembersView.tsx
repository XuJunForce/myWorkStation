import React, { useEffect, useRef, useState } from 'react'
import { Bot, Check, ChevronDown, Copy, Dices, Maximize2, MessageSquare, MoreHorizontal, Pencil, Plus, Search, UserPlus, X } from 'lucide-react'
import type { Agent, AgentMutationResult, AgentWorkspace, ComputerInfo } from './agentWorkspaceApi'
import { normalizedModel } from './runtimeModels'
import { RuntimeConfigurationFields, emptyRuntimeConfiguration, runtimeConfigurationBody, type RuntimeConfiguration } from './RuntimeConfigurationFields'
import avatarChoices from './memberAvatarChoices.json'
import { MemberPattern } from './MemberPattern'

export type HumanMember = { removed?:boolean; scope?:string; avatarStyle?: string; avatarUrl?: string; id: string; name: string; handle: string; email?: string; description: string; role: string; color: string; created: string }
export type Invitation = { expires?:string; channel?:string; server?:boolean; delivered?:string; id: string; email: string; token: string; status: string; created: string }
export type InviteLink = { token: string; maxUses: number; uses: number; expires?: string }
type Result = AgentMutationResult
type Props = { workspace: AgentWorkspace; selectedId?: string; computer?: ComputerInfo; onSelect: (id?: string) => void; onCreate: () => void; onDM: (id: string) => void; mutate: (path: string, body?: unknown, method?: string) => Promise<Result>; renderDetail: (agent: Agent) => React.ReactNode }
export const runtimeName = (runtime: string) => ({ claude: 'Claude Code', codex: 'Codex CLI', deepseek: 'DeepSeek Harness', doubao: 'Doubao CLI', hermes: 'Hermes Agent', external: 'External agent' }[runtime] || runtime)

export function MemberAvatar({ name, color, agent, external, avatarStyle, avatarUrl }: { name: string; color: string; agent?: boolean; external?: boolean; avatarStyle?: string; avatarUrl?: string }) {

 return <span className={'members-avatar '+(agent?'pixel':'')} style={{background:color}}>
  {avatarUrl?<img src={avatarUrl} alt="" draggable={false}/>:agent || avatarStyle?<MemberPattern style={avatarStyle} color={color}/>:name.slice(0,1).toUpperCase()}
  {agent&&<i className={external?'external':''}/>}
 </span>
}

export function MemberModal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
 const root = useRef<HTMLDivElement>(null)
 const closeRef=useRef(onClose);closeRef.current=onClose
 useEffect(() => {
  const previous = document.activeElement as HTMLElement | null
  root.current?.querySelector<HTMLElement>('input,select,textarea,button')?.focus()
  const key = (event: KeyboardEvent) => {
   if (event.key === 'Escape') { event.stopPropagation(); closeRef.current() }
   if (event.key === 'Tab') {
    const fields = Array.from(root.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),textarea,select,[tabindex="0"]') || [])
    const first = fields[0], last = fields.at(-1)
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
   }
  }
  document.addEventListener('keydown', key)
  return () => { document.removeEventListener('keydown', key); previous?.focus() }
 }, [])
 return <div className="members-backdrop" onMouseDown={e => e.target === e.currentTarget && onClose()}><div ref={root} className="members-modal" role="dialog" aria-modal="true" aria-label={title}><header><h2>{title}</h2><button aria-label="关闭" onClick={onClose}><X size={18}/></button></header>{children}</div></div>
}

export function MembersView({ workspace: ws, selectedId, computer, onSelect, onCreate, onDM, mutate, renderDetail }: Props) {
 const [filter, setFilter] = useState('all'), [query, setQuery] = useState(''), [invite, setInvite] = useState(false), [more, setMore] = useState(false), [external, setExternal] = useState(false)
 const [edit, setEdit] = useState<Agent | null>(null), [error, setError] = useState(''), [expanded, setExpanded] = useState(false)
 const base=useMemberOrigin()
 const humans = (ws.humans||[]).filter(p=>!p.removed), agents = ws.agents.filter(a => !a.archived)
 const human = humans.find(h => h.id === selectedId), agent = ws.agents.find(a => a.id === selectedId)
 const matches = (values: (string | undefined)[]) => values.join(' ').toLowerCase().includes(query.trim().toLowerCase())
 const visibleHumans = humans.filter(h => matches([h.name, h.handle, h.email])), visibleAgents = agents.filter(a => matches([a.name, a.handle, a.model, a.runtime]))
 const pending = (ws.invitations || []).filter(i => i.status === 'pending')
 const perform = async (path: string, body?: unknown, method?: string) => { try { const result = await mutate(path, body, method); setError(''); return result } catch (e) { setError((e as Error).message); throw e } }
 return <div className={'members-page ' + (expanded ? 'profile-expanded' : '')} data-testid="members-view">
  <div className="members-directory">
   <header className="members-heading"><h2>成员</h2><span>{agents.filter(a => a.enabled && a.status === 'working').length} 个 Agent 在工作 · {humans.length + agents.length} 位成员</span></header>
   <div className="members-toolbar" role="toolbar" aria-label="成员">
    <div className="members-filters" role="radiogroup" aria-label="显示">{[['all','全部',humans.length+agents.length],['human','人类',humans.length],['agent','Agent',agents.length]].map(([id,label,count]) => <button key={id} role="radio" aria-checked={filter===id} onClick={()=>setFilter(String(id))}>{label} <span>{count}</span></button>)}</div>
    <label className="members-search"><Search size={18}/><input type="search" aria-label="搜索成员" placeholder="搜索成员" value={query} onChange={e=>setQuery(e.target.value)}/></label>
    <button className="members-invite" onClick={()=>setInvite(true)}><UserPlus size={17}/>邀请人类</button>
    <div className="members-create" role="group" aria-label="新建 Agent"><button onClick={onCreate}><Bot size={17}/>创建 Agent</button><button aria-label="更多添加 Agent 的方式" aria-expanded={more} onClick={()=>setMore(!more)}><ChevronDown size={16}/></button>
     {more && <><div className="members-menu-dismiss" onClick={()=>setMore(false)}/><div className="members-menu" role="menu"><button role="menuitem" onClick={()=>{setMore(false);setExternal(true)}}><Bot size={16}/>连接外部 Agent</button></div></>}
    </div>
   </div>
   {error && <p className="members-error" role="alert">{error}</p>}
   <div className="members-sections">
    {filter!=='agent' && visibleHumans.length>0 && <section><h3>人类 <span>{visibleHumans.length}</span></h3><div className="members-cards">{visibleHumans.map(h=><button className="member-card" aria-label={'打开 '+h.name+' 的资料'} key={h.id} onClick={()=>onSelect(h.id)}>
     <span className="member-role">{h.id==='user'?'你 · ':''}{h.role==='Owner'?'所有者':h.role==='Admin'?'管理员':'成员'}</span><MemberAvatar name={h.name} color={h.color} avatarStyle={h.avatarStyle} avatarUrl={h.avatarUrl}/><strong>{h.name}</strong>
    </button>)}</div></section>}
    {filter!=='human' && visibleAgents.length>0 && <section><h3>Agent <span>{visibleAgents.length}</span></h3><div className="members-cards">{visibleAgents.map(a=><div className="member-card-wrap" key={a.id}><button className="member-card" aria-label={'打开 '+a.name+' 的资料'} onClick={()=>onSelect(a.id)}><MemberAvatar agent name={a.name} color={a.color} avatarStyle={a.avatarStyle} avatarUrl={a.avatarUrl} external={a.runtime==='external'}/><span><strong>{a.name}</strong><small>{a.runtime==='external'?'External agent':a.model || runtimeName(a.runtime)}</small></span></button>{a.runtime!=='external' && <button className="member-edit" aria-label={'编辑 '+a.name} onClick={()=>setEdit(a)}><Pencil size={15}/></button>}</div>)}</div></section>}
    {((filter==='human' ? visibleHumans.length : filter==='agent' ? visibleAgents.length : visibleAgents.length+visibleHumans.length)===0) && <div className="members-empty"><Search size={30}/><h3>{query?'没有找到成员':'暂无成员'}</h3><p>{query?'试试其他名称、邮箱或模型。':'邀请人类或创建 Agent，开始一起工作。'}</p>{query && <button onClick={()=>setQuery('')}>清除搜索</button>}</div>}
    {filter!=='agent' && pending.length>0 && <section><h3>待处理邀请 <span>{pending.length}</span></h3><div className="members-pending">{pending.map(i=><div key={i.id}><span>{i.email}</span><small>等待加入</small><button onClick={()=>void navigator.clipboard.writeText((base?.publicUrl||location.origin)+'/collab/join/'+i.token)}>复制邀请链接</button><button onClick={()=>void perform('/invitations/'+i.id,undefined,'DELETE').catch(()=>{})}>撤销</button></div>)}</div></section>}
   </div>
  </div>
  {(human || agent) && <aside className="members-profile"><header><div><h2>{human?.name || agent?.name}</h2><p>@{human?.handle || agent?.handle}</p></div>{agent && <button aria-label="私信" onClick={()=>onDM(agent.id)}><MessageSquare size={17}/></button>}<button aria-label={expanded?'收起':'展开'} onClick={()=>setExpanded(!expanded)}><Maximize2 size={16}/></button><button aria-label="关闭资料" onClick={()=>onSelect(undefined)}><X size={18}/></button></header>
   {human ? <HumanProfile key={human.id} human={human} agents={agents.filter(a=>!a.creator || a.creator===human.id)} onSelect={onSelect} onSave={body=>perform('/humans/'+human.id,body,'PUT')}/> : agent && renderDetail(agent)}
  </aside>}
  {invite && <InviteHumans workspace={ws} mutate={perform} onClose={()=>setInvite(false)}/>}
  {external && <ExternalAgentModal mutate={perform} onClose={()=>setExternal(false)}/>}
  {edit && <RuntimeModal agent={edit} computer={computer} onClose={()=>setEdit(null)} onSave={async body=>{await perform('/members/'+edit.id,body,'PUT');setEdit(null)}}/>}
 </div>
}

function HumanProfile({human:h, agents, onSelect, onSave}:{human:HumanMember; agents:Agent[];onSelect:(id:string)=>void;onSave:(body:unknown)=>Promise<unknown>}) {
 const [avatarOpen,setAvatarOpen]=useState(false)
 const [editing,setEditing]=useState(false), [description,setDescription]=useState(h.description), [error,setError]=useState('')
 return <div className="members-profile-body"><button className="members-avatar-change" aria-label="更换头像" onClick={()=>setAvatarOpen(true)}><MemberAvatar name={h.name} color={h.color} avatarStyle={h.avatarStyle} avatarUrl={h.avatarUrl}/></button>{avatarOpen&&<AvatarEditor avatarStyle={h.avatarStyle} avatarUrl={h.avatarUrl} onClose={()=>setAvatarOpen(false)} onSave={async body=>{await onSave(body);setAvatarOpen(false)}}/>}<h2>{h.name}</h2><p>@{h.handle} {h.id==='user'?'（你）':''}</p><section><h3>描述 <button aria-label="编辑描述" onClick={()=>setEditing(true)}><Pencil size={14}/></button></h3>{editing?<form onSubmit={async e=>{e.preventDefault();try{await onSave({description});setEditing(false)}catch(e){setError((e as Error).message)}}}><textarea aria-label="描述" maxLength={3000} value={description} onChange={e=>setDescription(e.target.value)}/><button type="button" onClick={()=>setEditing(false)}>取消</button><button>保存</button></form>:<p>{h.description || '没有描述'}</p>}</section><section><h3>信息</h3><dl><dt>角色</dt><dd>{h.role==='Owner'?'所有者':h.role==='Admin'?'管理员':'成员'}</dd><dt>邮箱</dt><dd>{h.email || '未设置'}</dd><dt>加入时间</dt><dd>{new Date(h.created).toLocaleDateString('zh-CN')}</dd></dl></section><section><h3>已创建的 Agent <span>{agents.length}</span></h3>{agents.map(a=><button className="members-created-agent" key={a.id} onClick={()=>onSelect(a.id)}><MemberAvatar agent name={a.name} color={a.color} avatarStyle={a.avatarStyle} avatarUrl={a.avatarUrl}/><span>{a.name}<small>{runtimeName(a.runtime)}</small></span></button>)}</section>{error&&<p role="alert">{error}</p>}</div>
}

function useMemberOrigin(){
 const [base,set]=useState<{publicUrl?:string}>()
 React.useEffect(()=>{void fetch('/api/agents/settings').then(r=>r.ok?r.json():{}).then(set).catch(()=>{})},[])
 return base
}
function InviteHumans({workspace:ws,mutate,onClose}:{workspace:AgentWorkspace;mutate:Props['mutate'];onClose:()=>void}) {
 const [tab,setTab]=useState('email'),[emails,setEmails]=useState(['']),[maxUses,setMaxUses]=useState(ws.inviteLink?.maxUses||0),[hours,setHours]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[copied,setCopied]=useState(false)
 const base=useMemberOrigin()
 const link=ws.inviteLink ? (base?.publicUrl||location.origin)+'/collab/join/'+ws.inviteLink.token : ''
 async function run(action:()=>Promise<unknown>) {setBusy(true);setError('');try{await action()}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 return <MemberModal title="邀请人类" onClose={onClose}><div className="members-modal-body"><p className="members-info" role="status">{base?.publicUrl?'成员入口 '+base.publicUrl:'链接仅供本机预览。远程协作请先配置独立 HTTPS 入口，勿转发工作站主端口。'}</p>
  <div className="members-filters" role="radiogroup">{[['email','邮箱邀请'],['link','邀请链接']].map(([id,label])=><button key={id} role="radio" aria-checked={tab===id} onClick={()=>setTab(id)}>{label}</button>)}</div>
  {tab==='email'?<form id="members-email-form" onSubmit={e=>{e.preventDefault();void run(async()=>{await mutate('/invitations',{emails});setNotice('邀请已创建。请在待处理邀请中复制链接，或在工作区设置中确认邮件投递。');setEmails([''])})}}><label>通过邮箱邀请</label>{emails.map((email,i)=><div className="members-email-row" key={i}><input type="email" required aria-label={i===0?'邮箱地址':'邮箱地址 '+(i+1)} placeholder="name@company.com" value={email} onChange={e=>setEmails(emails.map((v,n)=>n===i?e.target.value:v))}/>{emails.length>1&&<button type="button" aria-label={'移除邮箱 '+(i+1)} onClick={()=>setEmails(emails.filter((_,n)=>i!==n))}><X size={15}/></button>}</div>)}<button type="button" disabled={emails.length>=20} onClick={()=>setEmails([...emails,''])}><Plus size={15}/>再加一个</button></form>:<><label>邀请链接</label><div className="members-copy-row"><input aria-label="邀请链接" value={link} readOnly placeholder="尚未创建邀请链接"/><button aria-label="复制邀请链接" disabled={!link} onClick={async()=>{try{await navigator.clipboard.writeText(link);setCopied(true)}catch{setError('复制失败，请手动复制链接')}}}>{copied?<Check size={17}/>:<Copy size={17}/>}</button></div><div className="members-form-row"><label>使用次数<select aria-label="使用次数" value={maxUses} onChange={e=>setMaxUses(Number(e.target.value))}>{[0,1,5,10,25,50,100].map(n=><option value={n} key={n}>{n===0?'无限制':n+' 次'}</option>)}</select></label><label>有效期<select aria-label="有效期" value={hours} onChange={e=>setHours(Number(e.target.value))}>{[[0,'永久'],[1,'1 小时'],[24,'1 天'],[168,'7 天'],[720,'30 天']].map(([v,t])=><option key={v} value={v}>{t}</option>)}</select></label></div><div className="members-form-row"><button disabled={busy} onClick={()=>void run(()=>mutate('/invite-link',{maxUses,expiryHours:hours}))}>{link?'更新链接':'创建链接'}</button>{link&&<button disabled={busy} onClick={()=>void run(()=>mutate('/invite-link',undefined,'DELETE'))}>撤销链接</button>}</div><p className="members-muted">更新会替换当前链接，旧链接立即失效。</p><p>把它发给队友，他们就能加入服务器。</p></>}
  {error&&<p className="members-error" role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}</div><footer><button onClick={onClose}>取消</button>{tab==='email'&&<button className="members-primary" type="submit" form="members-email-form" disabled={busy || !emails.every(e=>e.trim())}>{busy?'邀请中…':'邀请'}</button>}</footer></MemberModal>
}

function ExternalAgentModal({mutate,onClose}:{mutate:Props['mutate'];onClose:()=>void}) {
 const [name,setName]=useState(''),[description,setDescription]=useState(''),[mode,setMode]=useState('existing'),[result,setResult]=useState<Result|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('')
 const command=result ? 'curl -H "Authorization: Bearer '+result.credential+'" '+location.origin+'/api/agents/external/events' : ''
 return <MemberModal title={result?'连接外部 Agent':'创建外部 Agent'} onClose={onClose}><form onSubmit={async e=>{e.preventDefault();setBusy(true);try{setResult(await mutate('/external',{name,description}))}catch(e){setError((e as Error).message)}finally{setBusy(false)}}}><div className="members-modal-body">{result?<><p>接入凭据仅在这里显示一次，请保存到你的 Agent 配置。</p><textarea aria-label="连接命令" readOnly value={command}/><button type="button" onClick={()=>void navigator.clipboard.writeText(command)}><Copy size={15}/>复制命令</button><p>轮询 GET /api/agents/external/events 获取已加入频道的消息。使用同一 Bearer 凭据向 POST /api/agents/external/messages 发送 channel、thread（可选）、content。</p><p className="members-muted">此凭据仅允许这个 Agent 读取已加入频道和以自己的身份发消息。</p></>:<><label>名称<input aria-label="名称" required maxLength={40} value={name} onChange={e=>setName(e.target.value)}/></label><label>描述<span className="members-muted">可选</span><textarea aria-label="这个 agent 是做什么的？" placeholder="这个 agent 是做什么的？" value={description} maxLength={3000} onChange={e=>setDescription(e.target.value)}/></label><label>你的 agent 怎么跑？</label><div className="members-filters" role="radiogroup" aria-label="你的 agent 怎么跑？"><button type="button" role="radio" aria-checked={mode==='existing'} onClick={()=>setMode('existing')}>现成的 agent</button><button type="button" role="radio" aria-checked={mode==='custom'} onClick={()=>setMode('custom')}>自己写</button></div><p>{mode==='existing'?'Muse、Dots、Hermes 等。给它一个命令行工具，在 Raft 上和你的 agent 一起工作。':'通过 HTTP API 接入自己的 Agent，读取频道消息并回复。'}</p></>}{error&&<p role="alert" className="members-error">{error}</p>}</div><footer><button type="button" onClick={onClose}>{result?'完成':'取消'}</button>{!result&&<button className="members-primary" disabled={!name.trim()||busy}>{busy?'创建中…':'下一步'}</button>}</footer></form></MemberModal>
}

export function RuntimeModal({agent,computer,onClose,onSave}:{agent?:Agent;computer?:ComputerInfo;onClose:()=>void;onSave:(body:unknown)=>Promise<void>}) {
 const [name,setName]=useState('Amelia'),[description,setDescription]=useState(''),[runtime,setRuntime]=useState(agent?.runtime||''),[busy,setBusy]=useState(false),[error,setError]=useState('')
 const initialConfiguration:RuntimeConfiguration={model:normalizedModel(agent?.runtime||'',agent?.model||''),reasoning:agent?.reasoning||'',fastMode:agent?.fastMode||false,env:Object.entries(agent?.env||{}),runtimeCommand:agent?.runtimeCommand||''}
 const [configuration,setConfiguration]=useState<RuntimeConfiguration>(initialConfiguration)
 const dirty=runtime!==agent?.runtime||JSON.stringify(configuration)!==JSON.stringify(initialConfiguration)
 const runtimes=[{value:'claude',label:'Claude Code'},{value:'codex',label:'Codex CLI'},{value:'deepseek',label:'DeepSeek Harness'},{value:'doubao',label:'Doubao CLI'},{value:'hermes',label:'Hermes Agent'}]
 const installed=computer?.detectedRuntimes?.filter(r=>r.installed).map(r=>r.id)||[]
 return <MemberModal title={agent?'编辑运行时配置':'创建 Agent'} onClose={()=>{if(!busy)onClose()}}><form onSubmit={async e=>{e.preventDefault();if(busy)return;setError('');try{const body={runtime,...runtimeConfigurationBody(configuration)};setBusy(true);await onSave({...body,...(!agent?{name,specialty:description,computer:computer?.id}: {})})}catch(e){setError((e as Error).message)}finally{setBusy(false)}}}><div className="members-modal-body">
 {!agent&&<><label>计算机<select aria-label="计算机" required><option>{computer?.name||'本机'}</option></select></label><label className="members-name-label">名称<button type="button" aria-label="随机起一个名字" onClick={()=>setName(['Amelia','ReviewBot','Maya','Oliver','Stella','Nova'][Math.floor(Math.random()*6)])}><Dices size={16}/></button><input aria-label="名称" placeholder="例如 Alice" value={name} maxLength={40} onChange={e=>setName(e.target.value)} required/></label><label>描述<span className="members-muted">可选</span><textarea aria-label="描述可选" placeholder="留空作为通用 Agent，或描述一个角色…" value={description} maxLength={3000} onChange={e=>setDescription(e.target.value)}/><small>{description.length}/3000</small></label></>}
 <label>运行时<select aria-label="运行时" disabled={!!agent?.workerId} value={runtime} required onChange={e=>{setRuntime(e.target.value);setConfiguration(emptyRuntimeConfiguration())}}><option value="" disabled>请选择…</option>{installed.length>0&&<optgroup label="这台 Computer 上可用">{runtimes.filter(r=>installed.includes(r.value)).map(r=><option key={r.value} value={r.value}>{r.label}</option>)}</optgroup>}<optgroup label="所有支持的运行时">{runtimes.filter(r=>!installed.includes(r.value)).map(r=><option key={r.value} value={r.value}>{r.label}</option>)}</optgroup></select></label>
 {runtime&&<RuntimeConfigurationFields paired={!!agent?.workerId} key={agent?.id} runtime={runtime} value={configuration} onChange={setConfiguration} initializeDefaults={!agent}/>}
 {error&&<p role="alert" className="runtime-form-error">{error}</p>}</div><footer><button type="button" disabled={busy} onClick={onClose}>取消</button><button className="members-primary" disabled={busy||!runtime||(!agent&&!name.trim())||(!!agent&&!dirty)}>{busy?'保存中…':agent?'保存':'创建'}</button></footer></form></MemberModal>
}

export function JoinWorkspace() {
 const token=location.pathname.split('/').filter(Boolean)[1] || ''
 const [name,setName]=useState(''),[email,setEmail]=useState(''),[error,setError]=useState(''),[joined,setJoined]=useState(false),[busy,setBusy]=useState(false)
 return <div className="members-backdrop"><div className="members-modal members-join"><header><h2>{joined?'已加入工作区':'加入工作区'}</h2></header>{joined?<div className="members-modal-body"><p>欢迎，{name}。你的成员资料已保存。</p><a href="/">打开工作区</a></div>:<form onSubmit={async e=>{e.preventDefault();setBusy(true);try{const r=await fetch('/api/agents/join/'+encodeURIComponent(token),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,email})});const data=await r.json();if(!r.ok)throw new Error(data.error||'加入失败');setJoined(true)}catch(e){setError((e as Error).message)}finally{setBusy(false)}}}><div className="members-modal-body"><label>名称<input required maxLength={40} aria-label="名称" value={name} onChange={e=>setName(e.target.value)}/></label><label>邮箱<input type="email" aria-label="邮箱" value={email} onChange={e=>setEmail(e.target.value)}/></label>{error&&<p role="alert">{error}</p>}</div><footer><button disabled={busy||!name.trim()}>加入工作区</button></footer></form>}</div></div>
}

export function AvatarEditor({avatarStyle,avatarUrl,onClose,onSave}:{avatarStyle?:string;avatarUrl?:string;onClose:()=>void;onSave:(body:unknown)=>Promise<void>}) {
 const [selected,setSelected]=useState(avatarStyle||''),[image,setImage]=useState(avatarUrl||''),[busy,setBusy]=useState(false),[error,setError]=useState('')
 const input=useRef<HTMLInputElement>(null)
 return <MemberModal title="更换头像" onClose={onClose}><div className="members-modal-body"><input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={async e=>{const file=e.target.files?.[0];if(!file)return;setBusy(true);try{if(file.size>5*1024*1024)throw new Error('头像图片不能超过 5MB');const form=new FormData();form.append('file',file);const response=await fetch('/api/upload',{method:'POST',body:form});const data=await response.json();if(!response.ok)throw new Error(data.error||'上传失败');setImage(data.url);setSelected('')}catch(e){setError((e as Error).message)}finally{setBusy(false)}}}/><button onClick={()=>input.current?.click()}>上传图片</button>{image&&<img src={image} alt="头像预览" width="64" height="64"/>}
 {avatarChoices.map(g=><div className="members-avatar-group" role="group" aria-label={g.label} key={g.label}><h3>{g.label}</h3><div>{g.items.map(item=><button key={item.name} aria-label={item.name} aria-pressed={selected===item.name} onClick={()=>{setSelected(item.name);setImage('')}}><MemberAvatar name="" color={item.colors[0]} agent avatarStyle={item.name}/></button>)}</div></div>)}
 {error&&<p role="alert" className="members-error">{error}</p>}</div><footer><button onClick={onClose}>取消</button><button className="members-primary" disabled={busy||(!selected&&!image)||(selected===(avatarStyle||'')&&image===(avatarUrl||''))} onClick={async()=>{setBusy(true);try{await onSave(image?{avatarUrl:image}:{avatarStyle:selected})}catch(e){setError((e as Error).message)}finally{setBusy(false)}}}>保存</button></footer></MemberModal>
}


type Skill = {id:string; name:string; description:string; category:string; group:string; content?:string}

export function MemberSkills({agentId}:{agentId:string}) {
  const [skills,setSkills]=useState<Skill[]>()
  const [error,setError]=useState('')
  const [selected,setSelected]=useState<Skill>()
  const [detail,setDetail]=useState('')
  const [query,setQuery]=useState('')
  const url='/api/agents/members/'+encodeURIComponent(agentId)+'/skills?'
  useEffect(()=>{
    const controller=new AbortController()
    setSkills(undefined)
    setError('')
    setQuery('')
    setSelected(undefined)
    fetch(url+'summary=1',{signal:controller.signal}).then(async res=>{
      const data=await res.json()
      if(!res.ok) throw Error(data.error||'技能列表加载失败')
      if (!controller.signal.aborted) setSkills(data.skills || [])
    }).catch(e=>{ if(!controller.signal.aborted) setError(e.message) })
    return ()=>controller.abort()
  },[url])
  useEffect(()=>{
    if(!selected)return
    const controller=new AbortController()
    setDetail('')
    fetch(url+'skill='+encodeURIComponent(selected.id),{signal:controller.signal}).then(async res=>{
      const data=await res.json()
      if(!res.ok) throw Error(data.error||'技能详情加载失败')
      if(!controller.signal.aborted) setDetail(data.skills?.[0]?.content||'技能说明为空')
    }).catch(e=>{if(!controller.signal.aborted)setDetail(e.message)})
    return ()=>controller.abort()
  },[url,selected])
  const visible=(skills||[]).filter(skill=>(skill.name+' '+skill.description+' '+skill.group).toLowerCase().includes(query.trim().toLowerCase()))
  const groups=new Map<string,Skill[]>()
  for(const skill of visible){
    if(!groups.has(skill.group)) groups.set(skill.group,[])
    groups.get(skill.group)!.push(skill)
  }
  return <section className="rc-skill-inventory" aria-label="技能 Skills">
    <h3>技能 <span>Skills · {skills?.length??'…'}</span></h3>
    {!!skills?.length && <label><Search size={14}/><input type="search" placeholder="搜索技能" aria-label="搜索技能" value={query} onChange={e=>setQuery(e.target.value)}/></label>}
    {error?<p role="alert">{error}</p>:!skills?<p role="status">正在读取技能…</p>:!visible.length?<p>{query?'没有匹配的技能':'暂无技能'}</p>:
      Array.from(groups,([path,items])=><details key={path} open className="members-skills">
        <summary title={path}><strong>{items[0].category} · {items.length}</strong><code dir="ltr">{path}</code></summary>
        {items.map(skill=><button key={skill.id} type="button" title={skill.description} onClick={()=>{setDetail('');setSelected(skill)}}>
          <strong>{skill.name}</strong><span>{skill.description}</span>
        </button>)}
      </details>)}
    {selected&&<MemberModal title={selected.name} onClose={()=>setSelected(undefined)}>
      <div className="members-modal-body"><pre className="members-skill-source rc-skill-text">{detail||'正在读取说明…'}</pre></div>
    </MemberModal>}
  </section>
}
