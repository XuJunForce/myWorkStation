import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowLeft, ArrowUpRight, Bell, BellOff, Check, ChevronRight, Cloud, Download, FileCode2, Hash, KeyRound, Lock, LogOut, Menu, MessageSquare, Moon, Paperclip, Plus, Send, Settings, Sun, Users, X } from 'lucide-react'
import { readableHTML } from './ReviewDocument'
import { PortalReviews, type ReviewSummary } from './PortalReviews'
import {PortalAdmin} from './PortalAdmin'
import './portal.css'

type Invite={name:string;avatar?:string;channel?:string;agreement?:string;emailRequired:boolean;server:boolean}
type Page={kind:string;content:string;title:string;version:number}
type Person={id:string;name:string;role:string;handle:string;manager?:boolean}
type Channel={id:string;name:string;topic:string;private:boolean;unread:number;managed:boolean;archived:boolean;muted:boolean;canWake:boolean}
type Post={review?:string;id:string;created:string;author:string;label:string;content:string;thread?:string;recalled?:boolean;discussion?:string;files?:{id:string;name:string;type:string}[];reactions?:Record<string,number>;mine?:string[]}
type Task={id:string;state:string;thread:string;number:number;title:string;assignee:string;editable:boolean}
type Data={linkedRooms?:{id:string;workspace:string;channel:string}[];reviews?:ReviewSummary[];workspace:string;avatar?:string;self:Person;welcome?:string;directory?:Person[];rooms:Channel[];users:Person[];messages:Post[];tasks:Task[];selected:string;more?:boolean;allowContext:boolean;greeting?:string;localAgents?:Person[]}
const roles:Record<string,string>={Guest:'访客',Admin:'管理员',Owner:'所有者',Member:'成员',Server:'外部服务器',Remote:'外部成员',Agent:'Agent'}
const states:Record<string,string>={paused:'暂缓',todo:'待办',in_progress:'进行中',waiting:'进行中',blocked:'暂缓',in_review:'待办',done:'完成',closed:'已关闭'}
const [,,page,token]=location.pathname.split('/')
const shared=page==='shared'
const peer=(page==='peer'||shared)&&/^[a-f0-9]{32}$/.test(token)?token:''
const endpoint=peer?(shared?'/collab/api/peers/':'/api/agents/peers/')+peer:'/collab/api'
const escape=encodeURIComponent
const path=token?escape(token):''
class LoginRequired extends Error{}
async function api<T>(route:string, body?:object):Promise<T>{
  const form=body instanceof FormData
  const response=await fetch(endpoint+route,{cache:'no-store',method:body?'POST':'GET',headers:form?{}:{'Content-Type':'application/json'},body:form?body:body?JSON.stringify(body):undefined})
  if(response.status===401)throw new LoginRequired('请使用有效的个人登录码')
  const json=await response.json().catch(()=>null)
  if(!response.ok||!json)throw new Error(json?.error||'连接失败，请稍后再试')
  return json
}
function Logo({icon,name}:{icon?:string;name:string}){
  return icon?.startsWith('data:image/png;base64,')?<img className="pc-stamp" src={icon} alt=""/>:<b className="pc-stamp">{icon||Array.from(name)[0]?.toUpperCase()}</b>
}
function Gate({children}:{children:ReactNode}){
  return <div className="pc-gate"><section>{children}</section></div>
}
function SharedPage(){
  const [value,show]=useState<Page>(), [err,fail]=useState('')
  useEffect(()=>{api<Page>('/public/'+path).then(show).catch(e=>fail(e.message))},[])
  useEffect(()=>{if(value)document.title=value.title},[value])
  return <article className="pc-doc">
    {value?<><header><span>只读分享</span><span>v{value.version}</span></header>
      <h1>{value.title}</h1>
      {['html','markdown','svg'].includes(value.kind)?<div className="rc-rich-doc" dangerouslySetInnerHTML={{__html:readableHTML(value.content,value.kind)}}/>:<pre>{value.content}</pre>}</>:<p>{err||'正在打开…'}</p>}
  </article>
}
function SignIn({ready,join}:{ready:()=>void;join:boolean}){
  const [inv,info]=useState<Invite>(),[error,fail]=useState(''),[busy,wait]=useState(false),[code,remember]=useState('')
  const [copied,copy]=useState(false)
  useEffect(()=>{if(join)api<Invite>('/invite/'+path).then(info).catch(e=>fail(e.message))},[join])
  const run=async(form:HTMLFormElement)=>{
    if(busy)return
    const fields=Object.fromEntries(new FormData(form).entries())
    wait(true);fail('')
    try{
      if(join){
        const res=await api<{login:string}>('/invite/'+path,{...fields,agreed:!!fields.agreed,agreement:inv?.agreement||''})
        remember(res.login)
        history.replaceState({},'','/collab/')
      }else{await api('/login',fields);ready()}
    }catch(e){fail((e as Error).message)}finally{wait(false)}
  }
  return <Gate><Logo icon={inv?.avatar} name={inv?.name||'M'}/>
    {code?<><h1>你已加入 {inv?.name}</h1>
      <p>保存好个人登录码。换浏览器或退出后需要用它登录，它只在这里显示一次。</p>
      <code className="pc-secret">{code}</code>
      <button onClick={()=>void navigator.clipboard.writeText(code).then(()=>copy(true)).catch(()=>fail('可手动选择上方登录码复制'))}>{copied?'已复制':'复制登录码'}</button>
      <button className="pc-primary" onClick={ready}>进入工作区<ChevronRight/></button></>:<>
      <h1>{join?inv?'加入 '+inv.name:'加入工作区':'成员登录'}</h1>
      {inv?.server?<p>这是连接服务器的专用邀请。请由你的工作站管理员进入「工作区设置 → 外部频道」，粘贴此邀请链接并确认。</p>:
      <form onSubmit={e=>{e.preventDefault();void run(e.currentTarget)}}>
        {join?<>{inv?.channel&&<p>以访客身份加入私密频道 #{inv.channel}，只能在这个频道参与协作。</p>}
          <label>显示名<input name="name" required maxLength={40} autoComplete="name" placeholder="你的名字"/></label>
          {inv?.emailRequired&&<label>受邀邮箱<input name="email" type="email" required autoComplete="email"/></label>}
          {inv?.agreement&&<><pre className="pc-terms">{inv.agreement}</pre><label className="pc-check"><input name="agreed" type="checkbox" required/>我已阅读并同意加入协议</label></>}</>:
        <><label>个人登录码<input name="key" required type="password" autoComplete="current-password"/></label><small>首次加入请打开邀请链接。登录码遗失时可联系工作区所有者重置。</small></>}
        <button className="pc-primary" disabled={busy||join&&!inv}>{join?'接受邀请':'登录'}<ArrowUpRight/></button>
      </form>}</>}
    {error&&<p role="alert">{error}</p>}
  </Gate>
}
function Room(){
  const [data,set]=useState<Data>(),[channel,choose]=useState(''),[err,fail]=useState(''),[auth,unauthorized]=useState(false)
  const [review,showReview]=useState(()=>new URLSearchParams(location.search).get('artifact')||'')
  const [menu,open]=useState(review?'reviews':''),[thread,reply]=useState(''),[task,discuss]=useState(''),[old,prepend]=useState<Post[]>([]),[start,reached]=useState(false)
  const [draft,write]=useState(''),[asTask,assign]=useState(false),[files,attach]=useState<File[]>([]),[busy,working]=useState(false)
  const [mode,setMode]=useState(localStorage.getItem('collab-theme')||'')
  const [systemDark,followSystem]=useState(()=>matchMedia('(prefers-color-scheme:dark)').matches)
  useEffect(()=>{
    if(mode)return
    const query=matchMedia('(prefers-color-scheme:dark)')
    const update=()=>followSystem(query.matches)
    query.addEventListener('change',update)
    update()
    return ()=>query.removeEventListener('change',update)
  },[mode])
  const pin=useRef(true), feed=useRef<HTMLDivElement>(null),seq=useRef(0),store=useRef<Record<string,string>>({})
  const refresh=useCallback(async()=>{
    const stamp=++seq.current
    try{
      const res=await api<Data>('/rooms?channel='+escape(channel))
      if(stamp!==seq.current)return
      set(res);unauthorized(false)
    }catch(e){
      if(stamp!==seq.current)return
      if(e instanceof LoginRequired){set(undefined);unauthorized(true)}
      else if(shared){set(undefined);fail((e as Error).message)}
      else if(channel){set(undefined);choose('');open('');reply('');discuss('');prepend([]);attach([]);write('')}
      else fail((e as Error).message)
    }
  },[channel])
  useEffect(()=>{
    void refresh()
    const timer=setInterval(()=>{if(!document.hidden&&!auth)void refresh()},4800)
    const onVisible=()=>{if(!document.hidden&&!auth)void refresh()}
    document.addEventListener('visibilitychange',onVisible)
    return ()=>{seq.current++;clearInterval(timer);document.removeEventListener('visibilitychange',onVisible)}
  },[refresh,auth])
  useEffect(()=>{if(mode){document.documentElement.dataset.mode=mode;localStorage.setItem('collab-theme',mode)}},[mode])
  const room=data?.rooms.find(r=>r.id===data.selected)
  const last=data?.messages.at(-1)
  const drafts=[room?.id,thread,task].join('/')
  const run=async(work:()=>Promise<unknown>)=>{
    if(busy)return
    fail('');working(true)
    try{await work();await refresh()}catch(e){fail((e as Error).message)}finally{working(false)}
  }
  const change=(action:string,fields:object={})=>api<{channel?:string}>('/change',{action,channel:room?.id,...fields})
  const modify=(action:string,fields:object={})=>void run(()=>change(action,fields))
  function visit(id:string,post='',scope=''){
    if(busy)return
    store.current[drafts]=draft
    if(id!==room?.id){set(undefined);prepend([]);reached(false)}
    reply(post);discuss(scope);choose(id);open('');fail('');assign(false);attach([]);write(store.current[[id,post,scope].join('/')]||'');pin.current=true
  }
  useEffect(()=>{
    if(pin.current&&feed.current)feed.current.scrollTop=feed.current.scrollHeight
    if(last&&room?.unread&&pin.current&&!document.hidden&&!thread)
      void api('/change',{action:'read',channel:room.id,message:last.id}).catch(()=>{})
  },[last?.id,room?.id,room?.unread,thread,task])
  if(auth&&!peer)return <SignIn join={false} ready={()=>{unauthorized(false);void refresh()}}/>
  if(!data)return <Gate>{err|| (auth?'该服务器已断开连接':'正在连接工作区…')}{shared&&<a href="/collab/"><ArrowLeft/>返回本地工作区</a>}</Gate>
  const send=async()=>{
    if(!room||busy||(!draft.trim()&&!files.length))return
    const body={channel:room.id,thread,discussion:task,content:draft,asTask}
    const form=new FormData()
    form.append('message',JSON.stringify(body))
    files.forEach(f=>form.append('file',f))
    await run(async()=>{
      await api('/message',files.length?form:body)
      write('');assign(false);attach([]);pin.current=true
    })
  }
  const user=data.self,selected=data.tasks.find(t=>t.id===task)
  const all=[...old.filter(m=>!data.messages.some(x=>x.id===m.id)),...data.messages]
  const items=all.filter(m=>!thread?!m.thread:m.id===thread||m.thread===thread&&(m.discussion||'')===task)
  const dark=mode?mode==='dark':systemDark
  const older=async()=>{
    if(!room)return
    const height=feed.current?.scrollHeight||0
    const res=await api<Data>('/rooms?channel='+escape(room.id)+'&before='+escape(all[0]?.id))
    prepend(list=>[...res.messages,...list]);reached(!res.more)
    requestAnimationFrame(()=>{if(feed.current)feed.current.scrollTop=feed.current.scrollHeight-height})
  }
  const openReview=(id:string)=>{
    open('reviews');showReview(id)
    const u=new URL(location.href)
    if(id)u.searchParams.set('artifact',id);else u.searchParams.delete('artifact')
    history.replaceState({},'',u)
  }
  const leave=async()=>{
    await change('leave')
    location.assign('/collab/')
  }
  return <div className={'pc-app'+(menu==='nav'?' pc-mobile':'')}>
    <header><button className="pc-menu" aria-label="频道导航" onClick={()=>open(menu?'':'nav')}><Menu/></button>
      {shared&&<a href="/collab/" aria-label="返回本地工作区"><ArrowLeft/></a>}
      <Logo name={data.workspace} icon={data.avatar}/><strong>{data.workspace}</strong>
      <span className="pc-fill"/>
      <button aria-label="查看成果" title="Artifacts" onClick={()=>openReview('')}><FileCode2/></button>
      <button aria-label="切换外观" onClick={()=>setMode(dark?'light':'dark')}>{dark?<Sun/>:<Moon/>}</button>
      <button onClick={()=>open(menu==='self'?'':'self')}><Settings/>{user.name}</button>
    </header>
    <aside>
      <h4>频道 {data.rooms.length}{!peer&&!['Guest','Server','Remote'].includes(user.role)&&<button aria-label="创建频道" onClick={()=>open('create')}><Plus/></button>}</h4>
      {data.rooms.map(r=><button key={r.id} disabled={busy} className={room?.id===r.id?'pc-focused':''} onClick={()=>visit(r.id)}>{r.private?<Lock/>:<Hash/>}<span>{r.name}</span>{r.archived?'归档':!r.muted&&r.unread>0?<b>{r.unread}</b>:null}</button>)}
      {!peer&&!!data.linkedRooms?.length&&<><h4>共享频道 {data.linkedRooms.length}</h4>
        {data.linkedRooms.map(p=><button key={p.id} onClick={()=>location.assign('/collab/shared/'+escape(p.id))}><Cloud/><span>{p.workspace} · #{p.channel}</span><ArrowUpRight/></button>)}
      </>}
      <small>{roles[user.role]} · @{user.handle}</small>
    </aside>
    <main>
      <header>
        {thread&&room&&<button onClick={()=>visit(room.id)}><ArrowLeft/>返回频道</button>}
        <b>{thread?selected?'任务 #'+selected.number:'消息列':room?'# '+room.name:'频道'}</b>
        <span className="pc-fill"/>
        {room&&<><button aria-label={room.muted?'开启提醒':'静音'} onClick={()=>modify('mute',{enabled:!room.muted})}>{room.muted?<BellOff/>:<Bell/>}</button>
          <button onClick={()=>open(menu==='tasks'?'':'tasks')}><Check/>任务 {data.tasks.length}</button>
          <button aria-label="频道详情" onClick={()=>open(menu==='room'?'':'room')}><Users/></button></>}
      </header>
      <div ref={feed} className="pc-feed" onScroll={e=>{const v=e.currentTarget;pin.current=v.scrollHeight-v.scrollTop-v.clientHeight<65}}>
        {!thread&&(data.welcome||data.greeting)&&<p className="pc-welcome">{data.greeting||data.welcome}</p>}
        {data.more&&!start&&<button disabled={busy} onClick={()=>void run(older)}>查看较早消息</button>}
        {!room?<p>还没有可用频道，请联系工作区管理者。</p>:!items.length?<p>这里还没有消息</p>:items.map(m=>{
          const count=all.filter(x=>x.thread===m.id&&!x.discussion).length
          return <article key={m.id}><Logo name={m.label}/><div>
            <strong>{m.label}</strong><time>{new Date(m.created).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}</time>
            {m.review&&!m.recalled&&<button className="pc-task" onClick={()=>openReview(m.review!)}><FileCode2/><span>{data.reviews?.find(r=>r.id===m.review)?.title||'查看成果'}</span><ChevronRight/></button>}
            <p>{m.recalled?'消息已撤回':m.content}</p>
            {m.files?.map(f=><a className="pc-file" key={f.id} href={endpoint+'/file/'+escape(m.id)+'/'+escape(f.id)+'?download=1'} download><Paperclip/>{f.name}<Download/></a>)}
            {!thread&&data.tasks.filter(t=>t.thread===m.id).map(t=><button className="pc-task" key={t.id} onClick={()=>visit(room.id,t.thread,t.id)}>#{t.number} <span>{t.title}</span><b>{states[t.state]}</b></button>)}
            {!m.recalled&&<footer>
              {!thread&&<button onClick={()=>visit(room.id,m.id)}><MessageSquare/>{count?count+' 条回复':'回复'}</button>}
              {peer&&!shared&&m.content&&!!data.localAgents?.length&&<select value="" aria-label="交给本机 Agent 起草" disabled={busy||!!draft} onChange={e=>{
                const agent=e.target.value
                if(!confirm('仅将这条消息交给所选本机 Agent 起草回复，草稿由你确认发送。继续？'))return
                void run(async()=>{const res=await api<{draft:string}>('/ask',{agent,text:m.content});write(res.draft)})
              }}>
                <option value="" disabled>本机 Agent 起草</option>
                {data.localAgents?.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
              </select>}
              {['👍','❤️','👀','🎉','✅','🙏'].map(v=><button key={v} className={'pc-reaction'+(m.reactions?.[v]?' used':'')} aria-pressed={!!m.mine?.includes(v)} disabled={room.archived} onClick={()=>modify('react',{message:m.id,emoji:v})}>{v} {m.reactions?.[v]}</button>)}
            </footer>}
          </div></article>
        })}
      </div>
      {err&&<p role="alert">{err}</p>}
      {room&&!room.archived&&<form className="pc-compose" onSubmit={e=>{e.preventDefault();void send()}}>
        <textarea disabled={busy} value={draft} maxLength={7800} placeholder={thread?'在讨论里发消息':'发送消息至 #'+room.name} onChange={e=>write(e.target.value)}
          onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void send()}}}/>
        <footer><label aria-label="选择附件"><Paperclip/><input disabled={busy} type="file" multiple onChange={e=>{attach(Array.from(e.target.files||[]).slice(0,6));e.target.value=''}}/></label>
          {files.map((f,i)=><button type="button" key={i} onClick={()=>attach(files.filter(x=>f!==x))}>{f.name}<X/></button>)}
          <span className="pc-fill"/>{!thread&&<label className="pc-check"><input type="checkbox" checked={asTask} onChange={e=>assign(e.target.checked)}/>作为任务</label>}
          <button className="pc-primary" aria-label="发送" disabled={busy||!draft.trim()&&!files.length||asTask&&!draft.trim()}><Send/></button></footer>
      </form>}
    </main>
    {menu&&menu!=='nav'&&<section className="pc-panel" key={menu+room?.id}>
      <header><strong>{{manage:'管理工作区',reviews:'Artifacts',self:'账户设置',room:'频道详情',tasks:'频道任务',create:'创建频道'}[menu]}</strong><span className="pc-fill"/><button aria-label="关闭" onClick={()=>open('')}><X/></button></header>
      {menu==='manage'&&user.role==='Admin'&&!peer&&<PortalAdmin api={api} rooms={data.rooms} roles={roles} refresh={refresh}/>}
      {menu==='reviews'&&<PortalReviews reviews={data.reviews||[]} selected={review} open={openReview} api={api} endpoint={endpoint} refresh={refresh}/>}
      {menu==='tasks'&&room&&<>
        {data.tasks.length?data.tasks.map(t=><div key={t.id}>
          <button className="pc-task" onClick={()=>visit(room.id,t.thread,t.id)}>#{t.number}<span>{t.title}</span><ChevronRight/></button>
          <small>负责人　{t.assignee}</small>
          {t.editable&&!room.archived?<select aria-label={'任务 #'+t.number+' 状态'} value={t.state} onChange={e=>modify('status',{task:t.id,status:e.target.value})}>
            {['paused','todo','in_progress','done','closed'].map(v=><option key={v} value={v}>{states[v]}</option>)}
          </select>:<small>{states[t.state]}</small>}
        </div>):<p>发送消息时勾选「作为任务」创建第一项。</p>}
      </>}
      {menu==='self'&&<>
        {!peer&&user.role==='Admin'&&<button onClick={()=>open('manage')}><Settings/>管理工作区</button>}
        <h3>{user.name}</h3><small>{roles[user.role]} · @{user.handle}</small>
        {!peer?<><form onSubmit={e=>{e.preventDefault();modify('profile',{name:new FormData(e.currentTarget).get('name')})}}>
          <label>显示名<input name="name" required defaultValue={user.name} maxLength={40}/></label>
          <button>保存资料</button>
        </form>
        <a href={endpoint+'/export?files=1'}><Download/>下载我发出的消息和附件</a>
        {data.allowContext&&<a href={endpoint+'/export?context=1'}><Download/>导出包括上下文的消息</a>}
        <button onClick={()=>void run(async()=>{await api('/logout',{});location.assign('/collab/')})}><LogOut/>退出登录</button>
        <button onClick={()=>{if(confirm('离开后当前登录码失效，重新加入需要新邀请。确认离开？'))void run(leave)}}>离开工作区</button></>:shared?<><p>共享频道中的已读和静音设置只对你生效。</p><a href="/collab/"><ArrowLeft/>返回本地工作区</a></>:<p>通过工作站连接 · 停止共享请使用「外部频道」中的断开连接。</p>}
      </>}
      {menu==='create'&&<form onSubmit={e=>{
        e.preventDefault();const name=new FormData(e.currentTarget).get('name')
        void run(async()=>{const res=await change('create',{name});if(res.channel)visit(res.channel)})
      }}><label>私密频道名<input name="name" maxLength={40} required/></label><button className="pc-primary">创建</button></form>}
      {menu==='room'&&room&&<>
        <b>{room.private?'私密':'公开'} · {room.name}</b><p>{room.topic}</p>
        {room.managed&&room.id!=='general'&&<form onSubmit={e=>{e.preventDefault();modify('edit',Object.fromEntries(new FormData(e.currentTarget).entries()))}}>
          <label>名称<input required name="name" maxLength={40} defaultValue={room.name}/></label>
          <label>话题<input name="topic" maxLength={200} defaultValue={room.topic}/></label>
          <button>保存频道</button>
          <button type="button" onClick={()=>{if(room.archived||confirm('归档会移出全部访客并撤销未使用的外部邀请。确认归档？'))modify('archive',{enabled:!room.archived})}}>{room.archived?'恢复频道':'归档频道'}</button>
        </form>}
        {room.canWake&&<small>可点名频道里的 Codex Agent 进行文字讨论。每条消息只唤醒一位。</small>}
        {data.users.map(q=><div key={q.id}><b>{q.name}</b>
          <small>@{q.handle} · {roles[q.role]}{q.manager?' · 频道管理员':''}</small>
          {room.managed&&q.id!==user.id&&q.role!=='Owner'&&q.role!=='Admin'&&<>
            {(q.role==='Member'||q.role==='Agent')&&<button onClick={()=>modify('manager',{member:q.id,enabled:!q.manager})}>{q.manager?'取消频道管理员':'设为频道管理员'}</button>}
            {q.role!=='Agent'&&<button onClick={()=>{if(confirm('确认将 '+q.name+' 移出频道？'))modify('kick',{member:q.id})}}>移出</button>}
          </>}
        </div>)}
        {data.directory&&!room.archived&&<label>添加成员<select value="" onChange={e=>modify('add',{member:e.target.value})}>
          <option value="" disabled>选择成员</option>{data.directory.filter(q=>q.id!=='user'&&!data.users.some(v=>q.id===v.id)).map(q=><option key={q.id} value={q.id}>{q.name}</option>)}
        </select></label>}
      </>}
      {err&&<p role="alert">{err}</p>}
    </section>}
  </div>
}
function Portal(){
  const [joining,show]=useState(page==='join')
  if(page==='view')return <SharedPage/>
  if(joining)return <SignIn ready={()=>show(false)} join/>
  return <Room/>
}
const savedMode=localStorage.getItem('collab-theme')
if(savedMode==='light'||savedMode==='dark')document.documentElement.dataset.mode=savedMode
createRoot(document.getElementById('root')!).render(<Portal/>)
