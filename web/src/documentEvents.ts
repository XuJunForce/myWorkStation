type Revisions=Record<string,number>
type DocumentMessage={type:'request'}|{type:'revisions';value:Revisions}|{type:'reconnected'}

// Share the backend stream between tabs of the same library. Each tab still
// fetches the revisions it needs and keeps its own unsaved editing operations.
function listenForRevisions(library:string,onRevisions:(value:Revisions)=>void,onReconnect:()=>void){
 const connect=(publish:(message:DocumentMessage)=>void)=>{
  const events=new EventSource('/api/items/events?library='+encodeURIComponent(library))
  let opened=false
  events.onopen=()=>{
   if(opened)publish({type:'reconnected'})
   opened=true
  }
  events.onmessage=event=>publish({type:'revisions',value:JSON.parse(event.data)})
  return ()=>events.close()
 }
 const deliver=(message:DocumentMessage)=>{
  if(message.type==='revisions')onRevisions(message.value)
  else if(message.type==='reconnected')onReconnect()
 }
 if(!navigator.locks||typeof BroadcastChannel==='undefined')return connect(deliver)

 const name='mws-document-revisions:'+library
 const channel=new BroadcastChannel(name)
 const lifetime=new AbortController()
 let revisions:Revisions|undefined,disconnect:(()=>void)|undefined
 channel.onmessage=({data}:MessageEvent<DocumentMessage>)=>{
  if(data.type==='request'){
   if(revisions)channel.postMessage({type:'revisions',value:revisions})
  }else deliver(data)
 }
 channel.postMessage({type:'request'})
 void navigator.locks.request(name,{signal:lifetime.signal},()=>{
  if(lifetime.signal.aborted)return
  disconnect=connect(message=>{
   if(message.type==='revisions')revisions=message.value
   deliver(message)
   channel.postMessage(message)
  })
  return new Promise<void>(resolve=>lifetime.signal.addEventListener('abort',()=>resolve(),{once:true}))
 }).catch(()=>{if(!lifetime.signal.aborted)disconnect=connect(deliver)})
 return ()=>{lifetime.abort();disconnect?.();channel.close()}
}

// Register for navigation before the initial snapshot arrives. The async
// snapshot (or a pending Web Lock) can finish between beforeunload and pagehide.
// In that interval WebKit refuses new EventSource connections.
export function documentRevisionSession(library:string){
 let leaving=false
 let listen:(()=>()=>void)|undefined
 let disconnect:(()=>void)|undefined
 let recovery:number|undefined
 const start=()=>{
  if(!leaving && listen && !disconnect)disconnect=listen()
 }
 const stop=()=>{
  disconnect?.()
  disconnect=undefined
 }
 const pause=()=>{
  leaving=true
  window.clearTimeout(recovery)
  stop()
 }
 const resume=()=>{
  window.clearTimeout(recovery)
  leaving=false
  start()
 }
 const beforeUnload=()=>{
  pause()
  // A cancelled navigation has neither pagehide nor pageshow. If this page
  // stays active, restore the subscription and fetch missed revisions.
  recovery=window.setTimeout(resume,500)
 }
 return {
  mount(){
   window.addEventListener('beforeunload',beforeUnload)
   window.addEventListener('pagehide',pause)
   window.addEventListener('pageshow',resume)
   resume()
   return ()=>{
    window.removeEventListener('beforeunload',beforeUnload)
    window.removeEventListener('pagehide',pause)
    window.removeEventListener('pageshow',resume)
    pause()
   }
  },
  subscribe(onRevisions:(value:Revisions)=>void,onReconnect:()=>void){
   listen=()=>listenForRevisions(library,onRevisions,onReconnect)
   start()
   return ()=>{listen=undefined;stop()}
  }
 }
}
