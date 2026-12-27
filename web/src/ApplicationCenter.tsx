import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Blocks, Check, CircleCheck, Cloud, KeyRound, ListChecks, NotebookText, Plus, ShieldCheck } from 'lucide-react'
import { readAgentResponse, type Agent, type AgentMessage } from './agentWorkspaceApi'
import { ManagementDialog, SectionTabs } from './ManagementDialog'

type Tool={name:string;description:string;schema?:object}
type Connection={id:string;label:string;auth:boolean;active:boolean;checked:string}
type Installed={id:string;kind:'builtin'|'mcp'|'login'|'process';name:string;summary:string;endpoint?:string;tools:Tool[];accounts?:Connection[];default?:string;grants?:Record<string,string>;grantAll:boolean}
type Request={processTemplate?:{id:string;label:string};id:string;agent:string;app:string;arguments:object;tool:string;state:string;selected?:string}
type Apps={catalog:Installed[];installed?:Record<string,Installed>;requests:Request[]}
const defaultEndpoint='/api/agents/applications'
const status:Record<string,string>={pending:'等待你确认',running:'调用中',completed:'已完成',failed:'调用失败',rejected:'已拒绝',revoked:'已撤销',interrupted:'执行中断'}
function granted(app:Installed,aid:string){
  const value=app.grants?.[aid]
  return value?value!=='denied':app.grantAll
}
async function request<T>(endpoint:string,body?:object,signal?:AbortSignal){
  const res=await fetch(endpoint,{method:body?'POST':'GET',cache:'no-store',headers:{'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,signal})
  return readAgentResponse<T>(res)
}
function useApplications(endpoint=defaultEndpoint){
  const [data,setData]=useState<Apps>()
  const [error,fail]=useState('')
  const [busy,setBusy]=useState(false)
  const inflight=useRef(false)
  useEffect(()=>{
    const controller=new AbortController()
    const refresh=()=>{if(!inflight.current)void request<Apps>(endpoint,undefined,controller.signal).then(v=>{if(!inflight.current)setData(v)}).catch(e=>{if(!controller.signal.aborted)fail(e.message)})}
    refresh()
    document.addEventListener('mws-apps-change',refresh)
    return ()=>{controller.abort();document.removeEventListener('mws-apps-change',refresh)}
  },[endpoint])
  const run=async(body:object)=>{
    if(inflight.current)return false
    inflight.current=true;setBusy(true);fail('')
    try{const next=await request<Apps>(endpoint,body);setData(next);document.dispatchEvent(new Event('mws-apps-change'));return true}
    catch(e){fail((e as Error).message);return false}
    finally{inflight.current=false;setBusy(false)}
  }
  return {data,error,fail,busy,run}
}
function Grant({app,agent,busy,run}:{app:Installed;agent:Agent;busy:boolean;run:(body:object)=>Promise<boolean>}){
  const allowed=granted(app,agent.id)
  const value=allowed?app.grants?.[agent.id]||'default':'denied'
  const ac=app.accounts?.find(a=>a.id===(value==='default'?app.default:value))
  return <div className="rc-manage-row">
    <div><b>{agent.name}</b><small>{!allowed?'已撤销':app.kind==='mcp'?ac?.active?ac.label:'连接已断开':'已授权'}</small></div>
    <select aria-label={agent.name+' 的访问权限'} disabled={busy} value={value} onChange={e=>{
      const grant=e.target.value
      void run({id:app.id,action:grant==='denied'?'revoke':'grant',agent:agent.id,grant})
    }}>
      <option value="denied">不允许</option>
      <option value="default">{app.kind==='mcp'?'服务器默认连接':'允许'}</option>
      {app.accounts?.map(a=><option key={a.id} disabled={!a.active} value={a.id}>{a.label}{a.active?'':'（已断开）'}</option>)}
    </select>
  </div>
}

export function AgentApplicationsAccess({agent}:{agent:Agent}){
  const {data,busy,error,run}=useApplications()
  const [open,setOpen]=useState(false)
  const installed=Object.values(data?.installed||{})
  return <section className="rc-agent-apps" aria-label="应用访问权限">
    <div className="rc-hstack"><b>应用</b><button className="rc-auto" onClick={()=>setOpen(true)}>管理应用</button></div>
    {error&&<small role="alert">{error}</small>}
    {data&&!installed.length&&<small>工作区暂无已安装的应用</small>}
    {installed.map(app=><div className="rc-manage-row" key={app.id}>
      <div><b>{app.name}</b><small>{app.accounts?.find(a=>a.id===app.grants?.[agent.id])?.label||app.summary}</small></div>
      <button disabled={busy} onClick={()=>void run({action:granted(app,agent.id)?'revoke':'grant',id:app.id,agent:agent.id})}>{granted(app,agent.id)?'撤销':'授予访问权限'}</button>
    </div>)}
    {open&&<ApplicationCenter agents={[agent]} close={()=>setOpen(false)}/>}
  </section>
}
export function ApplicationRequestCard({card}:{card:NonNullable<AgentMessage['appCard']>}){
  const [open,setOpen]=useState(false)
  return <div className="rc-app-approval">
    <ShieldCheck size={18}/><div><strong>{card.name}</strong><code>{card.tool}</code></div>
    {card.state==='pending'?<button onClick={()=>setOpen(true)}>查看授权请求</button>:<small>{status[card.state]}</small>}
    {open&&<ApplicationCenter agents={[]} focus={card.id} close={()=>setOpen(false)}/>}
  </div>
}

export function ApplicationCenter({agents,close,focus,endpoint=defaultEndpoint}:{endpoint?:string;agents:Agent[];close:()=>void;focus?:string}){
  const {data,busy,error,fail,run}=useApplications(endpoint)
  const [tab,show]=useState(focus?'requests':'installed')
  const [current,setCurrent]=useState('')
  const [name,setName]=useState('')
  const [url,setURL]=useState('')
  const [label,setLabel]=useState('')
  const [secret,setSecret]=useState('')
  const [query,filter]=useState('')
  const [confirm,ask]=useState('')
  const [all,setAll]=useState(false)
  const [list,setList]=useState<Tool[]>()
  const [tools,pick]=useState<string[]>([])
  const [checking,setChecking]=useState(false)
  const pause=checking||busy
  const installed=Object.values(data?.installed||{})
  const catalog=data?.catalog||[]
  const added=data?.installed?.[current]
  const selected=added||catalog.find(a=>a.id===current)
  const local=agents.filter(a=>a.runtime!=='external'&&!a.archived)
  function reset(){
    setName('');setURL('');setSecret('');setLabel('');setList(undefined);pick([]);ask('');setAll(false);fail('')
  }
  function change(t:string){
    if(pause)return
    reset();show(t);setCurrent('');filter('')
  }
  const save=async()=>{
    if(tab==='mcp'&&!list){
      setChecking(true);fail('')
      try{const value=await request<{tools:Tool[]}>(endpoint,{action:'inspect',endpoint:url,key:secret});setList(value.tools)}
      catch(e){fail((e as Error).message)}
      finally{setChecking(false)}
      return
    }
    const ok=await run({action:tab==='mcp'?'install_mcp':'connect',id:current,name,endpoint:url,key:secret,label,grantAll:all,tools})
    if(ok)change('installed')
  }
  const defaults=<label className="rc-switch"><input type="checkbox" checked={all} onChange={e=>setAll(e.target.checked)}/>允许全部工作区 Agent 使用，之后可逐个撤销</label>
  const apps=(tab==='installed'?installed:catalog).filter(a=>(a.name+' '+a.summary).toLowerCase().includes(query.toLowerCase()))
  return <ManagementDialog title="应用" close={close} busy={pause} wide>
    <SectionTabs label="应用范围" value={tab} change={change} choices={[[ 'installed','你的'],['discover','发现'],['requests','待处理 '+(data?.requests.length||0)],['mcp',<><Plus size={14}/>添加应用</>]]}/>
    <div className="rc-manage-body">
      {error&&<p role="alert" className="rc-review-error">{error}</p>}
      {!data&&!error&&<small>读取工作区应用…</small>}
      {data&&tab==='requests'?<>
        {!data.requests.length&&<div className="rc-review-empty"><CircleCheck size={25}/>没有待处理请求</div>}
        {data.requests.filter(r=>!focus||focus===r.id).map(req=>{
          const app=data.installed?.[req.app]
          const ac=app?.accounts?.find(a=>a.id===req.selected)
          return <article className="rc-manage-block" key={req.id}>
            <b>{agents.find(a=>a.id===req.agent)?.name||req.agent} 申请调用 {app?.name}</b>
            <small>工具 {req.tool} {ac?' · 账号 '+ac.label:''}</small>
            {app?.endpoint&&<small>以下参数会发送至 {new URL(app.endpoint).origin}，结果交给该 Agent 在原会话回复。</small>}
            {req.processTemplate?<div><strong>{req.tool==='start_background'?'启动':'停止'} · {req.processTemplate.label}</strong><p>由本机工作站以当前用户的权限执行。可在计算机页面查看运行状态和停止任务。</p></div>:<pre>{JSON.stringify(req.arguments,null,2)}</pre>}
            <div className="rc-hstack">
              <button disabled={busy||req.state!=='pending'} onClick={()=>void run({action:'reject',request:req.id})}>拒绝</button>
              <button className="rc-auto" disabled={busy||req.state!=='pending'} onClick={()=>void run({action:'allow',request:req.id})}>
                {req.state==='running'?'调用中…':app&&granted(app,req.agent)?'本次允许':'授予访问权限并继续'}
              </button>
            </div>
          </article>
        })}
      </>:tab==='mcp'||tab==='connect'?<form className="rc-settings-form" onSubmit={e=>{e.preventDefault();void save()}}>
        <b>{tab==='mcp'?'用 MCP 地址连接':'新的共享连接 · '+added?.name}</b>
        {tab==='mcp'&&<>
          <label>应用名称<input required value={name} onChange={e=>setName(e.target.value)} maxLength={55} placeholder="团队文档"/></label>
          <label>Streamable HTTP 地址<input required type="url" placeholder="https://…/mcp" value={url} onChange={e=>{setURL(e.target.value);setList(undefined);pick([])}}/></label>
        </>}
        <label>连接名称<input required value={label} onChange={e=>setLabel(e.target.value)} maxLength={48} placeholder="团队账号"/></label>
        <label>Bearer 密钥（可选）<input type="password" autoComplete="off" value={secret} onChange={e=>{setSecret(e.target.value);setList(undefined);pick([])}}/></label>
        <small>连接时只会请求工具清单。请使用可信的公网 HTTPS 地址。密钥保存在本机工作站，Agent 看不到它。</small>
        {list&&<>
          <b>允许的工具 · {tools.length} / {list.length}</b>
          <small>调用前会显示参数并请求你的确认。</small>
          {list.map(t=><label key={t.name} className="rc-switch"><input type="checkbox" checked={tools.includes(t.name)} onChange={e=>pick(e.target.checked?[...tools,t.name]:tools.filter(n=>n!==t.name))}/><span>{t.name}<small>{t.description}</small></span></label>)}
          {defaults}
        </>}
        <footer>
          <button type="button" disabled={pause} onClick={()=>change('installed')}>取消</button>
          <button className="aw-primary" disabled={pause||!!list&&!tools.length}>{pause?'正在连接…':tab==='connect'?'添加连接':list?'确认安装':'读取工具清单'}</button>
        </footer>
      </form>:selected?<section>
        <div className="rc-hstack"><button onClick={()=>change(tab)}><ArrowLeft size={14}/>返回</button><strong>{selected.name}</strong></div>
        <p>{selected.summary}</p>
        {selected.endpoint&&<small>{selected.endpoint}</small>}
        <section className="rc-manage-block">
          <b>工具权限</b>
          {selected.tools.map(t=><div key={t.name}><code>{t.name}</code><small>{t.description}</small></div>)}
        </section>
        {!added?<form className="rc-settings-form" onSubmit={async e=>{e.preventDefault();if(await run({action:'install',id:current,grantAll:all}))change('installed')}}>
          {defaults}
          <footer><button className="aw-primary" disabled={busy}>确认安装</button></footer>
        </form>:<>
          {added.kind==='mcp'&&<section className="rc-manage-block">
            <div className="rc-hstack"><b>共享连接</b><button className="rc-auto" onClick={()=>{reset();show('connect')}}><Plus size={13}/>添加连接</button></div>
            {added.accounts?.map(a=><div key={a.id} className="rc-manage-row">
              <div><b>{a.label}</b><small>{a.active?(a.auth?'密钥连接':'无需密钥'):'已断开'} {a.id===added.default&&' · 服务器默认'}</small></div>
              {a.active&&<div className="rc-hstack">
                {a.id!==added.default&&<button disabled={busy} onClick={()=>void run({action:'default',id:current,account:a.id})}>设为默认</button>}
                <button disabled={busy} onClick={()=>{if(confirm===a.id)void run({action:'disconnect',id:current,account:a.id});else ask(a.id)}}>{confirm===a.id?'确认断开并删除密钥':'断开'}</button>
              </div>}
            </div>)}
          </section>}
          <div className="rc-manage-block">
            <b>Agent 的访问权限</b>
            {added.kind==='process'&&<small>撤销后会停止该 Agent 通过此应用启动的任务。</small>}
            {local.map(agent=><Grant key={agent.id} agent={agent} app={added} busy={busy} run={run}/>)}
            {!local.length&&<small>请在工作区的应用管理中调整所有成员的权限</small>}
          </div>
          <div className="rc-hstack">
            {confirm==='uninstall'&&added.kind==='process'&&<small>卸载后会停止所有通过此应用启动的后台任务。手动启动的任务会保留。</small>}
            <button disabled={busy} onClick={async()=>{
              if(confirm!=='uninstall'){ask('uninstall');return}
              if(await run({action:'uninstall',id:current}))change('installed')
            }}>{confirm==='uninstall'?'确认卸载并撤销全部连接':'卸载应用'}</button>
            {confirm&&<button onClick={()=>ask('')}>取消</button>}
          </div>
        </>}
      </section>:data&&<>
        <input type="search" className="rc-manage-search" placeholder="搜索应用" value={query} onChange={e=>filter(e.target.value)}/>
        {apps.map(a=><button key={a.id} className="rc-app-row" onClick={()=>{reset();setCurrent(a.id);setAll(a.kind==='builtin')}}>
          <span>{a.id==='tasks'?<ListChecks/>:a.id==='documents'?<NotebookText/>:<Cloud/>}</span>
          <div><b>{a.name}</b><small>{a.summary}</small></div>
          {data.installed?.[a.id]?<span><Check size={13}/>已安装</span>:<span>添加</span>}
        </button>)}
        {!apps.length&&<div className="rc-review-empty"><Blocks size={28}/>{query?'没有匹配的应用':'还没有安装应用'}
          {!query&&<button onClick={()=>change('discover')}>发现应用</button>}
        </div>}
        {tab==='discover'&&<button className="rc-app-row" onClick={()=>change('mcp')}>
          <span><KeyRound/></span><div><b>自定义 MCP 应用</b><small>连接支持 Streamable HTTP 的工具服务</small></div><Plus size={16}/>
        </button>}
      </>}
    </div>
  </ManagementDialog>
}
