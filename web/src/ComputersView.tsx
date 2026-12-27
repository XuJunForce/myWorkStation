import { BackgroundJobs, ConnectionDialog, MachineRack, matchMachines, useFleet } from './ComputerControls'
import React, { useEffect, useRef, useState } from 'react'
import { Monitor, Search, Plus, X, ChevronDown, Check, MoreHorizontal, LayoutGrid, List, Terminal, Copy, Pencil, Maximize2, Minimize2, Cpu, SlidersHorizontal, ArrowDownUp, Users, Circle, Loader2 } from 'lucide-react'
import { MemberAvatar, runtimeName } from './MembersView'
import type { Agent, ComputerInfo } from './AgentWorkspace'
import './computers.css'

type Preferences = { view: 'cards' | 'list'; status: string; runtimes: string[]; group: string; sort: string }
const defaults: Preferences = { view: 'cards', status: 'all', runtimes: [], group: 'none', sort: 'default' }
function readPreferences(): Preferences {
  try {
    const p = JSON.parse(localStorage.getItem('mws-computers-display') || '{}')
    return { view: p.view === 'list' ? 'list' : 'cards', status: ['all','online','offline','attention'].includes(p.status) ? p.status : 'all', runtimes: Array.isArray(p.runtimes) ? p.runtimes.filter((r: unknown) => typeof r === 'string') : [], group: ['none','provider','prefix'].includes(p.group) ? p.group : 'none', sort: ['default','name','nameDesc'].includes(p.sort) ? p.sort : 'default' }
  } catch { return defaults }
}

function Menu({ label, icon, children, active = false }: { label: string; icon?: React.ReactNode; children: React.ReactNode; active?: boolean }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false) }
    const keyboard = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); root.current?.querySelector('button')?.focus() }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const items = Array.from(root.current?.querySelectorAll<HTMLButtonElement>('[role=menu] button:not(:disabled)') || [])
        const index = items.indexOf(document.activeElement as HTMLButtonElement)
        items[(index + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus()
      }
    }
    document.addEventListener('pointerdown', outside); root.current?.addEventListener('keydown', keyboard)
    const el = root.current
    return () => { document.removeEventListener('pointerdown', outside); el?.removeEventListener('keydown', keyboard) }
  }, [open])
  return <div className="computer-menu" ref={root}>
    <button className={`computer-control ${active ? 'active' : ''}`} aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>{icon}{label}<ChevronDown size={13}/></button>
    {open && <div className="computer-popover" role="menu" aria-label={label} onClick={e => { if ((e.target as HTMLElement).closest('[data-close]')) setOpen(false) }}>{children}</div>}
  </div>
}
function Option({ label, selected, onClick, multi = false }: { label: string; selected: boolean; onClick: () => void; multi?: boolean }) {
  return <button role={multi ? 'menuitemcheckbox' : 'menuitemradio'} aria-checked={selected} className={selected ? 'selected' : ''} onClick={onClick} data-close={multi ? undefined : true}><span>{label}</span>{selected && <Check size={14}/>}</button>
}
function CopyButton({ text }: { text: string }) {
  const [result, setResult] = useState('')
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  return <button className="computer-icon-button" aria-label="复制命令" title={result || '复制命令'} onClick={async () => { try { await navigator.clipboard.writeText(text); setResult('已复制') } catch { setResult('复制失败，请手动选择') } clearTimeout(timer.current); timer.current = setTimeout(() => setResult(''), 2000) }}>{result === '已复制' ? <Check size={15}/> : <Copy size={15}/>}<span className="computer-sr-only" role="status">{result}</span></button>
}
function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const previous = document.activeElement as HTMLElement
    root.current?.querySelector<HTMLButtonElement>('button')?.focus()
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose() }
      if (e.key === 'Tab') {
        const nodes = Array.from(root.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input, textarea, [tabindex="0"]') || [])
        const first = nodes[0], last = nodes[nodes.length - 1]
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus() }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus() }
      }
    }
    const el = root.current; el?.addEventListener('keydown', key)
    return () => { el?.removeEventListener('keydown', key); previous?.focus() }
  }, [onClose])
  return <div className="aw-modal-backdrop computer-backdrop" onClick={onClose}><div ref={root} role="dialog" aria-modal="true" aria-label={title} className="computer-dialog" onClick={e => e.stopPropagation()}><header><h2>{title}</h2><button className="computer-icon-button" aria-label="关闭" onClick={onClose}><X size={18}/></button></header>{children}</div></div>
}

