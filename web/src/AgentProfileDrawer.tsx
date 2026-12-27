import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { Activity, AlarmClock, ArrowUpRight, Blocks, Bot, ChartColumn, Check, ChevronRight, CircleHelp, Folder, Maximize2, MessageSquare, MessageSquareText, Minimize2, MoreVertical, Pencil, Terminal, X } from 'lucide-react'
import { type Agent, type AgentChannel, type AgentTrace, type ComputerInfo } from './agentWorkspaceApi'
import { ACTION_LABEL, dayTime, executionLabel, hhmm, modelLabel } from './agentWorkspaceLabels'
import { AgentHistoryControls, Composer, PixelAvatar } from './AgentConversation'
import { AgentMessageMarkdown } from './AgentMessageMarkdown'
import { MessageAttachments } from './AgentAttachments'
import { useAgentSync } from './useAgentSync'
import { getDraft, updateDraft, useAgentDrafts } from './agentDrafts'
import { MemberAvatar, runtimeName } from './MembersView'
import { ComputerFacts } from './ComputerControls'
import { agentPresence } from './agentPresence'
import { readAgentResponse } from './agentWorkspaceApi'
import { DMMenu } from './DirectMessages'
import './agentDrawer.css'

const tabs = [
  ['profile','资料',Bot], ['activity','动态',Activity], ['usage','用量',ChartColumn],
  ['chat','聊天',MessageSquare], ['reminders','提醒',AlarmClock], ['workspace','工作区',Folder], ['apps','应用',Blocks]
] as const
export type ProfileTab = typeof tabs[number][0]
type Avatar = ComponentProps<typeof PixelAvatar>
export type ProfileDrawer = {
  width:number
  resize:(v:number)=>void
  expanded:boolean
  expand:()=>void
  close:()=>void
  user:{name:string;handle:string;color:string;avatarUrl?:string}
  author:(id:string)=>Avatar
  channels:Map<string,AgentChannel>
  openTrace:(trace:AgentTrace)=>void
  sendDM:(id:string)=>Promise<void>
  sending:boolean
}

function ProfileImage({agent}:{agent:Agent}) {
  return agent.avatarStyle ? <MemberAvatar agent {...agent} external={agent.runtime==='external'}/> :
    <PixelAvatar name={agent.name} color={agent.color} avatarUrl={agent.avatarUrl} isAgent/>
}

