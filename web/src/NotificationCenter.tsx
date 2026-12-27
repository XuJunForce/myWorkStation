import { useEffect, useRef, useState } from 'react'
import { Bell, BellOff, CheckCheck, ChevronRight, Settings } from 'lucide-react'
import { readAgentResponse, type AgentWorkspace, type NotificationPrefs } from './agentWorkspaceApi'
import { dayTime } from './agentWorkspaceLabels'
import { MemberModal } from './MembersView'
import { NotificationDevices } from './NotificationDevices'

const endpoint='/api/agents/notifications'
const deviceKey='mws-push-v1'
const localKey='mws-notification-page'
const dismissed='mws-push-banner-closed'
type Notice={id:string;title:string;body:string;created:string;href:string;unread:boolean;silent:boolean}
type Center={items:Notice[];muted:boolean;devices:number}
const permission=()=>window.isSecureContext && 'Notification' in window?Notification.permission:'unsupported'

function push(action:string,params:Record<string,unknown>={}){
  return fetch(endpoint+'/push',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({action,id:localStorage.getItem(deviceKey)||'',...params})})
    .then(readAgentResponse<{id?:string;key?:string;accepted?:boolean}>)
}
async function notices(signal?:AbortSignal){
  return readAgentResponse<Center>(await fetch(endpoint,{signal,cache:'no-store'}))
}

// The SPA can be opened at /agents or from writing. serviceWorker.ready
// refers to the current document and can wait forever outside /agents/.
// Wait for the worker that will actually own this push subscription.
async function registerPushWorker(){
  const registration=await navigator.serviceWorker.register('/agent-push.js',{scope:'/agents/'})
  const worker=registration.active||registration.installing||registration.waiting
  if(!worker)throw new Error('通知服务未就绪')
  if(worker.state!=='activated'){
    await new Promise<void>((resolve,reject)=>{
      const finish=(ok:boolean)=>{
        clearTimeout(timeout)
        worker.removeEventListener('statechange',check)
        if(ok)resolve()
        else reject(new Error('通知服务未就绪'))
      }
      const check=()=>{
        if(worker.state==='activated')finish(true)
        else if(worker.state==='redundant')finish(false)
      }
      const timeout=window.setTimeout(()=>finish(false),8500)
      worker.addEventListener('statechange',check)
      check()
    })
  }
  return registration
}

async function subscribe(){
  if(!('serviceWorker' in navigator && 'PushManager' in window))throw new Error('当前浏览器没有后台推送能力')
  const {key}=await push('key')
  if(!key)throw new Error('无法读取推送公钥')
  const registration=await registerPushWorker()
  const decoded=atob(key.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(key.length/4)*4,'='))
  const bytes=Uint8Array.from(decoded,c=>c.charCodeAt(0))
  let sub=await registration.pushManager.getSubscription()
  const old=sub?.options.applicationServerKey
  if(sub&&old&&new Uint8Array(old).join(',')!==bytes.join(',')){
    await sub.unsubscribe()
    sub=null
  }
  if(!sub)sub=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:bytes})
  const registrationId=await push('register',{subscription:sub.toJSON()})
  if(!registrationId.id)throw new Error('未登记设备')
  localStorage.setItem(deviceKey,registrationId.id)
  localStorage.removeItem(localKey)
}

function pageAlert(row:Pick<Notice,'id'|'title'|'body'|'silent'|'href'>){
  const notification=new Notification(row.title,{body:row.body,tag:'agent-'+row.id,silent:row.silent})
  notification.onclick=()=>{window.focus();if(row.href.startsWith('/agents/'))window.location.assign(row.href);notification.close()}
}

// No notification permission prompts on mount. Fallback browsers only poll
// when explicitly enabled and display new, unread items while the tab is away.
export function usePageAlerts(ws?:AgentWorkspace){
  const key=ws&&ws.channels.map(c=>c.latestId||c.dmLatest||'').join('/')
  const previous=useRef<string|undefined>(undefined)
  useEffect(()=>{
    if(key===undefined || previous.current===key)return
    const first=previous.current===undefined
    previous.current=key
    if(first||!document.hidden||permission()!=='granted'||!localStorage.getItem(localKey)||localStorage.getItem(deviceKey))return
    const ctrl=new AbortController()
    void notices(ctrl.signal).then(state=>{
      if(state.muted||!document.hidden)return
      for(const item of state.items.slice(0,6).reverse()){
        if(!item.unread||Date.now()-Date.parse(item.created)>60000)continue
        const seen='mws-notified-'+item.id+'-'+item.created
        if(sessionStorage.getItem(seen))continue
        pageAlert(item);sessionStorage.setItem(seen,'1')
      }
    }).catch(()=>{})
    return ()=>ctrl.abort()
  },[key])
}

