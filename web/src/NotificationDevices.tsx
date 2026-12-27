import { useEffect, useRef, useState } from 'react'
import { Check, Copy, Plus, Smartphone, Trash2 } from 'lucide-react'
import { readAgentResponse } from './agentWorkspaceApi'

type Device = {id:string;name:string;created:string;preview:boolean}
type List = {url:string;devices:Device[];warning:string}
type Pair = {id:string;link:string;code:string;qr:string;until:string}
type Receipt = {id:string;name:string}
type Params = {id?:string;pin?:string;preview?:boolean}

async function request<T>(action:string,params:Params={},signal?:AbortSignal){
  const res=await fetch('/api/agents/notifications/devices',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({action,...params}),signal,keepalive:action==='cancel',
  })
  try{return await readAgentResponse<T>(res)}
  catch(e){
    if(res.status===410&&(action==='poll'||action==='verify'))throw new Expired((e as Error).message)
    if((res.status===410||res.status===404)&&['remove','preview','test'].includes(action)){
      throw new DeviceGone((e as Error).message)
    }
    throw e
  }
}
class Expired extends Error {}
class DeviceGone extends Error {}
const cancel=(id:string)=>{void request('cancel',{id}).catch(()=>{})}

export function NotificationDevices({save,busy}:{save:()=>Promise<boolean>;busy:boolean}){
  const [state,setState]=useState<List>()
  const [pair,setPair]=useState<Pair>()
  const [pending,setPending]=useState('')
  const [pin,setPin]=useState('')
  const [removing,setRemoving]=useState('')
  const [working,setWorking]=useState(false)
  const [notice,setNotice]=useState('')
  const [receipt,setReceipt]=useState<Receipt>()
  const mounted=useRef(true)
  const active=useRef('')
  const locked=busy||working
  const refresh=async(signal?:AbortSignal)=>setState(await request<List>('list',{},signal))
  const clear=()=>{
    active.current=''
    setPair(undefined);setPending('');setPin('')
  }
  useEffect(()=>{
    const ctrl=new AbortController()
    mounted.current=true
    void refresh(ctrl.signal).catch(e=>{if(!ctrl.signal.aborted)setNotice(e.message)})
    return ()=>{
      mounted.current=false
      ctrl.abort()
      if(active.current)cancel(active.current)
    }
  },[])
  useEffect(()=>{
    if(!pair)return
    let timer=0
    const ctrl=new AbortController()
    const {signal}=ctrl
    const check=async()=>{
      if(signal.aborted)return
      if(Date.parse(pair.until)<=Date.now()){
        clear();setNotice('配对已过期，请重新添加设备。');return
      }
      if(!pending){
        try{
          const next=await request<{state:string;name?:string}>('poll',{id:pair.id},signal)
          if(signal.aborted)return
          if(next.state==='confirm'&&next.name){setPending(next.name);setNotice('');return}
          setNotice(v=>v.startsWith('连接中断')?'':v)
        }catch(e){
          if(signal.aborted)return
          if(e instanceof Expired){clear();setNotice(e.message);return}
          setNotice('连接中断，正在重试…')
        }
      }
      if(!signal.aborted)timer=window.setTimeout(check,2400)
    }
    void check()
    return ()=>{ctrl.abort();window.clearTimeout(timer)}
  },[pair,pending])
  useEffect(()=>{
    if(!receipt)return
    const ctrl=new AbortController()
    let timer=0
    const start=Date.now()
    const check=async()=>{
      let value=''
      try{value=(await request<{state:string}>('receipt',{id:receipt.id},ctrl.signal)).state}catch{}
      if(ctrl.signal.aborted)return
      if(value==='displayed'){
        setNotice(receipt.name+' 的浏览器已确认显示测试通知。');setReceipt(undefined)
      }else if(value==='expired'||Date.now()-start>45000){
        setNotice('推送服务已接受测试，尚未收到设备回执。请检查设备网络和通知权限。');setReceipt(undefined)
      }else timer=window.setTimeout(check,2200)
    }
    void check()
    return ()=>{ctrl.abort();window.clearTimeout(timer)}
  },[receipt])

  const perform=async(fn:()=>Promise<void>)=>{
    if(locked)return
    setWorking(true);setNotice('');setReceipt(undefined)
    try{await fn()}catch(err){
      setNotice((err as Error).message)
      if(err instanceof Expired)clear()
      // A stale device may disappear during a separate pairing in the same dialog.
      if(err instanceof DeviceGone){setRemoving('');await refresh().catch(()=>{})}
    }finally{setWorking(false)}
  }
  const start=()=>perform(async()=>{
    const next=await request<Pair>('begin')
    if(!mounted.current){cancel(next.id);return}
    active.current=next.id
    setPair(next);setRemoving('')
  })
  const verify=()=>perform(async()=>{
    if(!pair||pin.length!==6)return
    const result=await request<{confirmed:boolean}>('verify',{id:pair.id,pin})
    clear()
    setNotice(result.confirmed?'设备已添加。可以发送测试通知。':'工作站已保存订阅，接收页尚未确认。请发送测试通知。')
    await refresh()
  })
  const test=(device:Device)=>perform(async()=>{
    if(!await save())throw new Error('设置保存失败，请检查安静时段。')
    const result=await request<{id:string}>('test',{id:device.id})
    setReceipt({id:result.id,name:device.name})
    setNotice('推送服务已接受测试，正在等待浏览器回执…')
  })
  if(!state&&!notice)return null
  if(state&&!state.url&&!state.devices.length&&!state.warning)return null
  return <section className="rc-push-devices" aria-label="其他设备">
    <div className="rc-hstack">
      <Smartphone size={17}/><strong>其他设备</strong>
      {state?.url&&!pair&&<button type="button" className="rc-auto" disabled={locked} onClick={start}>
        <Plus size={15}/>添加设备
      </button>}
    </div>
    {state?.warning&&<p role="alert">{state.warning}</p>}
    {notice&&<p role="status">{notice}</p>}
    {state?.url&&!pair&&!state.devices.length&&<p>在手机或另一台电脑接收通知。工作站需保持运行。</p>}
    {pair&&<div className="rc-push-pair">
      {!pending?<>
        <div className="rc-push-invite">
          <img src={pair.qr} width="146" height="146" alt="本次配对二维码"/>
          <div>
            <b>用手机扫码</b>
            <p>或在接收设备打开 <a href={state?.url} target="_blank" rel="noopener noreferrer">{state?.url}</a>，输入配对码</p>
            <code>{pair.code.match(/.{1,4}/g)?.join(' ')}</code>
          </div>
        </div>
        <small>配对码 10 分钟内有效。iPhone 和 iPad 请用 Safari 添加到主屏幕，再从图标打开并输入配对码。</small>
      </>:<>
        <label>输入「{pending}」上显示的 6 位确认码
          <input inputMode="numeric" autoComplete="off" placeholder="000000" maxLength={6} value={pin}
            onChange={e=>setPin(e.target.value.replace(/\D/g,''))}
            onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();void verify()}}}/>
        </label>
        <small>仅确认你自己的设备。添加后默认隐藏通知内容。</small>
      </>}
      <div className="rc-hstack">
        {pending?<button className="rc-push-primary" type="button" disabled={locked||pin.length!==6} onClick={verify}>
          <Check size={15}/>确认配对
        </button>:<button type="button" disabled={locked} onClick={()=>perform(async()=>{
          await navigator.clipboard.writeText(pair.link);setNotice('配对链接已复制，请仅在自己的设备上打开。')
        })}><Copy size={14}/>复制配对链接</button>}
        <button type="button" disabled={locked} onClick={()=>{cancel(pair.id);clear();setNotice('')}}>取消配对</button>
      </div>
    </div>}
    {state?.devices.map(d=><div className="rc-push-device" key={d.id}>
      <div className="rc-hstack">
        <b>{d.name}</b>
        <time dateTime={d.created}>{new Date(d.created).toLocaleDateString()} 添加</time>
      </div>
      {removing===d.id?<div className="rc-hstack">
        <span>停止向此设备推送？</span>
        <button type="button" disabled={locked} onClick={()=>perform(async()=>{
          await request('remove',{id:d.id});setRemoving('');await refresh();setNotice('已停止向该设备推送。')
        })}>确认移除</button>
        <button type="button" onClick={()=>setRemoving('')}>取消</button>
      </div>:<div className="rc-hstack">
        <label><input type="checkbox" checked={d.preview} disabled={locked} onChange={e=>{
          const preview=e.target.checked
          void perform(async()=>{
            const update=(value:boolean)=>setState(current=>current&&{
              ...current,devices:current.devices.map(item=>item.id===d.id?{...item,preview:value}:item),
            })
            update(preview)
            try{await request('preview',{id:d.id,preview})}
            catch(error){update(d.preview);throw error}
          })
        }}/>允许内容预览</label>
        <button className="rc-auto" type="button" disabled={locked||!!receipt||!state.url} onClick={()=>test(d)}>发送测试通知</button>
        <button type="button" aria-label={'移除设备 '+d.name} disabled={locked} onClick={()=>setRemoving(d.id)}><Trash2 size={14}/>移除</button>
      </div>}
    </div>)}
    {!!state?.devices.length&&<small>设备设置即时生效。工作区隐藏预览时，所有设备只显示新消息提示。</small>}
  </section>
}
