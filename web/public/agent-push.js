/* This worker has no fetch handler. Only explicit browser subscriptions use it. */
self.addEventListener('push',event=>{
  if(!event.data)return
  const msg=event.data.json()
  event.waitUntil(self.registration.showNotification(msg.title,{
    body:msg.body,tag:'agent-'+msg.id,silent:!!msg.silent,data:{path:msg.href},
  }))
})
self.addEventListener('notificationclick',event=>{
  event.notification.close()
  event.waitUntil((async()=>{
    const url=new URL(event.notification.data?.path || '/agents/activity',self.location.origin)
    if(url.origin!==self.location.origin||!url.pathname.startsWith('/agents/'))return
    const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true})
    const open=windows.find(c=>c.url===url.href)
    if(open)await open.focus()
    else await self.clients.openWindow(url.href)
  })())
})
