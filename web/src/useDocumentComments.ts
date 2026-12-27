import {useCallback,useEffect,useState} from 'react'
import type {DocComment} from './CompanionDrawer'
import {validDiscussion,validMessage,type Discussion,type Message} from './Discussion'
import type {CommentAnchor} from './documentCommentAnchors'

export type Thread=DocComment&Message&Discussion&{resolved?:boolean;anchor?:CommentAnchor;boardPoint?:{x:number;y:number;item?:string;dx?:number;dy?:number}}
export type UpdateThreads=(update:(all:Thread[])=>Thread[])=>boolean

function read(key:string):Thread[]{
 const value=JSON.parse(localStorage.getItem(key)||'[]')
 if(!Array.isArray(value)||value.some((item:Thread)=>{
  if(!validMessage(item)||!validDiscussion(item)||typeof item.docId!=='string'||
    !['document','inline'].includes(item.kind)||item.quote!==undefined&&typeof item.quote!=='string')return true
  const a=item.anchor
  return a!==undefined&&(!a||![a.from,a.to,a.offset].every(Number.isSafeInteger)||
   a.from<0||a.from>=a.to||![a.text,a.before,a.after].every(s=>typeof s==='string'))
 }))throw new Error()
 return value
}

// Keep old local notes in the same store. Do not write out stale React
// snapshots when another tab has just posted a reply to the document.
export function useDocumentComments(library:string,feedback:(text:string)=>void){
 const key=library==='default'?'mws-doc-comments':'mws-doc-comments:'+library
 const [comments,setComments]=useState<Thread[]>(()=>{try{return read(key)}catch{return []}})
 useEffect(()=>{
  const sync=(e:StorageEvent)=>{
   if(!e.key||e.key===key)try{setComments(read(key))}catch{feedback('无法读取本机评论，已保留原数据')}
  }
  try{setComments(read(key))}catch{setComments([]);feedback('无法读取本机评论，已保留原数据')}
  window.addEventListener('storage',sync)
  return ()=>window.removeEventListener('storage',sync)
 },[key,feedback])
 const commit=useCallback<UpdateThreads>(update=>{
  try{
   const next=update(read(key))
   localStorage.setItem(key,JSON.stringify(next))
   setComments(next)
   return true
  }catch{
   feedback('评论未保存，请检查浏览器的本地存储空间后重试')
   return false
  }
 },[key,feedback])
 const addComment=(comment:Omit<DocComment,'id'|'created'>)=>commit(all=>[
  {...comment,id:crypto.randomUUID(),created:new Date().toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})},...all
 ])
 return {comments,commit,addComment}
}
