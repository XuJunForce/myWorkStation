import React, {useCallback, useEffect, useState, useRef} from 'react'
import {Play, Square, Monitor} from 'lucide-react'
import {sidebarSizing} from './sidebarSizing'

type Update = {current:string;latest?:string;available:boolean;checking:boolean;installing:boolean;stage?:string;error?:string;lastChecked?:string;schedule:string;releaseUrl?:string}
type Status = {update?:Update;state:string;url:string;message:string;repo:string;logPath:string}
export function DpskWorkspace({active,dark,lowMotion}:{active:boolean;dark:boolean;lowMotion:boolean}) {
 const frame=useRef<HTMLIFrameElement>(null)
 const [status,setStatus]=useState<Status|null>(null)
 const [error,setError]=useState('')
 const [busy,setBusy]=useState(false)
 const [visited,setVisited]=useState(active)
 const request=useCallback(async(action='')=>{
  const response=await fetch('/api/dpsk'+action,{method:action?'POST':'GET',cache:'no-store'})
  const data=await response.json()
  if(!response.ok)throw new Error(data.error||'无法连接本地服务')
  setStatus(data)
 },[])
 useEffect(()=>{if(active)setVisited(true)},[active])
 useEffect(()=>{
  if(!active)return
  let live=true
  const refresh=()=>{void request().then(()=>{if(live)setError('')}).catch(e=>{if(live)setError(String(e.message))})}
  refresh();const timer=setInterval(refresh,2000)
  return()=>{live=false;clearInterval(timer)}
 },[active,request])
 const action=useCallback(async(path:string)=>{
  setBusy(true);setError('')
  try{await request(path)}catch(e){setError(e instanceof Error?e.message:String(e))}finally{setBusy(false)}
 },[request])
 const running=status?.state==='ready'&&Boolean(status.url)
 const starting=status?.state==='starting'||status?.state==='stopping'
 const syncEmbed=useCallback(()=>{
  const target=frame.current
  if(!target?.contentWindow)return
  const origin=new URL(target.src).origin
  target.contentWindow.postMessage({type:'mws-dpsk-theme',theme:dark?'dark':'light',sidebarSizing,lowMotion},origin)
  target.contentWindow.postMessage({type:'mws-dpsk-update',update:status?.update,busy},origin)
 },[dark,lowMotion,status?.update,busy])
 useEffect(()=>{
  syncEmbed()
  const receive=(event:MessageEvent)=>{
   const target=frame.current
   if(!target||event.source!==target.contentWindow||event.origin!==new URL(target.src).origin)return
   if(event.data?.type==='mws-dpsk-theme-ready')syncEmbed()
   if(event.data?.type==='mws-dpsk-install'&&!busy&&!status?.update?.installing&&status?.update?.available)void action('/updates/install')
  }
  window.addEventListener('message',receive)
  return()=>window.removeEventListener('message',receive)
 },[syncEmbed,action,busy,status?.update?.available,status?.update?.installing])
 if(!visited)return null
 return <section className="dpsk-workspace" hidden={!active} aria-label="DPSK 工作区">
  {error&&<p className="dpsk-error" role="alert">{error}</p>}
  {running?<iframe ref={frame} name={`mws-dpsk-${dark?'dark':'light'}`} onLoad={syncEmbed} style={{colorScheme:dark?'dark':'light'}} key={status.url} src={status.url} title="DeepSeek Harness 原版工作区" allow="clipboard-read; clipboard-write; microphone; fullscreen" referrerPolicy="no-referrer"/>:
   <div className="dpsk-empty"><Monitor size={36}/><h1>DeepSeek Harness</h1>
    <p role="status">{status?.message||(status?'连接本地机器，打开你的工作区。':'正在检查本机服务…')}</p>
    <p>启动后使用原版界面选择本地文件夹，管理会话、终端、模型、MCP、技能和插件。</p>
    <div className="dpsk-actions">
     {starting?<button disabled={busy||status?.state==='stopping'} onClick={()=>void action('/stop')}><Square size={14}/>取消启动</button>:<button disabled={busy||!status} onClick={()=>void action('/start')}><Play size={14}/>{busy?'正在启动…':'启动本机 Harness'}</button>}
    </div>
    {status&&<details><summary>本机运行信息</summary><p>源码：<code>{status.repo}</code></p><p>日志：<code>{status.logPath}</code></p><p>首次运行需在源码目录执行 <code>pnpm install && pnpm run build</code>，模型凭据在 Harness 设置中配置。</p></details>}
   </div>}
 </section>
}
