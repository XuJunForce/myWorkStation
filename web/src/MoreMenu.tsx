import { createContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
export const SubmenuContext=createContext<{active:string|null;setActive:(active:string|null)=>void}>({active:null,setActive:()=>{}})
export type MenuAnchor={target:string;left:number;top:number;above:number;trigger:HTMLButtonElement}
export function MoreMenu({anchor,onClose,children,className=''}:{className?:string;anchor:MenuAnchor;onClose:()=>void;children:ReactNode}){
 const [submenu,setSubmenu]=useState<string|null>(null)
 const ref=useRef<HTMLDivElement>(null),[top,setTop]=useState(anchor.top)
 useLayoutEffect(()=>{setSubmenu(null);const height=ref.current?.offsetHeight||0;setTop(anchor.top+height>window.innerHeight-10?Math.max(10,anchor.above-height-5):anchor.top);ref.current?.querySelector<HTMLButtonElement>('button')?.focus()},[anchor])
 useEffect(()=>{
  const outside=(e:PointerEvent)=>{if(!ref.current?.contains(e.target as Node)&&!(e.target as Element).closest('[data-document-menu-trigger]'))onClose()}
  const close=()=>onClose()
  document.addEventListener('pointerdown',outside);window.addEventListener('resize',close)
  return()=>{document.removeEventListener('pointerdown',outside);window.removeEventListener('resize',close)}
 },[onClose])
 return createPortal(<SubmenuContext.Provider value={{active:submenu,setActive:setSubmenu}}><div onMouseMove={e=>{const target=e.target as Element;if(target.closest('button')&&!target.closest('[data-submenu-trigger],[data-submenu-panel]'))setSubmenu(null)}} ref={ref} className={"sidebar-more-menu "+className} role="dialog" aria-label="更多操作" style={{left:anchor.left,top,maxHeight:'calc(100dvh - 20px)'}} onKeyDown={e=>{
  if(e.key==='Escape'){e.preventDefault();e.stopPropagation();onClose();anchor.trigger.focus()}
  if((e.key==='ArrowDown'||e.key==='ArrowUp'||e.key==='Home'||e.key==='End')&&(e.target as Element).tagName!=='SELECT'){e.preventDefault();const buttons=Array.from(ref.current?.querySelectorAll<HTMLButtonElement|HTMLSelectElement>('button:not(:disabled),select:not(:disabled),a[href]')||[]);const index=buttons.indexOf(document.activeElement as HTMLButtonElement);buttons[e.key==='Home'?0:e.key==='End'?buttons.length-1:(index+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length]?.focus()}
 }}>{children}</div></SubmenuContext.Provider>,document.body)
}