export function NotificationBanner({open}:{open:()=>void}){
  const [visible,setVisible]=useState(()=>permission()==='default'&&!localStorage.getItem(dismissed))
  if(!visible||permission()!=='default')return null
  const close=()=>{localStorage.setItem(dismissed,'1');setVisible(false)}
  return <div data-slot="banner" data-size="sm" data-status="info" role="status"
    data-testid="notification-activation-banner-desktop" className="raft-notice-banner rc-push-banner">
    <Bell size={16}/><div className="banner-content">
      <strong>离开后，你的 Agent 仍会继续工作。</strong><p>完成或需要你时接收通知。</p>
    </div>
    <div data-slot="banner-action" className="banner-action">
      <button type="button" onClick={close}>关闭</button>
      <button type="button" className="btn-primary" onClick={()=>{close();open()}}>开启通知</button>
    </div>
  </div>
}

export function NotificationCenter({ws,settings,save,readAll,open,close}:{ws:AgentWorkspace;settings:boolean;save:(v:NotificationPrefs)=>Promise<boolean>;readAll:()=>Promise<boolean>;open:(v:'activity'|'approvals'|'inbox')=>void;close:()=>void}){
  const [config,setConfig]=useState(settings)
  const [onlyUnread,setUnread]=useState(false)
  const [data,setData]=useState<Center>()
  const [error,setError]=useState('')
  const [working,setWorking]=useState(false)
  const key=ws.channels.map(c=>[c.alertUnread,c.latestId,c.dmLatest].join()).join()
  useEffect(()=>{
    const c=new AbortController()
    if(!config)void notices(c.signal).then(setData).catch(e=>{if(!c.signal.aborted)setError(e.message)})
    return ()=>c.abort()
  },[config,key])
  const pending=ws.tasks.filter(t=>t.status==='in_review'&&t.approval?.state==='pending').length
  const items=data?.items.filter(i=>!onlyUnread||i.unread)
  return <MemberModal title={config?'通知设置':'通知中心'} onClose={close}>
    {config?<NotificationSettings value={ws.preferences?.notifications} save={save} back={()=>{setConfig(false);setError('')}}/>:
    <div className="rc-notices">
      <div className="rc-hstack">
        <button type="button" aria-pressed={!onlyUnread} onClick={()=>setUnread(false)}>全部</button>
        <button type="button" aria-pressed={onlyUnread} onClick={()=>setUnread(true)}>未读</button>
        <button type="button" className="rc-auto" disabled={working||!ws.channels.some(c=>c.unread||c.dmUnread||c.alertUnread)} onClick={async()=>{
          setWorking(true)
          try{if(await readAll())setData(await notices());else setError('未能标为已读，请重试')}finally{setWorking(false)}
        }}><CheckCheck size={15}/>全部已读</button>
        <button type="button" title="通知设置" aria-label="通知设置" onClick={()=>setConfig(true)}><Settings size={17}/></button>
      </div>
      {data?.muted&&<p><BellOff size={14}/> 通知已暂停或处于安静时段</p>}
      {pending>0&&<button type="button" className="rc-notice-task" onClick={()=>open('approvals')}>{pending} 项任务等你确认 <ChevronRight size={15}/></button>}
      {error&&<p role="alert">{error}</p>}
      <section className="rc-notice-entries">
        {items?.map(item=><a key={item.id} data-unread={item.unread} href={item.href} onClick={close}>
          <b>{item.title}</b><time dateTime={item.created}>{dayTime(item.created)}</time><span>{item.body}</span>
        </a>)}
        {!items?.length&&!error&&<p>{data?(onlyUnread?'没有未读通知':'还没有通知'):'读取中…'}</p>}
      </section>
      <div className="rc-hstack"><button type="button" onClick={()=>open('inbox')}>收件箱</button>
      <button type="button" className="rc-auto" onClick={()=>open('activity')}>查看全部动态 <ChevronRight size={14}/></button></div>
    </div>}
  </MemberModal>
}

