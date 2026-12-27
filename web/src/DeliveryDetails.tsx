import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { readAgentResponse } from './agentWorkspaceApi'

const states = { delivered:'已投递', queued:'排队中', working:'正在处理', replied:'已回复', silent:'未发言', acted:'已处理', error:'运行失败' }
type Entry = { id:string; name:string; stage:keyof typeof states; read:boolean; once:boolean }

export function DeliveryDetails({id,onClose}:{id:string;onClose:()=>void}){
  const modal=useRef<HTMLDialogElement>(null)
  const [entries,setEntries]=useState<Entry[]>()
  const [error,setError]=useState('')
  useEffect(()=>{
    const dialog=modal.current!
    dialog.showModal()
    const abort=new AbortController()
    let timer:number
    async function refresh(){
      try{
        const rows=await readAgentResponse<Entry[]>(await fetch('/api/agents/messages/'+encodeURIComponent(id)+'/delivery',{cache:'no-store',signal:abort.signal}))
        if(abort.signal.aborted)return
        setEntries(rows)
        setError('')
        timer=window.setTimeout(refresh,rows.some(s=>s.stage==='working'||s.stage==='queued')?1200:5000)
      }catch(e){if(!abort.signal.aborted)setError((e as Error).message)}
    }
    void refresh()
    return ()=>{abort.abort();window.clearTimeout(timer);dialog.close()}
  },[id])
  return <dialog className="rc-delivery" ref={modal} aria-label="投递与回复" onCancel={onClose} onClick={event=>event.stopPropagation()} onKeyDown={event=>event.stopPropagation()}>
    <header><strong>投递与回复</strong><button type="button" aria-label="关闭投递详情" onClick={onClose}><X size={17}/></button></header>
    {error?<p role="alert">{error}</p>:!entries?<p>读取中…</p>:entries.length?entries.map(row=>
      <div key={row.id}><span>{row.name}{row.once&&<small>单次通知</small>}</span>
        <small>{row.read?'已读':''}</small><b data-stage={row.stage}>{states[row.stage]}</b></div>):<p>暂无投递记录</p>}
    <p>已投递表示消息已进入收件箱。只有实际启动的运行会计入工作状态。</p>
  </dialog>
}
