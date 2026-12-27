import { useEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
import './management.css'

export function ManagementDialog({title,close,children,wide=false,busy=false}:{title:string;close:()=>void;children:ReactNode;wide?:boolean;busy?:boolean}){
  const ref=useRef<HTMLDialogElement>(null)
  useEffect(()=>{
    const el=ref.current!
    el.showModal()
    return ()=>el.close()
  },[])
  return <dialog ref={ref} className={'rc-management'+(wide?' rc-wide':'')} aria-label={title}
    onClick={e=>{e.stopPropagation();if(!busy&&e.target===e.currentTarget){const b=e.currentTarget.getBoundingClientRect();if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)close()}}}
    onCancel={e=>{e.preventDefault();if(!busy)close()}} onKeyDown={e=>e.stopPropagation()}>
    <header className="rc-hstack"><strong>{title}</strong><button aria-label={'关闭'+title} className="rc-auto" disabled={busy} onClick={close}><X size={16}/></button></header>
    {children}
  </dialog>
}
export function SectionTabs({choices,value,change,label}:{choices:Array<[string,ReactNode]>;value:string;change:(v:string)=>void;label:string}){
  return <div className="rc-management-tabs" role="tablist" aria-label={label}>{choices.map(([id,title])=>
    <button key={id} type="button" role="tab" aria-selected={value===id} onClick={()=>change(id)}>{title}</button>)}</div>
}
