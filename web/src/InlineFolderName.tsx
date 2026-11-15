import { useLayoutEffect, useRef, useState } from 'react'

// Quiet.md folders::new_folder → start_rename: select the sidebar name in place.
export function InlineFolderName({title,onCommit,onCancel,onError}:{title:string;onCommit:(title:string)=>Promise<void>;onCancel:()=>void;onError:(error:string)=>void}){
 const [value,setValue]=useState(title),[saving,setSaving]=useState(false)
 const input=useRef<HTMLInputElement>(null),finishing=useRef(false)
 useLayoutEffect(()=>{input.current?.focus();input.current?.select();input.current?.scrollIntoView({block:'nearest'})},[])
 const finish=async()=>{
  if(finishing.current)return
  finishing.current=true;setSaving(true)
  try{await onCommit(value.trim()||'未命名文件夹')}
  catch(e){finishing.current=false;setSaving(false);onError((e as Error).message);input.current?.focus()}
 }
 return <input ref={input} className="inline-folder-name" aria-label="文件夹名称" value={value} maxLength={200} disabled={saving} onChange={e=>setValue(e.target.value)} onBlur={()=>void finish()} onKeyDown={e=>{
  if(e.nativeEvent.isComposing)return
  if(e.key==='Enter'){e.preventDefault();e.stopPropagation();void finish()}
  if(e.key==='Escape'){e.preventDefault();e.stopPropagation();finishing.current=true;onCancel()}
 }}/>
}
