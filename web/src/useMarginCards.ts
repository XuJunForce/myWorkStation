import {useLayoutEffect,type RefObject} from 'react'
import type {Editor} from '@tiptap/core'

// Lay out marginal discussions in document order. Align the current one first,
// then pack its neighbours around it. Preceding cards can scroll above the
// viewport but remain reachable independently of the document scroll position.
export function useMarginCards(editor:Editor|null,container:RefObject<HTMLDivElement|null>,enabled:boolean,keys:string[],current:string,revision=false){
 const order=JSON.stringify(keys)
 useLayoutEffect(()=>{
  const rail=container.current
  if(!editor||editor.isDestroyed||!enabled||!rail||!keys.length)return
  const body=editor.view.dom
  const pane=body.closest<HTMLElement>(revision?'.writing-review-scroll':'.document-scroll')
  if(!pane)return
  const cards=Array.from(rail.children) as HTMLElement[]
  if(cards.length!==keys.length)return
  const compact=window.matchMedia(revision?'(max-width: 800px)':'(max-width: 1020px)')
  const clear=()=>{
   rail.removeAttribute('data-aligned')
   for(const card of cards)card.style.removeProperty('--card-offset')
  }
  const layout=()=>{
   if(compact.matches){clear();return}
   rail.dataset.aligned='true'
   const bounds=rail.getBoundingClientRect()
   const top=bounds.top+8
   const heights=cards.map(card=>card.offsetHeight)
   const bottom=rail.clientHeight-20
   if(bottom<1)return
   const locations=new Map<string,number>()
   for(const el of body.querySelectorAll<HTMLElement>(revision?'[data-revision]':'[data-discussion-id]')){
    const key=revision?el.dataset.revision:el.dataset.discussionId
    if(!key||locations.has(key)||!el.getClientRects().length)continue
    locations.set(key,el.getBoundingClientRect().top-top)
   }
   const natural=keys.map(key=>locations.get(key))
   const visible=(y:number|undefined)=>y!==undefined&&y>=-32&&y<bottom
   let pivot=keys.indexOf(current)
   if(pivot<0||!visible(natural[pivot])){
    const first=natural.findIndex(visible)
    if(first>=0)pivot=first
   }
   if(pivot<0)pivot=0
   const target=natural.map((y,i)=>Math.max(0,Math.min(bottom-heights[i],y??0)))
   const positions=[...target]
   for(let i=pivot-1;i>=0;i--)positions[i]=Math.min(target[i],positions[i+1]-heights[i]-12)
   for(let i=pivot+1;i<cards.length;i++)positions[i]=Math.max(target[i],positions[i-1]+heights[i-1]+12)
   const scroll=Math.max(0,-positions[0])
   cards.forEach((card,i)=>{
    const space=i?positions[i]-positions[i-1]-heights[i-1]-12:positions[0]+scroll
    card.style.setProperty('--card-offset',Math.max(0,Math.round(space))+'px')
   })
   rail.scrollTop=scroll
  }
  let frame=0
  const schedule=()=>{
   cancelAnimationFrame(frame)
   frame=requestAnimationFrame(layout)
  }
  const observer=new ResizeObserver(schedule)
  for(const el of [rail,body,...cards])observer.observe(el)
  pane.addEventListener('scroll',schedule,{passive:true})
  compact.addEventListener('change',schedule)
  layout()
  return ()=>{
   cancelAnimationFrame(frame)
   observer.disconnect()
   pane.removeEventListener('scroll',schedule)
   compact.removeEventListener('change',schedule)
   clear()
  }
 },[editor,container,enabled,order,current,revision])
}