function NotificationSettings({value,save,back}:{value?:NotificationPrefs;save:(v:NotificationPrefs)=>Promise<boolean>;back:()=>void}){
  const [prefs,setPrefs]=useState<NotificationPrefs>(()=>({from:'22:00',to:'08:00',level:'all',timezone:Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC',...value}))
  const [status,setStatus]=useState(permission)
  const [device,setDevice]=useState(()=>localStorage.getItem(deviceKey)||'')
  const [local,setLocal]=useState(()=>!!localStorage.getItem(localKey))
  const [busy,setBusy]=useState(false)
  const [note,setNote]=useState('')
  const patch=(p:NotificationPrefs)=>setPrefs(v=>({...v,...p}))
  useEffect(()=>{
    if(!device)return
    let disposed=false
    void push('check').then(res=>{
      if(!disposed&&!res.id){setDevice('');localStorage.removeItem(deviceKey)}
    }).catch(()=>{})
    return ()=>{disposed=true}
  },[device])
  const perform=async(action:'enable'|'test'|'remove')=>{
    setBusy(true);setNote('')
    try{
      if(action==='remove'){
        if(device)await push('remove')
        localStorage.removeItem(localKey);localStorage.removeItem(deviceKey)
        setDevice('');setLocal(false)
        // Page-only alerts have no registered push endpoint. In this case
        // some browsers reject even a read of the PushManager subscription.
        if(device){
          try{
            const worker=await navigator.serviceWorker?.getRegistration('/agents/')
            const sub=await worker?.pushManager?.getSubscription()
            if(sub)await sub.unsubscribe()
          }catch{
            setNote('工作站已停止向本机推送，浏览器未确认取消订阅。')
            return
          }
        }
        setNote('已关闭本浏览器的工作区通知')
        return
      }
      if(action==='enable'){
        const granted=await Notification.requestPermission()
        setStatus(granted)
        if(granted!=='granted'){setNote(granted==='denied'?'已拒绝，请在浏览器站点设置中允许通知':'本次未开启通知');return}
        try{
          await subscribe()
          setDevice(localStorage.getItem(deviceKey)||'');setLocal(false);setNote('此浏览器已启用后台推送')
        }catch{
          if(!device){localStorage.setItem(localKey,'1');setLocal(true)}
          setNote('后台订阅未完成。仅在多 Agent 页面保持打开时接收通知。')
        }
        return
      }
      if(permission()!=='granted'){setStatus(permission());throw new Error('请先允许浏览器通知')}
      if(!await save(prefs))throw new Error('设置未保存，请重试')
      if(device){
        await push('test')
        setNote('推送服务已接受测试，请查看系统通知。')
      }else{
        const state=await notices()
        if(state.muted||prefs.level==='none')throw new Error('通知已暂停、静音或处于安静时段')
        pageAlert({title:'myWorkStation',body:'测试通知',id:'test',href:'/agents/activity',silent:!prefs.sound})
        setNote('已请求本机浏览器显示测试通知')
      }
    }catch(e){setNote((e as Error).message)}finally{setBusy(false)}
  }
  return <form className="rc-settings-form rc-notify-settings" onSubmit={async e=>{
    e.preventDefault();setBusy(true);const ok=await save(prefs);setBusy(false)
    if(ok)back();else setNote('保存失败，请检查安静时段')
  }}>
    <section>
      <strong>此浏览器</strong>
      <p>{status==='denied'?'已拒绝，请在站点设置中允许通知':status==='unsupported'?'此浏览器不支持通知':device?'已启用后台推送':local?'仅在页面打开时提醒':'尚未开启'}</p>
      <div className="rc-hstack">
        {!device&&<button type="button" disabled={busy||status==='denied'||status==='unsupported'} onClick={()=>perform('enable')}>{local?'重试后台订阅':'开启通知'}</button>}
        {(device||local)&&<>
          <button type="button" disabled={busy} onClick={()=>perform('test')}>发送测试通知</button>
          <button type="button" disabled={busy} onClick={()=>perform('remove')}>关闭本机通知</button>
        </>}
      </div>
      {note&&<p role="status">{note}</p>}
    </section>
    <NotificationDevices busy={busy} save={()=>save(prefs)}/>
    <label>工作区默认通知<select value={prefs.level} onChange={e=>patch({level:e.target.value as NotificationPrefs['level']})}>
      <option value="all">所有新消息</option><option value="mentions">私信、提及和关注</option><option value="none">不通知</option>
    </select></label>
    <small>可以在单个频道的设置中覆盖默认选项。暂停或进入安静时段后不再推送，动态仍然保留。</small>
    <label><input type="checkbox" checked={!!prefs.paused} onChange={e=>patch({paused:e.target.checked})}/>暂停通知</label>
    <label><input type="checkbox" checked={!!prefs.sound} onChange={e=>patch({sound:e.target.checked})}/>允许通知声音</label>
    <label><input type="checkbox" checked={!!prefs.hidePreview} onChange={e=>patch({hidePreview:e.target.checked})}/>隐藏内容预览</label>
    <label><input type="checkbox" checked={!!prefs.quiet} onChange={e=>patch({quiet:e.target.checked})}/>安静时段</label>
    {prefs.quiet&&<div className="rc-hstack">
      <label>开始<input type="time" required value={prefs.from} onChange={e=>patch({from:e.target.value})}/></label>
      <label>结束<input type="time" required value={prefs.to} onChange={e=>patch({to:e.target.value})}/></label>
      <small>{prefs.timezone}</small>
    </div>}
    <footer><button type="button" onClick={back}>返回</button><button className="aw-primary" disabled={busy}>保存设置</button></footer>
  </form>
}
