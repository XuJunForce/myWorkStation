import { useEffect, useState } from 'react'
import { ArrowUpRight, Link, Plus } from 'lucide-react'
import { readAgentResponse } from './agentWorkspaceApi'
type Participant={id:string;name:string;removed:boolean;state:''|'active'|'joining'|'leaving'}
type Peer={members:Participant[];id:string;origin:string;workspace:string;channel:string;since:string}
type PeerSettings={peers:Peer[]}
type Invitation={origin:string;invite:{name:string;channel:string;agreement?:string}}
async function peers<T>(body?:object){
  return readAgentResponse<T>(await fetch('/api/agents/peers',{method:body?'POST':'GET',headers:{'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined}))
}
export function PeerSetup(){
 const [data,set]=useState<Peer[]>([]),[url,type]=useState(''),[info,check]=useState<Invitation>()
 const [busy,wait]=useState(false),[error,fail]=useState(''),[confirm,ask]=useState(''),[forget,local]=useState('')
 useEffect(()=>{void peers<PeerSettings>().then(x=>set(x.peers)).catch(e=>fail(e.message))},[])
 const handle=async(action:string,fields:object)=>{
   wait(true);fail('')
   try{
     if(action==='inspect')check(await peers<Invitation>({action,url}))
     else{
       const result=await peers<PeerSettings>({action,url,agreement:info?.invite.agreement||'',...fields})
       set(result.peers);ask('');local('');type('');check(undefined)
     }
   }catch(e){fail((e as Error).message);if(action==='disconnect')local(confirm)
     if(action==='include'||action==='exclude')void peers<PeerSettings>().then(x=>set(x.peers)).catch(()=>{})}
   finally{wait(false)}
 }
 return <>
   <b>已连接的外部频道</b>
   {!data.length&&<p>暂未连接其他工作站。邀请外部团队加入本机频道，请前往「频道管理」。</p>}
   {data.map(p=><section key={p.id} className="rc-manage-block">
     <div className="rc-manage-row"><div><strong>#{p.channel}</strong><small>{p.workspace} · {p.origin}</small></div>
       <a className="rc-download" href={'/collab/peer/'+p.id} target="_blank" rel="noreferrer">打开频道<ArrowUpRight size={15}/></a>
       {confirm===p.id?<><button disabled={busy} onClick={()=>void handle('disconnect',{id:p.id})}>确认断开</button>
         <button onClick={()=>ask('')}>取消</button></>:<button onClick={()=>ask(p.id)}>断开</button>}
     </div>
     {p.members.length>0&&<details>
       <summary>本工作区成员 · {p.members.filter(m=>m.state==='active'&&!m.removed).length}</summary>
       <p>添加后，对方频道会显示该成员的名字。成员可从本人协作入口查看频道历史、回复、上传文件和创建任务。不会共享邮箱或登录码。</p>
       {p.members.map(m=><div className="rc-manage-row" key={m.id}>
         <div>{m.name}<small>{m.removed?'已离开本工作区':m.state==='active'?'已加入':m.state?'已停止访问 · 等待对方确认':'未加入'}</small></div>
         {m.state!=='active'&&m.state!=='leaving'&&!m.removed&&<button disabled={busy} onClick={()=>{
           if(window.confirm('确认将「'+m.name+'」的显示名提供给 '+p.origin+'，并让这位成员访问 #'+p.channel+' 的全部历史？'))void handle('include',{id:p.id,member:m.id})
         }}>{m.state?'重试添加':'添加'}</button>}
         {m.state&&<button disabled={busy} onClick={()=>{
           if(window.confirm('停止「'+m.name+'」对此共享频道的访问？'))void handle('exclude',{id:p.id,member:m.id})
         }}>{m.state==='leaving'?'重试移除':'移除'}</button>}
       </div>)}
     </details>}
     {forget===p.id&&<button onClick={()=>void handle('forget',{id:p.id})}>只移除本机凭据</button>}
   </section>)}
   <form className="rc-settings-form rc-manage-block" onSubmit={e=>{
     e.preventDefault()
     const email=new FormData(e.currentTarget).get('email')
     void handle(info?'connect':'inspect',{email,agreed:true})
   }}>
     <div className="rc-hstack"><Link size={16}/><b>连接其他工作站</b></div>
     <label>对方的服务器邀请链接<input type="url" value={url} onChange={e=>{check(undefined);type(e.target.value)}} placeholder="https://…/collab/join/…" required/></label>
     {info?<><div><b>{info.invite.name} · #{info.invite.channel}</b><small>{info.origin}</small></div>
       <label>受邀邮箱<input type="email" required name="email"/></label>
       {info.invite.agreement&&<blockquote>{info.invite.agreement}</blockquote>}
       <label><input type="checkbox" required/>同意加入条款并将工作区名称、受邀邮箱提交给上述服务器。</label>
     </>:<small>使用另一台工作站发出的「连接对方的工作站」邀请。验证链接仅读取服务器资料和协议。</small>}
     <footer><button disabled={busy} className="aw-primary">{busy?'正在通信…':info?'确认连接':'验证邀请'}</button></footer>
   </form>
   {error&&<p role="alert">{error}</p>}
 </>
}