export function ComputersView({ computer, agents, onOpenAgent, onCreateAgent, onSave }: { computer?: ComputerInfo; agents: Agent[]; onOpenAgent: (id: string) => void; onCreateAgent: () => void; onSave: (body: { name?: string; description?: string }) => Promise<boolean> }) {
  const [prefs, setPrefs] = useState(readPreferences)
  const [query, setQuery] = useState('')
  const [profile, setProfile] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [panelWidth, setPanelWidth] = useState(400)
  const [connecting, setConnecting] = useState(false)
  const [editing, setEditing] = useState<'name' | 'description' | null>(null)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [allRuntimes, setAllRuntimes] = useState(false)
  const [runtime, setRuntime] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const container = useRef<HTMLDivElement>(null)
  const closeProfile = () => { setProfile(false); setEditing(null) }
  const update = (p: Partial<Preferences>) => setPrefs(prev => ({ ...prev, ...p }))
  useEffect(() => { try { localStorage.setItem('mws-computers-display', JSON.stringify(prefs)) } catch { /* Storage may be disabled. */ } }, [prefs])
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) { if (editing) setEditing(null); else if (runtime) setRuntime(null); else if (connecting) setConnecting(false); else closeProfile() } }
    document.addEventListener('keydown', key); return () => document.removeEventListener('keydown', key)
  }, [editing, runtime, connecting])
  const fleet=useFleet()
  const [background,setBackground]=useState<string>()
  const remote=fleet.data?.machines||[]
  const paired=matchMachines(remote,query,prefs)
  const localAgents = agents.filter(a => !a.workerId && a.runtime !== 'external' && !a.archived)
  const online = !!computer && ['online','connected'].includes(computer.status)
  const probes = computer?.detectedRuntimes || []
  const missing = probes.filter(p => !p.installed && localAgents.some(a => a.runtime === p.id))
  const attention = missing.length > 0
  const filtered = query.trim() !== '' || prefs.status !== 'all' || prefs.runtimes.length > 0
  const matches = !!computer && `${computer.name} ${computer.hostname || ''} ${computer.slug} 本机`.toLowerCase().includes(query.trim().toLowerCase()) && (prefs.status === 'all' || prefs.status === 'online' && online || prefs.status === 'offline' && !online || prefs.status === 'attention' && attention) && (!prefs.runtimes.length || probes.some(p => p.installed && prefs.runtimes.includes(p.id)))
  const status = online ? '在线' : '离线'
  const openProfile = () => { setProfile(true); setEditing(null) }
  const resource = (label: string) => {
    const value = label === '磁盘' ? computer?.diskUsedPercent : label === '内存' ? computer?.memoryUsedPercent : undefined
    return <div className="computer-resource"><span>{label}</span>{value !== undefined ? <><progress aria-label={label} max={100} value={value}/><span>已用 {Math.round(value)}%</span></> : <span title="当前服务尚未提供该项遥测">—</span>}</div>
  }
  const runtimeList = <div className="computer-runtime-list">{probes.filter(p => p.installed || allRuntimes).map(p => <button key={p.id} onClick={() => setRuntime(p.id)}><Terminal size={14}/><span>{p.name}</span><span className={p.installed ? '' : 'computer-warning'}>{p.installed ? '已检测到' : '未安装'}</span></button>)}</div>
  const save = async (e: React.FormEvent) => { e.preventDefault(); if (!editing || saving) return; setSaving(true); try { if (await onSave({ [editing]: draft.trim() })) setEditing(null) } finally { setSaving(false) } }
  return <div className="computers-page" ref={container}>
    <div className="computers-overview">
      <header className="computers-heading"><h2>计算机</h2><span>{Number(!!computer)+remote.length} 台 Computer · {Number(online)+remote.filter(m=>m.state==='online').length} 台在线 · {agents.filter(a=>!a.archived&&a.runtime!=='external').length} 个 Agent{attention && ' · 1 台需要处理'}</span></header>
      <div className="computers-toolbar" role="toolbar" aria-label="计算机">
        <label className="computers-search"><Search size={16}/><input type="search" aria-label="按名称、主机名或所有者搜索 Computer" placeholder="搜索计算机" value={query} onChange={e => setQuery(e.target.value)}/>{query && <button aria-label="清除搜索" onClick={() => setQuery('')}><X size={14}/></button>}</label>
        <Menu label={{ all: '全部状态', online: '在线', offline: '离线', attention: '需要处理' }[prefs.status] || '全部状态'} icon={<Circle size={15}/>} active={prefs.status !== 'all'}>{Object.entries({ all:'全部状态', online:'在线', offline:'离线', attention:'需要处理' }).map(([id, label]) => <Option key={id} label={label} selected={prefs.status === id} onClick={() => update({ status:id })}/>)}</Menu>
        <Menu label={prefs.runtimes.length ? `运行时 · ${prefs.runtimes.length}` : '运行时'} icon={<Cpu size={15}/>} active={!!prefs.runtimes.length}>{probes.map(p => <Option key={p.id} multi label={p.name} selected={prefs.runtimes.includes(p.id)} onClick={() => update({ runtimes:prefs.runtimes.includes(p.id) ? prefs.runtimes.filter(id => id !== p.id) : [...prefs.runtimes,p.id] })}/>)}</Menu>
        {filtered && <button className="computer-control" onClick={() => { setQuery(''); update({ status:'all', runtimes:[] }) }}>清除筛选</button>}
        <div className="computers-toolbar-spacer"/>
        <Menu label={prefs.group === 'none' ? '分组' : `分组：${prefs.group === 'provider' ? '提供商' : '名称前缀'}`} icon={<SlidersHorizontal size={15}/>} active={prefs.group !== 'none'}>{Object.entries({ none:'不分组', provider:'提供商', prefix:'名称前缀' }).map(([id,label]) => <Option key={id} label={label} selected={prefs.group === id} onClick={() => update({ group:id })}/>)}</Menu>
        <Menu label={`排序：${prefs.sort === 'default' ? '我的优先' : prefs.sort === 'name' ? '名称 A–Z' : '名称 Z–A'}`} icon={<ArrowDownUp size={15}/>}>{Object.entries({ default:'我的优先', name:'名称 A–Z', nameDesc:'名称 Z–A' }).map(([id,label]) => <Option key={id} label={label} selected={prefs.sort === id} onClick={() => update({ sort:id })}/>)}</Menu>
        <div className="computers-view-toggle" role="radiogroup" aria-label="计算机视图">{(['cards','list'] as const).map(v => <button key={v} role="radio" aria-checked={prefs.view === v} onClick={() => update({ view:v })}>{v === 'cards' ? <LayoutGrid size={15}/> : <List size={15}/>}<span>{v === 'cards' ? '卡片' : '列表'}</span></button>)}</div>
        <button className="computer-control" onClick={()=>setBackground('')}><Terminal size={15}/>后台任务</button>
        <button className="computer-add" onClick={() => setConnecting(true)}><Plus size={16}/>添加 Computer</button>
      </div>
      {attention && <div className="computers-attention"><button onClick={() => update({ status:'attention' })}>{computer?.name} 上：运行时未安装</button><span>·</span><button onClick={openProfile}>查看详情</button></div>}
      <div className="computers-canvas">
        {!matches ? paired.length?null:<div className="computers-empty"><Monitor size={36}/><h3>{computer ? '没有匹配的 Computer' : '尚未连接 Computer'}</h3><p>{computer ? '试试其他名称，或清除筛选条件。' : '启动本机工作站服务后，Computer 会自动出现。'}</p>{filtered && <button className="computer-control" onClick={() => { setQuery(''); update({ status:'all', runtimes:[] }) }}>清除筛选</button>}</div> : <>
          {prefs.group !== 'none' && <h3 className="computers-group">{prefs.group === 'provider' ? '本机' : computer.name.split(/[-_.]/)[0]}<span>1</span></h3>}
          <div className={`computers-rack ${prefs.view}`}>
            {prefs.view === 'list' && <div className="computer-list-labels"><span>计算机</span><span>所有者</span><span>Agent</span><span>磁盘</span><span>内存</span><span>运行时</span></div>}
            <article className="computer-card">
              <div className="computer-card-heading"><button className="computer-open" onClick={openProfile}><span className={`computer-device-icon ${online ? 'online' : ''}`}><Monitor size={22}/><i/></span><strong>{computer.name}</strong></button><Menu label="更多操作" icon={<MoreHorizontal size={16}/>}><button role="menuitem" data-close onClick={onCreateAgent}><Plus size={14}/>创建 Agent</button><button role="menuitem" data-close onClick={openProfile}><Monitor size={14}/>查看资料</button><button role="menuitem" disabled title="本机服务由启动它的终端管理">重启（由本机终端管理）</button><button role="menuitem" disabled title="本机 Computer 随工作站服务自动注册">删除计算机（本机自动注册）</button></Menu></div>
              <button className="computer-version" onClick={openProfile}>{computer.version}<span>{status}</span></button>
              <div className="computer-owner"><Users size={13}/>本机</div>
              <div className="computer-agent-avatars">{localAgents.map(a => <button key={a.id} title={a.name} aria-label={a.name} onClick={() => onOpenAgent(a.id)}><MemberAvatar {...a} agent/></button>)}{!localAgents.length && <span>暂无 Agent</span>}</div>
              <div className="computer-metrics">{resource('磁盘')}{resource('内存')}</div>
              {runtimeList}
            </article>
          </div>
        </>}
        <MachineRack machines={paired} agents={agents} prefs={prefs} open={onOpenAgent} manage={()=>setConnecting(true)}/>
      </div>
    </div>
    {profile && computer && <aside className={`computer-profile ${expanded ? 'expanded' : ''}`} style={{ width: expanded ? '100%' : panelWidth }} aria-label="Computer 资料">
      {!expanded && <div className="computer-resizer" role="separator" aria-label="调整资料的宽度" aria-orientation="vertical" tabIndex={0} aria-valuemin={320} aria-valuemax={720} aria-valuenow={panelWidth} onKeyDown={e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); setPanelWidth(w => Math.max(320,Math.min(720,w + (e.key === 'ArrowLeft' ? 20 : -20)))) } }} onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId) }} onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) setPanelWidth(Math.max(320,Math.min(720,(container.current?.getBoundingClientRect().right || 0) - e.clientX))) }}/>} 
      <header className="computer-profile-header"><strong>{computer.name}</strong><button className="computer-icon-button" aria-label={expanded ? '收起' : '展开'} onClick={() => setExpanded(!expanded)}>{expanded ? <Minimize2 size={16}/> : <Maximize2 size={16}/>}</button><button className="computer-icon-button" aria-label="关闭资料" onClick={closeProfile}><X size={18}/></button></header>
      <div className="computer-profile-body">
        <div className="computer-profile-hero"><Monitor size={42}/><h2>{computer.name}</h2><span className={`computer-status ${online ? 'online' : ''}`}><i/>{status}</span><code>{computer.hostname || computer.slug}</code></div>
        {(['name','description'] as const).map(field => <section key={field}><h3>{field === 'name' ? '名称' : '描述'}<button className="computer-icon-button" aria-label={`编辑 Computer ${field === 'name' ? '名称' : '描述'}`} onClick={() => { setEditing(field); setDraft(field === 'name' ? computer.name : computer.description || '') }}><Pencil size={13}/></button></h3>{editing === field ? <form className="computer-edit" onSubmit={save}>{field === 'name' ? <input autoFocus aria-label="Computer 名称" required maxLength={100} value={draft} onChange={e => setDraft(e.target.value)}/> : <textarea autoFocus aria-label="Computer 描述" maxLength={3000} value={draft} onChange={e => setDraft(e.target.value)}/>}<div><button type="button" disabled={saving} onClick={() => setEditing(null)}>取消</button><button type="submit" disabled={saving || field === 'name' && !draft.trim()}>{saving ? <Loader2 size={14} className="spin"/> : '保存'}</button></div></form> : <p>{field === 'name' ? computer.name : computer.description || '没有描述'}</p>}</section>)}
        <section><h3>信息</h3><dl><dt>OS</dt><dd>{computer.os}</dd><dt>Computer 版本</dt><dd>{computer.version}</dd><dt>工作目录</dt><dd><code>{computer.workdir}</code></dd><dt>检测到的运行时</dt><dd>{runtimeList}<button className="computer-text-button" onClick={() => setAllRuntimes(!allRuntimes)}>{allRuntimes ? '仅显示已检测到的运行时' : '显示所有支持的运行时'}</button></dd><dt>创建时间</dt><dd>{new Date(computer.created).toLocaleDateString('zh-CN')}</dd><dt>所有者</dt><dd>本机</dd></dl></section>
        <section><h3>这台 Computer 上的 Agent <span>{localAgents.length}</span><button className="computer-control" onClick={onCreateAgent}><Plus size={13}/>创建 Agent</button></h3><div className="computer-profile-agents">{localAgents.map(a => <React.Fragment key={a.id}><button onClick={() => onOpenAgent(a.id)}><MemberAvatar {...a} agent/><span><strong>{a.name}</strong><small>{runtimeName(a.runtime)} · {a.model || '默认模型'}</small></span><i className={`aw-dot ${a.enabled ? a.status : 'stopped'}`}/></button><button className="computer-bg-row" aria-label={a.name+' 的后台任务'} onClick={()=>setBackground(a.id)}>后台任务 <ChevronDown size={12}/></button></React.Fragment>)}{!localAgents.length && <p>还没有 Agent。创建一个队友开始协作。</p>}</div></section>
        <section><h3>操作</h3><p>本机 Computer 随 myWorkStation 服务启动，运行时状态自动检测。</p><button className="computer-control" onClick={() => setNotice('停止并重新运行启动服务的终端命令，即可重启本机 Computer。当前页面不会中断正在执行的 Agent。')}>重启说明</button><p role="status">{notice}</p><h3>从这台 Computer 的终端验证</h3><p>检查本机 CLI 是否可用：</p>{probes.filter(p => p.command && !p.path?.startsWith('builtin:')).map(p => <div className="computer-command" key={p.id}><code>{p.command} --version</code><CopyButton text={`${p.command} --version`}/></div>)}</section>
      </div>
    </aside>}
    {connecting && <ConnectionDialog fleet={fleet} close={()=>setConnecting(false)}/>}
    {background!==undefined&&<BackgroundJobs agents={localAgents} initial={background} close={()=>setBackground(undefined)}/>}
    {runtime && <Dialog title={probes.find(p => p.id === runtime)?.name || '运行时'} onClose={() => setRuntime(null)}><div className="computer-connect-body"><dl><dt>安装状态</dt><dd>{probes.find(p => p.id === runtime)?.installed ? '已检测到' : '未安装'}</dd><dt>路径 / 命令</dt><dd><code>{probes.find(p => p.id === runtime)?.path || probes.find(p => p.id === runtime)?.command}</code></dd></dl><p className="computer-muted">运行时账户和额度尚未提供遥测。安装检测不代表账户已登录。</p></div></Dialog>}
  </div>
}
