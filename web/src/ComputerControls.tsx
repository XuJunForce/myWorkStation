import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowRightLeft, Check, Copy, Monitor, Play, ShieldCheck, Square, Terminal } from 'lucide-react'
import { readAgentResponse, type Agent, type ComputerInfo } from './agentWorkspaceApi'
import { ManagementDialog, SectionTabs } from './ManagementDialog'
import { agentPresence } from './agentPresence'
import './computer-controls.css'

type Machine={id:string;name:string;system:string;version:string;codex:boolean;state:'pending'|'online'|'offline';lastSeen?:string;expires?:number;disk?:number;memory?:number}
type Fleet={machines:Machine[];host?:{origin:string;code?:string;state:string};publicUrl?:string;until?:number;invitation?:string}
type Job={id:string;fromApp?:boolean;agent:string;label:string;state:string;start:string;end?:string;reason:string;memoryMb:number;limitMb:number;bytes:number}
type Jobs={templates:{id:string;label:string;version:string}[];jobs:Job[];limitMb:number;issue?:string}
type RackPrefs={runtimes:string[];status:string;group:string;sort:string;view:string}
const label:Record<string,string>={pending:'等待确认',approved:'已连接',online:'在线',offline:'离线',revoked:'连接已撤销'}
const fmt=(s?:string)=>s?new Date(s).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'—'
const restriction='仅支持标准 Codex CLI 的文字推理。对话上下文、记忆及获准使用的应用结果会发送到目标设备，凭据和本机文件保留在原工作站。'
function useComputerData<T>(scope:string,enabled=true){
  const [data,setData]=useState<T>(),[busy,setBusy]=useState(false),[error,fail]=useState('')
  const seq=useRef(0),locked=useRef(false)
  const run=useCallback(async(body?:object,signal?:AbortSignal)=>{
    if(locked.current)return
    const n=++seq.current
    if(body){locked.current=true;setBusy(true)}
    try{
      const r=await fetch('/api/agents/'+scope,{method:body?'POST':'GET',cache:'no-store',headers:{'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,signal})
      const v=await readAgentResponse<T>(r)
      if(n!==seq.current||signal?.aborted)return
      setData(v)
      if(body)fail('')
      return v
    }catch(e){
      if(!signal?.aborted&&n===seq.current)fail((e as Error).message)
    }finally{if(body){locked.current=false;setBusy(false)}}
  },[scope])
  useEffect(()=>{
    if(!enabled)return
    const ctl=new AbortController()
    let timer=0
    const load=async()=>{
      if(!document.hidden)await run(undefined,ctl.signal)
      if(!ctl.signal.aborted)timer=window.setTimeout(load,4000)
    }
    void load()
    return()=>{ctl.abort();clearTimeout(timer)}
  },[enabled,run])
  return {data,busy,error,run,fail}
}
export function useFleet(enabled=true){return useComputerData<Fleet>('computers',enabled)}
type FleetControls=ReturnType<typeof useFleet>

export function ConnectionDialog({fleet,close}:{fleet:FleetControls;close:()=>void}){
  const {data,busy,error,run,fail}=fleet
  const [mode,setMode]=useState('host')
  const [link,setLink]=useState(''),[paste,setPaste]=useState('')
  const [copied,setCopied]=useState(false)
  const [approval,setApproval]=useState<Record<string,string>>({})
  const [confirm,ask]=useState('')
  const pending=data?.machines.filter(m=>m.state==='pending')||[]
  const active=(data?.until||0)*1000>Date.now()
  const host=data?.host
  const change=(id:string)=>{setMode(id);ask('');fail('')}
  return <ManagementDialog title="连接 Computer" busy={busy} close={close}>
    <SectionTabs choices={[[ 'host','添加其他计算机'+(pending.length?' · '+pending.length:'')],['join','连接到工作站']]} value={mode} label="连接方向" change={change}/>
    <div className="rc-manage-body rc-settings-form">
      {error&&<span role="alert" className="rc-review-error">{error}</span>}
      {mode==='host'?<>
        <b>让另一台计算机运行 Agent</b>
        <small>当前支持本机运行 Agent。要添加设备，在目标设备的「连接到工作站」中粘贴一次性链接，再回来输入对方屏幕上的 6 位配对码。</small>
        {pending.map(m=><form className="rc-manage-block" key={m.id} onSubmit={async e=>{
          e.preventDefault()
          if(await run({action:'approve',id:m.id,code:approval[m.id],confirm:true}))ask('')
        }}>
          <b>{m.name} · {m.system}</b>
          <small>仅批准你认识的设备。{restriction}</small>
          <label>配对码<input required maxLength={6} inputMode="numeric" pattern="[0-9]{6}" placeholder="输入 6 位数字" value={approval[m.id]||''} onChange={e=>setApproval({...approval,[m.id]:e.target.value})}/></label>
          <footer><button type="button" disabled={busy} onClick={()=>void run({action:'revoke',id:m.id})}>拒绝</button><button className="aw-primary" disabled={busy}>批准连接</button></footer>
        </form>)}
        {data&&!data.publicUrl?<section className="rc-manage-block">
          <b>当前仅开放本机入口</b>
          <small>如需接收设备申请，请为独立协作入口配置 HTTPS 地址。仅转发协作端口，工作站管理端口 47821 保持本地访问。</small>
          <code>MWS_COLLAB_ADDR<br/>MWS_COLLAB_PUBLIC_URL</code>
        </section>:data&&<>
          <small>{data.publicUrl} · 链接 10 分钟内可使用一次。重新生成会撤销之前的链接。</small>
          {active&&link&&<label>一次性链接<input readOnly value={link} onFocus={e=>e.target.select()}/></label>}
          <footer>
            {active&&<button disabled={busy} onClick={async()=>{if(await run({action:'cancel_invite'}))setLink('')}}>撤销链接</button>}
            {active&&link?<button className="aw-primary" onClick={async()=>{try{await navigator.clipboard.writeText(link);setCopied(true)}catch{fail('请选中上方链接后复制')}}}>{copied?<Check size={13}/>:<Copy size={13}/>} {copied?'已复制':'复制链接'}</button>
            :<button disabled={busy} className="aw-primary" onClick={async()=>{const v=await run({action:'invite'});if(v){setLink(v.invitation||'');setCopied(false)}}}>{active?'重新生成链接':'生成连接链接'}</button>}
          </footer>
        </>}
        {data?.machines.filter(m=>m.state!=='pending').map(m=><section className="rc-manage-block" key={m.id}>
          <div className="rc-manage-row"><b>{m.name}</b><small>{label[m.state]} · {m.system}</small></div>
          <small>{m.version} · {m.codex?'Codex CLI':'未检测到 Codex CLI'} · 最近连接 {fmt(m.lastSeen)}</small>
          {confirm===m.id&&<p>撤销后会停止该计算机上的 Agent，未执行的消息将取消，重新启动前请核实结果。</p>}
          <footer>{confirm===m.id&&<button onClick={()=>ask('')}>取消</button>}<button disabled={busy} onClick={()=>{if(confirm===m.id)void run({action:'revoke',id:m.id,confirm:true});else ask(m.id)}}>{confirm===m.id?'确认撤销并停止':'撤销连接'}</button></footer>
        </section>)}
      </>:host?<section className="rc-manage-block">
        <b>{host.origin}</b>
        <span>{label[host.state]||host.state}</span>
        {host.code&&<><small>在工作站输入下方配对码。未确认前不会接收任务。</small><strong className="rc-pair-code">{host.code}</strong></>}
        {host.state==='approved'&&<p>此工作站可请求本机进行文字推理。会消耗本机 Codex 额度。</p>}
        {confirm==='unpair'&&<p>将终止本机对该工作站的处理。若网络不通，请同时在对端撤销连接。</p>}
        <footer><button disabled={busy} onClick={()=>{if(confirm==='unpair')void run({action:'unpair',confirm:true});else ask('unpair')}}>{confirm==='unpair'?'确认断开':'断开连接'}</button></footer>
      </section>:<form className="rc-settings-form" onSubmit={async e=>{e.preventDefault();if(await run({action:'request',invite:paste.trim(),confirm:true}))setPaste('')}}>
        <b>在这台计算机上接收任务</b>
        <label>工作站连接链接<input autoComplete="off" type="password" autoCapitalize="off" placeholder="https://…/collab/device#…" value={paste} required onChange={e=>setPaste(e.target.value)}/></label>
        <small>仅使用你信任的工作站生成的链接。连接后会定期报告名称、系统、磁盘、内存使用率和 Codex 可用状态。获准的文字请求会消耗本机 Codex 额度。</small>
        <label><input type="checkbox" required/>允许此工作站使用本机 Codex CLI 处理文字</label>
        <footer><button className="aw-primary" disabled={busy||!paste.trim()}>请求连接</button></footer>
      </form>}
    </div>
  </ManagementDialog>
}

export function matchMachines(machines:Machine[],query:string,prefs:RackPrefs){
  return machines.filter(m=>
    (m.name+' '+m.system+' '+m.id).toLowerCase().includes(query.trim().toLowerCase())&&
    (prefs.status==='all'||prefs.status===m.state||prefs.status==='attention'&&(m.state==='pending'||!m.codex))&&
    (!prefs.runtimes.length||m.codex&&prefs.runtimes.includes('codex'))
  ).sort((a,b)=>(prefs.sort==='nameDesc'?-1:1)*a.name.localeCompare(b.name,'zh-CN'))
}

export function MachineRack({machines,agents,prefs,manage,open}:{machines:Machine[];agents:Agent[];prefs:RackPrefs;manage:()=>void;open:(id:string)=>void}){
  if(!machines.length)return null
  return <>
    {prefs.group!=='none'&&<h3 className="computers-group">已配对的计算机 <span>{machines.length}</span></h3>}
    <div className={'computers-rack rc-paired-rack '+prefs.view}>{machines.map(m=><article className="computer-card" key={m.id}>
      <div className="computer-card-heading"><button className="computer-open" onClick={manage}><span className="computer-device"><Monitor size={21}/></span><strong>{m.name}</strong></button></div>
      <button className="computer-version" onClick={manage}>{m.version}<span>{label[m.state]}</span></button>
      <div className="computer-owner">{m.system}</div>
      <div className="computer-agent-avatars">{agents.filter(a=>a.workerId===m.id&&!a.archived).map(a=><button key={a.id} onClick={()=>open(a.id)}>{a.name}</button>)}</div>
      <div className="computer-metrics">{(['disk','memory'] as const).map(k=><div className="computer-resource" key={k}><span>{k==='disk'?'磁盘':'内存'}</span>{m[k]!=null?<><progress max="100" value={m[k]}/><span>已用 {Math.round(m[k]!)}%</span></>:<span>—</span>}</div>)}</div>
      <div className="computer-runtime-list"><button onClick={manage}><ShieldCheck size={14}/>{m.state==='pending'?'核对配对码':m.codex?'Codex CLI':'未安装 Codex CLI'}</button></div>
    </article>)}</div>
  </>
}

export function ComputerFacts({agent,computer}:{agent:Agent;computer?:ComputerInfo}){
  const external=agent.runtime==='external'
  const [dialog,show]=useState(false)
  const {data,error,busy,run,fail}=useFleet(!external&&(agent.runtime==='codex'||!!agent.workerId))
  const [target,select]=useState('')
  const [notice,tell]=useState('')
  const device=data?.machines.find(m=>m.id===agent.workerId)
  const remote=!!agent.workerId
  const connected=external?agentPresence(agent).state==='idle':remote?device?.state==='online':['online','connected'].includes(computer?.status||'')
  const name=external?'外部 Agent':remote?device?.name||agent.computer:computer?.name||'本机'
  const available=data?.machines.filter(m=>m.id!==agent.workerId&&m.state==='online'&&m.codex)||[]
  return <>
    <dt>计算机</dt><dd>{name}
      {!external&&!agent.archived&&agent.runtime==='codex'&&<button type="button" aria-label="迁移到另一台计算机" title="迁移到另一台计算机" onClick={()=>{select('');fail('');show(true)}}><ArrowRightLeft size={14}/></button>}
      {notice&&<small role="status">{notice}</small>}
    </dd>
    <dt>Computer 状态</dt><dd><i className={'rc-mark '+(connected?'done':'closed')}/>{connected?'在线':external?agentPresence(agent).text:remote?'离线':'未连接'}</dd>
    {!external&&<><dt>Computer 版本</dt><dd>{(remote?device?.version:computer?.version)||'—'}</dd></>}
    {dialog&&<ManagementDialog title="迁移到另一台计算机" busy={busy} close={()=>show(false)}>
      <form className="rc-manage-body rc-settings-form" onSubmit={async e=>{
        e.preventDefault()
        if(await run({action:'migrate',agent:agent.id,id:target,confirm:true})){show(false);tell('已切换执行设备');setTimeout(()=>tell(''),4000)}
      }}>
        <b>{agent.name} · {name}</b>
        <small>{restriction}</small>
        {error&&<div role="alert">{error}</div>}
        {agent.runtimeCommand||Object.keys(agent.env||{}).length||agent.fastMode?<p>请先关闭快速模式，清除自定义命令和环境变量。</p>:!available.length&&!remote?<p>暂无可用的已配对设备。请打开「计算机」添加 Computer 并完成配对。</p>:<>
          <label>目标计算机<select required value={target} onChange={e=>select(e.target.value)}>
            <option value="">选择在线设备</option>{remote&&<option value="local">{computer?.name} · 本机</option>}
            {available.map(m=><option key={m.id} value={m.id}>{m.name} · {m.system} · {m.id.slice(0,6)}</option>)}
          </select></label>
          <label><input type="checkbox" required/>确认停止该 Agent 的后台任务，并切换执行设备</label>
          <footer><button className="aw-primary" disabled={busy||!target||agent.status==='working'||!!agent.queue}>确认迁移</button></footer>
          {(agent.status==='working'||!!agent.queue)&&<small>执行或排队中的任务结束后可以迁移。</small>}
        </>}
      </form>
    </ManagementDialog>}
  </>
}

function duration(job:Job){
  const s=Math.max(0,Math.round(((job.end?Date.parse(job.end):Date.now())-Date.parse(job.start))/1000))
  return s<60?s+' 秒':s<3600?Math.floor(s/60)+' 分 '+s%60+' 秒':Math.floor(s/3600)+' 时 '+Math.floor(s/60)%60+' 分'
}
function memory(mb:number){return !mb?'不限':mb>=1024&&mb%1024===0?mb/1024+' GB':mb+' MB'}
function JobLine({job,busy,stop}:{job:Job;busy:boolean;stop:()=>void}){
  return <div className="rc-job-line">
    <div><b><i className={'rc-mark '+(job.state==='running'?'done':'closed')}/>{job.label}</b>
      <small>{job.state==='running'?'正在运行':job.state==='stopping'?'正在停止':job.reason} · {duration(job)}</small>
      <small>{job.fromApp?'应用申请':'手动启动'} · {fmt(job.start)} · 日志 {job.bytes<1024?job.bytes+' B':Math.ceil(job.bytes/1024)+' KB'}</small>
    </div>
    <small>{job.memoryMb?job.memoryMb+' MB':job.end?'—':'采样中'} / {memory(job.limitMb)}</small>
    {!job.end&&<button type="button" disabled={busy||job.state!=='running'} onClick={stop}><Square size={12}/>停止</button>}
  </div>
}
export function BackgroundJobs({agents,close,initial}:{agents:Agent[];close:()=>void;initial?:string}){
  const {data,busy,error,run}=useComputerData<Jobs>('processes')
  const [selected,select]=useState(initial||'')
  const [template,choose]=useState('')
  const [starting,prepare]=useState(false)
  const [checked,confirm]=useState(false)
  const options=agents.filter(a=>a.enabled&&!a.archived&&a.runtime!=='external'&&!a.workerId)
  const current=options.find(a=>a.id===selected)||(!selected?options[0]:undefined)
  const choice=data?.templates.find(t=>t.version===template)||(!template?data?.templates[0]:undefined)
  const jobs=data?.jobs.filter(j=>!initial||j.agent===initial)||[]
  const active=jobs.filter(j=>!j.end)
  const ended=jobs.filter(j=>!!j.end)
  const stopping=active.some(j=>j.state==='stopping')
  useEffect(()=>{
    if(!stopping)return
    const ctl=new AbortController()
    const timer=setTimeout(()=>void run(undefined,ctl.signal),350)
    return ()=>{ctl.abort();clearTimeout(timer)}
  },[stopping,run])
  const row=(j:Job)=><JobLine key={j.id} job={j} busy={busy} stop={()=>void run({action:'stop',id:j.id})}/>
  return <ManagementDialog title="后台任务" busy={busy} close={close} wide>
    <div className="rc-manage-body rc-settings-form">
      {(error||data?.issue)&&<span role="alert" className="rc-review-error">{error||data?.issue}</span>}
      {data&&<>
        <div className="rc-manage-row"><b>本机 · {active.length} 个运行中</b>
          {!starting&&<button className="rc-start" disabled={!options.length||!choice} onClick={()=>{prepare(true);confirm(false)}}><Play size={13}/>启动任务</button>}
        </div>
        {starting?<form className="rc-settings-form rc-manage-block" onSubmit={async e=>{
          e.preventDefault()
          if(current&&choice&&checked&&await run({action:'start',agent:current.id,template:choice.id,version:choice.version,confirm:true})){prepare(false);confirm(false)}
        }}>
          <label>所属 Agent<select value={current?.id||''} disabled={!!initial} required onChange={e=>{select(e.target.value);confirm(false)}}>
            {options.map(a=><option value={a.id} key={a.id}>{a.name}</option>)}
          </select></label>
          <label>预设程序<select value={choice?.version||''} required onChange={e=>{choose(e.target.value);confirm(false)}}>
            {!choice&&<option value="">模板已更新，请重新选择</option>}
            {data.templates.map(t=><option key={t.id} value={t.version}>{t.label}</option>)}
          </select></label>
          <small>{choice?.id==='disk-watch'?'每 30 秒记录一次数据目录所在磁盘的使用率，不读取文件内容。':'程序由本机管理员配置，使用当前系统用户的权限运行。'}停止 Agent 或迁移时，工作站会停止它的后台程序。</small>
          <label><input type="checkbox" checked={checked} required onChange={e=>confirm(e.target.checked)}/>我已确认在此计算机上运行这个程序</label>
          <footer><button type="button" onClick={()=>prepare(false)}>取消</button><button className="aw-primary" disabled={busy||!checked||!choice||!current}>确认启动</button></footer>
        </form>:<small>每位 Agent 最多同时运行 8 个任务。单个任务内存上限 {memory(data.limitMb)}，每份日志最多存储 20 MB。<br/>日志仅保存在本机。可从应用中心启用「后台任务」，让 Agent 提交运行申请。</small>}
        {!options.length&&<p>请先启用本机 Agent。</p>}
        {!jobs.length&&!starting&&<div className="rc-review-empty"><Terminal size={27}/>暂无后台任务</div>}
        {Array.from(new Set(active.map(j=>j.agent))).map(id=><section className="rc-manage-block" key={id}>
          <strong>{agents.find(a=>a.id===id)?.name||id}</strong>
          {active.filter(j=>j.agent===id).map(row)}
        </section>)}
        {ended.length>0&&<section><b>最近结束</b>{ended.map(j=>row({...j,label:(agents.find(a=>a.id===j.agent)?.name||j.agent)+' · '+j.label}))}</section>}
      </>}
    </div>
  </ManagementDialog>
}
