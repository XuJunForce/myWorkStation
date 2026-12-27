import { useEffect, useState } from 'react'
import { Check, Clipboard, MailPlus } from 'lucide-react'

type Settings={name:string;welcome:string;agreement:string;avatar:string;hideAll:boolean;introduce:boolean}
type Person={name:string;id:string;role:string;handle:string}
type Invitation={id:string;email:string;expires:string;token?:string;channel?:string;server?:boolean}
type Overview={settings:Settings;members:Person[];pending:Invitation[]}
type Props={
  api:<T>(route:string,body?:object)=>Promise<T>
  rooms:{id:string;name:string;archived:boolean}[]
  roles:Record<string,string>
  refresh:()=>Promise<void>
}
export function PortalAdmin({api,rooms,roles,refresh}:Props){
  const [data,set]=useState<Overview>()
  const [tab,switchTab]=useState('members')
  const [target,select]=useState('')
  const [kind,mode]=useState('member')
  const [invite,show]=useState<string>()
  const [note,notice]=useState(''),[error,fail]=useState(''),[busy,wait]=useState(false)
  useEffect(()=>{
    let active=true
    api<Overview>('/manage').then(d=>{if(active)set(d)}).catch(e=>{if(active)fail(e.message)})
    return ()=>{active=false}
  },[])
  const run=async(work:()=>Promise<unknown>,msg:string)=>{
    if(busy)return
    notice('');fail('');wait(true)
    try{
      await work()
      set(await api<Overview>('/manage'))
      await refresh()
      notice(msg)
    }catch(e){fail((e as Error).message);await refresh()}finally{wait(false)}
  }
  function change(p:Person,action:string,question:string){
    if(confirm(question+'「'+p.name+'」？'))void run(()=>api('/change',{action,member:p.id,role:'Admin'}),'成员权限已更新')
  }
  if(!data)return <p role="status">{error||'正在读取…'}</p>
  const s=data.settings
  return <section className="pc-management">
    <header>{[['members','成员'],['invite','邀请'],['profile','工作区资料']].map(([key,label])=><button disabled={busy} key={key} aria-pressed={tab===key} className={tab===key?'pc-focused':''} onClick={()=>{notice('');fail('');switchTab(key)}}>{label}</button>)}</header>
    {note&&<p role="status"><Check/>{note}</p>}
    {error&&<p role="alert">{error}</p>}
    {tab==='members'&&data.members.map(p=><div key={p.id}>
      <b>{p.name}</b><small>@{p.handle} · {roles[p.role]}</small>
      {p.role==='Guest'&&<button disabled={busy} onClick={()=>change(p,'promote','升为工作区成员')}>升为成员</button>}
      {p.role==='Member'&&<button disabled={busy} onClick={()=>change(p,'role','设为工作区管理员')}>设为管理员</button>}
      {['Member','Guest','Server','Remote'].includes(p.role)&&<button disabled={busy} onClick={()=>change(p,'remove','立即撤销访问并移除')}>移除</button>}
    </div>)}
    {tab==='profile'&&<form onSubmit={e=>{
      e.preventDefault()
      const values=Object.fromEntries(new FormData(e.currentTarget).entries())
      void run(()=>api('/manage',{...values,hideAll:!!values.hideAll,introduce:!!values.introduce,avatar:s.avatar}),'已更新工作区资料')
    }}>
      <label>工作区名称<input name="name" defaultValue={s.name} maxLength={40} required/></label>
      <label>欢迎词<textarea name="welcome" defaultValue={s.welcome}/></label>
      <label>加入前协议<textarea name="agreement" defaultValue={s.agreement} placeholder="留空时无需签署"/></label>
      <label className="pc-check"><input type="checkbox" name="hideAll" defaultChecked={s.hideAll}/>对普通成员隐藏 #all</label>
      <label className="pc-check"><input type="checkbox" name="introduce" defaultChecked={s.introduce}/>新 Agent 在 #all 中自我介绍</label>
      <button className="pc-primary" disabled={busy}>保存工作区资料</button>
    </form>}
    {tab==='invite'&&<>
      <form onSubmit={e=>{
        e.preventDefault()
        const form=e.currentTarget
        show(undefined)
        void run(async()=>{
          const invite=await api<{created:Invitation[]}>('/manage/invite',{emails:[new FormData(form).get('email')],channel:kind==='member'?'':target,server:kind==='server'})
          if(invite.created[0]?.token)show(location.origin+'/collab/join/'+invite.created[0].token)
          form.reset()
        },'已生成专属链接，尚未发送邮件')
      }}>
        <label>加入方式<select value={kind} onChange={e=>{mode(e.target.value);show(undefined)}}>
          <option value="member">加入工作区 · 7 天有效</option>
          <option value="guest">单频道访客 · 14 天有效</option>
          <option value="server">连接另一台服务器 · 14 天有效</option>
        </select></label>
        {kind!=='member'&&<label>频道<select value={target} onChange={e=>{select(e.target.value);show(undefined)}} required>
          <option value="">选择频道</option>{rooms.filter(r=>r.id!=='general'&&!r.archived).map(c=><option key={c.id} value={c.id}>#{c.name}</option>)}
        </select><small>邀请外部成员后频道将转为私密，对方加入后可查看频道历史。</small></label>}
        <label>受邀邮箱<input type="email" name="email" required autoComplete="off"/></label>
        <button disabled={busy} className="pc-primary"><MailPlus/>生成邀请链接</button>
      </form>
      {invite&&<div>
        <label>邀请链接<input readOnly value={invite} onFocus={e=>e.target.select()}/></label>
        <button onClick={()=>navigator.clipboard.writeText(invite).then(()=>notice('已复制链接')).catch(()=>fail('请选中上方链接手动复制'))}><Clipboard/>复制邀请链接</button>
      </div>}
      <h4>等待加入 · {data.pending.length}</h4>
      {data.pending.map(v=><div key={v.id}>
        <b>{v.email}</b>
        <small>{v.channel?(v.server?'外部服务器':'访客')+' · #'+(rooms.find(r=>r.id===v.channel)?.name||'频道'):'工作区成员'} · {new Date(v.expires).toLocaleDateString('zh-CN')} 到期</small>
        <button disabled={busy} onClick={()=>void run(async()=>{await api('/manage/revoke/'+v.id,{});show(undefined)},'邀请已撤销')}>撤销邀请</button>
      </div>)}
    </>}
  </section>
}
