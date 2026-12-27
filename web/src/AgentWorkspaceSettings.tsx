import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Bell, Check, Copy, Download, ExternalLink, Link, Lock, Mail, Pencil, Plus, Shield, Users } from 'lucide-react'
import { ManagementDialog, SectionTabs } from './ManagementDialog'
import { readAgentResponse,type AgentWorkspace,type WorkspacePreferences } from './agentWorkspaceApi'
import type { Invitation } from './MembersView'
import { PeerSetup } from './PeerSetup'

type SettingsResponse={settings:WorkspacePreferences;publicUrl:string;mail:boolean}
type Props={ws:AgentWorkspace;initial:string;close:()=>void;refresh:()=>void;notifications:()=>void}
const labels:Record<string,string>={Owner:'所有者',Member:'成员',Admin:'管理员',Guest:'访客',Server:'外部服务器',Remote:'外部成员'}
export async function managementAPI<T=unknown>(url:string,body?:object,method?:string):Promise<T>{
  const res=await fetch('/api/agents/'+url,{method:method||(body?'POST':'GET'),cache:'no-store',headers:{'Content-Type':'application/json','X-Agent-View':'compact'},body:body?JSON.stringify(body):undefined})
  return readAgentResponse<T>(res)
}
async function resizeIcon(file:File){
  if(!/^image\/(png|jpeg|webp)$/.test(file.type)||file.size>8*1024*1024)throw new Error('请选择 8 MB 以内的 PNG、JPG 或 WebP')
  const bitmap=await createImageBitmap(file)
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=120
  const side=Math.min(bitmap.width,bitmap.height)
  canvas.getContext('2d')!.drawImage(bitmap,(bitmap.width-side)/2,(bitmap.height-side)/2,side,side,0,0,120,120)
  bitmap.close()
  return canvas.toDataURL('image/png')
}
export function WorkspaceSettings({ws,initial,close,refresh,notifications}:Props){
  const [tab,select]=useState(initial?'channels':'user')
  const [config,loaded]=useState<SettingsResponse>()
  const [pref,update]=useState<WorkspacePreferences>({})
  const [room,setRoom]=useState(initial)
  const [notice,tell]=useState(''),[error,fail]=useState(''),[busy,wait]=useState(false)
  const [files,toggleFiles]=useState(false),[external,choose]=useState('guest'),[confirm,ask]=useState('')
  const [secret,reveal]=useState('')
  const [agreed,requireTerms]=useState(!!ws.preferences?.agreement)
  const owner=ws.humans.find(p=>p.id==='user')
  const body=useRef<HTMLDivElement>(null)
  const local=ws.humans.filter(p=>p.id!=='user'&&!p.removed)
  const rooms=ws.channels.filter(c=>!c.isDm&&!c.archived&&c.id!=='inbox')
  const channel=rooms.find(c=>c.id===room)
  const base=config?.publicUrl||location.origin
  const join=(token:string)=>base+'/collab/join/'+token
  const draft=(patch:Partial<WorkspacePreferences>)=>update(s=>({...s,...patch}))
  const setSettings=(v:SettingsResponse)=>{
    loaded(v);update({...v.settings,name:v.settings.name||'myWorkStation'});requireTerms(!!v.settings.agreement)
  }
  useEffect(()=>{void managementAPI<SettingsResponse>('settings').then(setSettings).catch(e=>fail(e.message))},[])
  const change=(page:string)=>{
    if(busy)return
    select(page);tell('');fail('');ask('');reveal('');body.current?.scrollTo(0,0)
  }
  const act=async(job:()=>Promise<unknown>,message='已保存')=>{
    if(busy)return
    wait(true);fail('');tell('');ask('');reveal('')
    try{await job();refresh();tell(message)}
    catch(e){fail((e as Error).message)}
    finally{wait(false)}
  }
  const perform=(path:string,data?:object,method?:string,note?:string)=>void act(()=>managementAPI(path,data,method),note)
  const access=(action:string,member:string,extra:object={})=>perform('access',{action,member,channel:room,...extra})
  const copy=(text:string)=>void act(()=>navigator.clipboard.writeText(text),'已复制')
  const guarded=(key:string,title:string,confirmTitle:string,submit:()=>void)=>
    confirm===key?<span className="rc-hstack"><button type="button" disabled={busy} onClick={submit}>{confirmTitle}</button><button type="button" onClick={()=>ask('')}>取消</button></span>:
      <button type="button" disabled={busy} onClick={()=>ask(key)}>{title}</button>
  const invite=(scope='')=><form className="rc-settings-form rc-manage-block" onSubmit={e=>{
    e.preventDefault();const form=e.currentTarget
    const emails=String(new FormData(form).get('emails')).split(/[,，;\s]+/).map(v=>v.trim()).filter(Boolean)
    void act(async()=>{
      await managementAPI('invitations',{emails,channel:scope,server:!!scope&&external==='server'})
      form.reset()
    },'已创建邀请。请复制下方专属链接，或选择投递邮件。')
  }}>
    <b>{scope?'邀请工作区以外的人':'邀请人类'}</b>
    {scope&&<label>加入方式<select value={external} onChange={e=>choose(e.target.value)}>
      <option value="guest">仅作为访客加入这个频道</option>
      <option value="server">连接对方的工作站</option>
    </select></label>}
    <label>收件邮箱<input name="emails" placeholder="name@example.com" required/></label>
    <small>{scope?'邀请有效期为 14 天。创建后本频道将变为私密，加入者能看到已有消息、附件和任务。':'邮箱专属链接有效期为 7 天，只交给对应的收件人。'}可用逗号分隔多个邮箱。</small>
    <footer><button className="aw-primary" disabled={busy}>{scope&&channel?.visibility!=='private'?'转为私密并创建邀请':'创建邀请'}</button></footer>
  </form>
  const pending=(list:Invitation[])=>list.length>0&&<section className="rc-manage-block"><b>待处理邀请 {list.length}</b>
    {list.map(i=><div key={i.id} className="rc-manage-row">
      <div>{i.email}<small>{i.server?'连接服务器':i.channel?'访客':'成员'}{i.delivered?' · 已投递':''}{i.expires?' · '+new Date(i.expires).toLocaleDateString('zh-CN')+' 到期':''}</small></div>
      <button onClick={()=>copy(join(i.token))}><Copy/>复制链接</button>
      {config?.mail&&guarded('mail'+i.id,'发送邮件','确认发给 '+i.email,()=>perform('invitations/'+i.id+'/mail',{email:i.email},'POST','已交给邮件服务'))}
      {guarded(i.id,'撤销','确认撤销',()=>perform('invitations/'+i.id,undefined,'DELETE','已撤销'))}
    </div>)}
  </section>
  const invites=ws.invitations.filter(i=>i.status==='pending'&&(!i.expires||Date.parse(i.expires)>Date.now()))
  const reach=<div className="rc-manage-block">
    <div className="rc-hstack"><Lock size={15}/><b>{config?.publicUrl?'独立协作入口':'本机预览'}</b><a className="rc-auto" href={base+'/collab/'} target="_blank" rel="noreferrer">打开成员入口 <ArrowUpRight size={14}/></a></div>
    <small>{config?.publicUrl||'暂未开放远程访问。不要把工作站主端口转发给访客。远程协作需单独设置 HTTPS 域名和成员入口。'}</small>
    <small>{config?.mail?'可在每封邀请旁确认发送邮件。':'未启用邮件投递，创建邀请只生成链接。'}</small>
  </div>
  return <ManagementDialog title="工作区设置" wide busy={busy} close={close}>
    <SectionTabs label="设置分类" value={tab} change={change} choices={[
      ['user','我的账户'],['profile','服务器资料'],['members','成员与邀请'],['channels','频道管理'],['peers','外部频道'],['privacy','数据与隐私']
    ]}/>
    {error&&<p className="rc-manage-note" role="alert">{error}</p>}
    {notice&&<p className="rc-manage-note" role="status"><Check size={14}/>{notice}</p>}
    {secret&&<div className="rc-login-code"><b>一次显示，请通过可信渠道交给对应成员</b>
      <code>{secret}</code><button onClick={()=>{void navigator.clipboard.writeText(secret).then(()=>tell('已复制登录码')).catch(()=>fail('请手动复制登录码'))}}>复制登录码</button><button onClick={()=>reveal('')}>隐藏</button></div>}
    <div className="rc-manage-body" ref={body}>
    {!config?<small>正在加载…</small>:tab==='user'?<>
      <form className="rc-settings-form" onSubmit={e=>{e.preventDefault();perform('humans/user',Object.fromEntries(new FormData(e.currentTarget).entries()),'PUT')}}>
        <div className="rc-hstack"><b>{owner?.name}</b><small>@{owner?.handle} · 所有者</small></div>
        <label>显示名<input required name="name" defaultValue={owner?.name} maxLength={40}/></label>
        <label>个人说明<textarea name="description" defaultValue={owner?.description} maxLength={3000} rows={3}/></label>
        <footer><button className="aw-primary" disabled={busy}>保存资料</button></footer>
      </form>
      <button className="rc-app-row" onClick={notifications}><span><Bell/></span><div><b>通知</b><small>消息范围、免打扰、浏览器推送</small></div><ArrowUpRight/></button>
      {reach}
    </>:tab==='profile'?<form className="rc-settings-form" onSubmit={e=>{
      e.preventDefault()
      void act(async()=>setSettings(await managementAPI<SettingsResponse>('settings',{...pref,agreement:agreed?pref.agreement:''},'PUT')))
    }}>
      <div className="rc-hstack"><span className="rc-workspace-image">{pref.avatar?.startsWith('data:')?<img alt="" src={pref.avatar}/>:pref.avatar||pref.name?.[0]?.toUpperCase()}</span>
        <label className="rc-file-label"><Pencil size={15}/>更换头像<input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{
          const file=e.target.files?.[0];if(file)void resizeIcon(file).then(avatar=>draft({avatar})).catch(e=>fail(e.message))
        }}/></label>
        {pref.avatar&&<button type="button" onClick={()=>draft({avatar:''})}>移除</button>}
      </div>
      <label>服务器名称<input required maxLength={40} value={pref.name||''} onChange={e=>draft({name:e.target.value})}/></label>
      <b>新成员引导</b>
      <label>欢迎词<textarea rows={2} maxLength={1500} value={pref.welcome||''} onChange={e=>draft({welcome:e.target.value})}/></label>
      <label>人类引导 Agent<select value={pref.greeter||''} onChange={e=>draft({greeter:e.target.value})}>
        <option value="">仅显示欢迎词</option>
        {ws.agents.filter(a=>a.enabled&&!a.archived&&a.runtime==='codex').map(a=><option key={a.id} value={a.id}>{a.name} · Codex CLI</option>)}
      </select></label>
      <small>选择后，每位新加入的正式成员会收到一次模型生成的独立欢迎语。不会传入邮箱或频道历史。</small>
      <label><input type="checkbox" checked={!!pref.introduce} onChange={e=>draft({introduce:e.target.checked})}/>新 Agent 在 #all 中自我介绍</label>
      <label><input type="checkbox" checked={!!pref.hideAll} onChange={e=>draft({hideAll:e.target.checked})}/>隐藏 #all 频道</label>
      <label><input type="checkbox" checked={agreed} onChange={e=>requireTerms(e.target.checked)}/>加入前需同意协议</label>
      {agreed&&<label>加入协议<textarea rows={4} required maxLength={6500} value={pref.agreement||''} onChange={e=>draft({agreement:e.target.value})}/></label>}
      <footer><button className="aw-primary" disabled={busy||!pref.name?.trim()||agreed&&!pref.agreement?.trim()}>保存工作区设置</button></footer>
    </form>:tab==='members'?<>
      {reach}{invite()}{pending(invites)}
      <form className="rc-manage-block rc-settings-form" onSubmit={e=>{
        e.preventDefault()
        const values=new FormData(e.currentTarget)
        perform('invite-link',{maxUses:Number(values.get('uses')),expiryHours:Number(values.get('hours'))},'POST','链接已生成')
      }}>
        <b>邀请链接</b>
        {ws.inviteLink&&<><input aria-label="成员邀请链接" value={join(ws.inviteLink.token)} readOnly onClick={e=>e.currentTarget.select()}/>
          <div className="rc-manage-row"><small>已使用 {ws.inviteLink.uses} 次</small>
            <button type="button" onClick={()=>copy(join(ws.inviteLink!.token))}>复制</button>
            {guarded('link','撤销链接','确认撤销',()=>perform('invite-link',undefined,'DELETE'))}
          </div></>}
        <div className="rc-hstack"><label>最大使用次数<input type="number" min="0" max="1000" name="uses" defaultValue={1} required/></label>
          <label>有效小时数<input type="number" min="0" max="8760" name="hours" defaultValue={168} required/></label></div>
        <small>0 表示不限制。持有链接的人可加入，生成新链接会替换旧链接。</small>
        <footer><button disabled={busy}>{ws.inviteLink?'替换邀请链接':'生成邀请链接'}</button></footer>
      </form>
      <div className="rc-manage-block"><b>成员和角色</b>
        <div className="rc-manage-row"><div>{owner?.name}<small>所有者 · 你</small></div></div>
        {local.map(p=><div key={p.id} className="rc-manage-row"><div><strong>{p.name}</strong><small>{labels[p.role]} · {p.email||'@'+p.handle}</small></div>
          {p.scope?p.role==='Guest'&&guarded('promote'+p.id,'升为成员','确认赋予成员权限',()=>access('promote',p.id)):
            <select aria-label={p.name+' 的角色'} value={p.role} onChange={e=>access('role',p.id,{role:e.target.value})}><option value="Member">成员</option><option value="Admin">管理员</option></select>}
          {!['Server','Remote'].includes(p.role)&&guarded('reset'+p.id,'重置登录码','确认注销全部设备',()=>void act(async()=>reveal((await managementAPI<{key:string}>('access',{action:'reset',member:p.id})).key),'旧登录码已失效'))}
          {guarded('remove'+p.id,'移除','确认移出工作区',()=>access('remove',p.id))}
        </div>)}
      </div>
    </>:tab==='channels'?<>
      <div className="rc-settings-form"><label>管理频道<select value={room} onChange={e=>{setRoom(e.target.value);ask('');tell('');fail('')}}>
        <option value="">选择频道</option>
        {rooms.map(c=><option key={c.id} value={c.id}>#{c.name}</option>)}
      </select></label></div>
      {channel&&<>
        <section className="rc-manage-block">
          <b>成员与频道管理员</b>
          <small>频道管理员只管理本频道。访客和外部服务器无法管理成员。</small>
          <div className="rc-manage-row"><div>{owner?.name}<small>所有者</small></div></div>
          {[...local.filter(v=>channel.people?.includes(v.id)),...ws.agents.filter(a=>channel.members.includes(a.id))].map(p=>{
            const manager=channel.managers?.includes(p.id),agent='runtime' in p
            return <div className="rc-manage-row" key={p.id}><div>{p.name}<small>{agent?'Agent':labels[p.role||'Member']}{manager?' · 频道管理员':''}</small></div>
              {(agent||!p.scope)&&<button disabled={busy} onClick={()=>access('manager',p.id,{enabled:!manager})}><Shield size={14}/>{manager?'取消频道管理员':'设为频道管理员'}</button>}
              {!agent&&guarded('kick'+p.id,'移出','确认移出',()=>access('kick',p.id))}
            </div>
          })}
          <div className="rc-manage-row"><small>添加工作区成员</small>
            <select aria-label="添加工作区成员" value="" onChange={e=>access('add',e.target.value)}><option value="" disabled>选择成员</option>
              {local.filter(v=>!v.scope&&!channel.people?.includes(v.id)).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
        </section>
        <div className="rc-manage-block">
          <label className="rc-switch"><input type="checkbox" checked={!!channel.allowMentions} onChange={e=>access('mentions','',{enabled:e.target.checked})}/>允许协作入口通过 @ 唤醒 Codex Agent</label>
          <small>每条消息至多唤醒一位成员，使用本机额度。仅发送当条文字，不传入本机路径或附件。</small>
        </div>
        {room!=='general'&&<>{reach}{invite(room)}{pending(invites.filter(i=>i.channel===room))}</>}
      </>}
    </>:tab==='peers'?<PeerSetup/>:<div className="rc-settings-form">
      <b>导出服务器数据</b>
      <small>导出全部公开频道的消息、消息列和任务，包括已归档的公开频道。不会打包私密和外部频道、私信、成员名册、邮箱或应用凭据。</small>
      <label><input type="checkbox" checked={files} onChange={e=>toggleFiles(e.target.checked)}/>包括消息附件</label>
      <a className="rc-download" href={'/api/agents/public-export?files='+(files?'1':'0')} download><Download size={16}/>下载 ZIP</a>
      <label><input type="checkbox" checked={!!pref.allowContext} onChange={e=>{
        const value=e.target.checked
        void act(async()=>{
          const next=await managementAPI<SettingsResponse>('settings',{...config.settings,name:config.settings.name||'myWorkStation',allowContext:value},'PUT')
          loaded(next);draft({allowContext:value})
        })
      }}/>允许成员导出本人可见的工作区上下文</label>
      <small>默认只允许成员下载自己发布的消息。开启后，仍按频道权限逐一过滤。</small>
    </div>}
    </div>
  </ManagementDialog>
}
