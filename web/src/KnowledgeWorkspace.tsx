import React, {useCallback, useEffect, useRef, useState} from 'react'
import {Loader2} from 'lucide-react'

// The original Open WebUI runs on its own origin, preserving native routing,
// browser storage, WebSockets, chat history and streamed answers.
export function KnowledgeWorkspace({active,dark,articles=[],articlesReady=true}:{active:boolean;dark:boolean;articles?:{id:string;title:string;deleted:boolean;kind:string}[];articlesReady?:boolean}) {
 const frame=useRef<HTMLIFrameElement>(null)
 const [url,setUrl]=useState('')
 const [error,setError]=useState('')
 const [retry,setRetry]=useState(0)
 const theme=useRef(dark)
 const articleRef=useRef(articles)
 const pendingTitles=useRef(new Set<string>())
 articleRef.current=articles
 theme.current=dark
 const syncTheme=useCallback(()=>{
  const target=frame.current
  if(target?.contentWindow&&target.src)target.contentWindow.postMessage({type:'mws-openwebui-theme',theme:theme.current?'dark':'light'},new URL(target.src).origin)
 },[])
 useEffect(()=>{
  if(!active||url)return
  let live=true
  const controller=new AbortController()
  let timer: ReturnType<typeof setTimeout>
  const deadline=Date.now()+120000
  const connect=async()=>{
   let poll=true
   try{
    if(retry && !controller.signal.aborted && first) {
     first=false
     const start=await fetch('/api/knowledge/start',{method:'POST',signal:controller.signal})
     if(!start.ok){poll=false;throw new Error((await start.json()).error || 'Open WebUI 启动失败')}
    }
    const response=await fetch('/api/knowledge/session',{method:'POST',signal:controller.signal})
    const session=await response.json()
    if(session.state==='failed')poll=false
    if(!response.ok && Date.now()>=deadline && poll){poll=false;throw new Error('Open WebUI 启动超时，请查看数据目录中的 openwebui.log')}
    if(!response.ok)throw new Error(session.error||'Open WebUI 正在启动')
    const target=new URL(session.url)
    const fragment=new URLSearchParams(target.hash.slice(1));fragment.set('theme',theme.current?'dark':'light');target.hash=fragment.toString()
    if(live){setUrl(target.toString());setError('')}
   }catch(e){
    if(!live || controller.signal.aborted)return
    setError(e instanceof Error?e.message:String(e))
    if(poll && Date.now()<deadline)timer=setTimeout(()=>void connect(),5000)
   }
  }
  let first=true
  void connect()
  return()=>{live=false;controller.abort();clearTimeout(timer)}
 },[active,url,retry])
 useEffect(()=>{
  syncTheme()
  const sendTitle=(articleId:string,origin:string)=>{
   const article=articleRef.current.find(item=>item.id===articleId&&item.kind==='note'&&!item.deleted)
   frame.current?.contentWindow?.postMessage({type:'mws-openwebui-source',articleId,title:article?.title.trim()||'未命名文档',found:!!article},origin)
  }
  if(url&&articlesReady){
   const origin=new URL(url).origin
   for(const id of pendingTitles.current)sendTitle(id,origin)
   pendingTitles.current.clear()
  }
  const receive=(event:MessageEvent)=>{
   if(!frame.current||event.source!==frame.current.contentWindow||!url||event.origin!==new URL(url).origin)return
   if(event.data?.type==='mws-openwebui-ready')syncTheme()
   if(event.data?.type==='mws-openwebui-source-request'&&typeof event.data.articleId==='string'){
    if(articlesReady)sendTitle(event.data.articleId,event.origin)
    else pendingTitles.current.add(event.data.articleId)
   }
  }
  window.addEventListener('message',receive)
  return()=>window.removeEventListener('message',receive)
 },[url,dark,articlesReady,syncTheme])
 return <section className="knowledge-workspace" hidden={!active} aria-label="知识问答工作区">
  {url?<iframe ref={frame} style={{colorScheme:dark?'dark':'light'}} src={url} onLoad={syncTheme} title="Open WebUI" allow="clipboard-read; clipboard-write; microphone; camera; fullscreen" referrerPolicy="no-referrer"/>:
   <div className="knowledge-connecting"><Loader2 size={22} className="knowledge-spin"/><p role="status">{error||'正在打开 Open WebUI…'}</p>{error&&<button onClick={()=>{setError('');setRetry(value=>value+1)}}>重试</button>}</div>}
 </section>
}
