// Suggestions stay on this device, outside the article and its version history.
// Keep session-only drafts from earlier builds readable. If a newer draft was
// saved in another tab, preserve that version and keep this tab's edit separate.
export const reviewKey=(library:string,id:string)=>'mws-writing-review:v1:'+library+':'+id
export type DraftScope='device'|'tab'|'conflict'

export function hasReview(key:string){
 try{if(key in sessionStorage)return true}catch{}
 try{return key in localStorage}catch{return false}
}
export function reviewing(key:string){
 try{return sessionStorage.getItem(key+':open')==='1'}catch{return false}
}

export function openDraft(key:string){
 let device:Storage|undefined,tab:Storage|undefined
 let shared:string|null=null,temporary:string|null=null
 try{shared=localStorage.getItem(key);device=localStorage}catch{}
 try{temporary=sessionStorage.getItem(key);tab=sessionStorage}catch{}
 let fork=!!(shared&&temporary&&shared!==temporary)
 const scope:DraftScope=fork?'conflict':temporary||!device?'tab':'device'

 function write(value:string|null):DraftScope{
  // A discard may only remove the draft this particular editor loaded.
  if(device&&!fork){
   const other=device.getItem(key)
   if(other!==shared&&other!==value)fork=true
   else{
    try{
     if(value===null)device.removeItem(key)
     else if(other!==value)device.setItem(key,value)
     shared=value
     tab?.removeItem(key)
     return 'device'
    }catch(error){
     // Quota failures must not drop the new changes or an older saved copy.
     if(!tab||value===null)throw error
    }
   }
  }
  if(!tab)throw new Error('草稿存储不可用')
  if(value===null)tab.removeItem(key)
  else tab.setItem(key,value)
  return fork?'conflict':'tab'
 }
 return {initial:temporary??shared,scope,write}
}
