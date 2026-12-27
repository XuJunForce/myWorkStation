import {useLayoutEffect,useRef,type ReactNode,type KeyboardEventHandler} from 'react'
import {createPortal} from 'react-dom'

export function WritingDialog({className,label,children,onClose,onKeyDown}:{
 className:string;label:string;children:ReactNode;onClose:()=>void;onKeyDown?:KeyboardEventHandler<HTMLDialogElement>
}){
 const dialog=useRef<HTMLDialogElement>(null)
 useLayoutEffect(()=>{
  const node=dialog.current!
  node.showModal()
  return ()=>node.close()
 },[])
 return createPortal(<dialog className={'writing-dialog '+className} aria-label={label} ref={dialog}
  onKeyDownCapture={event=>{
   // The editor consumes Escape natively. Nested controls with their own
   // Escape action opt out so only one layer closes per keypress.
   const target=event.target as Element
   if(event.key==='Escape'&&!event.nativeEvent.isComposing&&target.closest('dialog')===dialog.current
      &&!target.closest('[data-local-escape]')){
    event.preventDefault();event.stopPropagation();onClose()
   }
  }}
  onKeyDown={event=>{onKeyDown?.(event);event.stopPropagation()}}
  onPointerDown={event=>{if(event.target===event.currentTarget){
   const r=event.currentTarget.getBoundingClientRect()
   if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)onClose()
  }}}
  onCancel={event=>{event.preventDefault();event.stopPropagation();onClose()}}>
   {children}
 </dialog>,document.body)
}
