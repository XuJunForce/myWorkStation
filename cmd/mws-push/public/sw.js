// Only a test notification carries a one-use, random receipt. The URL
// opened on a click is always this app, regardless of the payload.
self.addEventListener('push',event=>{
  event.waitUntil((async()=>{
    let msg={}
    try{msg=event.data?.json()||{}}catch{}
    const icon=new URL('icon-192.png',self.registration.scope).href
    await self.registration.showNotification(msg.title||'myWorkStation',{
      body:msg.body||'你有一条新通知',icon,tag:msg.id?'agent-'+msg.id:undefined,silent:!!msg.silent,
    })
    if(/^[0-9a-f]{32}$/.test(msg.receipt)){
      const controller=new AbortController()
      const timeout=setTimeout(()=>controller.abort(),6000)
      try{
        await fetch(new URL('api/displayed',self.registration.scope),{
          method:'POST',headers:{'Content-Type':'application/json'},credentials:'omit',redirect:'error',
          body:JSON.stringify({code:msg.receipt}),signal:controller.signal,
        })
      }catch{}finally{clearTimeout(timeout)}
    }
  })())
})
self.addEventListener('notificationclick',event=>{
  event.notification.close()
  event.waitUntil((async()=>{
    const url=self.registration.scope
    const views=await self.clients.matchAll({type:'window',includeUncontrolled:true})
    const page=views.find(c=>c.url===url)
    if(page)await page.focus()
    else await self.clients.openWindow(url)
  })())
})
