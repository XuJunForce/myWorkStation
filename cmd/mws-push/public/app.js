'use strict'
// A link carries only a single-use pairing code in the fragment. Clear it
// before the page can be saved to the Home Screen or shared to another app.
const $=id=>document.getElementById(id)
const initial=location.hash.slice(1)
if(location.hash||location.search)history.replaceState(null,'',location.pathname)
// A second scan can reuse an open tab. A fragment navigation alone would
// otherwise leave the previous code (or the start form) on screen.
addEventListener('hashchange',()=>{if(location.hash)location.reload()})
const normalize=s=>s.toUpperCase().replace(/[\s-]/g,'')
const iOS=/iPhone|iPad|iPod/.test(navigator.userAgent)||(/Mac/.test(navigator.platform)&&navigator.maxTouchPoints>1)
const android=/Android/.test(navigator.userAgent)
const installed=matchMedia('(display-mode: standalone)').matches||navigator.standalone
const keyName='mws-push/name', keySession='mws-push/pending'
const base64=b=>btoa(String.fromCharCode(...new Uint8Array(b)))
const bytes=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0))
const message=text=>{$('feedback').textContent=text}
const instructions='在电脑上打开「通知设置」，点击「添加设备」，然后输入配对码。'
let registration,offer,code='',pollTimer,sequence=0
function view(mode,title,detail,reset=false){
  for(const id of ['start','permission','verify','linked','disconnect','install'])$(id).hidden=id!==mode
  $('title').textContent=title
  $('detail').textContent=detail
  $('reset').hidden=!reset
  message('')
}
function linked(){
  view('linked','浏览器已订阅','你可以在电脑的「通知设置」中检查设备是否已配对，或发送测试通知。',true)
  $('device').textContent=localStorage.getItem(keyName)||'当前设备'
}
function begin(){
  clearTimeout(pollTimer);sequence++
  sessionStorage.removeItem(keySession)
  code='';offer=null;$('code').value='';$('pin').textContent=''
  view('start','接收工作站通知',instructions)
}
async function attempt(f){
  document.querySelectorAll('button,input').forEach(el=>el.disabled=true)
  message('')
  try{await f()}catch(err){message(err instanceof Error?err.message:'操作失败，请重试')}
  finally{document.querySelectorAll('button,input').forEach(el=>el.disabled=false)}
}
async function deadline(task,milliseconds){
  let timer
  try{
    return await Promise.race([task,new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(new Error('等待浏览器推送服务超时，请检查网络后再试。')),milliseconds)
    })])
  }finally{clearTimeout(timer)}
}
class Expired extends Error {}
async function api(action,params={}){
  const ctrl=new AbortController()
  const timeout=setTimeout(()=>ctrl.abort(),9000)
  let res
  try{
    res=await fetch('./api/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code,...params}),credentials:'omit',redirect:'error',signal:ctrl.signal})
  }catch{throw new Error('无法连接配对服务，请检查网络后重试。')}
  finally{clearTimeout(timeout)}
  if(res.status===410)throw new Expired('配对码不存在、已取消或已过期。请在电脑上重新添加设备。')
  if(res.status===409)throw new Error('配对码已使用，请在电脑上生成新的配对码。')
  if(res.status===429)throw new Error('请求过于频繁，请稍后再试。')
  if(!res.ok)throw new Error('配对服务暂时不可用，请稍后再试。')
  return res.json()
}
async function seal(data){
  const rsa=await crypto.subtle.importKey('spki',bytes(offer.spki),{name:'RSA-OAEP',hash:'SHA-256'},false,['wrapKey'])
  const aes=await crypto.subtle.generateKey({name:'AES-GCM',length:256},true,['encrypt'])
  const iv=crypto.getRandomValues(new Uint8Array(12))
  const encoder=new TextEncoder()
  const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode(code)},aes,encoder.encode(JSON.stringify(data)))
  const key=await crypto.subtle.wrapKey('raw',aes,rsa,'RSA-OAEP')
  return {key:base64(key),iv:base64(iv),data:base64(cipher)}
}
async function prepare(){
  code=normalize($('code').value)
  if(!/^[A-Z2-7]{12}$/.test(code))throw new Error('请填写电脑上显示的 12 位配对码。')
  offer=await api('offer')
  view('permission','确认接收通知','请确认配对码来自你自己的工作站。开启通知后，还需要在电脑上确认。',true)
  $('name').value=localStorage.getItem(keyName)||(iOS?(/iPhone/.test(navigator.userAgent)?'iPhone':'iPad'):android?'Android 手机':/Mac/.test(navigator.platform)?'Mac 浏览器':'我的浏览器')
}
function waitForOwner(pending){
  const run=++sequence
  view('verify','等待电脑确认','完成确认前，请保持此页打开。',true)
  $('pin').textContent=pending.pin.slice(0,3)+' '+pending.pin.slice(3)
  async function poll(){
    if(run!==sequence)return
    try{
      const data=await api('status')
      if(run!==sequence)return
      if(data.state==='active'){
        sessionStorage.removeItem(keySession)
        localStorage.setItem(keyName,pending.name)
        linked();return
      }
      message('')
    }catch(e){
      if(run!==sequence)return
      message(e.message)
      if(e instanceof Expired){
        sessionStorage.removeItem(keySession)
        $('pin').textContent='—'
        $('verify').hidden=true
        $('title').textContent='配对已结束'
        $('detail').textContent='请在电脑上重新添加此设备。'
        return
      }
    }
    if(Date.now()<pending.until)pollTimer=setTimeout(poll,2500)
    else{sessionStorage.removeItem(keySession);$('verify').hidden=true;message('配对已超时，请重新配对。')}
  }
  void poll()
}
async function approve(){
  const name=$('name').value.trim()
  if(!name)throw new Error('请为设备填写一个名称。')
  const granted=await Notification.requestPermission()
  if(granted!=='granted')throw new Error(granted==='denied'?'请在浏览器或系统设置中允许通知后重试。':'本次未开启通知，请重新允许。')
  message('正在连接浏览器推送服务…')
  const vapid=bytes(offer.vapid)
  let sub=await deadline(registration.pushManager.getSubscription(),12000)
  if(sub?.options?.applicationServerKey && base64(sub.options.applicationServerKey)!==base64(vapid)){
    throw new Error('此设备已关联其他工作站。请先停止原有订阅，再重新配对。')
  }
  if(!sub){
    try{sub=await deadline(registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:vapid}),60000)}
    catch{throw new Error('浏览器未能连接推送服务。请检查网络与通知权限，或换用支持 Web Push 的浏览器。')}
  }
  const pin=String(crypto.getRandomValues(new Uint32Array(1))[0]%1000000).padStart(6,'0')
  const box=await seal({pin,name,subscription:sub.toJSON()})
  await api('submit',{box})
  const pending={code,pin,name,until:Date.now()+600000}
  sessionStorage.setItem(keySession,JSON.stringify(pending))
  waitForOwner(pending)
}
$('prepare').onclick=()=>attempt(prepare)
$('code').onkeydown=e=>{if(e.key==='Enter')$('prepare').click()}
$('allow').onclick=()=>attempt(approve)
$('reset').onclick=begin
$('unlink').onclick=()=>view('disconnect','停止接收通知？','此设备将取消订阅。你也可以在电脑的通知设置中移除此设备。')
$('keep').onclick=linked
$('remove').onclick=()=>attempt(async()=>{
  const sub=await registration.pushManager.getSubscription()
  if(sub&&!await sub.unsubscribe()&&await registration.pushManager.getSubscription())throw new Error('浏览器未确认取消，请重试。')
  localStorage.removeItem(keyName)
  begin();message('此设备已停止接收通知。')
})
async function init(){
  if(iOS&&!installed){
    view('install','先添加到主屏幕','iPhone 和 iPad 需要从主屏幕打开工作站通知。');return
  }
  if(!isSecureContext||!('serviceWorker' in navigator)||!('PushManager' in window)||!('Notification' in window)||!crypto.subtle){
    view('','此浏览器不支持推送','请在支持 Web Push 的系统浏览器中打开本页。');return
  }
  const reg=await navigator.serviceWorker.register('./sw.js',{scope:'./'})
  registration=await deadline(navigator.serviceWorker.ready,12000)
  if(reg.scope!==registration.scope||new URL(reg.scope).pathname!=='/mws-push/')throw new Error('通知范围异常，请重新打开工作站通知。')
  if(initial){
    begin();$('code').value=normalize(initial).match(/.{1,4}/g)?.join(' ')||''
    await prepare();return
  }
  const pending=JSON.parse(sessionStorage.getItem(keySession)||'null')
  if(pending&&pending.until>Date.now()){
    code=pending.code;waitForOwner(pending);return
  }
  if(Notification.permission==='granted'&&await deadline(registration.pushManager.getSubscription(),12000)){
    linked()
    if(!localStorage.getItem(keyName))message('电脑尚未确认这台设备，请重新配对。')
    return
  }
  begin()
}
void attempt(async()=>{
  try{await init()}
  catch(err){
    if(!$('start').hidden)throw err
    view('','暂时无法开启通知','请在系统浏览器中打开本页，并允许网站存储数据。')
    $('reset').textContent='重新加载'
    $('reset').hidden=false
    $('reset').onclick=()=>location.reload()
    throw err
  }
})
