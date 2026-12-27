import {useEffect,useRef,useState} from 'react'

type DocumentOptions={
 template?:boolean
 watching?:boolean
 versions?:Record<number,string>
}
type Options=Record<string,DocumentOptions>

// Keep local UI choices separate from the shared document and revision stream.
// A template points to the current document within this library, never another
// library's content. No text, images or authentication data are copied here.
export function useWritingOptions(library:string){
 const key='mws-writing-options:v1:'+library
 const read=():Options=>{
  try{
   const data=JSON.parse(localStorage.getItem(key)||'{}')
   return data&&typeof data==='object'&&!Array.isArray(data)?data:{}
  }catch{return {}}
 }
 const [values,setValues]=useState(read)
 const optionsRef=useRef(values)
 useEffect(()=>{
  const update=(event:StorageEvent)=>{
   if(event.key!==key&&event.key!==null)return
   optionsRef.current=read()
   setValues(optionsRef.current)
  }
  window.addEventListener('storage',update)
  return ()=>window.removeEventListener('storage',update)
 },[key])
 const update=(id:string,patch:DocumentOptions)=>{
  const next=read(),prev=next[id]||{}
  next[id]={...prev,...patch}
  if(patch.versions)next[id].versions={...prev.versions,...patch.versions}
  try{localStorage.setItem(key,JSON.stringify(next))}
  catch{throw new Error('无法保存本机的文档设置，请检查浏览器可用空间。')}
  optionsRef.current=next
  setValues(next)
 }
 return {values,optionsRef,update}
}