export function ProfileHeader({agent,drawer,tab,select,onOpenDM,actions}:{
  agent:Agent; drawer:ProfileDrawer; tab:ProfileTab; select:(id:ProfileTab)=>void; onOpenDM:()=>void; actions:ReactNode
}) {
  const [menu,setMenu]=useState<{x:number;y:number}>()
  const list=useRef<HTMLDivElement>(null)
  useLayoutEffect(()=>{
    list.current?.querySelector<HTMLElement>('[aria-selected=true]')?.scrollIntoView({block:'nearest',inline:'nearest'})
  },[tab])
  return <>
    <header className="rc-profile-heading">
      <ProfileImage agent={agent}/>
      <strong title={agent.name}>{agent.name}</strong>
      <span title={'@'+agent.handle}>@{agent.handle}</span>
      <div>
        <button type="button" aria-label="发私信" title="私信" onClick={onOpenDM}><MessageSquareText/></button>
        <button type="button" aria-label="更多操作" aria-haspopup="menu" aria-expanded={!!menu} title="更多操作"
          onClick={e=>{const r=e.currentTarget.getBoundingClientRect();setMenu({x:r.right-184,y:r.bottom+3})}}><MoreVertical/></button>
        <button type="button" aria-label={drawer.expanded?'还原档案':'展开档案'} title={drawer.expanded?'还原':'展开'} onClick={drawer.expand}>
          {drawer.expanded?<Minimize2/>:<Maximize2/>}
        </button>
        <button type="button" aria-label="关闭档案" title="关闭" onClick={drawer.close}><X/></button>
      </div>
    </header>
    {menu && <DMMenu position={menu} label="Agent 操作" onClose={()=>setMenu(undefined)}>
      <div className="rc-profile-actions" onClick={event=>{ if ((event.target as HTMLElement).closest('button')) setMenu(undefined) }}>{actions}</div>
    </DMMenu>}
    <div role="tablist" aria-label="Agent 资料" className="rc-drawer-tabs" ref={list} onWheel={e=>{
      if(Math.abs(e.deltaY)>Math.abs(e.deltaX))e.currentTarget.scrollLeft+=e.deltaY
    }} onKeyDown={event=>{
      if(!['ArrowRight','ArrowLeft','Home','End'].includes(event.key))return
      event.preventDefault()
      const i=tabs.findIndex(([id])=>id===tab)
      const next=event.key==='Home'?0:event.key==='End'?tabs.length-1:(i+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length
      select(tabs[next][0])
      event.currentTarget.querySelectorAll('button')[next].focus()
    }}>
      {tabs.map(([id,label,Icon])=><button type="button" key={id} role="tab" aria-selected={tab===id} tabIndex={tab===id?0:-1}
        onClick={()=>select(id)}><Icon size={16}/>{label}</button>)}
    </div>
  </>
}

const channelLabel=(trace:AgentTrace,drawer:ProfileDrawer)=>{
  const ch=trace.channel && drawer.channels.get(trace.channel)
  return ch ? (ch.isDm?'@':'#')+ch.name : '工作区'
}
const traceLabel=(tr:AgentTrace)=>tr.action==='run'||tr.action==='silent' ?
  (tr.error?'运行失败':tr.action==='silent'?'本轮未发言':'已回复')+(tr.durationMs?' · '+(tr.durationMs/1000).toFixed(1)+' 秒':'') :
  (ACTION_LABEL[tr.action]||tr.action)+(tr.action==='handoff' && tr.output?' → '+tr.output:'')

export function ProfileActivity({agent,traces,drawer,recent}:{agent:Agent;traces:AgentTrace[];drawer:ProfileDrawer;recent?:()=>void}) {
  const records=[...traces].reverse()
  const last=records.find(r=>r.actor===agent.id && (r.action==='run'||r.action==='silent')) || records[0]
  const presence=agentPresence(agent)
  const [status, tone] = {
    idle: ['在线', 'done'],
    working: ['工作中', 'in_progress'],
    error: ['异常', 'error'],
    offline: ['久未联系', 'offline'],
    disconnected: ['设备不可用', 'disconnected'],
    stopped: [presence.text, 'stopped']
  }[presence.state]
  return <section className={'rc-profile-activity'+(recent?' recent':' rc-drawer-body')}>
    {recent && <button type="button" onClick={recent}>最近动态 <ChevronRight size={14}/></button>}
    <div className="rc-profile-presence">
      <span aria-hidden="true" className="rc-presence-mascot">
        <svg viewBox="0 0 42 31" fill="#f4bb72" stroke="#815439" strokeWidth=".9" strokeLinejoin="round">
          <path d="M11 22C9 8 25 3 33 11C37 15 34 20 39 20Q43 25 32 24L15 25Z"/>
          <path d="M28 19Q29 14 34 15M35 21Q34 24 29 23M7 26Q1 25 4 20L3 13L9 15Q12 13 15 15L20 12L19 20Q22 27 7 26Z"/>
          <path d="M6 21l2 1 2-1m3 0 2 1 2-1M10 23l1.5 1 1.5-1" fill="none"/>
          <path d="M7 26Q6 23 10 24L16 25Q17 28 7 26Z" fill="#fff0da"/>
        </svg>
      </span>
      <div>
        <span className={'rc-task-state '+tone}><i/>{status}</span>
        {['error','offline','disconnected'].includes(presence.state)&&<p className="rc-presence-detail" title={presence.text}>{presence.text}</p>}
        <p title={last?channelLabel(last,drawer):undefined}>{last?'上一轮：'+channelLabel(last,drawer)+' · '+traceLabel(last):'暂无运行记录'}</p>
      </div>
    </div>
    <div className="rc-trace-list">
      {(recent?records.slice(0,3):records).map(tr=><button key={tr.id} type="button" disabled={!tr.channel||!drawer.channels.has(tr.channel)}
        onClick={()=>drawer.openTrace(tr)} title={traceLabel(tr)+' · '+channelLabel(tr,drawer)}>
        <time dateTime={tr.created} title={dayTime(tr.created)}>{recent?hhmm(tr.created):dayTime(tr.created)}</time>
        <span>{traceLabel(tr)}
          {!recent && <small>{[channelLabel(tr,drawer),executionLabel(tr),tr.error||tr.reason].filter(Boolean).join(' · ')}</small>}
        </span>
        {!recent && tr.channel && <ArrowUpRight size={14}/>}
      </button>)}
    </div>
  </section>
}

type QuotaWindow={windowDurationMins:number;usedPercent:number;resetsAt:number}
type Quota={primary?:QuotaWindow;secondary?:QuotaWindow;checked?:string}

function useAccountQuota(agent:Agent){
  const [quota,setQuota]=useState<{id:string;data:Quota}>()
  const supported=agent.runtime==='codex' && !agent.archived && !agent.workerId && !agent.runtimeCommand && !Object.keys(agent.env||{}).length
  useEffect(()=>{
    if (!supported){setQuota(undefined);return}
    let cancelled=false
    const ctrl=new AbortController()
    const refresh=async()=>{
      if(document.hidden)return
      try{
        const data=await readAgentResponse<Quota>(await fetch('/api/agents/members/'+encodeURIComponent(agent.id)+'/usage',{cache:'no-store',signal:ctrl.signal}))
        if(!cancelled)setQuota({id:agent.id,data})
      }catch{if(!cancelled)setQuota({id:agent.id,data:{}})}
    }
    void refresh()
    const interval=window.setInterval(refresh,120000)
    document.addEventListener('visibilitychange',refresh)
    return ()=>{cancelled=true;ctrl.abort();clearInterval(interval);document.removeEventListener('visibilitychange',refresh)}
  },[agent.id,supported])
  return supported&&quota?.id===agent.id?quota.data:undefined
}
function quotaPeriod(minutes:number){
  if(minutes===10080)return '7 天'
  if(minutes>=1440&&minutes%1440===0)return minutes/1440+' 天'
  if(minutes>=60&&minutes%60===0)return minutes/60+' 小时'
  return minutes>0?minutes+' 分钟':'当前周期'
}

export function ProfileUsage({agent,traces,brief}:{agent:Agent;traces:AgentTrace[];brief?:boolean}) {
  const runs=traces.filter(t=>t.actor===agent.id && t.execution!=='mock' && (t.action==='run'||t.action==='silent'||(!!t.execution&&!!t.error)))
  const now=Date.now()
  const quota=useAccountQuota(agent)
  const periods=[quota?.primary,quota?.secondary].filter((q):q is QuotaWindow=>!!q && Number.isFinite(q.usedPercent))
  const windows=[{label:'5 小时',hours:5},{label:'7 天',hours:168}]
  return <div className={brief?'rc-usage-brief':'rc-drawer-body rc-usage-page'}>
    {periods.length>0&&<>
      {!brief&&<><h3>账号用量</h3><p>共享此 Codex 账号的所有运行时合计。{quota?.checked&&'更新于 '+dayTime(quota.checked)}</p></>}
      {periods.map((q,i)=>{
        const period=quotaPeriod(q.windowDurationMins)
        const reset=q.resetsAt?' · '+dayTime(new Date(q.resetsAt*1000).toISOString())+' 重置':''
        return <div key={i} title={'Codex 账号共享 · 已用 '+q.usedPercent+'%'+reset}>
          <span>Codex · {period}</span>
          <meter aria-label={'Codex 账号 '+period+' 已用'} min={0} max={100} value={q.usedPercent}/>
          <small>已用 {q.usedPercent}%{!brief&&reset}</small>
        </div>
      })}
    </>}
    {!brief&&<><h3>本机运行统计</h3><p>仅统计本机保留的运行次数和耗时。</p></>}
    {brief&&periods.length===0&&<small>本机运行统计</small>}
    {(!brief||periods.length===0)&&windows.map(({label,hours})=>{
      const period=runs.filter(t=>now-Date.parse(t.created)<hours*3600_000)
      const duration=period.reduce((n,t)=>n+(t.durationMs||0),0)
      const text=period.length+' 次 · '+(duration/1000).toFixed(1)+' 秒'
      return <div key={hours} title={'本机累计 '+runs.length+' 次，近 '+label+' '+text}>
        <span>{runtimeName(agent.runtime)} · 近 {label}</span>
        <small>{text}</small>
      </div>
    })}
    {!brief && <><h3>运行记录 · {runs.length}</h3>{[...runs].reverse().map(t=><div key={t.id} className="rc-usage-row">
      <time>{dayTime(t.created)}</time>
      <b>{modelLabel(t.model)||runtimeName(t.runtime||agent.runtime)}</b>
      <span>{t.error?'失败':t.durationMs?(t.durationMs/1000).toFixed(1)+' 秒':'—'}</span>
    </div>)}</>}
  </div>
}

export function ProfileOverview({agent,drawer,computer,traces,select,edit,save}:{
  agent:Agent; drawer:ProfileDrawer; computer?:ComputerInfo; traces:AgentTrace[]; select:(id:ProfileTab)=>void
  edit:(field:'name'|'description'|'avatar'|'runtime')=>void; save:(body:unknown)=>Promise<boolean>
}) {
  const external=agent.runtime==='external'
  const creator=agent.creator && agent.creator!=='user'?drawer.author(agent.creator):drawer.user
  const runtime=<span className="rc-runtime-label"><Terminal size={13}/>{runtimeName(agent.runtime)}</span>
  return <>
    <div className="rc-agent-hero">
      <button type="button" aria-label="更换头像" disabled={agent.archived} onClick={()=>edit('avatar')}><ProfileImage agent={agent}/></button>
      <div>
        <h2>{agent.name}{!agent.archived && <button type="button" aria-label="编辑显示名称" onClick={()=>edit('name')}><Pencil size={14}/></button>}</h2>
        <p>@{agent.handle}</p>
        <div><small>Agent</small>{runtime}</div>
      </div>
    </div>
    <ProfileActivity agent={agent} traces={traces} drawer={drawer} recent={()=>select('activity')}/>
    <section><h3>描述{!agent.archived && <button type="button" aria-label="编辑描述" onClick={()=>edit('description')}><Pencil size={14}/></button>}</h3>
      <p>{agent.specialty||'没有描述'}</p>
    </section>
    <section><h3>信息</h3><dl>
      <dt>角色 <span title="工作区内的成员角色"><CircleHelp size={13}/></span>
        {!agent.archived && <label><Pencil size={14}/><select aria-label="编辑角色" value={agent.role||'Member'} onChange={e=>void save({role:e.target.value})}>
          <option value="Member">成员</option><option value="Admin">管理员</option></select></label>}</dt>
      <dd>{agent.role==='Admin'?'管理员':'成员'}</dd>
      <ComputerFacts agent={agent} computer={computer}/>
      <dt>创建时间</dt><dd>{agent.created?new Date(agent.created).toLocaleDateString('zh-CN',{dateStyle:'long'}):'—'}</dd>
      <dt>创建者</dt><dd><PixelAvatar {...creator} small/>{creator.name}{creator.handle&&<small>@{creator.handle}</small>}</dd>
    </dl></section>
    {!external && <section><h3>运行时配置{!agent.archived&&<button type="button" aria-label="编辑运行时配置" onClick={()=>edit('runtime')}><Pencil size={14}/></button>}</h3><dl>
      <dt>运行时</dt><dd>{runtime}</dd>
      <dt>用量</dt><dd><button className="rc-usage-link" onClick={()=>select('usage')}><ProfileUsage agent={agent} traces={traces} brief/></button></dd>
      <dt>模型</dt><dd>{modelLabel(agent.model)||'默认'}</dd>
      <dt>推理强度</dt><dd>{agent.reasoning||'默认'}</dd>
      <dt>模式</dt><dd>{agent.fastMode?'快速':'默认'}</dd>
    </dl></section>}
  </>
}

export function ProfileChat({agent,drawer,open}:{agent:Agent;drawer:ProfileDrawer;open:()=>void}) {
  const id='dm:'+agent.id
  const [before,setBefore]=useState('')
  const stream=useRef<HTMLDivElement>(null)
  const pinned=useRef(true)
  useAgentDrafts()
  const draft=getDraft(id)
  const params=new URLSearchParams({channel:id})
  if (before) params.set('before',before)
  if (draft.quoteId) params.set('draftQuote',draft.quoteId)
  const {view,synced,syncError,refresh}=useAgentSync(params.toString(),id,'')
  const messages=view.channel?.messages||[]
  useLayoutEffect(()=>{
    const list=stream.current
    if (!list||!synced)return
    if (pinned.current) list.scrollTop=before?0:list.scrollHeight
  },[before,synced,messages.at(-1)?.id])
  const onSend=async()=>{
    await drawer.sendDM(id)
    pinned.current=true
    setBefore('')
    refresh()
  }
  return <div className="rc-agent-chat">
    <button type="button" onClick={open}>打开完整私信 <ArrowUpRight size={14}/></button>
    <div className="rc-drawer-body" ref={stream} role="log" aria-label={agent.name+' 近期私信'}
      onScroll={e=>{const el=e.currentTarget;pinned.current=el.scrollHeight-el.scrollTop-el.clientHeight<48}}>
      <AgentHistoryControls before={synced?view.channel?.before:undefined} olderPage={!!before}
        onOlder={before=>{pinned.current=true;setBefore(before)}} onLatest={()=>{pinned.current=true;setBefore('')}}/>
      {syncError && <p role="alert">正在重新连接私信…</p>}
      {synced && !messages.length && <p>暂无私信</p>}
      {messages.map(m=>{
        const sender=drawer.author(m.author)
        return <div className="rc-brief-dm" key={m.id}>
          <PixelAvatar {...sender}/>
          <div><strong>{sender.name}</strong> <time title={dayTime(m.created)}>{hhmm(m.created)}</time>
            {m.recalled?<p>消息已撤回</p>:<><AgentMessageMarkdown content={m.content}/><MessageAttachments message={m}/></>}
          </div>
        </div>
      })}
    </div>
    {!agent.archived && <Composer compact currentUser={drawer.user} agents={[agent]} value={draft.text}
      label={'给 '+agent.name+' 发私信'} placeholder={'发送消息至 @'+agent.handle} sending={drawer.sending}
      files={draft.files} onFilesChange={files=>updateDraft(id,{files})} onChange={text=>updateDraft(id,{text})}
      quote={draft.quoteId && <button type="button" onClick={()=>updateDraft(id,{quoteId:''})}>取消引用 · {view.quotes?.[draft.quoteId]?.content}</button>}
      asTask={draft.asTask} onToggleAsTask={asTask=>updateDraft(id,{asTask})}
      requireApproval={draft.requireApproval} onToggleRequireApproval={requireApproval=>updateDraft(id,{requireApproval})}
      onSubmit={()=>void onSend()}/>}
  </div>
}
